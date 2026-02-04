const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { summarizeReviews } = require('./services/aiService');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors()); // Enable CORS for Chrome extension
app.use(express.json()); // Parse JSON bodies

// Routes
app.post('/summarize', async (req, res) => {
  try {
    const { placeName, reviews } = req.body;

    if (!reviews || !Array.isArray(reviews) || reviews.length === 0) {
      return res.status(400).json({ 
        error: 'Invalid request. Expected an array of reviews.' 
      });
    }

    console.log(`Received ${reviews.length} review(s) for "${placeName || 'Unknown Place'}"`);

    // Generate AI summary
    console.log('🤖 Generating AI summary...');
    const summary = await summarizeReviews(reviews, placeName);

    res.json({
      summary: summary,
      placeName: placeName || null,
      reviewCount: reviews.length,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error processing reviews:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: error.message 
    });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    message: 'Review Summarizer API is running',
    timestamp: new Date().toISOString()
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📝 Health check: http://localhost:${PORT}/health`);
});
