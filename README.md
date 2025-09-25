# VEO-3 Video Generation Server

Google VEO-3 AI video generation server deployed on Render.com

## 🚀 Deployment

This server is automatically deployed to Render.com when changes are pushed to the main branch.

## ⚙️ Configuration

Set these environment variables in Render dashboard:

- `GOOGLE_AI_API_KEY` - Your Google AI Studio API key (required)
- `PORT` - Server port (Render sets this automatically)
- `PUBLIC_URL` - Your Render URL (e.g., https://veo3-server-2twa.onrender.com)

## 📡 API Endpoints

- `GET /health` - Health check
- `POST /generate` - Generate a video
- `GET /status/:requestId` - Check generation status
- `GET /videos/:filename` - Download generated video

## 📝 Usage

Send a POST request to `/generate` with:
```json
{
  "prompt": "Your video description",
  "duration": 8
}
```

## 🔑 Getting an API Key

1. Go to [Google AI Studio](https://aistudio.google.com)
2. Click "Get API Key"
3. Create a new API key
4. Add it to Render environment variables

## 📄 License

Private project