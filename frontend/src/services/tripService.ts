import type { SelectedStop, TravelMode, SharedTripData, TripCollection, AllTripsPreferences } from '../types';
import { db } from '../config/firebase';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { deduplicateStops } from '../utils/placeMatching';

export interface SavedTrip {
  id: string;
  title: string;
  travelMode: TravelMode;
  stops: SelectedStop[];
  lastSavedAt: string;
  updatedAt: string;
  userId?: string;
}

const STORAGE_PREFIX = 'routewise_saved_trip_';
const GLOBAL_STORAGE_KEY = 'routewise_saved_trip';
const TRIPS_COLLECTIONS_PREFIX = 'routewise_user_trips_';
const GLOBAL_TRIPS_COLLECTIONS_KEY = 'routewise_user_trips';
const ALL_TRIPS_PREFS_PREFIX = 'routewise_all_trips_prefs_';
const GLOBAL_ALL_TRIPS_PREFS_KEY = 'routewise_all_trips_prefs';

/**
 * Checks if a given userId represents a genuine authenticated user account
 */
export function isExplicitAuthUser(userId?: string | null): boolean {
  return Boolean(
    userId &&
    userId !== 'guest' &&
    userId !== 'default' &&
    userId.trim() !== ''
  );
}

/**
 * Clean unauthenticated guest session data from localStorage to prevent leakage
 */
export function clearGuestSessionData(): void {
  try {
    localStorage.removeItem(GLOBAL_STORAGE_KEY);
    localStorage.removeItem(GLOBAL_TRIPS_COLLECTIONS_KEY);
  } catch {}
}

/**
 * Retrieve saved trip from localStorage for the given user, with strict account isolation
 */
export function getSavedTrip(userId?: string | null): SavedTrip | null {
  try {
    const isAuth = isExplicitAuthUser(userId);
    const userKey = isAuth && userId ? `${STORAGE_PREFIX}${userId.toLowerCase()}` : null;
    let raw = userKey ? localStorage.getItem(userKey) : null;
    
    // Fall back to general key ONLY if this is an unauthenticated guest session
    if (!raw && !isAuth) {
      raw = localStorage.getItem(GLOBAL_STORAGE_KEY);
    }

    if (!raw) return null;

    const parsed: SavedTrip = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.stops)) {
      return null;
    }

    // Cleanse any legacy explorer titles
    if (parsed.title && (parsed.title.toLowerCase().includes('highlights explorer') || parsed.title.toLowerCase().includes('mumbai highlights'))) {
      parsed.title = 'My Trip';
    }

    return parsed;
  } catch (err) {
    console.error('[RouteWise] Failed to parse saved trip from localStorage:', err);
    return null;
  }
}

/**
 * Resolves the backend URL dynamically (uses query param, localStorage, VITE_BACKEND_URL, or candidate fallbacks)
 */
export function getBackendUrl(): string {
  if (typeof window !== 'undefined') {
    // Check if passed via URL parameter e.g. ?backend=https://...
    try {
      const search = window.location.search;
      if (search) {
        const params = new URLSearchParams(search);
        const paramUrl = params.get('backend')?.trim();
        if (paramUrl && paramUrl.startsWith('http')) {
          localStorage.setItem('routewise_backend_url', paramUrl.replace(/\/+$/, ''));
          return paramUrl.replace(/\/+$/, '');
        }
      }
    } catch {}

    // Check user-configured override in localStorage
    try {
      const custom = localStorage.getItem('routewise_backend_url')?.trim();
      if (custom && custom.startsWith('http')) {
        return custom.replace(/\/+$/, '');
      }
    } catch {}
  }

  const envUrl = (import.meta.env.VITE_BACKEND_URL as string | undefined)?.trim();
  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
     window.location.hostname === '127.0.0.1' ||
     window.location.hostname === '');

  // 1. Localhost browser development environment
  if (isLocalhost) {
    if (envUrl && (envUrl.includes('localhost') || envUrl.includes('127.0.0.1'))) {
      return envUrl.replace(/\/+$/, '');
    }
    return 'http://localhost:5000';
  }

  // 2. Production / Deployed environment
  if (
    envUrl &&
    !envUrl.includes('vazhikatti.onrender.com') &&
    !envUrl.includes('vazhikatti-api.onrender.com') &&
    !envUrl.includes('localhost') &&
    !envUrl.includes('127.0.0.1')
  ) {
    return envUrl.replace(/\/+$/, '');
  }

  return 'https://vazhikatti-06we.onrender.com';
}

/**
 * Marks a backend URL as known-active in session storage to prioritize it for subsequent calls.
 */
export function markWorkingBackendUrl(url: string): void {
  try {
    if (typeof window !== 'undefined' && url && url.startsWith('http')) {
      sessionStorage.setItem('routewise_active_backend', url.replace(/\/+$/, ''));
    }
  } catch {}
}

/**
 * Returns candidate backend URLs to attempt in order of preference.
 * Enables automatic seamless failover between local server and cloud backend.
 */
export function getBackendCandidateUrls(): string[] {
  const candidates: string[] = [];
  
  if (typeof window !== 'undefined') {
    // 1. Explicit override in localStorage
    try {
      const custom = localStorage.getItem('routewise_backend_url')?.trim();
      if (custom && custom.startsWith('http')) {
        candidates.push(custom.replace(/\/+$/, ''));
      }
    } catch {}

    // 2. Known active backend from current browser session
    try {
      const active = sessionStorage.getItem('routewise_active_backend')?.trim();
      if (active && active.startsWith('http') && !candidates.includes(active)) {
        candidates.push(active.replace(/\/+$/, ''));
      }
    } catch {}
  }

  const primary = getBackendUrl();
  if (!candidates.includes(primary)) {
    candidates.push(primary);
  }

  const fallbacks = [
    'https://vazhikatti-06we.onrender.com',
    'https://vazhikatti-gfuq.onrender.com',
    'https://vazhikatti-backend.onrender.com',
    'https://routewise-backend.onrender.com',
    'https://vazhikatti.onrender.com',
  ];

  for (const fb of fallbacks) {
    if (!candidates.includes(fb)) {
      candidates.push(fb);
    }
  }

  const localUrl = 'http://localhost:5000';
  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
     window.location.hostname === '127.0.0.1' ||
     window.location.hostname === '');

  if (isLocalhost && !candidates.includes(localUrl)) {
    candidates.unshift(localUrl);
  }

  return candidates;
}

/**
 * Retrieve saved trip from Cloud (Firebase Firestore or Backend API for cross-device sync)
 */
export async function getSavedTripFromCloud(userId?: string | null): Promise<SavedTrip | null> {
  const cleanId = userId ? userId.toLowerCase().replace(/[^a-z0-9_-]/g, '_') : 'default';

  // 1. Try Firebase Firestore (if configured)
  if (db && userId) {
    try {
      const tripDocRef = doc(db, 'trips', cleanId);
      const snap = await getDoc(tripDocRef);
      if (snap.exists()) {
        const data = snap.data() as SavedTrip;
        if (data && Array.isArray(data.stops)) {
          try {
            if (isExplicitAuthUser(userId)) {
              localStorage.setItem(`${STORAGE_PREFIX}${userId!.toLowerCase()}`, JSON.stringify(data));
            } else {
              localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(data));
            }
          } catch {}
          return data;
        }
      }
    } catch (err) {
      console.warn('[RouteWise] Cloud trip fetch non-fatal error:', err);
    }
  }

  // 2. Try Backend API (enables laptop <-> phone synchronization with automatic fallback)
  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const res = await fetch(`${backendUrl}/api/trips/${cleanId}`);
      if (res.ok) {
        const json = await res.json();
        if (json.trip && Array.isArray(json.trip.stops)) {
          const data = json.trip as SavedTrip;
          try {
            if (isExplicitAuthUser(userId)) {
              localStorage.setItem(`${STORAGE_PREFIX}${userId!.toLowerCase()}`, JSON.stringify(data));
            } else {
              localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(data));
            }
          } catch {}
          return data;
        }
      }
    } catch {
      // Try next candidate backend URL
    }
  }

  return null;
}

/**
 * Persist trip to localStorage, Firebase Firestore (if configured), and backend
 */
export async function saveTripToStorage(
  tripData: {
    title: string;
    travelMode: TravelMode;
    stops: SelectedStop[];
    lastSavedAt: string;
  },
  userId?: string | null
): Promise<SavedTrip> {
  const isAuth = isExplicitAuthUser(userId);
  const cleanTitle = tripData.title && !tripData.title.toLowerCase().includes('highlights explorer')
    ? tripData.title
    : 'My Trip';

  const trip: SavedTrip = {
    id: 'trip_' + (isAuth && userId ? `${userId.toLowerCase()}_` : '') + Date.now(),
    title: cleanTitle,
    travelMode: tripData.travelMode,
    stops: deduplicateStops(tripData.stops),
    lastSavedAt: tripData.lastSavedAt,
    updatedAt: new Date().toISOString(),
    userId: isAuth && userId ? userId : 'guest',
  };

  const serialized = JSON.stringify(trip);

  // 1. Primary persistence: localStorage (strictly isolated per user)
  try {
    if (isAuth && userId) {
      localStorage.setItem(`${STORAGE_PREFIX}${userId.toLowerCase()}`, serialized);
    } else {
      localStorage.setItem(GLOBAL_STORAGE_KEY, serialized);
    }
  } catch (err) {
    console.warn('[RouteWise] Failed to save trip to localStorage:', err);
  }

  // 2. Cloud persistence: Firebase Firestore (cross-device sync between laptop & phone)
  if (db && userId) {
    try {
      const cleanId = userId.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const tripDocRef = doc(db, 'trips', cleanId);
      await setDoc(tripDocRef, trip, { merge: true });
    } catch (firebaseErr) {
      console.warn('[RouteWise] Cloud sync to Firestore failed:', firebaseErr);
    }
  }

  // 3. Secondary persistence: Backend API (cross-device sync via candidate backends)
  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const res = await fetch(`${backendUrl}/api/trips`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
      });
      if (res.ok) break;
    } catch {}
  }

  return trip;
}

/**
 * Clear the saved trip from localStorage and Firestore
 */
export async function clearSavedTrip(userId?: string | null): Promise<void> {
  try {
    if (userId) {
      localStorage.removeItem(`${STORAGE_PREFIX}${userId.toLowerCase()}`);
    }
    localStorage.removeItem(GLOBAL_STORAGE_KEY);
  } catch (err) {
    console.error('[RouteWise] Failed to clear saved trip from localStorage:', err);
  }

  if (db && userId) {
    try {
      const cleanId = userId.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const tripDocRef = doc(db, 'trips', cleanId);
      await deleteDoc(tripDocRef);
    } catch {}
  }

  // Clear from backend API
  const cleanId = userId ? userId.toLowerCase().replace(/[^a-z0-9_-]/g, '_') : 'default';
  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      await fetch(`${backendUrl}/api/trips/${cleanId}`, { method: 'DELETE' });
    } catch {}
  }
}

/**
 * Encodes trip data into a lightweight shareable URL that can be opened on any phone or browser.
 * Preserves selectedState and destination geographical metadata (state, city, stateCode).
 */
export function encodeTripToUrl(
  title: string,
  travelMode: TravelMode,
  stops: SelectedStop[],
  selectedState: string = 'All States'
): string {
  try {
    const compact = {
      t: title,
      m: travelMode,
      st: selectedState,
      s: stops.map((s) => ({
        id: s.id,
        n: s.name,
        a: s.address,
        c: s.coordinates,
        cat: s.category,
        d: s.customDurationMinutes || s.typicalVisitDurationMinutes,
        p: s.photoUrl,
        pid: s.placeId,
        city: s.city,
        state: s.state,
        sc: s.stateCode,
        country: s.country,
      })),
    };
    const jsonStr = JSON.stringify(compact);
    const b64 = btoa(encodeURIComponent(jsonStr));
    const origin = window.location.origin;
    const pathname = window.location.pathname;
    return `${origin}${pathname}#/dashboard?trip=${b64}`;
  } catch (err) {
    console.error('[RouteWise] Failed to encode trip to URL:', err);
    return window.location.href;
  }
}

/**
 * Decodes trip data from a shared URL parameter
 */
export function decodeTripFromUrl(
  encoded: string
): { title: string; travelMode: TravelMode; selectedState: string; stops: SelectedStop[] } | null {
  try {
    if (!encoded || typeof encoded !== 'string') return null;
    let base64 = encoded.trim().replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    const decodedRaw = atob(base64);
    let jsonStr: string;
    try {
      jsonStr = decodeURIComponent(decodedRaw);
    } catch {
      jsonStr = decodedRaw;
    }
    const parsed = JSON.parse(jsonStr);
    if (!parsed || !Array.isArray(parsed.s)) return null;

    const stops: SelectedStop[] = parsed.s.map((item: any, idx: number) => ({
      id: item.id || `stop_${idx}_${Date.now()}`,
      placeId: item.pid,
      name: item.n || 'Destination',
      address: item.a || '',
      shortAddress: item.city && item.state ? `${item.city}, ${item.state}` : (item.a || item.n),
      city: item.city,
      state: item.state,
      stateCode: item.sc,
      country: item.country || 'India',
      coordinates: item.c || { lat: 20.5937, lng: 78.9629 },
      category: item.cat || 'heritage',
      typicalVisitDurationMinutes: item.d || 60,
      customDurationMinutes: item.d || 60,
      stopOrder: idx + 1,
      photoUrl: item.p || 'https://images.unsplash.com/photo-1570168007204-dfb528c6958f?w=600&auto=format&fit=crop&q=80',
      description: item.a || item.n,
      rating: 4.8,
      reviewsCount: 100,
    }));

    return {
      title: parsed.t || 'Shared RouteWise Trip',
      travelMode: parsed.m || 'DRIVING',
      selectedState: parsed.st || 'All States',
      stops,
    };
  } catch (err) {
    console.error('[RouteWise] Failed to decode trip from URL:', err);
    return null;
  }
}

/**
 * Creates a state-filtered shareable trip record via the backend API with fallback base64 URL.
 * Strictly filters stops by the selected state before transmission.
 */
export async function createSharedTrip(params: {
  title: string;
  travelMode: TravelMode;
  stops: SelectedStop[];
  selectedState: string;
  ownerName?: string;
  userId?: string;
}): Promise<{ shareUrl: string; shareId?: string; selectedState: string; totalDestinations: number }> {
  const { title, travelMode, stops, selectedState, ownerName, userId } = params;

  // Filter stops by selected state
  let filteredStops = stops;
  if (selectedState && selectedState !== 'All States' && selectedState !== 'ALL') {
    const targetState = selectedState.toLowerCase();
    filteredStops = stops.filter((s) => {
      const itemState = (s.state || '').trim().toLowerCase();
      return itemState === targetState || itemState.includes(targetState) || targetState.includes(itemState);
    });
  }

  if (filteredStops.length === 0) {
    throw new Error(`No saved destinations found in state "${selectedState}" to share.`);
  }

  // Encode fallback base64 payload
  const fallbackUrl = encodeTripToUrl(title, travelMode, filteredStops, selectedState);
  const fallbackB64Match = fallbackUrl.match(/trip=([^&]+)/);
  const fallbackB64 = fallbackB64Match ? fallbackB64Match[1] : '';

  // Try creating record on backend
  let generatedShareId: string | undefined;

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const res = await fetch(`${backendUrl}/api/trips/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          travelMode,
          stops: filteredStops,
          selectedState,
          ownerName: ownerName || 'A Fellow Traveler',
          userId,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.shareId) {
          generatedShareId = json.shareId;
          break;
        }
      }
    } catch {
      // Try next candidate URL
    }
  }

  const isProd = typeof window !== 'undefined' && 
    !window.location.hostname.includes('localhost') && 
    !window.location.hostname.includes('127.0.0.1');
  const origin = isProd ? 'https://vazhikatti-route.vercel.app' : window.location.origin;

  let finalShareUrl: string;
  if (generatedShareId) {
    // Clean short URL format: https://vazhikatti-route.vercel.app/s/a8K2pQ
    finalShareUrl = `${origin}/s/${generatedShareId}`;
  } else if (fallbackB64) {
    finalShareUrl = `${origin}/s/preview?trip=${fallbackB64}`;
  } else {
    finalShareUrl = `${origin}/dashboard`;
  }

  return {
    shareUrl: finalShareUrl,
    shareId: generatedShareId,
    selectedState,
    totalDestinations: filteredStops.length,
  };
}

/**
 * Fetches shared trip preview record by shareId from backend API
 */
export async function fetchSharedTrip(shareId: string): Promise<SharedTripData | null> {
  const cleanId = (shareId || '').trim();
  if (!cleanId) return null;

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const res = await fetch(`${backendUrl}/api/trips/share/${encodeURIComponent(cleanId)}`);
      if (res.status === 410) {
        await res.json().catch(() => ({}));
        return {
          shareId: cleanId,
          title: 'Link Revoked',
          isRevoked: true,
          isActive: false,
          stops: [],
          travelMode: 'DRIVING',
          totalDestinations: 0,
        };
      }
      if (res.ok) {
        const json = await res.json();
        if (json.share) {
          return json.share as SharedTripData;
        }
      }
    } catch {}
  }
  return null;
}

/**
 * Revokes an existing shared trip link on the backend
 */
export async function revokeTripShare(
  shareId: string,
  token?: string | null,
  userId?: string | null
): Promise<boolean> {
  const cleanId = (shareId || '').trim();
  if (!cleanId) return false;

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${backendUrl}/api/trips/share/${encodeURIComponent(cleanId)}/revoke`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ userId }),
      });
      if (res.ok) {
        return true;
      }
    } catch {}
  }
  return false;
}

// =========================================================================
// Custom Trip Collections & Multi-Trip Management System
// =========================================================================

/**
 * Loads trip collections from localStorage with strict account isolation
 */
export function loadLocalTrips(userId?: string | null): TripCollection[] {
  try {
    const isAuth = isExplicitAuthUser(userId);
    const key = isAuth && userId ? `${TRIPS_COLLECTIONS_PREFIX}${userId.toLowerCase()}` : GLOBAL_TRIPS_COLLECTIONS_KEY;
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // Sanitize any legacy explorer names and deduplicate stops
        return parsed.map((t: TripCollection) => {
          const cleanStops = deduplicateStops(t.stops || []);
          if (t.name && (t.name.toLowerCase().includes('highlights explorer') || t.name.toLowerCase().includes('mumbai highlights'))) {
            return { ...t, name: 'My Trip', stops: cleanStops };
          }
          return { ...t, stops: cleanStops };
        });
      }
    }

    // NEVER auto-migrate unauthenticated guest / global trips into an authenticated user's account!
    if (isAuth) {
      return [];
    }

    // For unauthenticated guest only: check legacy guest storage
    const legacy = getSavedTrip(null);
    if (legacy && Array.isArray(legacy.stops) && legacy.stops.length > 0) {
      const cleanName = legacy.title && !legacy.title.toLowerCase().includes('highlights explorer')
        ? legacy.title
        : 'My Trip';
      const migratedTrip: TripCollection = {
        id: 'trip_' + Date.now(),
        userId: 'guest',
        name: cleanName,
        description: 'Active route',
        travelMode: legacy.travelMode || 'DRIVING',
        stops: deduplicateStops(legacy.stops),
        isOptimized: false,
        createdAt: legacy.lastSavedAt || new Date().toISOString(),
        updatedAt: legacy.updatedAt || new Date().toISOString(),
      };
      const initialList = [migratedTrip];
      saveLocalTrips(initialList, null);
      return initialList;
    }
  } catch (err) {
    console.warn('[RouteWise] Failed to load local trips:', err);
  }
  return [];
}

/**
 * Saves trip collections to localStorage with strict user boundary
 */
export function saveLocalTrips(trips: TripCollection[], userId?: string | null): void {
  try {
    const isAuth = isExplicitAuthUser(userId);
    const key = isAuth && userId ? `${TRIPS_COLLECTIONS_PREFIX}${userId.toLowerCase()}` : GLOBAL_TRIPS_COLLECTIONS_KEY;
    localStorage.setItem(key, JSON.stringify(trips));
    // NEVER overwrite GLOBAL_TRIPS_COLLECTIONS_KEY with an authenticated user's trips!
  } catch (err) {
    console.warn('[RouteWise] Failed to save local trips:', err);
  }
}

/**
 * Fetches all trips for the authenticated or current user from the backend API,
 * with seamless fallback to localStorage.
 */
export async function fetchUserTrips(userId?: string | null, token?: string | null): Promise<TripCollection[]> {
  const localList = loadLocalTrips(userId);

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const url = `${backendUrl}/api/user-trips${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`;
      const res = await fetch(url, { headers });

      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.trips)) {
          // Cleanse any legacy titles in trips from server and deduplicate stops
          const cleanTrips: TripCollection[] = json.trips.map((t: TripCollection) => {
            const cleanStops = deduplicateStops(t.stops || []);
            if (t.name && (t.name.toLowerCase().includes('highlights explorer') || t.name.toLowerCase().includes('mumbai highlights'))) {
              return { ...t, name: 'My Trip', stops: cleanStops };
            }
            return { ...t, stops: cleanStops };
          });

          // If server returned trips (including empty [] for a brand new user), persist locally and return
          saveLocalTrips(cleanTrips, userId);
          if (json.allTripsPreferences) {
            saveLocalAllTripsPreferences(json.allTripsPreferences, userId);
          }
          return cleanTrips;
        }
      }
    } catch {
      // Continue to next candidate
    }
  }

  return localList;
}

/**
 * Creates a new trip collection with duplicate name validation (case-insensitive)
 */
export async function createUserTrip(
  data: {
    name: string;
    description?: string;
    travelMode?: TravelMode;
    stops?: SelectedStop[];
    isOptimized?: boolean;
  },
  userId?: string | null,
  token?: string | null
): Promise<TripCollection> {
  const trimmedName = data.name.trim();
  if (!trimmedName) {
    throw new Error('Trip name is required.');
  }

  // Pre-check local trips to prevent duplicate names
  const localTrips = loadLocalTrips(userId);
  const existsLocally = localTrips.some(
    t => t.name.trim().toLowerCase() === trimmedName.toLowerCase()
  );
  if (existsLocally) {
    throw new Error(`You already have a trip named "${trimmedName}". Please choose a different name.`);
  }

  const cleanStops = deduplicateStops(data.stops || []);
  const newTrip: TripCollection = {
    id: 'trip_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
    userId: userId || 'default',
    name: trimmedName,
    description: data.description?.trim() || '',
    travelMode: data.travelMode || 'DRIVING',
    stops: cleanStops,
    isOptimized: Boolean(data.isOptimized),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Try backend creation
  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${backendUrl}/api/user-trips`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...data,
          stops: cleanStops,
          userId: userId || undefined,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.trip) {
          const created = json.trip as TripCollection;
          const updatedList = [created, ...localTrips.filter(t => t.id !== created.id)];
          saveLocalTrips(updatedList, userId);
          return created;
        }
      } else {
        const json = await res.json().catch(() => ({}));
        if (json.error) {
          throw new Error(json.error);
        }
      }
    } catch (err: any) {
      if (err.message && err.message.includes('already have a trip')) {
        throw err;
      }
      // If network error, continue with local creation
    }
  }

  // Fallback to local persistence
  const updatedList = [newTrip, ...localTrips];
  saveLocalTrips(updatedList, userId);
  return newTrip;
}

/**
 * Updates a trip collection (name, description, stops, travelMode, etc.)
 */
export async function updateUserTrip(
  tripId: string,
  updates: Partial<TripCollection>,
  userId?: string | null,
  token?: string | null
): Promise<TripCollection> {
  const localTrips = loadLocalTrips(userId);
  const targetIndex = localTrips.findIndex(t => t.id === tripId);

  // If renaming, check case-insensitive uniqueness against other trips
  if (updates.name) {
    const trimmed = updates.name.trim();
    if (!trimmed) throw new Error('Trip name cannot be empty.');
    const duplicate = localTrips.some(
      t => t.id !== tripId && t.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`You already have another trip named "${trimmed}". Please choose a different name.`);
    }
    updates.name = trimmed;
  }

  if (updates.stops) {
    updates.stops = deduplicateStops(updates.stops);
  }

  // Try backend update
  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${backendUrl}/api/user-trips/${tripId}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ...updates,
          userId: userId || undefined,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.trip) {
          const updatedTrip = json.trip as TripCollection;
          const newList = targetIndex >= 0
            ? localTrips.map(t => (t.id === tripId ? updatedTrip : t))
            : [updatedTrip, ...localTrips];
          saveLocalTrips(newList, userId);
          return updatedTrip;
        }
      } else {
        const json = await res.json().catch(() => ({}));
        if (json.error) throw new Error(json.error);
      }
    } catch (err: any) {
      if (err.message && err.message.includes('already have')) throw err;
    }
  }

  // Local fallback
  const existing = (targetIndex >= 0 ? localTrips[targetIndex] : null) || {
    id: tripId,
    userId: userId || 'default',
    name: 'My Trip',
    travelMode: 'DRIVING',
    stops: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const updated: TripCollection = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  const updatedList = targetIndex >= 0
    ? localTrips.map(t => (t.id === tripId ? updated : t))
    : [updated, ...localTrips];

  saveLocalTrips(updatedList, userId);
  return updated;
}

/**
 * Deletes a trip collection
 */
export async function deleteUserTrip(
  tripId: string,
  userId?: string | null,
  token?: string | null
): Promise<void> {
  const localTrips = loadLocalTrips(userId);
  const updatedList = localTrips.filter(t => t.id !== tripId);
  saveLocalTrips(updatedList, userId);

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      await fetch(`${backendUrl}/api/user-trips/${tripId}`, {
        method: 'DELETE',
        headers,
      });
    } catch {}
  }
}

/**
 * Creates a shareable link for a user trip or all trips
 */
export async function createTripCollectionShare(params: {
  tripId?: string;
  isAllTrips?: boolean;
  tripName?: string;
  title?: string;
  ownerName?: string;
  userId?: string;
  stops?: SelectedStop[];
  travelMode?: TravelMode;
  token?: string | null;
}): Promise<{ shareUrl: string; shareId?: string; tripName?: string; totalDestinations: number }> {
  const { tripId, isAllTrips, tripName, title, ownerName, userId, stops, travelMode, token } = params;

  let generatedShareId: string | undefined;
  let finalTripName = tripName || (isAllTrips ? 'All Trips' : 'Shared Trip');
  let finalTotal = stops?.length || 0;

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${backendUrl}/api/trips/share`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tripId,
          isAllTrips,
          tripName,
          title,
          ownerName: ownerName || 'A Fellow Traveler',
          userId,
          stops,
          travelMode: travelMode || 'DRIVING',
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.shareId) {
          generatedShareId = json.shareId;
          finalTripName = json.tripName || finalTripName;
          finalTotal = json.totalDestinations || finalTotal;
          break;
        }
      }
    } catch {}
  }

  const isProd = typeof window !== 'undefined' && 
    !window.location.hostname.includes('localhost') && 
    !window.location.hostname.includes('127.0.0.1');
  const baseDomain = isProd ? 'https://vazhikatti-route.vercel.app' : window.location.origin;

  let fallbackB64 = '';
  if (stops && stops.length > 0) {
    const fallbackUrl = encodeTripToUrl(title || finalTripName, travelMode || 'DRIVING', stops, 'All States');
    const match = fallbackUrl.match(/trip=([^&]+)/);
    if (match) fallbackB64 = match[1];
  }

  let finalShareUrl: string;
  if (generatedShareId) {
    // Clean short URL format: https://vazhikatti-route.vercel.app/s/a8K2pQ
    finalShareUrl = `${baseDomain}/s/${generatedShareId}`;
  } else if (fallbackB64) {
    finalShareUrl = `${baseDomain}/s/preview?trip=${fallbackB64}`;
  } else {
    finalShareUrl = `${baseDomain}/dashboard`;
  }

  return {
    shareUrl: finalShareUrl,
    shareId: generatedShareId,
    tripName: finalTripName,
    totalDestinations: finalTotal,
  };
}

/**
 * Imports a shared trip into the current user's collections
 */
export async function importSharedTripToUser(
  shareId: string,
  customTripName?: string,
  userId?: string | null,
  token?: string | null
): Promise<{ trip?: TripCollection; importedTrips?: TripCollection[]; message: string }> {
  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${backendUrl}/api/trips/import`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          shareId,
          customTripName,
          userId,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.trip) {
          const localTrips = loadLocalTrips(userId);
          saveLocalTrips([json.trip, ...localTrips.filter(t => t.id !== json.trip.id)], userId);
          return { trip: json.trip, message: json.message || 'Trip imported successfully!' };
        } else if (Array.isArray(json.importedTrips)) {
          const localTrips = loadLocalTrips(userId);
          const combined = [...json.importedTrips, ...localTrips];
          saveLocalTrips(combined, userId);
          return { importedTrips: json.importedTrips, message: json.message || 'Trips imported successfully!' };
        }
      }
    } catch {}
  }

  throw new Error('Failed to import shared trip. Please check your connection and try again.');
}

/**
 * Loads cached All Trips preferences (global starting point & combined route order) from localStorage
 */
export function loadLocalAllTripsPreferences(userId?: string | null): AllTripsPreferences {
  try {
    const isAuth = isExplicitAuthUser(userId);
    const key = isAuth && userId ? `${ALL_TRIPS_PREFS_PREFIX}${userId.toLowerCase()}` : GLOBAL_ALL_TRIPS_PREFS_KEY;
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        globalStart:
          parsed?.globalStart && typeof parsed.globalStart.tripId === 'string' && typeof parsed.globalStart.stopId === 'string'
            ? { tripId: parsed.globalStart.tripId, stopId: parsed.globalStart.stopId }
            : null,
        allTripsOrder: Array.isArray(parsed?.allTripsOrder) ? parsed.allTripsOrder : undefined,
        allTripsOptimized: Boolean(parsed?.allTripsOptimized),
        updatedAt: parsed?.updatedAt,
      };
    }
  } catch {}
  return { globalStart: null, allTripsOptimized: false };
}

/**
 * Saves All Trips preferences (global starting point & combined route order) to localStorage
 */
export function saveLocalAllTripsPreferences(prefs: AllTripsPreferences, userId?: string | null): void {
  try {
    const isAuth = isExplicitAuthUser(userId);
    const key = isAuth && userId ? `${ALL_TRIPS_PREFS_PREFIX}${userId.toLowerCase()}` : GLOBAL_ALL_TRIPS_PREFS_KEY;
    localStorage.setItem(key, JSON.stringify(prefs));
  } catch {}
}

/**
 * Persists All Trips preferences to backend & database for cross-device sync
 */
export async function saveAllTripsPreferences(
  prefs: AllTripsPreferences,
  userId?: string | null,
  token?: string | null
): Promise<AllTripsPreferences> {
  saveLocalAllTripsPreferences(prefs, userId);

  for (const backendUrl of getBackendCandidateUrls()) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${backendUrl}/api/user-trips/preferences`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ...prefs,
          userId: userId || undefined,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.preferences) {
          saveLocalAllTripsPreferences(json.preferences, userId);
          return json.preferences as AllTripsPreferences;
        }
        return prefs;
      }
    } catch {}
  }

  throw new Error('Offline: preferences saved locally and queued for sync.');
}
