import type { SelectedStop, TravelMode, Destination, PlaceCategory } from '../types';
import { isNativeApp, PRODUCTION_API_ORIGIN } from './platform';

// Fallback short address formatter
function formatShortAddress(address: string): string {
  if (!address) return 'India';
  const parts = address.split(',').map((p) => p.trim());
  if (parts.length >= 2) {
    return `${parts[0]}, ${parts[1]}`;
  }
  return address;
}

// Fallback high-resolution photos are not fetched for compact autocomplete suggestions

// Default fallback Geoapify API key for production stability
const FALLBACK_GEOAPIFY_KEY = '37474d11d3de48b0a71f97304ab9cff1';

/**
 * Returns the active Geoapify API Key from environment or fallback
 */
export function getGeoapifyApiKey(): string {
  if (import.meta.env.MODE === 'android' || isNativeApp()) return '';
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEOAPIFY_API_KEY) {
    const key = import.meta.env.VITE_GEOAPIFY_API_KEY.trim();
    if (key && key !== 'YOUR_GEOAPIFY_API_KEY') {
      return key;
    }
  }
  return FALLBACK_GEOAPIFY_KEY;
}

/**
 * Checks whether a valid Geoapify API key is present
 */
export function isGeoapifyConfigured(): boolean {
  if (isNativeApp()) return true;
  const key = getGeoapifyApiKey();
  return Boolean(key && key.length > 10);
}

/**
 * Returns the MapLibre style JSON URL for the chosen map theme
 */
export function getGeoapifyMapStyleUrl(theme: 'roadmap' | 'dark' | 'satellite' = 'roadmap'): string {
  if (isNativeApp()) {
    const proxyTheme = theme === 'dark' ? 'dark' : 'osm-bright';
    return `${PRODUCTION_API_ORIGIN}/api/map/style?theme=${proxyTheme}`;
  }

  const apiKey = getGeoapifyApiKey();
  if (theme === 'dark') {
    return `https://maps.geoapify.com/v1/styles/dark-matter/style.json?apiKey=${apiKey}`;
  }
  // Standard / Light mode uses Geoapify OSM Bright style as requested
  return `https://maps.geoapify.com/v1/styles/osm-bright/style.json?apiKey=${apiKey}`;
}

// In-memory caches to prevent repeated API calls and preserve quota
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const searchCache = new Map<string, { data: Destination[]; timestamp: number }>();
const reverseCache = new Map<string, { name: string; address: string; shortAddress: string; city?: string; state?: string; country?: string }>();
const routeCache = new Map<string, GeoapifyRouteResult>();

// In-flight request controller for autocomplete debounce cancellation
let activeSearchAbortController: AbortController | null = null;
let quotaExhausted = false;

export function isGeoapifyQuotaExhausted(): boolean {
  return quotaExhausted;
}

export interface GeoapifyRouteLeg {
  distanceKm: number;
  durationMinutes: number;
}

export interface GeoapifyRouteResult {
  totalDistanceKm: number;
  totalDurationMinutes: number;
  geometry: any; // GeoJSON geometry (LineString or MultiLineString)
  legs: GeoapifyRouteLeg[];
}

/**
 * Maps Geoapify categories and place types to Vazhikatti PlaceCategory
 */
function mapGeoapifyCategory(categories?: string[], name?: string): PlaceCategory {
  const cats = (categories || []).map((c) => c.toLowerCase());
  const lowerName = (name || '').toLowerCase();

  if (cats.some((c) => c.includes('religion') || c.includes('place_of_worship')) || lowerName.includes('temple') || lowerName.includes('church') || lowerName.includes('mosque')) {
    return 'spiritual';
  }
  if (cats.some((c) => c.includes('beach') || c.includes('natural.water')) || lowerName.includes('beach') || lowerName.includes('coast')) {
    return 'beach';
  }
  if (cats.some((c) => c.includes('heritage') || c.includes('tourism') || c.includes('historic') || c.includes('monument')) || lowerName.includes('fort') || lowerName.includes('palace') || lowerName.includes('museum')) {
    return 'heritage';
  }
  if (cats.some((c) => c.includes('catering') || c.includes('restaurant') || c.includes('cafe') || c.includes('food')) || lowerName.includes('restaurant') || lowerName.includes('bhojanalaya')) {
    return 'food';
  }
  if (cats.some((c) => c.includes('commercial') || c.includes('shopping') || c.includes('market') || c.includes('retail')) || lowerName.includes('market') || lowerName.includes('bazaar')) {
    return 'market';
  }
  if (cats.some((c) => c.includes('national_park') || c.includes('park') || c.includes('leisure.park')) || lowerName.includes('garden') || lowerName.includes('park')) {
    return 'nature';
  }
  return 'modern';
}

function approxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildDetailedShortAddress(props: any, primaryName: string): string {
  const seen = new Set<string>([primaryName.trim().toLowerCase()]);
  const parts: string[] = [];

  const pushUnique = (val?: string) => {
    if (!val || typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(trimmed);
  };

  pushUnique(props.street);
  pushUnique(props.suburb);
  pushUnique(props.district);
  pushUnique(props.city || props.town || props.village);
  pushUnique(props.county);
  pushUnique(props.state_district);
  pushUnique(props.state);
  pushUnique(props.country);

  if (parts.length > 0) {
    return parts.join(', ');
  }
  return formatShortAddress(props.formatted || '');
}

function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    let rowMin = dp[0];
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
      if (dp[j] < rowMin) rowMin = dp[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[b.length];
}

interface RankedCandidate {
  destination: Destination;
  resultType?: string;
  confidence: number;
  importance: number;
}

function rankAndDeduplicateGeoapifyResults(
  candidates: RankedCandidate[],
  query: string,
  biasLat?: number,
  biasLon?: number
): Destination[] {
  const q = query.trim().toLowerCase();
  const qTokens = q.split(/[\s,]+/).filter((t) => t.length >= 2);
  const isNumericQuery = /^\d+$/.test(q);

  const seenPlaceIds = new Set<string>();
  const seenCoordKeys = new Set<string>();
  const unique: RankedCandidate[] = [];

  for (const candidate of candidates) {
    const item = candidate.destination;
    const pid = item.placeId ? String(item.placeId) : '';
    const coordKey = `${item.name.trim().toLowerCase()}_${item.coordinates.lat.toFixed(2)}_${item.coordinates.lng.toFixed(2)}`;
    if ((pid && seenPlaceIds.has(pid)) || seenCoordKeys.has(coordKey)) {
      continue;
    }
    if (pid) seenPlaceIds.add(pid);
    seenCoordKeys.add(coordKey);
    unique.push(candidate);
  }

  const hasBias =
    typeof biasLat === 'number' &&
    typeof biasLon === 'number' &&
    Number.isFinite(biasLat) &&
    Number.isFinite(biasLon);

  return unique
    .map((candidate) => {
      const { destination: item, resultType, confidence, importance } = candidate;
      const nameLower = item.name.trim().toLowerCase();
      const addrLower = `${item.shortAddress || ''} ${item.address || ''}`.toLowerCase();
      const combinedLower = `${nameLower} ${addrLower}`;
      const nameWords = nameLower.split(/[\s\-_,/]+/).filter(Boolean);

      let score = 0;

      // 1. Primary textual match
      if (nameLower === q) {
        score += 1000;
      } else if (nameLower.startsWith(q)) {
        score += 650;
      } else if (nameWords.some((w) => w.startsWith(q))) {
        score += 460;
      } else if (nameLower.includes(q)) {
        score += 260;
      } else if (q.length >= 4) {
        // Spelling mistake / variation tolerance (e.g. Kundannoor vs Kundanoor, Edakara vs Edakkara)
        const bestWordDist = nameWords.reduce((minD, w) => {
          const d = boundedEditDistance(q, w, 2);
          return d < minD ? d : minD;
        }, 3);
        const fullDist = boundedEditDistance(q, nameLower, 2);
        const minDist = Math.min(bestWordDist, fullDist);
        if (minDist === 1) score += 420;
        else if (minDist === 2) score += 270;
      }

      // 2. Multi-token & explicit city/state/country relevance
      if (qTokens.length > 1) {
        let matchedTokens = 0;
        for (const token of qTokens) {
          if (combinedLower.includes(token)) {
            matchedTokens++;
            score += 140;
          }
        }
        if (matchedTokens === qTokens.length) {
          score += 220;
        }
      } else if (score === 0 && addrLower.includes(q)) {
        score += 90;
      }

      // 3. Geoapify confidence & importance signals
      if (Number.isFinite(confidence) && confidence > 0) {
        score += Math.min(confidence, 1) * 80;
      }
      if (Number.isFinite(importance) && importance > 0) {
        score += Math.min(importance, 1) * 250;
      }

      // 4. Place type weighting (cities/localities/streets/landmarks vs raw postcodes)
      if (resultType === 'city') score += 180;
      else if (resultType === 'town' || resultType === 'village' || resultType === 'suburb' || resultType === 'district') score += 70;
      else if (resultType === 'street' || resultType === 'amenity' || resultType === 'building') score += 45;
      else if (resultType === 'state') score += 50;
      else if (resultType === 'postcode' && !isNumericQuery) score -= 200;

      // 5. Geographic proximity bias (strong local boost without blocking exact global cities)
      if (hasBias) {
        const distKm = approxDistanceKm(biasLat!, biasLon!, item.coordinates.lat, item.coordinates.lng);
        score += 420 / (1 + distKm / 20);
      }

      return { item, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

/**
 * Geocoding & Autocomplete via Geoapify API (backend proxy first to protect API key)
 * Includes AbortController query cancellation, proximity bias, ranking, and short-TTL caching.
 */
export async function geoapifyAutocomplete(
  query: string,
  options: { stateBias?: string; limit?: number; biasLat?: number; biasLon?: number; signal?: AbortSignal } = {}
): Promise<Destination[]> {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 2) return [];

  const limit = Math.min(Math.max(options.limit || 8, 1), 15);
  const fetchLimit = Math.min(limit + 4, 15);
  const biasKey =
    typeof options.biasLat === 'number' && typeof options.biasLon === 'number'
      ? `${options.biasLat.toFixed(2)},${options.biasLon.toFixed(2)}`
      : '';
  const cacheKey = `${trimmed.toLowerCase()}_${options.stateBias || ''}_${biasKey}_${limit}`;

  // Check short-TTL cache first
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SEARCH_CACHE_TTL_MS) {
    return cached.data;
  }

  // Cancel prior in-flight request if user is still actively typing
  if (activeSearchAbortController) {
    activeSearchAbortController.abort();
  }
  const localController = new AbortController();
  activeSearchAbortController = localController;

  const combinedSignal = options.signal || localController.signal;
  if (options.signal) {
    options.signal.addEventListener('abort', () => localController.abort(), { once: true });
  }

  try {
    const proxyParams = new URLSearchParams({
      text: trimmed,
      limit: String(fetchLimit),
    });
    if (typeof options.biasLat === 'number' && typeof options.biasLon === 'number') {
      proxyParams.set('lat', String(options.biasLat));
      proxyParams.set('lon', String(options.biasLon));
    }

    let data: any = null;
    try {
      const proxyOrigin = isNativeApp() ? PRODUCTION_API_ORIGIN : '';
      const proxyRes = await fetch(`${proxyOrigin}/api/places/autocomplete?${proxyParams.toString()}`, {
        signal: combinedSignal,
      });
      if (proxyRes.ok) {
        data = await proxyRes.json();
      } else if (proxyRes.status === 401 || proxyRes.status === 402 || proxyRes.status === 429) {
        quotaExhausted = true;
        console.warn(`[Geoapify] Quota exceeded or invalid key (Status ${proxyRes.status}).`);
        return [];
      }
    } catch (proxyErr: any) {
      if (proxyErr?.name === 'AbortError') throw proxyErr;
    }

    // Fallback to direct Geoapify only if backend proxy is unavailable (e.g. static preview)
    if (!data) {
      if (isNativeApp()) return [];
      const apiKey = getGeoapifyApiKey();
      const hasBias = typeof options.biasLat === 'number' && typeof options.biasLon === 'number';
      const buildDirectUrl = (extraFilter?: string) => {
        const directUrl = new URL('https://api.geoapify.com/v1/geocode/autocomplete');
        directUrl.searchParams.set('text', trimmed);
        directUrl.searchParams.set('limit', String(fetchLimit));
        directUrl.searchParams.set('lang', 'en');
        directUrl.searchParams.set('apiKey', apiKey);
        if (extraFilter) directUrl.searchParams.set('filter', extraFilter);
        if (hasBias) {
          directUrl.searchParams.set('bias', `proximity:${options.biasLon},${options.biasLat}`);
        }
        return directUrl.toString();
      };

      if (hasBias && !trimmed.includes(',') && trimmed.length < 18) {
        const [localRes, globalRes] = await Promise.allSettled([
          fetch(buildDirectUrl(`circle:${options.biasLon},${options.biasLat},120000`), { signal: combinedSignal }),
          fetch(buildDirectUrl(), { signal: combinedSignal }),
        ]);
        const localFeatures =
          localRes.status === 'fulfilled' && localRes.value.ok
            ? (await localRes.value.json()).features || []
            : [];
        const globalFeatures =
          globalRes.status === 'fulfilled' && globalRes.value.ok
            ? (await globalRes.value.json()).features || []
            : [];
        data = { features: [...localFeatures, ...globalFeatures] };
      } else {
        const res = await fetch(buildDirectUrl(), { signal: combinedSignal });
        if (!res.ok) {
          if (res.status === 401 || res.status === 402 || res.status === 429) {
            quotaExhausted = true;
            console.warn(`[Geoapify] Quota exceeded or invalid key (Status ${res.status}).`);
          }
          return [];
        }
        data = await res.json();
      }
    }

    const features = Array.isArray(data?.features) ? data.features : [];

    const rawCandidates: RankedCandidate[] = features
      .map((f: any) => {
        const props = f.properties || {};
        const coords = f.geometry?.coordinates || [0, 0];
        const lng = Number(props.lon ?? coords[0]);
        const lat = Number(props.lat ?? coords[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const primaryName = props.name || props.address_line1 || props.city || props.town || props.village || trimmed;
        const shortAddr = buildDetailedShortAddress(props, primaryName);
        const formattedAddress =
          props.formatted ||
          [primaryName, shortAddr].filter(Boolean).join(', ');
        const cat = mapGeoapifyCategory(props.categories, primaryName);
        const stableId = props.place_id
          ? `geo_${props.place_id}`
          : `geo_${lat.toFixed(4)}_${lng.toFixed(4)}`;

        return {
          destination: {
            id: stableId,
            name: primaryName,
            address: formattedAddress,
            shortAddress: shortAddr,
            coordinates: { lat, lng },
            category: cat,
            photoUrl: '',
            city: props.city || props.town || props.village || props.county,
            state: props.state,
            country: props.country,
            placeId: props.place_id,
            typicalVisitDurationMinutes: 60,
          } as Destination,
          resultType: props.result_type,
          confidence: Number(props.rank?.confidence ?? 0),
          importance: Number(props.rank?.importance ?? 0),
        } as RankedCandidate;
      })
      .filter(Boolean) as RankedCandidate[];

    const ranked = rankAndDeduplicateGeoapifyResults(
      rawCandidates,
      trimmed,
      options.biasLat,
      options.biasLon
    ).slice(0, limit);

    // Cache valid results with timestamp
    if (ranked.length > 0) {
      searchCache.set(cacheKey, { data: ranked, timestamp: Date.now() });
      if (searchCache.size > 200) {
        const oldestKey = searchCache.keys().next().value;
        if (oldestKey) searchCache.delete(oldestKey);
      }
    }

    return ranked;
  } catch (err: any) {
    if (err.name === 'AbortError') {
      if (options.signal) throw err;
      return [];
    }
    console.warn('[Geoapify] Autocomplete request failed:', err);
    return [];
  }
}

/**
 * Reverse Geocoding via Geoapify API (supports local Vite proxy, production Render backend, and direct Geoapify fallback)
 */
async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Guard against SPA HTML rewrites (e.g. Vercel /* -> index.html returning 200 text/html)
    if (!contentType.includes('application/json')) return null;
    const data = await res.json();
    if (data && Array.isArray(data.features)) {
      return data;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function getReverseProxyUrls(lat: number, lng: number, apiKey: string): string[] {
  const qs = `lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`;
  if (isNativeApp()) return [`${PRODUCTION_API_ORIGIN}/api/places/reverse?${qs}`];
  const urls: string[] = [];

  if (typeof window !== 'undefined') {
    const isLocalhost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocalhost) {
      urls.push(`/api/places/reverse?${qs}`);
      urls.push(`http://localhost:5000/api/places/reverse?${qs}`);
    } else {
      const envBackend =
        typeof import.meta !== 'undefined' && import.meta.env?.VITE_BACKEND_URL
          ? import.meta.env.VITE_BACKEND_URL.trim().replace(/\/+$/, '')
          : '';
      const prodBackend =
        envBackend &&
        !envBackend.includes('localhost') &&
        !envBackend.includes('127.0.0.1')
          ? envBackend
          : PRODUCTION_API_ORIGIN;
      urls.push(`${prodBackend}/api/places/reverse?${qs}`);
    }
  }

  urls.push(`https://api.geoapify.com/v1/geocode/reverse?${qs}&apiKey=${encodeURIComponent(apiKey)}`);
  return urls;
}

export async function geoapifyReverseGeocode(
  lat: number,
  lng: number
): Promise<{
  name: string;
  locality?: string;
  address: string;
  shortAddress: string;
  city?: string;
  state?: string;
  country?: string;
  isFallback?: boolean;
}> {
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (reverseCache.has(cacheKey)) {
    return reverseCache.get(cacheKey)!;
  }

  const apiKey = getGeoapifyApiKey();
  const candidateUrls = getReverseProxyUrls(lat, lng, apiKey);

  // Try candidate endpoints with a limited retry on transient network/server failure
  let data: any = null;
  for (let attempt = 0; attempt < 2 && !data; attempt++) {
    for (const url of candidateUrls) {
      data = await fetchJsonWithTimeout(url, 8000);
      if (data?.features?.length > 0) break;
      data = null;
    }
    if (!data && attempt === 0) {
      await new Promise((r) => setTimeout(r, 450));
    }
  }

  try {
    const first = data?.features?.[0]?.properties;

    if (first) {
      const localityPart = (
        first.suburb ||
        first.neighbourhood ||
        first.quarter ||
        first.village ||
        first.town ||
        first.city_district ||
        first.district ||
        first.county ||
        first.state_district ||
        first.name ||
        first.address_line1 ||
        ''
      ).trim();
      const cityPart = (
        first.city ||
        first.town ||
        first.village ||
        first.county ||
        first.state_district ||
        ''
      ).trim();

      let resolvedName = localityPart || cityPart || first.state || first.country || '';
      if (
        localityPart &&
        cityPart &&
        localityPart.toLowerCase() !== cityPart.toLowerCase() &&
        !localityPart.toLowerCase().includes(cityPart.toLowerCase())
      ) {
        resolvedName = `${localityPart}, ${cityPart}`;
      }

      if (resolvedName) {
        const address = first.formatted || [resolvedName, first.state, first.country].filter(Boolean).join(', ');
        const regionSummary = [first.state, first.country].filter(Boolean).join(', ');
        const shortAddress =
          regionSummary ||
          (first.address_line1 && first.city ? `${first.address_line1}, ${first.city}` : formatShortAddress(address));

        const result = {
          name: resolvedName,
          locality: localityPart || cityPart || resolvedName,
          address,
          shortAddress,
          city: cityPart || undefined,
          state: first.state,
          country: first.country,
          isFallback: false,
        };

        reverseCache.set(cacheKey, result);
        return result;
      }
    }
  } catch (err) {
    console.warn('[Geoapify] Reverse geocode lookup failed:', err);
  }

  // Fallback when all lookups fail
  return {
    name: 'Selected Location',
    address: `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`,
    shortAddress: `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`,
    isFallback: true,
  };
}

/**
 * Multi-stop routing calculation via Geoapify Routing API
 */
export async function geoapifyCalculateRoute(
  stops: SelectedStop[],
  mode: TravelMode = 'DRIVING'
): Promise<GeoapifyRouteResult | null> {
  if (stops.length < 2) return null;

  // Format waypoints: lat,lng|lat,lng|...
  const waypointsStr = stops.map((s) => `${s.coordinates.lat.toFixed(6)},${s.coordinates.lng.toFixed(6)}`).join('|');
  const geoapifyMode = mode === 'WALKING' ? 'walk' : 'drive'; // Supported modes
  const cacheKey = `${waypointsStr}_${geoapifyMode}`;

  if (routeCache.has(cacheKey)) {
    return routeCache.get(cacheKey)!;
  }

  const routeQuery = `waypoints=${encodeURIComponent(waypointsStr)}&mode=${geoapifyMode}`;
  const native = isNativeApp();
  const proxyUrl = `${native ? PRODUCTION_API_ORIGIN : ''}/api/routes?${routeQuery}`;
  try {
    let res: Response;
    if (native) {
      res = await fetch(proxyUrl);
    } else {
      try {
        res = await fetch(`https://api.geoapify.com/v1/routing?${routeQuery}&apiKey=${getGeoapifyApiKey()}`);
        if (!res.ok) throw new Error(`Direct status: ${res.status}`);
      } catch {
        res = await fetch(proxyUrl);
      }
    }

    if (!res.ok) {
      console.warn(`[Geoapify Routing] API returned status ${res.status}`);
      return null;
    }

    const data = await res.json();
    const feature = data.features?.[0];
    if (!feature) return null;

    const props = feature.properties || {};
    const distanceMeters = Number(props.distance || 0);
    const durationSeconds = Number(props.time || 0);

    const totalDistanceKm = Number((distanceMeters / 1000).toFixed(1));
    const totalDurationMinutes = Math.max(1, Math.round(durationSeconds / 60));

    const legsData = Array.isArray(props.legs) ? props.legs : [];
    const legs: GeoapifyRouteLeg[] = legsData.map((leg: any) => ({
      distanceKm: Number(((leg.distance || 0) / 1000).toFixed(1)),
      durationMinutes: Math.max(1, Math.round((leg.time || 0) / 60)),
    }));

    const result: GeoapifyRouteResult = {
      totalDistanceKm,
      totalDurationMinutes,
      geometry: feature.geometry,
      legs,
    };

    routeCache.set(cacheKey, result);
    if (routeCache.size > 50) {
      const oldest = routeCache.keys().next().value;
      if (oldest) routeCache.delete(oldest);
    }

    return result;
  } catch (err) {
    console.warn('[Geoapify Routing] Route calculation failed, falling back to local geometry:', err);
    return null;
  }
}
