// AI Service for review analysis
const OpenAI = require('openai');

// Initialize OpenAI client (will be null if no API key)
let openai = null;
if (process.env.OPENAI_API_KEY) {
  openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });
}

/**
 * Summarize reviews using AI
 * @param {string[]} reviews - Array of review texts
 * @param {string} placeName - Name of the place being reviewed
 * @returns {Promise<string>} - AI-generated summary
 */
async function summarizeReviews(reviews, placeName = '') {
  if (!openai) {
    return `⚠️ AI summarization requires an OpenAI API key. Please add OPENAI_API_KEY to your .env file.\n\nFound ${reviews.length} review(s) for "${placeName || 'this place'}".`;
  }

  if (!reviews || reviews.length === 0) {
    return 'No reviews found to summarize.';
  }

  try {
    // Combine all reviews into a single text
    const reviewsText = reviews
      .map((review, index) => `Review ${index + 1}: ${review}`)
      .join('\n\n');

    // Create prompt for summarization
    const prompt = `You are analyzing customer reviews for ${placeName ? `"${placeName}"` : 'a business'}. 

Please provide a comprehensive summary of the reviews that includes:
1. Overall sentiment (positive, negative, mixed)
2. Key strengths mentioned by customers
3. Common complaints or issues
4. Specific aspects mentioned (food quality, service, atmosphere, price, etc.)
5. Overall recommendation

Here are the reviews:

${reviewsText}

Please provide a clear, concise summary that would help someone quickly understand what customers are saying about this place.`;

    const completion = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [
        {
          role: 'system',
          content: 'You are a helpful assistant that summarizes customer reviews in a clear, concise, and informative way.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      max_tokens: 500,
      temperature: 0.7,
    });

    const summary = completion.choices[0]?.message?.content || 'Unable to generate summary.';
    return summary;
  } catch (error) {
    console.error('Error calling OpenAI API:', error);
    
    // Return a helpful error message
    if (error.message.includes('API key')) {
      return `⚠️ Invalid OpenAI API key. Please check your OPENAI_API_KEY in .env file.`;
    }
    
    return `⚠️ Error generating AI summary: ${error.message}. Please try again later.`;
  }
}

/**
 * Analyze sentiment of reviews
 * @param {string[]} reviews - Array of review texts
 * @returns {Promise<Object>} - Sentiment analysis results
 */
async function analyzeSentiment(reviews) {
  // TODO: Implement sentiment analysis
  throw new Error('Sentiment analysis not yet implemented');
}

/**
 * Extract key themes from reviews
 * @param {string[]} reviews - Array of review texts
 * @returns {Promise<string[]>} - Array of key themes
 */
async function extractThemes(reviews) {
  // TODO: Implement theme extraction
  throw new Error('Theme extraction not yet implemented');
}

module.exports = {
  summarizeReviews,
  analyzeSentiment,
  extractThemes
};
