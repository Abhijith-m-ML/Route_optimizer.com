import { useCallback, useEffect, useRef, useState } from 'react';
import { geoapifyReverseGeocode } from '../services/geoapifyService';

export type LiveLocationStatus =
  | 'locating'
  | 'live'
  | 'stale'
  | 'prompt'
  | 'denied'
  | 'unavailable';

export interface LiveLocationState {
  status: LiveLocationStatus;
  locality: string | null;
  coords: { lat: number; lng: number } | null;
  requestLocation: () => void;
}

const LAST_KNOWN_KEY = 'vazhikatti_last_known_location';
const STALE_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes
const MIN_GEOCODE_MOVE_KM = 0.5; // Avoid reverse-geocoding for small GPS jitter

function approxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatLocality(geo: {
  name?: string;
  city?: string;
  state?: string;
  country?: string;
  shortAddress?: string;
}): string | null {
  const cityOrLocal = (geo.city || geo.name || '').trim();
  const state = (geo.state || '').trim();
  const country = (geo.country || '').trim();

  if (cityOrLocal && state && cityOrLocal.toLowerCase() !== state.toLowerCase()) {
    return `${cityOrLocal}, ${state}`;
  }
  if (cityOrLocal && country) {
    return `${cityOrLocal}, ${country}`;
  }
  if (cityOrLocal) return cityOrLocal;
  if (geo.shortAddress) return geo.shortAddress;
  return null;
}

interface CachedLocation {
  lat: number;
  lng: number;
  locality: string | null;
  timestamp: number;
}

function readCachedLocation(): CachedLocation | null {
  try {
    const raw = localStorage.getItem(LAST_KNOWN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.lat === 'number' &&
      typeof parsed?.lng === 'number' &&
      typeof parsed?.timestamp === 'number'
    ) {
      return parsed as CachedLocation;
    }
  } catch {}
  return null;
}

function writeCachedLocation(entry: CachedLocation) {
  try {
    localStorage.setItem(LAST_KNOWN_KEY, JSON.stringify(entry));
  } catch {}
}

export function useLiveLocation(): LiveLocationState {
  const isMountedRef = useRef(true);
  const watchIdRef = useRef<number | null>(null);
  const lastGeocodedRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastFixTimestampRef = useRef<number | null>(null);
  const cachedRef = useRef<CachedLocation | null>(null);

  const [status, setStatus] = useState<LiveLocationStatus>(() => {
    const c = readCachedLocation();
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      return c ? 'stale' : 'unavailable';
    }
    return 'locating';
  });
  const [locality, setLocality] = useState<string | null>(() => readCachedLocation()?.locality ?? null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(() => {
    const c = readCachedLocation();
    return c ? { lat: c.lat, lng: c.lng } : null;
  });

  useEffect(() => {
    const c = readCachedLocation();
    cachedRef.current = c;
    if (c && !lastGeocodedRef.current) {
      lastGeocodedRef.current = { lat: c.lat, lng: c.lng };
    }
  }, []);

  const handlePositionSuccess = useCallback(async (pos: GeolocationPosition) => {
    if (!isMountedRef.current) return;
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const now = Date.now();
    lastFixTimestampRef.current = now;
    setCoords({ lat, lng });

    const lastGeo = lastGeocodedRef.current;
    const movedEnough =
      !lastGeo || approxDistanceKm(lastGeo.lat, lastGeo.lng, lat, lng) >= MIN_GEOCODE_MOVE_KM;

    if (movedEnough || !locality) {
      lastGeocodedRef.current = { lat, lng };
      try {
        const geo = await geoapifyReverseGeocode(lat, lng);
        if (!isMountedRef.current) return;
        const formatted = formatLocality(geo) || `${lat.toFixed(3)}°, ${lng.toFixed(3)}°`;
        setLocality(formatted);
        setStatus('live');
        const entry = { lat, lng, locality: formatted, timestamp: now };
        cachedRef.current = entry;
        writeCachedLocation(entry);
      } catch {
        if (!isMountedRef.current) return;
        const fallback = `${lat.toFixed(3)}°, ${lng.toFixed(3)}°`;
        setLocality((prev) => prev || fallback);
        setStatus('live');
      }
    } else {
      setStatus('live');
      const entry = { lat, lng, locality, timestamp: now };
      cachedRef.current = entry;
      writeCachedLocation(entry);
    }
  }, [locality]);

  const handlePositionError = useCallback((err: GeolocationPositionError) => {
    if (!isMountedRef.current) return;
    if (cachedRef.current?.locality) {
      setLocality(cachedRef.current.locality);
      setStatus('stale');
      return;
    }
    if (err.code === 1) {
      setStatus('denied');
    } else {
      setStatus('unavailable');
    }
  }, []);

  const startWatching = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus(cachedRef.current?.locality ? 'stale' : 'unavailable');
      return;
    }
    if (watchIdRef.current !== null) return;

    setStatus((prev) => (prev === 'live' ? 'live' : 'locating'));

    navigator.geolocation.getCurrentPosition(
      handlePositionSuccess,
      handlePositionError,
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );

    watchIdRef.current = navigator.geolocation.watchPosition(
      handlePositionSuccess,
      handlePositionError,
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 }
    );
  }, [handlePositionSuccess, handlePositionError]);

  const stopWatching = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus(cachedRef.current?.locality ? 'stale' : 'unavailable');
      return () => {
        isMountedRef.current = false;
      };
    }

    let permObj: PermissionStatus | null = null;

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          if (!isMountedRef.current) return;
          permObj = perm;
          const applyPerm = () => {
            if (!isMountedRef.current) return;
            if (perm.state === 'granted') {
              startWatching();
            } else if (perm.state === 'denied') {
              stopWatching();
              setStatus(cachedRef.current?.locality ? 'stale' : 'denied');
            } else {
              stopWatching();
              setStatus(cachedRef.current?.locality ? 'stale' : 'prompt');
            }
          };
          applyPerm();
          perm.onchange = applyPerm;
        })
        .catch(() => {
          setStatus(cachedRef.current?.locality ? 'stale' : 'prompt');
        });
    } else {
      setStatus(cachedRef.current?.locality ? 'stale' : 'prompt');
    }

    const staleInterval = setInterval(() => {
      if (!isMountedRef.current) return;
      if (
        lastFixTimestampRef.current &&
        Date.now() - lastFixTimestampRef.current > STALE_THRESHOLD_MS
      ) {
        setStatus((prev) => (prev === 'live' ? 'stale' : prev));
      }
    }, 60000);

    return () => {
      isMountedRef.current = false;
      clearInterval(staleInterval);
      stopWatching();
      if (permObj) {
        permObj.onchange = null;
      }
    };
  }, [startWatching, stopWatching]);

  return {
    status,
    locality,
    coords,
    requestLocation: startWatching,
  };
}
