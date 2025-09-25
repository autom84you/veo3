// veo3-server.js - Production VEO-3 Server for Render.com
// DO NOT put your API key here - use Render's environment variables

const express = require('express');
const cors = require('cors');
const { GoogleGenAI } = require('@google/genai');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

// Configuration from environment variables (set in Render dashboard)
const PORT = process.env.PORT || 10000;
const API_KEY = process.env.GOOGLE_AI_API_KEY; // Set this in Render dashboard
const PUBLIC_URL = process.env.PUBLIC_URL || `https://veo3-server-2twa.onrender.com`;
const VIDEOS_DIR = './generated_videos';

// Initialize Express
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check for monitoring
app.get('/', (req, res) => {
    res.json({
        status: 'online',
        service: 'VEO-3 Video Generation Server',
        version: '1.0.0',
        timestamp: new Date().toISOString()
    });
});

// Initialize Google GenAI (only if API key is provided)
let ai = null;
if (API_KEY && API_KEY !== 'not-set') {
    ai = new GoogleGenAI({ apiKey: API_KEY });
    console.log('✅ Google GenAI initialized');
} else {
    console.error('⚠️ WARNING: GOOGLE_AI_API_KEY not set in environment variables');
}

// Ensure videos directory exists
async function ensureVideosDir() {
    try {
        await fs.access(VIDEOS_DIR);
    } catch {
        await fs.mkdir(VIDEOS_DIR, { recursive: true });
        console.log('📁 Created videos directory');
    }
}

// Store active operations in memory
const operations = new Map();

// Clean up old operations periodically (every hour)
setInterval(() => {
    const oneHourAgo = Date.now() - 3600000;
    for (const [id, data] of operations.entries()) {
        if (data.createdAt && new Date(data.createdAt).getTime() < oneHourAgo) {
            operations.delete(id);
        }
    }
}, 3600000);

/**
 * Generate video endpoint
 * POST /generate
 */
app.post('/generate', async (req, res) => {
    try {
        // Check if AI is initialized
        if (!ai) {
            return res.status(503).json({ 
                error: 'Service not configured',
                message: 'API key not set. Please configure GOOGLE_AI_API_KEY in Render environment variables.'
            });
        }

        const { prompt, duration = 8 } = req.body;
        
        if (!prompt || prompt.trim().length === 0) {
            return res.status(400).json({ error: 'Prompt is required' });
        }

        // Validate prompt length
        if (prompt.length > 2000) {
            return res.status(400).json({ error: 'Prompt too long (max 2000 characters)' });
        }

        // Generate unique request ID
        const requestId = crypto.randomBytes(16).toString('hex');
        
        console.log(`🎬 Starting generation for request ${requestId}`);
        console.log(`   Prompt: "${prompt.substring(0, 100)}..."`);
        
        // Start video generation with VEO-3
        const operation = await ai.models.generateVideos({
            model: "veo-3.0-generate-001",
            prompt: prompt,
        });

        // Store operation info
        operations.set(requestId, {
            operation,
            prompt,
            status: 'processing',
            createdAt: new Date(),
            duration
        });

        // Return immediately with request ID
        res.json({
            status: 'processing',
            requestId,
            message: 'Video generation started successfully'
        });

        // Handle polling in background
        pollOperation(requestId);

    } catch (error) {
        console.error('❌ Generation error:', error);
        
        // Check for specific error types
        if (error.message?.includes('API key')) {
            return res.status(401).json({ 
                error: 'Authentication failed',
                message: 'Invalid API key. Check your Google AI Studio API key.'
            });
        }
        
        if (error.message?.includes('quota')) {
            return res.status(429).json({ 
                error: 'Quota exceeded',
                message: 'API quota limit reached. Try again later.'
            });
        }
        
        res.status(500).json({ 
            error: 'Failed to start video generation',
            message: error.message || 'Unknown error occurred'
        });
    }
});

/**
 * Check status endpoint
 * GET /status/:requestId
 */
app.get('/status/:requestId', (req, res) => {
    const { requestId } = req.params;
    
    // Validate request ID format
    if (!requestId || !/^[a-f0-9]{32}$/.test(requestId)) {
        return res.status(400).json({ error: 'Invalid request ID format' });
    }
    
    const opData = operations.get(requestId);
    
    if (!opData) {
        return res.status(404).json({ 
            error: 'Request not found',
            message: 'This request ID does not exist or has expired'
        });
    }

    const response = {
        status: opData.status,
        requestId,
        createdAt: opData.createdAt
    };

    if (opData.status === 'complete' && opData.videoUrl) {
        response.videoUrl = opData.videoUrl;
        response.completedAt = opData.completedAt;
    } else if (opData.status === 'failed') {
        response.error = opData.error || 'Generation failed';
    } else if (opData.status === 'processing') {
        response.message = 'Video is still being generated (this can take 1-3 minutes)';
    }

    res.json(response);
});

/**
 * Serve generated videos
 * GET /videos/:filename
 */
app.get('/videos/:filename', async (req, res) => {
    try {
        const { filename } = req.params;
        
        // Validate filename format (security)
        if (!/^[a-f0-9]{32}\.mp4$/.test(filename)) {
            return res.status(400).json({ error: 'Invalid filename format' });
        }
        
        const filepath = path.join(VIDEOS_DIR, filename);
        
        // Security: ensure file is in videos directory
        const resolvedPath = path.resolve(filepath);
        const resolvedDir = path.resolve(VIDEOS_DIR);
        
        if (!resolvedPath.startsWith(resolvedDir)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Check if file exists
        await fs.access(filepath);
        
        // Set proper headers for video
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        
        // Send file
        res.sendFile(resolvedPath);
        
    } catch (error) {
        console.error('Video serve error:', error);
        res.status(404).json({ error: 'Video not found' });
    }
});

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
    const health = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        service: 'VEO-3 Server',
        version: '1.0.0',
        apiKeyConfigured: !!API_KEY,
        activeOperations: operations.size,
        uptime: process.uptime()
    };
    
    // Return 503 if API key not configured
    if (!API_KEY) {
        res.status(503).json({
            ...health,
            status: 'degraded',
            error: 'API key not configured'
        });
    } else {
        res.json(health);
    }
});

/**
 * Test endpoint to verify VEO-3 access
 */
app.get('/test', async (req, res) => {
    if (!ai) {
        return res.status(503).json({ 
            error: 'Service not configured',
            message: 'Set GOOGLE_AI_API_KEY in environment variables'
        });
    }
    
    try {
        // Try a simple operation to test access
        const testPrompt = 'Test access to VEO-3';
        const operation = await ai.models.generateVideos({
            model: "veo-3.0-generate-001",
            prompt: testPrompt,
        });
        
        res.json({
            status: 'success',
            message: 'VEO-3 access confirmed',
            operationStarted: !!operation
        });
    } catch (error) {
        res.status(500).json({
            status: 'error',
            message: 'VEO-3 access test failed',
            error: error.message
        });
    }
});

/**
 * Poll operation in background
 */
async function pollOperation(requestId) {
    const opData = operations.get(requestId);
    if (!opData) return;

    try {
        let operation = opData.operation;
        let attempts = 0;
        const maxAttempts = 60; // 10 minutes maximum (10s intervals)
        
        while (!operation.done && attempts < maxAttempts) {
            console.log(`⏳ Polling ${requestId} (attempt ${attempts + 1}/${maxAttempts})`);
            
            // Wait 10 seconds between polls
            await new Promise(resolve => setTimeout(resolve, 10000));
            
            // Get updated operation status
            operation = await ai.operations.getVideosOperation({
                operation: operation,
            });
            
            attempts++;
            
            // Update status in memory
            opData.lastPolled = new Date();
            operations.set(requestId, opData);
        }

        if (operation.done && operation.response?.generatedVideos?.[0]?.video) {
            console.log(`✅ Video ready for ${requestId}`);
            
            // Generate filename
            const filename = `${requestId}.mp4`;
            const filepath = path.join(VIDEOS_DIR, filename);
            
            // Download the video
            await ai.files.download({
                file: operation.response.generatedVideos[0].video,
                downloadPath: filepath,
            });
            
            console.log(`💾 Video saved: ${filename}`);
            
            // Update operation data
            opData.status = 'complete';
            opData.videoUrl = `${PUBLIC_URL}/videos/${filename}`;
            opData.completedAt = new Date();
            
        } else if (!operation.done && attempts >= maxAttempts) {
            // Timeout
            console.error(`⏱️ Timeout for ${requestId}`);
            opData.status = 'failed';
            opData.error = 'Generation timeout - took longer than 10 minutes';
            
        } else {
            // Generation failed
            console.error(`❌ Generation failed for ${requestId}`);
            opData.status = 'failed';
            opData.error = operation.error?.message || 'Unknown error during generation';
        }
        
        operations.set(requestId, opData);
        
    } catch (error) {
        console.error(`❌ Polling error for ${requestId}:`, error);
        opData.status = 'failed';
        opData.error = error.message || 'Polling failed';
        operations.set(requestId, opData);
    }
}

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({
        error: 'Internal server error',
        message: process.env.NODE_ENV === 'development' ? err.message : 'An error occurred'
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        error: 'Not found',
        message: `Endpoint ${req.path} does not exist`
    });
});

// Start server
async function start() {
    try {
        await ensureVideosDir();
        
        if (!API_KEY) {
            console.error('════════════════════════════════════════════════');
            console.error('⚠️  WARNING: GOOGLE_AI_API_KEY not configured');
            console.error('════════════════════════════════════════════════');
            console.error('Set it in Render dashboard:');
            console.error('1. Go to Environment tab');
            console.error('2. Add: GOOGLE_AI_API_KEY = your-key-here');
            console.error('3. Save and redeploy');
            console.error('════════════════════════════════════════════════');
        }
        
        app.listen(PORT, () => {
            console.log('════════════════════════════════════════════════');
            console.log(`🚀 VEO-3 Server started successfully`);
            console.log(`📍 Port: ${PORT}`);
            console.log(`🌐 URL: ${PUBLIC_URL}`);
            console.log(`🔑 API Key: ${API_KEY ? 'Configured ✓' : 'NOT SET ✗'}`);
            console.log(`💾 Videos dir: ${path.resolve(VIDEOS_DIR)}`);
            console.log('════════════════════════════════════════════════');
            console.log('Endpoints:');
            console.log(`  GET  ${PUBLIC_URL}/health - Health check`);
            console.log(`  GET  ${PUBLIC_URL}/test - Test VEO-3 access`);
            console.log(`  POST ${PUBLIC_URL}/generate - Generate video`);
            console.log(`  GET  ${PUBLIC_URL}/status/:id - Check status`);
            console.log(`  GET  ${PUBLIC_URL}/videos/:file - Download video`);
            console.log('════════════════════════════════════════════════');
        });
    } catch (error) {
        console.error('❌ Failed to start server:', error);
        process.exit(1);
    }
}

// Handle graceful shutdown
process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully...');
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('SIGINT received, shutting down gracefully...');
    process.exit(0);
});

// Start the server
start().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});