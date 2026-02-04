// Prevent duplicate panel creation
const PANEL_ID = 'ai-insight-panel';

// Configuration: Set to true to extract ALL reviews, false for top reviews only (faster)
const EXTRACT_ALL_REVIEWS = true; // Change to false for faster extraction (top 20-40 reviews)
// Temporarily disable backend calls (review extraction only)
const BACKEND_DISABLED = true;

// Store intercepted review data
const interceptedReviews = {
  data: [],
  placeId: null,
  lastUpdate: null
};

// Track if we're currently processing to prevent flickering
let isProcessing = false;
let currentPlaceId = null;

// Track if API has been called for current place (prevent multiple calls)
let apiCalledForPlace = null;
let apiCallInProgress = false;

// Intercept network requests to capture Google Maps API calls
(function interceptNetworkRequests() {
  // Intercept fetch requests - MORE AGGRESSIVE
  const originalFetch = window.fetch;
  window.fetch = async function(...args) {
    const response = await originalFetch.apply(this, args);
    
    // Check if this is ANY Google Maps related request
    const url = args[0];
    const urlString = typeof url === 'string' ? url : (url?.url || '');
    
    if (urlString && (
      urlString.includes('maps') ||
      urlString.includes('google') ||
      urlString.includes('reviews') ||
      urlString.includes('place') ||
      urlString.includes('data=') ||
      urlString.includes('review')
    )) {
      try {
        // Clone response to read it without consuming
        const clonedResponse = response.clone();
        const data = await clonedResponse.json().catch(() => null);
        
        if (data) {
          // Look for review data in the response
          const reviewData = extractReviewsFromAPIResponse(data);
          if (reviewData && reviewData.length > 0) {
            // Merge with existing reviews (avoid duplicates)
            const existingHashes = new Set(interceptedReviews.data.map(r => r.substring(0, 100)));
            const newReviews = reviewData.filter(r => !existingHashes.has(r.substring(0, 100)));
            
            if (newReviews.length > 0) {
              interceptedReviews.data.push(...newReviews);
              interceptedReviews.lastUpdate = Date.now();
              console.log(`📡 Intercepted ${newReviews.length} new reviews from API (Total: ${interceptedReviews.data.length})`);
            }
          }
        }
      } catch (e) {
        // Ignore errors
      }
    }
    
    return response;
  };
  
  // Intercept XMLHttpRequest
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;
  
  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    this._url = url;
    return originalXHROpen.apply(this, [method, url, ...args]);
  };
  
  XMLHttpRequest.prototype.send = function(...args) {
    if (this._url && (
      this._url.includes('maps.googleapis.com') ||
      this._url.includes('reviews') ||
      this._url.includes('place')
    )) {
      this.addEventListener('load', function() {
        try {
          const data = JSON.parse(this.responseText);
          const reviewData = extractReviewsFromAPIResponse(data);
          if (reviewData && reviewData.length > 0) {
            interceptedReviews.data = reviewData;
            interceptedReviews.lastUpdate = Date.now();
            console.log(`📡 Intercepted ${reviewData.length} reviews from XHR`);
          }
        } catch (e) {
          // Ignore errors
        }
      });
    }
    return originalXHRSend.apply(this, args);
  };
  
  // Helper to extract reviews from API response (nested object search)
  function extractReviewsFromAPIResponse(obj, depth = 0) {
    if (depth > 10) return []; // Prevent infinite recursion
    
    const reviews = [];
    
    if (Array.isArray(obj)) {
      for (const item of obj) {
        reviews.push(...extractReviewsFromAPIResponse(item, depth + 1));
      }
    } else if (obj && typeof obj === 'object') {
      // Check if this object looks like a review (Google Maps structure)
      const reviewText = obj.text || 
                        obj.comment || 
                        obj.reviewText || 
                        obj.description ||
                        obj.snippet ||
                        obj[0]?.text || // Sometimes nested in arrays
                        obj[1]?.text;
      
      if (reviewText && typeof reviewText === 'string' && reviewText.length > 20) {
        reviews.push(reviewText);
      }
      
      // Check for common Google Maps review data structures
      if (obj[6]) { // Google Maps often uses index 6 for review text
        const text = obj[6];
        if (typeof text === 'string' && text.length > 20) {
          reviews.push(text);
        }
      }
      
      // Look for review arrays
      if (obj.reviews && Array.isArray(obj.reviews)) {
        for (const review of obj.reviews) {
          const text = review.text || review.comment || review[6];
          if (text && typeof text === 'string' && text.length > 20) {
            reviews.push(text);
          }
        }
      }
      
      // Recursively search nested objects
      for (const key in obj) {
        if (obj.hasOwnProperty(key) && key !== 'reviews') { // Avoid double-processing
          reviews.push(...extractReviewsFromAPIResponse(obj[key], depth + 1));
        }
      }
    }
    
    return reviews;
  }
})();

// Check if panel already exists
function panelExists() {
  return document.getElementById(PANEL_ID) !== null;
}

// Get the panel element
function getPanel() {
  return document.getElementById(PANEL_ID);
}

// Extract place name from Google Maps
function getPlaceName() {
  // Google Maps shows place info in a sidebar panel when a place is selected
  // Try multiple strategies to find the place name
  
  // Helper function to validate place name
  function isValidPlaceName(text) {
    if (!text || text.length === 0 || text.length >= 200) return false;
    const lowerText = text.toLowerCase();
    const excluded = ['Directions', 'Search', 'Menu', 'Sign in', 'Google Maps', 'Explore', 'Saved', 'Sponsored'];
    // Check if text is exactly an excluded term or contains it
    if (excluded.some(ex => lowerText === ex.toLowerCase() || lowerText.includes(ex.toLowerCase()))) {
      return false;
    }
    return true;
  }
  
  // Strategy 1: Look for the sidebar panel that appears when a place is selected
  // This panel typically has a specific structure with the place name as an h1
  const sidebarPanel = document.querySelector('[role="main"]') || 
                       document.querySelector('[data-value="Directions"]')?.closest('div');
  
  if (sidebarPanel) {
    // Look for h1 in the sidebar
    const h1 = sidebarPanel.querySelector('h1');
    if (h1) {
      const text = h1.textContent?.trim();
      if (isValidPlaceName(text)) {
        return text;
      }
    }
  }

  // Strategy 2: Look for all visible h1 elements and find the one that's likely the place name
  const h1Elements = Array.from(document.querySelectorAll('h1'));
  for (const h1 of h1Elements) {
    const text = h1.textContent?.trim();
    const rect = h1.getBoundingClientRect();
    const isVisible = rect.width > 0 && rect.height > 0 && rect.top > 0;
    
    if (isVisible && isValidPlaceName(text)) {
      // Check if there's a Directions button nearby (strong indicator of place detail view)
      const parent = h1.closest('div');
      if (parent) {
        const hasDirections = parent.querySelector('button[data-value="Directions"]') ||
                             parent.querySelector('button[aria-label*="Directions"]') ||
                             parent.textContent.includes('Directions');
        if (hasDirections) {
          return text;
        }
      }
    }
  }

  // Strategy 3: Look for button with "Directions" and find the h1 in the same container
  const directionsButton = document.querySelector('button[data-value="Directions"]') ||
                         document.querySelector('button[aria-label*="Directions"]');
  if (directionsButton) {
    let container = directionsButton.closest('div[role="region"]') || 
                    directionsButton.closest('[role="main"]') ||
                    directionsButton.parentElement;
    
    // Walk up the DOM tree to find a container with an h1
    for (let i = 0; i < 5 && container; i++) {
      const h1 = container.querySelector('h1');
      if (h1) {
        const text = h1.textContent?.trim();
        if (isValidPlaceName(text)) {
          return text;
        }
      }
      container = container.parentElement;
    }
  }

  // Strategy 4: For sponsored places, look for text in the main content area
  // Sponsored places might have the name in different locations
  const mainContent = document.querySelector('[role="main"]');
  if (mainContent) {
    // Look for all text nodes and headings that might contain the place name
    const headings = mainContent.querySelectorAll('h1, h2, h3, [class*="title"], [class*="name"]');
    for (const heading of headings) {
      const text = heading.textContent?.trim();
      if (isValidPlaceName(text)) {
        // Check if it's in a visible location and not just a label
        const rect = heading.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return text;
        }
      }
    }
    
    // Look for large text that might be the place name
    const allElements = mainContent.querySelectorAll('div, span, p');
    for (const el of allElements) {
      const text = el.textContent?.trim();
      const rect = el.getBoundingClientRect();
      const isVisible = rect.width > 0 && rect.height > 0 && rect.top > 0;
      const isLarge = parseInt(window.getComputedStyle(el).fontSize) >= 16;
      
      if (isVisible && isLarge && isValidPlaceName(text) && text.length > 3 && text.length < 100) {
        // Check if it's near rating/review indicators
        const nearby = el.closest('div');
        if (nearby && (nearby.textContent.includes('⭐') || nearby.textContent.includes('star') || nearby.textContent.includes('review'))) {
          return text;

          
        }


      }
    }
  }

  // Strategy 5: Look in the URL for place name (fallback)
  const urlMatch = window.location.pathname.match(/place\/([^/@]+)/);
  if (urlMatch && urlMatch[1]) {
    let placeFromUrl = decodeURIComponent(urlMatch[1]);
    // Clean up URL-encoded characters
    placeFromUrl = placeFromUrl.replace(/\+/g, ' ').replace(/%20/g, ' ');
    // Remove common URL patterns
    placeFromUrl = placeFromUrl.split('|')[0].split('/')[0];
    if (isValidPlaceName(placeFromUrl) && placeFromUrl.length > 2) {
      return placeFromUrl;
    }
  }

  return null;
}

// Extract Place ID from Google Maps URL
function getPlaceId() {
  // Try to extract from URL patterns:
  // https://www.google.com/maps/place/.../@lat,lng,zoom/data=!3m1!4b1!4m6!3m5!1sPLACE_ID!8m2!3d...
  // https://www.google.com/maps/place/.../PLACE_ID/
  const url = window.location.href;
  
  // Pattern 1: data=!...!1sPLACE_ID!...
  const dataMatch = url.match(/data=![^!]*!1s([^!]+)/);
  if (dataMatch && dataMatch[1]) {
    return dataMatch[1];
  }
  
  // Pattern 2: /place/.../PLACE_ID/
  const placeMatch = url.match(/\/place\/[^/]+\/([A-Za-z0-9_-]+)\//);
  if (placeMatch && placeMatch[1] && placeMatch[1].length > 10) {
    return placeMatch[1];
  }
  
  // Pattern 3: Look for Place ID in page data
  try {
    const scripts = document.querySelectorAll('script');
    for (const script of scripts) {
      const content = script.textContent || '';
      const placeIdMatch = content.match(/ChIJ[\w-]{27}/); // Google Place IDs start with ChIJ
      if (placeIdMatch) {
        return placeIdMatch[0];
      }
    }
  } catch (e) {}
  
  // Fallback: Use URL as identifier
  return url.split('/').pop() || 'unknown';
}

// Check background script for cached reviews
async function getCachedReviews(placeId) {
  try {
    const response = await chrome.runtime.sendMessage({
      action: 'getReviews',
      placeId: placeId
    });
    return response?.reviews || null;
  } catch (e) {
    console.log('⚠️ Could not access background script:', e);
    return null;
  }
}

// Store reviews in background script cache
async function cacheReviews(placeId, reviews) {
  try {
    await chrome.runtime.sendMessage({
      action: 'storeReviews',
      placeId: placeId,
      reviews: reviews
    });
    console.log(`💾 Cached ${reviews.length} reviews for place ${placeId}`);
  } catch (e) {
    console.log('⚠️ Could not cache reviews:', e);
  }
}

// Show loading spinner with "Extracting reviews..." message
function showExtractionLoading(placeName = null, ratingInfo = '') {
  const panel = getPanel();
  if (!panel) return;
  
  const contentDiv = panel.querySelector('div');
  const safePlaceName = placeName ? placeName.replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
  
  // CSS for spinner animation
  const spinnerStyle = `
    display: inline-block;
    width: 16px;
    height: 16px;
    border: 2px solid #f3f3f3;
    border-top: 2px solid #4285f4;
    border-radius: 50%;
    animation: spin 1s linear infinite;
    margin-right: 8px;
    vertical-align: middle;
  `;
  
  const keyframesStyle = `
    <style>
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
    </style>
  `;
  
  if (placeName) {
    contentDiv.innerHTML = keyframesStyle + `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
      ${ratingInfo ? `<p style="margin: 0 0 12px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : '<p style="margin: 0 0 12px 0;"></p>'}
      <div style="display: flex; align-items: center; margin: 0;">
        <span style="${spinnerStyle}"></span>
        <p style="margin: 0; color: #666; font-size: 14px;">Extracting reviews…</p>
      </div>
    `;
  } else {
    contentDiv.innerHTML = keyframesStyle + `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <div style="display: flex; align-items: center; margin: 0;">
        <span style="${spinnerStyle}"></span>
        <p style="margin: 0; color: #666; font-size: 14px;">Extracting reviews…</p>
      </div>
    `;
  }
}

// Show success message "All reviews extracted."
function showExtractionSuccess(placeName = null, ratingInfo = '', reviewCount = 0) {
  const panel = getPanel();
  if (!panel) return;
  
  const contentDiv = panel.querySelector('div');
  const safePlaceName = placeName ? placeName.replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
  
  if (placeName) {
    contentDiv.innerHTML = `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
      ${ratingInfo ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : '<p style="margin: 0 0 8px 0;"></p>'}
      <p style="margin: 0; color: #34a853; font-size: 14px;">✓ All reviews extracted. (${reviewCount} reviews)</p>
    `;
  } else {
    contentDiv.innerHTML = `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0; color: #34a853; font-size: 14px;">✓ All reviews extracted. (${reviewCount} reviews)</p>
    `;
  }
  
  // Show success message for 1.5 seconds before proceeding to analysis
  setTimeout(() => {
    // This will be updated by the next step (analyzing)
  }, 1500);
}

// Parse review count text like "1,234", "1.2K", "5M"
function parseReviewCountText(countText) {
  if (!countText) return null;
  const text = String(countText).replace(/,/g, '').trim();
  const match = text.match(/^(\d+\.?\d*)([KMB])?$/i);
  if (!match) return null;
  const value = parseFloat(match[1]);
  const unit = (match[2] || '').toUpperCase();
  if (unit === 'K') return Math.round(value * 1000);
  if (unit === 'M') return Math.round(value * 1000000);
  if (unit === 'B') return Math.round(value * 1000000000);
  return Math.round(value);
}

// Clean review text by stripping UI/metadata noise
function cleanReviewText(rawText) {
  if (!rawText) return '';

  let text = rawText.replace(/\s+/g, ' ').trim();

  // Remove common metadata blocks
  text = text.replace(/Local Guide\s*·\s*\d[\d,]*\s*reviews?\s*·\s*\d[\d,]*\s*photos?/i, '').trim();
  text = text.replace(/\b\d[\d,]*\s*reviews?\b/i, '').trim();

  // Remove time/rating prefixes (e.g., "5 months ago", "5*", "★★★★★")
  const timeMatch = text.match(/\b(?:\d+\s*(?:day|week|month|year)s?\s+ago|a\s+(?:day|week|month|year)\s+ago)\b/i);
  if (timeMatch) {
    const idx = text.toLowerCase().indexOf(timeMatch[0].toLowerCase());
    if (idx >= 0) {
      text = text.slice(idx + timeMatch[0].length).trim();
    }
  }
  text = text.replace(/^[^A-Za-z]+/g, '').trim();
  text = text.replace(/^(?:\d(?:\.\d)?\s*stars?|\d\*|[★⭐]+)\s*/i, '').trim();

  // Remove trailing "More", "Like", "Share", video timestamps
  text = text.replace(/\s*(?:…\s*)?More$/i, '').trim();
  text = text.replace(/\bLike\b.*$/i, '').trim();
  text = text.replace(/\bShare\b.*$/i, '').trim();
  text = text.replace(/\b\d+:\d+\b.*$/i, '').trim();

  return text;
}

// Fallback: Looser extraction when strict selectors find 0 reviews
function extractLooseReviewsFromDOM(seenReviews = new Set()) {
  const looseReviews = [];

  // Try to scope to review panel if possible
  const reviewScope =
    document.querySelector('[role="list"]') ||
    document.querySelector('[aria-label*="Reviews"]') ||
    document.querySelector('div[jsaction*="review"]')?.closest('div') ||
    document.querySelector('[role="main"]') ||
    document.body;

  const elements = reviewScope.querySelectorAll('span, div, p');
  for (const el of elements) {
    const text = cleanReviewText(el.textContent || '');
    if (!text || text.length < 10 || text.length > 2000) continue;

    const lowerText = text.toLowerCase();
    // Exclude common UI/metadata noise
    if (/^(show more|show less|write a review|sort|filter|share|save|directions|call|website|menu|load more)/i.test(lowerText)) {
      continue;
    }
    if (/automatically processed|detect inappropriate|comply with google|legal obligations|google policies|terms of service|community guidelines|report a problem|flag as inappropriate/i.test(lowerText)) {
      continue;
    }
    if (/^\d+\.?\d*\s*\([\d,]+\)/.test(text)) continue; // "4.2(1,502)"
    if (/^\$\d+[–-]\$?\d+/.test(text)) continue; // "$10–20"
    if (/^(\d+\.?\d*\s*stars?|⭐)/i.test(text)) continue;

    const alphaChars = text.match(/[a-zA-Z]/g) || [];
    if (alphaChars.length < Math.max(3, text.length * 0.1)) continue;

    const hash = text.substring(0, 200);
    if (!seenReviews.has(hash)) {
      seenReviews.add(hash);
      looseReviews.push(text);
    }
  }

  return looseReviews;
}

// Extract place rating and review count from Google Maps
function getPlaceRatingAndReviews() {
  const result = { rating: null, reviewCount: null };
  
  // Strategy 1: Look for rating in aria-label attributes (common in Google Maps)
  const ratingElements = document.querySelectorAll('[aria-label*="star"], [aria-label*="rating"]');
  for (const el of ratingElements) {
    const ariaLabel = el.getAttribute('aria-label') || '';
    // Try to extract rating from aria-label like "4.5 stars" or "Rated 4.5 out of 5"
    const ratingMatch = ariaLabel.match(/(\d+\.?\d*)\s*(?:out of|stars?|rating)/i);
    if (ratingMatch) {
      const rating = parseFloat(ratingMatch[1]);
      if (rating >= 0 && rating <= 5) {
        result.rating = rating;
        break;
      }
    }
  }
  
  // Strategy 2: Look for text patterns that indicate rating and reviews
  // Google Maps often shows "4.5 · 1,234 reviews" or similar patterns
  const sidebarPanel = document.querySelector('[role="main"]') || 
                       document.querySelector('[data-value="Directions"]')?.closest('div');
  
  if (sidebarPanel) {
    const text = sidebarPanel.textContent || '';
    
    // Look for rating pattern (X.X or X stars)
    if (!result.rating) {
      const ratingPatterns = [
        /(\d+\.?\d*)\s*stars?/i,
        /rated\s*(\d+\.?\d*)/i,
        /(\d+\.?\d*)\s*out of/i,
        /(\d+\.?\d*)\s*·/  // Common pattern: "4.5 · reviews"
      ];
      
      for (const pattern of ratingPatterns) {
        const match = text.match(pattern);
        if (match) {
          const rating = parseFloat(match[1]);
          if (rating >= 0 && rating <= 5) {
            result.rating = rating;
            break;
          }
        }
      }
    }
    
    // Look for review count pattern
    const reviewPatterns = [
      /(\d{1,3}(?:,\d{3})*)\s*reviews?/i,
      /(\d+\.?\d*[KMB]?)\s*reviews?/i,  // Handles "1.2K reviews", "5M reviews"
      /reviews?\s*\((\d{1,3}(?:,\d{3})*)\)/i
    ];
    
    for (const pattern of reviewPatterns) {
      const match = text.match(pattern);
      if (match) {
        result.reviewCount = match[1];
        break;
      }
    }
  }
  
  // Strategy 3: Look for button or element with "reviews" text
  const reviewElements = Array.from(document.querySelectorAll('button, span, div')).filter(el => {
    const text = el.textContent?.toLowerCase() || '';
    return text.includes('review') && /\d/.test(text);
  });
  
  for (const el of reviewElements) {
    const text = el.textContent || '';
    
    // Extract review count if not found
    if (!result.reviewCount) {
      const reviewMatch = text.match(/(\d{1,3}(?:,\d{3})*)\s*reviews?/i);
      if (reviewMatch) {
        result.reviewCount = reviewMatch[1];
      }
    }
    
    // Extract rating if not found
    if (!result.rating) {
      const ratingMatch = text.match(/(\d+\.?\d*)\s*stars?/i);
      if (ratingMatch) {
        const rating = parseFloat(ratingMatch[1]);
        if (rating >= 0 && rating <= 5) {
          result.rating = rating;
        }
      }
    }
  }
  
  // Strategy 4: Look for elements near the place name (h1)
  const placeNameElement = document.querySelector('h1');
  if (placeNameElement) {
    let container = placeNameElement.parentElement;
    for (let i = 0; i < 3 && container; i++) {
      const containerText = container.textContent || '';
      
      // Look for rating
      if (!result.rating) {
        const ratingMatch = containerText.match(/(\d+\.?\d*)\s*(?:stars?|·)/);
        if (ratingMatch) {
          const rating = parseFloat(ratingMatch[1]);
          if (rating >= 0 && rating <= 5) {
            result.rating = rating;
          }
        }
      }
      
      // Look for review count
      if (!result.reviewCount) {
        const reviewMatch = containerText.match(/(\d{1,3}(?:,\d{3})*)\s*reviews?/i);
        if (reviewMatch) {
          result.reviewCount = reviewMatch[1];
        }
      }
      
      if (result.rating && result.reviewCount) break;
      container = container.parentElement;
    }
  }
  
  // Strategy 5: For sponsored places, search more broadly in the main content area
  const mainContent = document.querySelector('[role="main"]');
  if (mainContent) {
    const allText = mainContent.textContent || '';
    
    // Look for rating patterns in the entire main content
    if (!result.rating) {
      const ratingPatterns = [
        /(\d+\.?\d*)\s*(?:stars?|⭐|out of 5)/i,
        /rated\s*(\d+\.?\d*)/i,
        /(\d+\.?\d*)\s*·/,
        /(\d+\.?\d*)\s*\/\s*5/i
      ];
      
      for (const pattern of ratingPatterns) {
        const match = allText.match(pattern);
        if (match) {
          const rating = parseFloat(match[1]);
          if (rating >= 0 && rating <= 5) {
            result.rating = rating;
            break;
          }
        }
      }
    }
    
    // Look for review count patterns
    if (!result.reviewCount) {
      const reviewPatterns = [
        /(\d{1,3}(?:,\d{3})*)\s*reviews?/i,
        /(\d+\.?\d*[KMB]?)\s*reviews?/i,
        /reviews?\s*\((\d{1,3}(?:,\d{3})*)\)/i,
        /(\d{1,3}(?:,\d{3})*)\s*ratings?/i
      ];
      
      for (const pattern of reviewPatterns) {
        const match = allText.match(pattern);
        if (match) {
          result.reviewCount = match[1];
          break;
        }
      }
    }
    
    // Strategy 6: Look for visible elements with star icons or rating indicators
    if (!result.rating || !result.reviewCount) {
      const visibleElements = Array.from(mainContent.querySelectorAll('*')).filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.top >= 0;
      });
      
      for (const el of visibleElements) {
        const text = el.textContent || '';
        const hasStar = el.querySelector('[aria-label*="star"]') || 
                       el.querySelector('[role="img"][aria-label*="star"]') ||
                       text.includes('⭐') || text.includes('star');
        
        if (hasStar && !result.rating) {
          const ratingMatch = text.match(/(\d+\.?\d*)\s*(?:stars?|⭐|out of)/i);
          if (ratingMatch) {
            const rating = parseFloat(ratingMatch[1]);
            if (rating >= 0 && rating <= 5) {
              result.rating = rating;
            }
          }
        }
        
        if (text.includes('review') && !result.reviewCount) {
          const reviewMatch = text.match(/(\d{1,3}(?:,\d{3})*)\s*reviews?/i);
          if (reviewMatch) {
            result.reviewCount = reviewMatch[1];
          }
        }
        
        if (result.rating && result.reviewCount) break;
      }
    }
  }
  
  return result;
}

// Load ALL reviews by programmatically triggering lazy loading
async function loadAllReviews() {
  console.log('🔄 Loading ALL reviews (this may take a moment)...');
  const { reviewCount } = getPlaceRatingAndReviews();
  const expectedCount = parseReviewCountText(reviewCount);
  
  // Step 1: Click Reviews tab if not already on it
  const reviewsTab = Array.from(document.querySelectorAll('button, div[role="tab"], span')).find(el => {
    const text = el.textContent?.toLowerCase() || '';
    return text.trim() === 'reviews' || (text.includes('reviews') && text.length < 20);
  });
  
  if (reviewsTab) {
    reviewsTab.click();
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  
  // Step 2: Expand all "Show more" text buttons first
  const showMoreTextButtons = Array.from(document.querySelectorAll('button, span, div')).filter(el => {
    const text = el.textContent?.toLowerCase() || '';
    return text.includes('show more') && !text.includes('review') && text.length < 50;
  });
  
  for (const btn of showMoreTextButtons) {
    try {
      if (btn.offsetParent !== null) {
        btn.click();
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    } catch (e) {}
  }
  
  await new Promise(resolve => setTimeout(resolve, 500));
  
  // Step 3: Actively load until all reviews appear (or timeout)
  let lastReviewCount = document.querySelectorAll('[role="listitem"], div[jsaction*="review"], div[data-review-id]').length;
  let stableCount = 0;
  const maxStableIterations = 4;
  const maxDurationMs = 60000; // 60s max
  const startTime = Date.now();
  console.log(`📊 Initial review count: ${lastReviewCount}`);
  if (expectedCount) {
    console.log(`🎯 Expected review count: ${expectedCount}`);
  }

  while (Date.now() - startTime < maxDurationMs) {
    const currentReviewCount = document.querySelectorAll('[role="listitem"], div[jsaction*="review"], div[data-review-id]').length;

    if (currentReviewCount > lastReviewCount) {
      console.log(`📈 Reviews loaded: ${currentReviewCount} (was ${lastReviewCount})`);
      lastReviewCount = currentReviewCount;
      stableCount = 0;
    } else {
      stableCount++;
    }

    // Stop if expected count reached
    if (expectedCount && currentReviewCount >= expectedCount) {
      console.log(`✅ Loaded all expected reviews: ${currentReviewCount}`);
      break;
    }

    // Stop if stable and no expected count
    if (!expectedCount && stableCount >= maxStableIterations) {
      console.log(`✅ No new reviews detected. Total: ${currentReviewCount}`);
      break;
    }

    // Click "Load more reviews" buttons if present
    const loadMoreButtons = Array.from(document.querySelectorAll('button, div[role="button"], span')).filter(el => {
      const text = el.textContent?.toLowerCase() || '';
      const ariaLabel = el.getAttribute('aria-label')?.toLowerCase() || '';
      return (text.includes('load more') ||
              text.includes('more reviews') ||
              ariaLabel.includes('load more') ||
              ariaLabel.includes('more reviews') ||
              text.includes('show more reviews')) &&
             el.offsetParent !== null;
    });
    for (const btn of loadMoreButtons) {
      try {
        btn.click();
        await new Promise(resolve => setTimeout(resolve, 150));
      } catch (e) {}
    }

    // Expand "Show more" text within reviews
    const showMoreTextButtons = Array.from(document.querySelectorAll('button, span, div')).filter(el => {
      const text = el.textContent?.toLowerCase() || '';
      return text.includes('show more') && !text.includes('review') && text.length < 50;
    });
    for (const btn of showMoreTextButtons.slice(0, 20)) {
      try {
        if (btn.offsetParent !== null) {
          btn.click();
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      } catch (e) {}
    }

    // Trigger lazy loading by programmatic scroll
    const reviewContainer = document.querySelector('[role="main"]') ||
                           document.querySelector('[role="list"]') ||
                           document.querySelector('div[jsaction*="review"]')?.closest('div');
    if (reviewContainer) {
      reviewContainer.scrollTop = reviewContainer.scrollHeight;
      reviewContainer.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
    window.scrollTo(0, document.body.scrollHeight);
    window.dispatchEvent(new Event('scroll', { bubbles: true }));

    // Short wait before next loop
    await new Promise(resolve => setTimeout(resolve, 800));
  }

  console.log(`⏱️ Loading complete. Final count: ${lastReviewCount}`);
}

// Extract ALL review text from Google Maps - COMPREHENSIVE VERSION (gets ALL reviews)
async function extractAllReviews() {
  const reviews = [];
  const seenReviews = new Set();
  
  console.log('🚀 Starting COMPREHENSIVE review extraction (ALL reviews)...');
  
  // Get Place ID for caching
  const placeId = getPlaceId();
  console.log(`📍 Place ID: ${placeId}`);
  
  // Get place info for loading indicator
  const placeName = getPlaceName();
  const { rating, reviewCount } = getPlaceRatingAndReviews();
  let ratingInfo = '';
  if (rating !== null) {
    ratingInfo += `${rating} ⭐`;
  }
  if (reviewCount) {
    if (ratingInfo) ratingInfo += ' · ';
    ratingInfo += `${reviewCount} reviews`;
  }
  
  // METHOD 1: Check background script cache
  const cachedReviews = await getCachedReviews(placeId);
  if (cachedReviews && cachedReviews.length > 0) {
    console.log(`✅ Using ${cachedReviews.length} cached reviews from background script`);
    
    // Log reviews to console
    console.log('═══════════════════════════════════════');
    console.log(`📊 REVIEW EXTRACTION COMPLETE (CACHED)`);
    console.log(`   Total Reviews Extracted: ${cachedReviews.length}`);
    console.log('═══════════════════════════════════════');
    console.log('📝 Full Array of Reviews:');
    console.log(cachedReviews);
    console.log('═══════════════════════════════════════');
    
    // Show success message for cached reviews
    showExtractionSuccess(placeName, ratingInfo, cachedReviews.length);
    return cachedReviews;
  }
  
  // Show loading spinner BEFORE extraction starts
  showExtractionLoading(placeName, ratingInfo);
  
  try {
    // METHOD 2: Load ALL reviews first
    await loadAllReviews();
  
    // METHOD 3: Extract all reviews from DOM
    console.log('📝 Extracting all reviews from DOM...');
  
  // Helper to check if text is actual review content
  function isActualReview(text) {
    if (!text || text.length < 20 || text.length > 2000) return false;
    
    const lowerText = text.toLowerCase().trim();
    
    // Exclude UI buttons and actions
    if (/^(show more|show less|write a review|sort|filter|share|save|directions|call|website|menu|load more)/i.test(lowerText)) {
      return false;
    }
    
    // Exclude policy/legal text
    if (/automatically processed|detect inappropriate|comply with google|legal obligations|google policies|terms of service|community guidelines|report a problem|flag as inappropriate/i.test(lowerText)) {
      return false;
    }
    
    // Exclude metadata patterns
    if (/^\d+\.?\d*\s*\([\d,]+\)/.test(text)) return false; // "4.2(1,502)"
    if (/^\$\d+[–-]\$?\d+/.test(text)) return false; // "$10–20"
    if (/^(\d+\.?\d*\s*stars?|⭐)/i.test(text)) return false; // "4.2 stars" or "⭐"
    
    // Must have actual words
    const words = text.split(/\s+/).filter(w => w.length > 1);
    if (words.length < 3) return false;
    
    // Exclude if it's mostly numbers/symbols
    const alphaChars = text.match(/[a-zA-Z]/g) || [];
    if (alphaChars.length < text.length * 0.2) return false;
    
    return true;
  }
  
  // Extract from all possible review containers
  const selectors = [
    '[role="listitem"]',
    'div[jsaction*="review"]',
    'div[data-review-id]',
    'div[class*="review"]',
    'div[jslog*="review"]',
    '[data-review-id]',
    '[jsaction*="review"]'
  ];
  
  const allReviewItems = new Set();
  selectors.forEach(selector => {
    try {
      document.querySelectorAll(selector).forEach(el => allReviewItems.add(el));
    } catch (e) {}
  });
  
  console.log(`📊 Found ${allReviewItems.size} potential review items`);
  
  // Extract review text from each item
  for (const item of allReviewItems) {
    const textElements = item.querySelectorAll('span, div, p');
    for (const el of textElements) {
      const text = cleanReviewText(el.textContent?.trim() || '');
      if (isActualReview(text)) {
        const textHash = text.substring(0, 200);
        if (!seenReviews.has(textHash)) {
          seenReviews.add(textHash);
          reviews.push(text);
        }
        break; // Found review for this item, move to next
      }
    }
  }
  
  // Remove duplicates (more thorough)
  let uniqueReviews = [];
  const seenHashes = new Set();
  for (const review of reviews) {
    const hash = review.substring(0, 200);
    if (!seenHashes.has(hash)) {
      seenHashes.add(hash);
      uniqueReviews.push(review);
    }
  }

  // Fallback: If still zero, try a looser extraction
  if (uniqueReviews.length === 0) {
    console.warn('⚠️ Strict extraction returned 0 reviews, trying loose extraction...');
    uniqueReviews = extractLooseReviewsFromDOM(seenReviews);
  }
  
  console.log(`✅ Extracted ${uniqueReviews.length} unique reviews`);
  
  // Log reviews to console
  console.log('═══════════════════════════════════════');
  console.log(`📊 REVIEW EXTRACTION COMPLETE`);
  console.log(`   Total Reviews Extracted: ${uniqueReviews.length}`);
  console.log('═══════════════════════════════════════');
  console.log('📝 Full Array of Reviews:');
  console.log(uniqueReviews);
  console.log('═══════════════════════════════════════');
  
  // Show success message AFTER extraction completes
  showExtractionSuccess(placeName, ratingInfo, uniqueReviews.length);
  
  // Cache for future use
  await cacheReviews(placeId, uniqueReviews);
  
  return uniqueReviews;
  } catch (error) {
    console.error('❌ Error during review extraction:', error);
    // Show error in UI
    const panel = getPanel();
    if (panel) {
      const contentDiv = panel.querySelector('div');
      const safePlaceName = placeName ? placeName.replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        ${placeName ? `<p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>` : ''}
        <p style="margin: 0; color: #ea4335; font-size: 14px;">⚠️ Error extracting reviews. Please try again.</p>
      `;
    }
    throw error; // Re-throw to let caller handle
  }
}

// Extract ALL review text from Google Maps (not just visible) - OPTIMIZED VERSION
async function extractReviews() {
  const reviews = [];
  const seenReviews = new Set();
  
  console.log('🚀 Starting review extraction...');
  
  // Get Place ID for caching
  const placeId = getPlaceId();
  console.log(`📍 Place ID: ${placeId}`);
  
  // Get place info for loading indicator
  const placeName = getPlaceName();
  const { rating, reviewCount } = getPlaceRatingAndReviews();
  let ratingInfo = '';
  if (rating !== null) {
    ratingInfo += `${rating} ⭐`;
  }
  if (reviewCount) {
    if (ratingInfo) ratingInfo += ' · ';
    ratingInfo += `${reviewCount} reviews`;
  }
  
  // METHOD 1: Check background script cache (fastest, no extraction needed)
  const cachedReviews = await getCachedReviews(placeId);
  if (cachedReviews && cachedReviews.length > 0) {
    console.log(`✅ Using ${cachedReviews.length} cached reviews from background script`);
    
    // Log reviews to console
    console.log('═══════════════════════════════════════');
    console.log(`📊 REVIEW EXTRACTION COMPLETE (CACHED)`);
    console.log(`   Total Reviews Extracted: ${cachedReviews.length}`);
    console.log('═══════════════════════════════════════');
    console.log('📝 Full Array of Reviews:');
    console.log(cachedReviews);
    console.log('═══════════════════════════════════════');
    
    // Show success message for cached reviews
    showExtractionSuccess(placeName, ratingInfo, cachedReviews.length);
    return cachedReviews;
  }
  
  // Show loading spinner BEFORE extraction starts
  showExtractionLoading(placeName, ratingInfo);
  
  try {
  
  // METHOD 2: Check if we have intercepted reviews from API (fast, from network interception)
  if (interceptedReviews.data.length > 0 && 
      interceptedReviews.lastUpdate && 
      Date.now() - interceptedReviews.lastUpdate < 30000) { // Use if less than 30 seconds old
    console.log(`📡 Using ${interceptedReviews.data.length} reviews from intercepted API calls`);
    
    // Filter and deduplicate intercepted reviews
    for (const review of interceptedReviews.data) {
      if (review && typeof review === 'string' && review.length > 20 && review.length < 2000) {
        const hash = review.substring(0, 200);
        if (!seenReviews.has(hash)) {
          seenReviews.add(hash);
          reviews.push(review);
        }
      }
    }
    
    if (reviews.length > 0) {
      console.log(`✅ Using ${reviews.length} unique reviews from API`);
      
      // Log reviews to console
      console.log('═══════════════════════════════════════');
      console.log(`📊 REVIEW EXTRACTION COMPLETE`);
      console.log(`   Total Reviews Extracted: ${reviews.length}`);
      console.log('═══════════════════════════════════════');
      console.log('📝 Full Array of Reviews:');
      console.log(reviews);
      console.log('═══════════════════════════════════════');
      
      // Show success message
      showExtractionSuccess(placeName, ratingInfo, reviews.length);
      // Cache for future use
      await cacheReviews(placeId, reviews);
      return reviews;
    }
  }
  
  console.log('📝 No API data found, trying to access Google Maps internal data...');
  
  // Method 1: Try to access Google Maps internal JavaScript objects
  try {
    // Google Maps stores data in window objects - try to find it
    const possibleDataSources = [
      window.google?.maps,
      window.__google_maps_data__,
      window._googleMapsData,
      document.querySelector('script[data-*]')?.dataset
    ];
    
    for (const source of possibleDataSources) {
      if (source) {
        const internalReviews = extractReviewsFromAPIResponse(source);
        if (internalReviews && internalReviews.length > 0) {
          console.log(`🔍 Found ${internalReviews.length} reviews in internal data`);
          for (const review of internalReviews) {
            if (review && typeof review === 'string' && review.length > 20 && review.length < 2000) {
              const hash = review.substring(0, 200);
              if (!seenReviews.has(hash)) {
                seenReviews.add(hash);
                reviews.push(review);
              }
            }
          }
          if (reviews.length > 0) {
            console.log(`✅ Using ${reviews.length} reviews from internal data`);
            
            // Log reviews to console
            console.log('═══════════════════════════════════════');
            console.log(`📊 REVIEW EXTRACTION COMPLETE`);
            console.log(`   Total Reviews Extracted: ${reviews.length}`);
            console.log('═══════════════════════════════════════');
            console.log('📝 Full Array of Reviews:');
            console.log(reviews);
            console.log('═══════════════════════════════════════');
            
            // Show success message
            showExtractionSuccess(placeName, ratingInfo, reviews.length);
            return reviews;
          }
        }
      }
    }
  } catch (e) {
    console.log('⚠️ Could not access internal data:', e);
  }
  
  // Method 2: Trigger API calls by clicking Reviews tab and wait longer
  console.log('📡 Triggering API calls by clicking Reviews tab...');
  const reviewsTabForAPI = Array.from(document.querySelectorAll('button, div[role="tab"], span')).find(el => {
    const text = el.textContent?.toLowerCase() || '';
    return text.trim() === 'reviews' || (text.includes('reviews') && text.length < 20);
  });
  
  if (reviewsTabForAPI) {
    reviewsTabForAPI.click();
    // Wait longer for API calls to complete (5 seconds)
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // Check again for intercepted data
    if (interceptedReviews.data.length > 0) {
      console.log(`📡 Found ${interceptedReviews.data.length} reviews after triggering API calls`);
      for (const review of interceptedReviews.data) {
        if (review && typeof review === 'string' && review.length > 20 && review.length < 2000) {
          const hash = review.substring(0, 200);
          if (!seenReviews.has(hash)) {
            seenReviews.add(hash);
            reviews.push(review);
          }
        }
      }
      if (reviews.length > 0) {
        console.log(`✅ Using ${reviews.length} unique reviews from API`);
        
        // Log reviews to console
        console.log('═══════════════════════════════════════');
        console.log(`📊 REVIEW EXTRACTION COMPLETE`);
        console.log(`   Total Reviews Extracted: ${reviews.length}`);
        console.log('═══════════════════════════════════════');
        console.log('📝 Full Array of Reviews:');
        console.log(reviews);
        console.log('═══════════════════════════════════════');
        
        // Show success message
        showExtractionSuccess(placeName, ratingInfo, reviews.length);
        return reviews;
      }
    }
  }
  
  console.log('⚠️ API methods failed, falling back to DOM extraction (slower)...');
  
  // Helper to check if text is actual review content (user-written)
  function isActualReview(text) {
    if (!text || text.length < 20 || text.length > 2000) return false; // Reduced from 30 to 20
    
    const lowerText = text.toLowerCase().trim();
    
    // Exclude UI buttons and actions
    if (/^(show more|show less|write a review|sort|filter|share|save|directions|call|website|menu)/i.test(lowerText)) {
      return false;
    }
    
    // Exclude policy/legal text
    if (/automatically processed|detect inappropriate|comply with google|legal obligations|google policies|terms of service|community guidelines|report a problem|flag as inappropriate/i.test(lowerText)) {
      return false;
    }
    
    // Exclude metadata patterns
    if (/^\d+\.?\d*\s*\([\d,]+\)/.test(text)) return false; // "4.2(1,502)"
    if (/^\$\d+[–-]\$?\d+/.test(text)) return false; // "$10–20"
    if (/^(\d+\.?\d*\s*stars?|⭐)/i.test(text)) return false; // "4.2 stars" or "⭐"
    
    // Must have actual words (not just numbers/symbols)
    const words = text.split(/\s+/).filter(w => w.length > 1);
    if (words.length < 3) return false; // Reduced from 5 to 3
    
    // Exclude if it's mostly numbers, symbols, or single characters
    const alphaChars = text.match(/[a-zA-Z]/g) || [];
    if (alphaChars.length < text.length * 0.2) return false; // At least 20% letters (reduced from 30%)
    
    return true;
  }
  
  // Helper to extract reviews from current DOM state - AGGRESSIVE VERSION
  function extractReviewsFromDOM() {
    const newReviews = [];
    
    // Strategy 1: Try structured selectors
    const selectors = [
      '[role="listitem"]',
      'div[jsaction*="review"]',
      'div[data-review-id]',
      'div[class*="review"]',
      'div[jslog*="review"]',
      'div[aria-label*="review"]',
      'div[aria-label*="Review"]',
      '[data-review-id]',
      '[jsaction*="review"]'
    ];
    
    const allReviewItems = new Set();
    selectors.forEach(selector => {
      try {
        document.querySelectorAll(selector).forEach(el => allReviewItems.add(el));
      } catch (e) {
        // Ignore invalid selector errors
      }
    });
    
    // Strategy 2: Search ALL text elements on the page for review-like content
    const allTextElements = document.querySelectorAll('div, span, p');
    for (const el of allTextElements) {
      const text = el.textContent?.trim() || '';
      
      // Skip if too short/long
      if (text.length < 30 || text.length > 2000) continue;
      
      // Skip metadata patterns
      if (/^\d+\.?\d*\s*\([\d,]+\)/.test(text)) continue;
      if (/^\$\d+[–-]\$?\d+/.test(text)) continue;
      if (/^(Show more|Show less|Write a review|Sort|Filter|Share|Save|Directions|Call|Website|Menu)/i.test(text)) continue;
      if (/automatically processed|detect inappropriate|comply with google|legal obligations|google policies/i.test(text.toLowerCase())) continue;
      if (/^(\d+\.?\d*\s*stars?|⭐)/i.test(text)) continue;
      
      // Must have substantial content
      const words = text.split(/\s+/).filter(w => w.length > 1);
      if (words.length < 5) continue;
      
      // Check for review indicators
      const hasReviewIndicators = 
        /(ago|month|week|day|year|visit|went|tried|ordered|food|service|staff|place|restaurant|location|experience|recommend|excellent|good|bad|poor|great|amazing|terrible|horrible|delicious|tasty|quality|price|worth|value|atmosphere|clean|dirty|friendly|rude|slow|fast|wait|order|meal|dish|drink|coffee|pizza|burger|sushi|chinese|italian|mexican)/i.test(text) ||
        /[.!?]{2,}/.test(text) || // Has punctuation
        (text.split(/[.!?]/).length > 2); // Multiple sentences
      
      if (hasReviewIndicators) {
        const textHash = text.substring(0, 200);
        if (!seenReviews.has(textHash)) {
          seenReviews.add(textHash);
          newReviews.push(text);
        }
      }
    }
    
    // Strategy 3: Extract from structured review items
    for (const item of allReviewItems) {
      // Get all text from this item
      const itemText = item.textContent?.trim() || '';
      
      // Try to find the actual review text within the item
      const textElements = item.querySelectorAll('span, div, p');
      
      for (const el of textElements) {
        const text = cleanReviewText(el.textContent?.trim() || '');
        
        if (!text || text.length < 30 || text.length > 2000) continue;
        
        // Skip metadata
        if (/^\d+\.?\d*\s*\([\d,]+\)/.test(text)) continue;
        if (/^\$\d+[–-]\$?\d+/.test(text)) continue;
        if (/^(Show more|Show less|Write a review|Sort|Filter)/i.test(text)) continue;
        if (/automatically processed|detect inappropriate|comply with google/i.test(text.toLowerCase())) continue;
        
        // Check if it's actual review content
        if (isActualReview(text)) {
          const textHash = text.substring(0, 200);
          if (!seenReviews.has(textHash)) {
            seenReviews.add(textHash);
            newReviews.push(text);
            break;
          }
        }
      }
      
      // Also check the item's direct text if it's substantial
      const cleanedItemText = cleanReviewText(itemText);
      if (cleanedItemText.length > 30 && cleanedItemText.length < 2000 && isActualReview(cleanedItemText)) {
        const textHash = cleanedItemText.substring(0, 200);
        if (!seenReviews.has(textHash)) {
          seenReviews.add(textHash);
          newReviews.push(cleanedItemText);
        }
      }
    }
    
    return newReviews;
  }
  
  // Ensure Reviews tab is clicked for DOM extraction (may have been clicked earlier for API)
  const reviewsTab = Array.from(document.querySelectorAll('button, div[role="tab"], span')).find(el => {
    const text = el.textContent?.toLowerCase() || '';
    return text.trim() === 'reviews' || (text.includes('reviews') && text.length < 20);
  });
  
  if (reviewsTab) {
    // Check if already active, if not click it
    const isActive = reviewsTab.getAttribute('aria-selected') === 'true' || 
                    reviewsTab.classList.contains('selected') ||
                    reviewsTab.getAttribute('data-selected') === 'true';
    
    if (!isActive) {
      console.log('🖱️ Clicking "Reviews" tab for DOM extraction...');
      reviewsTab.click();
      await new Promise(resolve => setTimeout(resolve, 2000));
    } else {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } else {
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  
  // Helper to extract reviews with helpful count (for sorting by most upvoted)
  function extractReviewsWithHelpfulCount(maxCount = 10) {
    const reviewsWithCount = [];
    
    // Try multiple selectors to find review items
    const selectors = [
      '[role="listitem"]',
      'div[jsaction*="review"]',
      'div[data-review-id]',
      'div[class*="review"]',
      'div[jslog*="review"]',
      'div[aria-label*="review"]'
    ];
    
    const allReviewItems = new Set();
    selectors.forEach(selector => {
      try {
        document.querySelectorAll(selector).forEach(el => allReviewItems.add(el));
      } catch (e) {}
    });
    
    // Extract text and helpful count from review items
    for (const item of allReviewItems) {
      if (reviewsWithCount.length >= maxCount * 2) break; // Get more to sort later
      
      // Try to find helpful/upvote count
      let helpfulCount = 0;
      const helpfulText = item.textContent || '';
      
      // Look for patterns like "5 helpful", "10 people found this helpful", etc.
      const helpfulMatch = helpfulText.match(/(\d+)\s*(?:people\s*)?(?:found\s*this\s*)?helpful/i);
      if (helpfulMatch) {
        helpfulCount = parseInt(helpfulMatch[1], 10);
      }
      
      // Also check for aria-labels or data attributes
      const helpfulAttr = item.querySelector('[aria-label*="helpful"], [data-helpful-count]');
      if (helpfulAttr) {
        const attrText = helpfulAttr.getAttribute('aria-label') || helpfulAttr.getAttribute('data-helpful-count') || '';
        const match = attrText.match(/(\d+)/);
        if (match) {
          helpfulCount = parseInt(match[1], 10);
        }
      }
      
      // Extract review text
      const textElements = item.querySelectorAll('span, div, p');
      for (const el of textElements) {
        const text = cleanReviewText(el.textContent?.trim() || '');
        if (isActualReview(text)) {
          const textHash = text.substring(0, 200);
          if (!seenReviews.has(textHash)) {
            seenReviews.add(textHash);
            reviewsWithCount.push({
              text: text,
              helpfulCount: helpfulCount
            });
            break; // Found review for this item, move to next
          }
        }
      }
    }
    
    // Sort by helpful count (descending) and return top maxCount
    reviewsWithCount.sort((a, b) => b.helpfulCount - a.helpfulCount);
    
    // Return just the text of top reviews
    return reviewsWithCount.slice(0, maxCount).map(r => r.text);
  }
  
  // ============================================
  // COLLECTION PHASE: FAST METHOD - Extract all at once
  // NO API CALLS DURING THIS PHASE
  // ============================================
  console.log('📥 COLLECTION PHASE: Fast extraction - getting all reviews at once...');
  console.log('⚠️ NO API CALLS WILL BE MADE DURING COLLECTION');
  
  const ratings = [5, 4, 3, 2, 1];
  const reviewsPerRating = 8; // Top 5-10 per rating (using 8 as middle)
  const reviewsByRating = {}; // Store reviews grouped by rating
  
  // Initialize rating groups
  ratings.forEach(rating => {
    reviewsByRating[rating] = [];
  });
  
  // FAST METHOD: Extract all reviews from current DOM and group by rating
  console.log('⚡ Fast extraction: Getting all visible reviews and grouping by rating...');
  
  // Get all review items at once
  const allReviewItems = new Set();
  const selectors = [
    '[role="listitem"]',
    'div[jsaction*="review"]',
    'div[data-review-id]',
    'div[class*="review"]',
    'div[jslog*="review"]'
  ];
  
  selectors.forEach(selector => {
    try {
      document.querySelectorAll(selector).forEach(el => allReviewItems.add(el));
    } catch (e) {}
  });
  
  console.log(`📊 Found ${allReviewItems.size} potential review items`);
  
  // Extract reviews with rating and helpful count
  const reviewsWithMetadata = [];
  
  for (const item of allReviewItems) {
    // Try to find rating (1-5 stars)
    let rating = null;
    const starElements = item.querySelectorAll('[aria-label*="star"], [aria-label*="Star"]');
    for (const star of starElements) {
      const ariaLabel = star.getAttribute('aria-label') || '';
      const ratingMatch = ariaLabel.match(/(\d)\s*star/i);
      if (ratingMatch) {
        rating = parseInt(ratingMatch[1], 10);
        break;
      }
    }
    
    // If no rating found, try to find in text
    if (!rating) {
      const itemText = item.textContent || '';
      for (let r = 5; r >= 1; r--) {
        if (itemText.includes(`${r} star`) || itemText.includes(`${r}.0`)) {
          rating = r;
          break;
        }
      }
    }
    
    // Get helpful count
    let helpfulCount = 0;
    const helpfulText = item.textContent || '';
    const helpfulMatch = helpfulText.match(/(\d+)\s*(?:people\s*)?(?:found\s*this\s*)?helpful/i);
    if (helpfulMatch) {
      helpfulCount = parseInt(helpfulMatch[1], 10);
    }
    
    // Extract review text
    const textElements = item.querySelectorAll('span, div, p');
    for (const el of textElements) {
      const text = cleanReviewText(el.textContent?.trim() || '');
      if (isActualReview(text)) {
        const textHash = text.substring(0, 200);
        if (!seenReviews.has(textHash)) {
          seenReviews.add(textHash);
          reviewsWithMetadata.push({
            text: text,
            rating: rating || 0, // Default to 0 if can't determine
            helpfulCount: helpfulCount
          });
          break;
        }
      }
    }
  }
  
  // Group by rating and sort by helpful count
  reviewsWithMetadata.forEach(review => {
    const r = review.rating || 0;
    if (r >= 1 && r <= 5) {
      if (!reviewsByRating[r]) reviewsByRating[r] = [];
      reviewsByRating[r].push(review);
    }
  });
  
  // Sort each rating group by helpful count and take top N
  ratings.forEach(rating => {
    if (reviewsByRating[rating]) {
      reviewsByRating[rating].sort((a, b) => b.helpfulCount - a.helpfulCount);
      reviewsByRating[rating] = reviewsByRating[rating]
        .slice(0, reviewsPerRating)
        .map(r => r.text);
      console.log(`  ✅ Fast extraction: ${reviewsByRating[rating].length} top ${rating}-star reviews`);
    }
  });
  
  // If we got good results from fast method, use them
  const fastExtractedCount = Object.values(reviewsByRating).reduce((sum, arr) => sum + arr.length, 0);
  if (fastExtractedCount >= 10) {
    console.log(`✅ Fast extraction successful: ${fastExtractedCount} reviews collected`);
    // Combine and return
    for (const rating of ratings) {
      if (reviewsByRating[rating].length > 0) {
        reviews.push(...reviewsByRating[rating]);
      }
    }
    console.log(`✅ COLLECTION COMPLETE: ${reviews.length} top upvoted reviews collected`);
    console.log(`   Breakdown: ${ratings.map(r => `${r}★:${reviewsByRating[r].length}`).join(', ')}`);
    console.log('⚠️ Collection phase finished. Ready for analysis phase.');
    
    // Log reviews to console
    console.log('═══════════════════════════════════════');
    console.log(`📊 REVIEW EXTRACTION COMPLETE`);
    console.log(`   Total Reviews Extracted: ${reviews.length}`);
    console.log('═══════════════════════════════════════');
    console.log('📝 Full Array of Reviews:');
    console.log(reviews);
    console.log('═══════════════════════════════════════');
    
    // Cache for future use
    await cacheReviews(placeId, reviews);
    return reviews;
  }
  
  console.log(`⚠️ Fast extraction only got ${fastExtractedCount} reviews, falling back to filter method...`);
  
  // FALLBACK: Use filter clicking method (slower but more thorough)
  // Reset reviews array to combine with fast extraction results
  reviews = [];
  // Keep reviewsByRating structure but we'll add to it
  
  // Collect reviews for each rating
  for (const rating of ratings) {
    console.log(`\n⭐ [COLLECTION] Processing ${rating}-star reviews...`);
    
    // Find rating filter button - try multiple strategies
    let ratingButton = null;
    
    // Strategy 1: Look for button with rating text
    const allButtons = Array.from(document.querySelectorAll('button, div[role="button"], span[role="button"]'));
    ratingButton = allButtons.find(el => {
      const text = el.textContent?.toLowerCase() || '';
      const ariaLabel = el.getAttribute('aria-label')?.toLowerCase() || '';
      return (text.includes(`${rating} star`) || ariaLabel.includes(`${rating} star`)) &&
             (text.includes('review') || ariaLabel.includes('review') || text.length < 30);
    });
    
    // Strategy 2: Look for elements with star icons and rating number
    if (!ratingButton) {
      ratingButton = allButtons.find(el => {
        const text = el.textContent || '';
        const hasStars = el.querySelector('span[aria-label*="star"], span[aria-label*="Star"]');
        return hasStars && text.includes(rating.toString());
      });
    }
    
    // Strategy 3: Look in review filter/sort area
    if (!ratingButton) {
      const reviewSection = Array.from(document.querySelectorAll('*')).find(el => {
        const text = el.textContent?.toLowerCase() || '';
        return text.includes('reviews') && (el.tagName === 'H2' || el.tagName === 'H3');
      });
      
      if (reviewSection) {
        const sectionContainer = reviewSection.closest('div') || reviewSection.parentElement;
        if (sectionContainer) {
          ratingButton = Array.from(sectionContainer.querySelectorAll('button, div, span')).find(el => {
            const text = el.textContent || '';
            const ariaLabel = el.getAttribute('aria-label') || '';
            return (text.includes(`${rating}`) || ariaLabel.includes(`${rating}`)) &&
                   (text.includes('⭐') || ariaLabel.includes('star'));
          });
        }
      }
    }
    
    if (ratingButton) {
      try {
        console.log(`  🖱️ Clicking ${rating}-star filter...`);
        ratingButton.click();
        await new Promise(resolve => setTimeout(resolve, 2500)); // Wait for reviews to load
        
        // Expand all "Show more" text buttons for this rating
        const showMoreTextButtons = Array.from(document.querySelectorAll('button, span, div')).filter(el => {
          const text = el.textContent?.toLowerCase() || '';
          return text.includes('show more') && !text.includes('review');
        });
        
        for (const btn of showMoreTextButtons.slice(0, 20)) {
          try {
            if (btn.offsetParent !== null) {
              btn.click();
              await new Promise(resolve => setTimeout(resolve, 50));
            }
          } catch (e) {}
        }
        
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        // Extract TOP UPVOTED reviews for this rating (sorted by helpful count)
        const ratingReviews = extractReviewsWithHelpfulCount(reviewsPerRating * 2); // Get more to ensure we have enough
        const newReviews = ratingReviews.slice(0, reviewsPerRating); // Take top N
        
        // Merge with fast extraction results (avoid duplicates)
        const existing = reviewsByRating[rating] || [];
        const existingHashes = new Set(existing.map(r => r.substring(0, 100)));
        const merged = [...existing, ...newReviews.filter(r => !existingHashes.has(r.substring(0, 100)))];
        reviewsByRating[rating] = merged.slice(0, reviewsPerRating); // Keep top N
        
        console.log(`  ✅ Collected ${reviewsByRating[rating].length} top upvoted ${rating}-star reviews`);
      } catch (e) {
        console.log(`  ⚠️ Error collecting ${rating}-star reviews:`, e);
      }
    } else {
      console.log(`  ⚠️ Could not find ${rating}-star rating filter`);
    }
  }
  
  // ============================================
  // COMBINE PHASE: Combine all collected reviews
  // ============================================
  console.log('\n📦 COMBINING PHASE: Combining reviews from all ratings...');
  
  // Combine reviews from all ratings into single array
  for (const rating of ratings) {
    if (reviewsByRating[rating].length > 0) {
      reviews.push(...reviewsByRating[rating]);
      console.log(`  ✅ Added ${reviewsByRating[rating].length} reviews from ${rating}-star rating`);
    }
  }
  
  // If we didn't get enough reviews, extract top upvoted from default view
  if (reviews.length < 10) {
    console.log('  📝 Collecting additional top upvoted reviews from default view...');
    const defaultReviews = extractReviewsWithHelpfulCount(10);
    reviews.push(...defaultReviews);
    console.log(`  ✅ Added ${defaultReviews.length} additional top reviews`);
  }
  
  console.log(`\n✅ COLLECTION COMPLETE: ${reviews.length} top upvoted reviews collected`);
  console.log(`   Breakdown: ${ratings.map(r => `${r}★:${reviewsByRating[r].length}`).join(', ')}`);
  console.log('⚠️ Collection phase finished. Ready for analysis phase.');
  
  // NO FALLBACK SEARCH - We only use top upvoted reviews from each rating
  // This ensures we don't collect thousands of reviews
  
  // Clean and return ONLY actual reviews
  let cleanedReviews = reviews
    .filter(review => {
      // Final validation: must be substantial review text (less restrictive)
      const words = review.split(/\s+/).filter(w => w.length > 1);
      return words.length >= 3 && review.length > 20; // Reduced requirements
    })
    .filter((review, index, self) => {
      // Remove duplicates (check first 200 chars)
      const hash = review.substring(0, 200);
      return self.findIndex(r => r.substring(0, 200) === hash) === index;
    });
  
  // Fallback: If still zero, try a looser extraction
  if (cleanedReviews.length === 0) {
    console.warn('⚠️ Strict extraction returned 0 reviews, trying loose extraction...');
    cleanedReviews = extractLooseReviewsFromDOM(seenReviews);
  }

  // Final summary
  const totalReviewItems = document.querySelectorAll('[role="listitem"]').length;
  const totalReviewContainers = document.querySelectorAll('[data-review-id], [jsaction*="review"]').length;
  
  console.log('═══════════════════════════════════════');
  console.log(`📊 EXTRACTION SUMMARY:`);
  console.log(`   Review list items found: ${totalReviewItems}`);
  console.log(`   Review containers found: ${totalReviewContainers}`);
  console.log(`   Reviews extracted: ${cleanedReviews.length}`);
  console.log(`═══════════════════════════════════════`);
  
  if (cleanedReviews.length < 20 && totalReviewItems > 20) {
    console.warn('⚠️ WARNING: Found many review items but extracted few reviews. Extraction might be too restrictive.');
  }
  
  // Log reviews to console
  console.log('═══════════════════════════════════════');
  console.log(`📊 REVIEW EXTRACTION COMPLETE`);
  console.log(`   Total Reviews Extracted: ${cleanedReviews.length}`);
  console.log('═══════════════════════════════════════');
  console.log('📝 Full Array of Reviews:');
  console.log(cleanedReviews);
  console.log('═══════════════════════════════════════');
  
  // Show success message AFTER extraction completes
  showExtractionSuccess(placeName, ratingInfo, cleanedReviews.length);
  
  // Cache for future use
  await cacheReviews(placeId, cleanedReviews);
  
  return cleanedReviews;
  } catch (error) {
    console.error('❌ Error during review extraction:', error);
    // Show error in UI
    const panel = getPanel();
    if (panel) {
      const contentDiv = panel.querySelector('div');
      const safePlaceName = placeName ? placeName.replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        ${placeName ? `<p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>` : ''}
        <p style="margin: 0; color: #ea4335; font-size: 14px;">⚠️ Error extracting reviews. Please try again.</p>
      `;
    }
    throw error; // Re-throw to let caller handle
  }
}

// Log reviews to console (shows first 2)
async function logReviews(reviews = null) {
  // Use provided reviews or extract if not provided
  if (!reviews) {
    // Use extractAllReviews if configured, otherwise use extractReviews (faster, top reviews only)
    if (EXTRACT_ALL_REVIEWS) {
      reviews = await extractAllReviews();
    } else {
      reviews = await extractReviews();
    }
  }
  
  console.log('=== ALL Reviews Extracted ===');
  console.log(`Total reviews found: ${reviews.length}`);
  
  if (reviews.length > 0) {
    // Print first 2 reviews prominently
    console.log('\n📝 FIRST 2 REVIEWS:');
    console.log('─────────────────────────────────────────');
    
    for (let i = 0; i < Math.min(2, reviews.length); i++) {
      console.log(`\n[Review ${i + 1}] (${reviews[i].length} characters):`);
      console.log(reviews[i]);
      console.log('─────────────────────────────────────────');
    }
    
    if (reviews.length > 2) {
      console.log(`\n... and ${reviews.length - 2} more review(s) (all ${reviews.length} reviews sent to backend)`);
    }
  } else {
    console.log('⚠️ No reviews found.');
    console.log('💡 Make sure you\'ve selected a place with reviews.');
  }
  console.log('==================================');
  
  return reviews;
}

// Send reviews to API and update panel with summary
// ENFORCES: Only ONE API call per place, only after collection is complete
async function sendReviewsForSummarization(reviews = null) {
  const panel = getPanel();
  if (!panel) return;

  const contentDiv = panel.querySelector('div');
  const placeName = getPlaceName();

  // Backend calls are temporarily disabled
  if (BACKEND_DISABLED) {
    console.log('⏸️ Backend disabled: skipping review submission.');
    return;
  }
  
  // ============================================
  // SAFEGUARD: Prevent multiple API calls
  // ============================================
  if (apiCallInProgress) {
    console.log('⚠️ API call already in progress, ignoring duplicate request');
    return;
  }
  
  if (apiCalledForPlace === placeName && placeName) {
    console.log('⚠️ API already called for this place, ignoring duplicate request');
    return;
  }
  
  // Mark that we're about to make an API call
  apiCallInProgress = true;
  if (placeName) {
    apiCalledForPlace = placeName;
  }
  
  const safePlaceName = placeName ? placeName.replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
  const { rating, reviewCount } = getPlaceRatingAndReviews();
  
  console.log('🚀 ANALYSIS PHASE: Making SINGLE API call to OpenAI...');
  
  // Build rating and review info string
  let ratingInfo = '';
  if (rating !== null) {
    ratingInfo += `${rating} ⭐`;
  }
  if (reviewCount) {
    if (ratingInfo) ratingInfo += ' · ';
    ratingInfo += `${reviewCount} reviews`;
  }

  // Show loading state
  if (placeName) {
    contentDiv.innerHTML = `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
      ${ratingInfo ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : '<p style="margin: 0 0 8px 0;"></p>'}
      <p style="margin: 0; color: #666; font-size: 14px;">Analyzing reviews…</p>
    `;
  } else {
    contentDiv.innerHTML = `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0; color: #666; font-size: 14px;">Analyzing reviews…</p>
    `;
  }

  // Use provided reviews or extract if not provided
  if (!reviews) {
    console.log('⚠️ No reviews provided, extracting now...');
    // Use extractAllReviews if configured, otherwise use extractReviews (faster, top reviews only)
    if (EXTRACT_ALL_REVIEWS) {
      console.log('📋 Mode: Extracting ALL reviews (this may take longer)...');
      reviews = await extractAllReviews();
    } else {
      console.log('📋 Mode: Extracting top reviews only (faster)...');
      reviews = await extractReviews();
    }
  }
  
  console.log(`📤 Sending ${reviews.length} review(s) to backend...`);
  
  if (reviews.length === 0) {
    if (placeName) {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
        ${ratingInfo ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : '<p style="margin: 0 0 8px 0;"></p>'}
        <p style="margin: 0; color: #999; font-size: 14px;">No reviews found.</p>
      `;
    } else {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        <p style="margin: 0; color: #999; font-size: 14px;">No reviews found.</p>
      `;
    }
    isProcessing = false; // Mark as complete
    return;
  }

  try {
    // Check payload size and chunk if needed (limit to ~500KB to avoid "payload too large" errors)
    const MAX_PAYLOAD_SIZE = 500000; // ~500KB in characters
    const testPayload = JSON.stringify({ placeName: placeName || '', reviews: reviews });
    
    let reviewsToSend = reviews;
    if (testPayload.length > MAX_PAYLOAD_SIZE) {
      console.log(`⚠️ Payload too large (${testPayload.length} chars), chunking reviews...`);
      
      // Calculate how many reviews we can fit
      const placeNameSize = JSON.stringify({ placeName: placeName || '', reviews: [] }).length;
      const availableSize = MAX_PAYLOAD_SIZE - placeNameSize - 1000; // Leave buffer
      
      // Estimate average review size
      const avgReviewSize = reviews.reduce((sum, r) => sum + r.length, 0) / reviews.length;
      const reviewsPerChunk = Math.floor(availableSize / (avgReviewSize + 50)); // +50 for JSON overhead per review
      
      // Limit to reasonable number (e.g., 200 reviews per chunk)
      const chunkSize = Math.min(reviewsPerChunk, 200);
      reviewsToSend = reviews.slice(0, chunkSize);
      
      console.log(`📦 Sending first ${reviewsToSend.length} of ${reviews.length} reviews to avoid payload size limit`);
    }
    
    // Send reviews to API with timeout (longer for AI processing)
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 second timeout for AI
    
    const requestBody = {
      placeName: placeName || '',
      reviews: reviewsToSend
    };
    
    console.log(`🚀 Sending ${reviewsToSend.length} review(s) to backend for "${placeName || 'Unknown Place'}"`);
    
    const response = await fetch('http://localhost:3000/summarize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`Server error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    
    // Log the backend response to console
    console.log('Backend response:', data);
    
    const summary = data.summary || data.text || JSON.stringify(data);

    // Update panel with summary (preserve line breaks and format)
    const safeSummary = String(summary)
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>') // Convert newlines to HTML breaks
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>') // Bold markdown
      .replace(/\*(.*?)\*/g, '<em>$1</em>'); // Italic markdown
    const truncationNote = reviewsToSend.length < reviews.length 
      ? `<p style="margin: 0 0 8px 0; color: #999; font-size: 11px; font-style: italic;">Note: Analyzed ${reviewsToSend.length} of ${reviews.length} reviews (payload size limit)</p>`
      : '';
    
    if (placeName) {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
        ${ratingInfo ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : '<p style="margin: 0 0 8px 0;"></p>'}
        ${truncationNote}
        <div style="margin: 0; color: #333; font-size: 14px; line-height: 1.5; max-height: 400px; overflow-y: auto;">${safeSummary}</div>
      `;
    } else {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        ${truncationNote}
        <div style="margin: 0; color: #333; font-size: 14px; line-height: 1.5; max-height: 400px; overflow-y: auto;">${safeSummary}</div>
      `;
    }
    
    // Mark panel as having a summary (use data attribute for reliable detection)
    panel.setAttribute('data-has-summary', 'true');
    panel.setAttribute('data-summary-place', placeName || '');
    
    // Mark processing as complete
    isProcessing = false;
    apiCallInProgress = false; // Reset API call flag
    console.log('✅ ANALYSIS PHASE COMPLETE: Single API call finished');
  } catch (error) {
    console.error('Error sending reviews for summarization:', error);
    
    // Determine user-friendly error message
    let errorMessage = 'Failed to connect to server';
    
    if (error.name === 'AbortError') {
      errorMessage = 'Request timed out. Please check if the server is running.';
    } else if (error.message && error.message.includes('Failed to fetch')) {
      errorMessage = 'Cannot connect to server. Make sure the server is running on http://localhost:3000';
    } else if (error.message) {
      errorMessage = error.message;
    }
    
    const safeErrorMessage = errorMessage.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    
    if (placeName) {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
        ${ratingInfo ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : '<p style="margin: 0 0 8px 0;"></p>'}
        <p style="margin: 0; color: #d32f2f; font-size: 13px; line-height: 1.4;">${safeErrorMessage}</p>
      `;
    } else {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        <p style="margin: 0; color: #d32f2f; font-size: 13px; line-height: 1.4;">${safeErrorMessage}</p>
      `;
    }
    
    // Mark processing as complete even on error
    isProcessing = false;
    apiCallInProgress = false; // Reset API call flag on error too
    // Don't reset apiCalledForPlace on error - allow retry for same place
  }
}

// Update panel content with place name
function updatePanel() {
  const panel = getPanel();
  if (!panel) return;

  const placeName = getPlaceName();
  const contentDiv = panel.querySelector('div');
  
  // Check if place changed or if we're not processing
  const placeChanged = placeName !== currentPlaceId;
  
  // Better summary detection - use data attribute first (most reliable)
  const hasSummaryAttr = panel.getAttribute('data-has-summary') === 'true';
  const summaryPlace = panel.getAttribute('data-summary-place') || '';
  const hasSummaryContent = contentDiv.innerHTML.includes('max-height: 400px') || // Summary div
                            (contentDiv.innerHTML.includes('color: #333') && 
                             !contentDiv.innerHTML.includes('Analyzing') &&
                             !contentDiv.innerHTML.includes('Collecting') &&
                             !contentDiv.innerHTML.includes('No place selected') &&
                             !contentDiv.innerHTML.includes('No reviews found') &&
                             contentDiv.innerHTML.length > 500); // Summary is longer than loading messages
  
  const hasSummary = hasSummaryAttr || hasSummaryContent;

  // If backend is disabled and we've already extracted for this place, skip re-processing
  if (BACKEND_DISABLED && !placeChanged && apiCalledForPlace === placeName) {
    console.log('✅ Extraction already completed for this place, skipping update');
    return;
  }
  
  // CRITICAL: Don't update if we already have a summary for this place
  if (!placeChanged && hasSummary && (summaryPlace === placeName || apiCalledForPlace === placeName)) {
    console.log('✅ Summary already displayed for this place, skipping update');
    return;
  }
  
  // Don't reset if we're already processing the same place
  if (isProcessing && !placeChanged && !hasSummary) {
    console.log('⏸️ Already processing this place, skipping update');
    return;
  }
  
  // Update place tracking
  if (placeChanged) {
    currentPlaceId = placeName;
    isProcessing = false; // Reset processing flag when place changes
    apiCalledForPlace = null; // Reset API call tracking for new place
    apiCallInProgress = false; // Reset API call in progress flag
    // Clear summary data attribute for new place
    panel.removeAttribute('data-has-summary');
    panel.removeAttribute('data-summary-place');
    console.log('🔄 Place changed, resetting all flags and clearing summary');
  }
  
  if (placeName) {
    // Escape HTML to prevent XSS
    const safePlaceName = placeName.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    
    // Get rating and review count
    const { rating, reviewCount } = getPlaceRatingAndReviews();
    
    // Build rating and review info string
    let ratingInfo = '';
    if (rating !== null) {
      ratingInfo += `${rating} ⭐`;
    }
    if (reviewCount) {
      if (ratingInfo) ratingInfo += ' · ';
      ratingInfo += `${reviewCount} reviews`;
    }
    
    // Show "Collecting reviews..." first, then "Analyzing..." only after collection
    if (!hasSummary || placeChanged) {
      contentDiv.innerHTML = `
        <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
        <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
        ${ratingInfo ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">${ratingInfo}</p>` : ''}
        <p style="margin: 0; color: #666; font-size: 14px;">Collecting top reviews…</p>
      `;
    }
  } else {
    contentDiv.innerHTML = `
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0; color: #999; font-size: 14px;">No place selected</p>
    `;
    isProcessing = false;
    currentPlaceId = null;
    return; // Don't try to extract if no place
  }
  
  // Extract ALL reviews first, then analyze ONCE
  // Only if place changed or not already processing, AND we don't have a summary
  if ((placeChanged || !isProcessing) && !hasSummary) {
    isProcessing = true;
    
    // Capture placeName for use in async function
    const currentPlace = placeName;
    
    async function collectAndAnalyze() {
      console.log('📥 Starting review collection...');
      
      // Double-check we haven't already analyzed this place
      if (apiCalledForPlace === currentPlace && currentPlace) {
        console.log('⚠️ Already analyzed this place, aborting collection');
        isProcessing = false;
        return;
      }
      
      try {
        // Step 1: Collect all reviews (no backend call)
        // Use extractAllReviews if configured, otherwise use extractReviews (faster, top reviews only)
        const reviews = EXTRACT_ALL_REVIEWS ? await extractAllReviews() : await extractReviews();

        console.log(`✅ Collection complete: ${reviews.length} reviews collected`);

        // Exit loading state (handled by extraction success UI)
        // Log total count and full array (per request)
        console.log(`Total reviews extracted: ${reviews.length}`);
        console.log(reviews);

        if (reviews.length === 0) {
          // No reviews found
          const panel = getPanel();
          if (panel) {
            const contentDiv = panel.querySelector('div');
            const safePlaceName = currentPlace.replace(/</g, '&lt;').replace(/>/g, '&gt;');
            contentDiv.innerHTML = `
              <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
              <p style="margin: 0 0 4px 0; color: #333; font-size: 14px; font-weight: 500;">${safePlaceName}</p>
              <p style="margin: 0; color: #999; font-size: 14px;">No reviews found.</p>
            `;
          }
        }

        // Mark processing as complete and avoid re-processing this place
        if (currentPlace) {
          apiCalledForPlace = currentPlace;
        }
      } catch (error) {
        console.error('❌ Review extraction failed:', error);
      } finally {
        isProcessing = false;
      }
    }
    
    // Start collection after a short delay
    setTimeout(collectAndAnalyze, 2000);
  }
}

// Create the floating panel
function createPanel() {
  if (panelExists()) {
    return;
  }

  const panel = document.createElement('div');
  panel.id = PANEL_ID;
  panel.innerHTML = `
    <div style="padding: 16px;">
      <h2 style="margin: 0 0 12px 0; font-size: 18px; font-weight: 600;">AI Insight</h2>
      <p style="margin: 0; color: #666; font-size: 14px;">Analyzing reviews…</p>
    </div>
  `;

  // Style the panel
  panel.style.cssText = `
    position: fixed;
    top: 80px;
    right: 20px;
    width: 300px;
    background: white;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
    z-index: 10000;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  `;

  document.body.appendChild(panel);
  
  // Initial update to check for place name
  setTimeout(updatePanel, 500);
}

// Handle Google Maps SPA navigation and place selection
function handleNavigation() {
  let updateTimeout;
  
  // Use MutationObserver to detect when the page content changes
  const observer = new MutationObserver(() => {
    if (!panelExists() && document.body) {
      createPanel();
    } else if (panelExists()) {
      // Check if we already have a summary - if so, don't update
      const panel = getPanel();
      if (panel) {
        const hasSummary = panel.getAttribute('data-has-summary') === 'true';
        
        // Only update if we don't have a summary
        if (!hasSummary) {
          // Debounce updates to avoid excessive calls
          clearTimeout(updateTimeout);
          updateTimeout = setTimeout(() => {
            updatePanel();
          }, 2000); // Increased delay to prevent flickering
        }
      }
    }
  });

  // Observe body changes
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  // Also listen for popstate events (back/forward navigation)
  window.addEventListener('popstate', () => {
    if (!panelExists() && document.body) {
      createPanel();
    } else {
      setTimeout(updatePanel, 1000); // Increased delay to prevent flickering
    }
  });
}

// Initialize
function init() {
  if (document.body) {
    createPanel();
  } else {
    // Wait for body to be available
    document.addEventListener('DOMContentLoaded', createPanel);
  }
  handleNavigation();
}

// Start the extension
init();
