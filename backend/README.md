# Review Summarizer Backend

Backend API for analyzing and summarizing Google Maps reviews using AI.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

3. Add your AI API keys to `.env` when ready

4. Start the server:
```bash
npm start
```

For development with auto-reload:
```bash
npm run dev
```

## API Endpoints

### POST `/summarize`
Analyzes and summarizes reviews.

**Request:**
```json
{
  "reviews": ["review text 1", "review text 2", ...]
}
```

**Response:**
```json
{
  "summary": "AI-generated summary...",
  "reviewCount": 10,
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

### GET `/health`
Health check endpoint.

## Environment Variables

Create a `.env` file in the `backend` directory with:

```
OPENAI_API_KEY=your_openai_api_key_here
PORT=3000
```

### Getting an OpenAI API Key

1. Go to https://platform.openai.com/
2. Sign up or log in
3. Navigate to API Keys section
4. Create a new API key
5. Copy it to your `.env` file

**Note:** The API key is required for AI summarization. Without it, the extension will show a message prompting you to add the key.

## Features

- ✅ AI-powered review summarization using OpenAI GPT-3.5-turbo
- ✅ Comprehensive analysis including sentiment, strengths, complaints, and recommendations
- ✅ Automatic error handling and fallback messages
