import { track } from '@vercel/analytics';

/**
 * Tracks custom user interactions and application events safely with @vercel/analytics.
 * Ensures zero sensitive personal data (passwords, tokens, emails, exact coordinates) is sent.
 * Silently catches errors in development and prevents throwing in runtime.
 */

// Guard to prevent sending duplicate PWA installation events in the same session
let hasTrackedPWAInstall = false;

export const trackEvent = (
  eventName: string,
  properties?: Record<string, string | number | boolean | null>
) => {
  try {
    // Only invoke track in browser environment
    if (typeof window !== 'undefined') {
      track(eventName, properties);
    }
  } catch (error) {
    if (import.meta.env.DEV) {
      console.warn(`[Vercel Analytics] Failed to track event "${eventName}":`, error);
    }
  }
};

/**
 * Track user login success.
 * Sensitive data (email, identifier, password, tokens) is NEVER included.
 */
export const trackUserLogin = (method: 'credentials' | 'google') => {
  trackEvent('user_login', { method });
};

/**
 * Track user registration success.
 * Sensitive data (email, password, tokens) is NEVER included.
 */
export const trackUserSignup = (method: 'credentials' | 'google') => {
  trackEvent('user_signup', { method });
};

/**
 * Track new trip / collection creation.
 */
export const trackTripCreated = (metadata?: { destinationCount?: number }) => {
  trackEvent('trip_created', {
    destinations: metadata?.destinationCount ?? 0,
  });
};

/**
 * Track place search queries.
 * Omits the raw search string to preserve user privacy and avoid sending personal addresses.
 */
export const trackPlaceSearch = (metadata: {
  resultCount: number;
  source?: 'sidebar' | 'search_page';
  state?: string;
}) => {
  trackEvent('place_search', {
    results_found: metadata.resultCount,
    has_results: metadata.resultCount > 0,
    source: metadata.source || 'sidebar',
    state: metadata.state || 'All',
  });
};

/**
 * Track route optimization execution.
 */
export const trackRouteOptimized = (metadata: {
  stopsCount: number;
  travelMode: string;
}) => {
  trackEvent('route_optimized', {
    stops_count: metadata.stopsCount,
    travel_mode: metadata.travelMode,
  });
};

/**
 * Track trip sharing action.
 */
export const trackTripShared = (method: 'copy_link' | 'native_share') => {
  trackEvent('trip_shared', { method });
};

/**
 * Track PWA application installation.
 */
export const trackPWAInstalled = (platform?: 'android' | 'ios' | 'desktop') => {
  if (hasTrackedPWAInstall) return;
  hasTrackedPWAInstall = true;
  trackEvent('pwa_installed', {
    platform: platform || (typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop'),
  });
};
