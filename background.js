// Background script for Chrome Extension (Manifest V3)
// Handles review caching and communication between content script and extension

// Store intercepted review data by place ID
const reviewCache = new Map();

// Note: In Manifest V3, we can't intercept network requests directly from background script
// The content script handles network interception and sends data here for caching

// Listen for messages from content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'storeReviews') {
    const { placeId, reviews } = request;
    reviewCache.set(placeId, {
      reviews: reviews,
      timestamp: Date.now()
    });
    console.log(`[Background] Stored ${reviews.length} reviews for place ${placeId}`);
    sendResponse({ success: true });
  } else if (request.action === 'getReviews') {
    const { placeId } = request;
    const cached = reviewCache.get(placeId);
    if (cached && Date.now() - cached.timestamp < 60000) { // 1 minute cache
      console.log(`[Background] Returning ${cached.reviews.length} cached reviews for place ${placeId}`);
      sendResponse({ reviews: cached.reviews });
    } else {
      sendResponse({ reviews: null });
    }
  } else if (request.action === 'clearCache') {
    reviewCache.clear();
    sendResponse({ success: true });
  }
  
  return true; // Keep channel open for async response
});

// Listen for tab updates to clear cache when navigating away
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && tab.url && !tab.url.includes('maps')) {
    reviewCache.clear();
  }
});
