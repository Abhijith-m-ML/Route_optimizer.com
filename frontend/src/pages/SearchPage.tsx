import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Search, 
  X, 
  Clock, 
  MapPin, 
  Compass, 
  ArrowLeft, 
  Loader2, 
  Globe2,
  Folder,
  Plus,
  Check,
  LocateFixed,
  AlertCircle,
  Pencil
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { usePWA } from '../context/PWAContext';
import type { Destination, SelectedStop, TripCollection } from '../types';
import { 
  getSearchHistory, 
  addSearchHistory, 
  removeSearchHistoryItem, 
  clearSearchHistory 
} from '../services/searchHistoryService';
import type { SearchHistoryItem } from '../services/searchHistoryService';
import { geoapifyAutocomplete, geoapifyReverseGeocode } from '../services/geoapifyService';
import { trackPlaceSearch } from '../services/analyticsService';
import {
  loadLocalTrips,
  fetchUserTrips,
  saveLocalTrips,
  createUserTrip,
  updateUserTrip,
  loadLocalAllTripsPreferences,
  saveLocalAllTripsPreferences,
  saveAllTripsPreferences,
} from '../services/tripService';
import { hasDuplicateStop, findDuplicateStop, deduplicateStops } from '../utils/placeMatching';
import { calculateRouteMetrics } from '../utils/routeOptimizer';
import { MobileBottomNav } from '../components/Navigation/MobileBottomNav';
import { MyTripsModal } from '../components/Trips/MyTripsModal';
import { CreateEditTripModal } from '../components/Trips/CreateEditTripModal';
import { AddToFileModal } from '../components/Trips/AddToFileModal';
import { SettingsModal } from '../components/Navigation/SettingsModal';
import { PullToRefreshIndicator } from '../components/Navigation/PullToRefreshIndicator';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { Toast } from '../components/Toast';
import type { ToastMessage } from '../components/Toast';

type LocationAccessStatus =
  | 'checking'
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'unsupported';

const COLLECTION_CARD_THEMES = [
  { gradientClass: 'from-amber-600 via-orange-600 to-amber-800', glowColor: 'shadow-amber-600/30' },
  { gradientClass: 'from-emerald-600 via-teal-600 to-emerald-800', glowColor: 'shadow-emerald-600/30' },
  { gradientClass: 'from-blue-600 via-indigo-600 to-blue-800', glowColor: 'shadow-blue-600/30' },
  { gradientClass: 'from-rose-600 via-pink-600 to-rose-800', glowColor: 'shadow-rose-600/30' },
  { gradientClass: 'from-cyan-600 via-blue-600 to-teal-800', glowColor: 'shadow-cyan-600/30' },
  { gradientClass: 'from-purple-600 via-fuchsia-600 to-purple-800', glowColor: 'shadow-purple-600/30' },
];

function getCollectionCardTheme(tripId: string) {
  let hash = 0;
  for (let i = 0; i < tripId.length; i++) {
    hash = (hash * 31 + tripId.charCodeAt(i)) >>> 0;
  }
  return COLLECTION_CARD_THEMES[hash % COLLECTION_CARD_THEMES.length];
}

export const SearchPage: React.FC = () => {
  const { user, refreshUserProfile } = useAuth();
  const { isDark } = useTheme();
  const { checkForUpdate, setUnsavedOperation } = usePWA();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const userId = user?.uid || user?.email || user?.displayName || 'guest';

  // Search input state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<Destination[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [resolvedCurrentLoc, setResolvedCurrentLoc] = useState<{
    name: string;
    address: string;
    shortAddress: string;
    city?: string;
    state?: string;
    country?: string;
    lat: number;
    lng: number;
    isFallback: boolean;
  } | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationAccessStatus>('checking');
  const [locationStatusMsg, setLocationStatusMsg] = useState<string | null>(null);
  const [isLocatingCurrent, setIsLocatingCurrent] = useState<boolean>(false);
  const [isLocationEnabled, setIsLocationEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(`vazhikatti_search_location_enabled_${userId}`);
      return saved !== 'false';
    } catch {
      return true;
    }
  });
  const isLocationEnabledRef = useRef<boolean>(isLocationEnabled);
  const [isSearchFocused, setIsSearchFocused] = useState<boolean>(false);
  const [addToFileDestination, setAddToFileDestination] = useState<Destination | null>(null);
  const [recentlyAddedIds, setRecentlyAddedIds] = useState<Record<string, boolean>>({});
  const [customNamePrompt, setCustomNamePrompt] = useState<{
    coords: { lat: number; lng: number };
    detectedName: string;
    address: string;
    shortAddress: string;
    city?: string;
    state?: string;
    country?: string;
    isFallback: boolean;
    mode: 'collection' | 'modal';
  } | null>(null);
  const [customPlaceNameInput, setCustomPlaceNameInput] = useState('');
  const [isRetryingLookup, setIsRetryingLookup] = useState(false);
  const userCoordsTimestampRef = useRef<number>(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const latestRequestIdRef = useRef<number>(0);

  // Selected user trip collection state
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(() =>
    searchParams.get('collectionId')
  );
  const selectedCollectionIdRef = useRef<string | null>(selectedCollectionId);
  const [addingDestId, setAddingDestId] = useState<string | null>(null);

  // Search history state
  const [searchHistory, setSearchHistory] = useState<SearchHistoryItem[]>(() => {
    return getSearchHistory(userId);
  });

  // User Trip Collections state (Files)
  const [trips, setTrips] = useState<TripCollection[]>(() => {
    return loadLocalTrips(userId);
  });

  // Other Navigation Modals
  const [isMyTripsOpen, setIsMyTripsOpen] = useState(false);
  const [isCreateTripOpen, setIsCreateTripOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const handlePullRefresh = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('Offline');
    }
    const [remoteTrips] = await Promise.all([
      fetchUserTrips(userId, user?.token),
      refreshUserProfile(),
      checkForUpdate(true),
    ]);
    if (!Array.isArray(remoteTrips)) {
      throw new Error('Unable to refresh');
    }
    setTrips(remoteTrips);
    saveLocalTrips(remoteTrips, userId);
  }, [userId, user?.token, refreshUserProfile, checkForUpdate]);

  useEffect(() => {
    const busy =
      Boolean(addingDestId) ||
      isCreateTripOpen ||
      Boolean(addToFileDestination) ||
      Boolean(customNamePrompt);
    setUnsavedOperation('search', busy);
    return () => setUnsavedOperation('search', false);
  }, [addingDestId, isCreateTripOpen, addToFileDestination, customNamePrompt, setUnsavedOperation]);

  const pullToRefresh = usePullToRefresh({
    onRefresh: handlePullRefresh,
    enabled: !isMyTripsOpen && !isCreateTripOpen && !isSettingsOpen,
  });

  const showToast = (toastMsg: Omit<ToastMessage, 'id'>) => {
    const id = Date.now().toString();
    setToast({ ...toastMsg, id });
  };

  // Synchronize remote trips for user on mount, focus, visibility change & online reconnect
  const syncUserTrips = useCallback(async () => {
    try {
      const remoteTrips = await fetchUserTrips(userId, user?.token);
      if (Array.isArray(remoteTrips)) {
        setTrips(remoteTrips);
        saveLocalTrips(remoteTrips, userId);
      }
    } catch {}
  }, [userId, user?.token]);

  useEffect(() => {
    setTrips(loadLocalTrips(userId));
    syncUserTrips();

    const handleFocus = () => syncUserTrips();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncUserTrips();
    };
    const handleOnline = () => syncUserTrips();

    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [userId, syncUserTrips]);

  const selectedCollection = useMemo(() => {
    if (!selectedCollectionId) return null;
    return trips.find((t) => t.id === selectedCollectionId) || null;
  }, [trips, selectedCollectionId]);

  useEffect(() => {
    const paramCollectionId = searchParams.get('collectionId');
    if (paramCollectionId) {
      setSelectedCollectionId(paramCollectionId);
    }
  }, [searchParams]);

  useEffect(() => {
    selectedCollectionIdRef.current = selectedCollectionId;
  }, [selectedCollectionId]);

  // Load user search history when userId changes
  useEffect(() => {
    setSearchHistory(getSearchHistory(userId));
  }, [userId]);

  // Sync location enabled preference per user
  useEffect(() => {
    isLocationEnabledRef.current = isLocationEnabled;
    try {
      localStorage.setItem(`vazhikatti_search_location_enabled_${userId}`, String(isLocationEnabled));
    } catch {}
  }, [isLocationEnabled, userId]);

  // Check geolocation support, permission state, and device GPS availability
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationStatus('unsupported');
      setLocationStatusMsg('Geolocation is not supported on this browser or device.');
      return;
    }

    if (!isLocationEnabled) {
      setUserCoords(null);
      setResolvedCurrentLoc(null);
      setIsLocatingCurrent(false);
      return;
    }

    let permStatusObj: PermissionStatus | null = null;
    const resolveLocalityOnce = async (latitude: number, longitude: number) => {
      try {
        const rev = await geoapifyReverseGeocode(latitude, longitude);
        if (!isLocationEnabledRef.current) return;
        setResolvedCurrentLoc({
          name:
            rev && !rev.isFallback && rev.name && rev.name !== 'Selected Location'
              ? rev.name
              : `GPS (${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°)`,
          address: rev?.address || `${latitude.toFixed(5)}°, ${longitude.toFixed(5)}°`,
          shortAddress:
            rev?.shortAddress ||
            [rev?.city, rev?.state, rev?.country].filter(Boolean).join(', ') ||
            `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`,
          city: rev?.city,
          state: rev?.state,
          country: rev?.country,
          lat: latitude,
          lng: longitude,
          isFallback: Boolean(rev?.isFallback),
        });
      } catch {
        if (!isLocationEnabledRef.current) return;
        setResolvedCurrentLoc({
          name: `GPS (${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°)`,
          address: `${latitude.toFixed(5)}°, ${longitude.toFixed(5)}°`,
          shortAddress: `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`,
          lat: latitude,
          lng: longitude,
          isFallback: true,
        });
      }
    };

    const probePosition = () => {
      if (!isLocationEnabledRef.current) return;
      setIsLocatingCurrent(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!isLocationEnabledRef.current) {
            setIsLocatingCurrent(false);
            return;
          }
          const { latitude, longitude } = pos.coords;
          setUserCoords({ lat: latitude, lng: longitude });
          userCoordsTimestampRef.current = Date.now();
          setLocationStatus('granted');
          setLocationStatusMsg(null);
          setIsLocatingCurrent(false);
          resolveLocalityOnce(latitude, longitude);
        },
        (err) => {
          setIsLocatingCurrent(false);
          setUserCoords(null);
          setResolvedCurrentLoc(null);
          if (err.code === 1) {
            setLocationStatus('denied');
            setLocationStatusMsg('Allow location access in your settings. Open your browser site settings or device Location Settings, then toggle ON to retry.');
          } else if (err.code === 2) {
            setLocationStatus('unavailable');
            setLocationStatusMsg('Location could not be determined. Check your device location settings and toggle ON to retry.');
          } else if (err.code === 3) {
            setLocationStatus('timeout');
            setLocationStatusMsg('Location request timed out. Toggle ON to try again.');
          } else {
            setLocationStatus('unavailable');
            setLocationStatusMsg('Location is currently unavailable.');
          }
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
      );
    };

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          permStatusObj = perm;
          const applyPerm = () => {
            if (!isLocationEnabledRef.current) return;
            if (perm.state === 'granted') {
              // Do not assume granted browser permission means device GPS is enabled
              probePosition();
            } else if (perm.state === 'denied') {
              setLocationStatus('denied');
              setLocationStatusMsg('Allow location access in your settings. Open your browser site settings or device Location Settings, then toggle ON to retry.');
            } else {
              setLocationStatus('prompt');
              setLocationStatusMsg(null);
            }
          };
          applyPerm();
          perm.onchange = applyPerm;
        })
        .catch(() => {
          setLocationStatus('prompt');
        });
    } else {
      setLocationStatus('prompt');
    }

    return () => {
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
    };
  }, [isLocationEnabled]);

  // Derive geographic ranking bias from active collection stops, user location (when enabled), or other trips
  const searchBiasCoords = useMemo(() => {
    if (selectedCollection?.stops?.length) {
      const firstStop = selectedCollection.stops[0];
      if (firstStop?.coordinates) {
        return { lat: firstStop.coordinates.lat, lng: firstStop.coordinates.lng };
      }
    }
    if (isLocationEnabled && userCoords) return userCoords;
    const allStops = trips.flatMap((t) => t.stops || []);
    if (allStops.length > 0) {
      const latest = allStops[0];
      if (latest?.coordinates) {
        return { lat: latest.coordinates.lat, lng: latest.coordinates.lng };
      }
    }
    return null;
  }, [selectedCollection, isLocationEnabled, userCoords, trips]);

  // Live debounced autocomplete execution with AbortController & stale-response guard
  const executeSearch = useCallback(async (query: string, recordToHistory = false) => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
        searchAbortRef.current = null;
      }
      setSearchResults([]);
      setHasSearched(false);
      setIsSearching(false);
      setSearchError(null);
      return;
    }

    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const requestId = ++latestRequestIdRef.current;

    setIsSearching(true);
    setHasSearched(true);
    setSearchError(null);

    try {
      const places = await geoapifyAutocomplete(trimmed, {
        limit: 8,
        biasLat: searchBiasCoords?.lat,
        biasLon: searchBiasCoords?.lng,
        signal: controller.signal,
      });

      if (controller.signal.aborted || requestId !== latestRequestIdRef.current) {
        return;
      }

      setSearchResults(places);
      trackPlaceSearch({ resultCount: places.length, source: 'search_page' });

      if (recordToHistory && places.length > 0) {
        const updated = addSearchHistory(trimmed, userId, {
          placeName: places[0]?.name,
          subtitle: places[0]?.shortAddress || places[0]?.city || places[0]?.country,
        });
        setSearchHistory(updated);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted || requestId !== latestRequestIdRef.current) {
        return;
      }
      console.warn('[SearchPage] Autocomplete failed:', err);
      setSearchResults([]);
      setSearchError('Could not load suggestions. Please check your connection and try again.');
    } finally {
      if (requestId === latestRequestIdRef.current) {
        setIsSearching(false);
      }
    }
  }, [userId, searchBiasCoords]);

  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      if (searchAbortRef.current) searchAbortRef.current.abort();
    };
  }, []);

  // Handle input changes with ~300ms debouncing & minimum 2 characters
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    const trimmed = value.trim();
    if (!trimmed || trimmed.length < 2) {
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
        searchAbortRef.current = null;
      }
      latestRequestIdRef.current++;
      setSearchResults([]);
      setHasSearched(false);
      setIsSearching(false);
      setSearchError(null);
      return;
    }

    setIsSearching(true);
    searchTimeoutRef.current = setTimeout(() => {
      executeSearch(value, false);
    }, 300);
  };

  // Handle explicit form submission (Enter key)
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    if (searchQuery.trim().length >= 2) {
      executeSearch(searchQuery, true);
    }
  };

  // Clear search input (keeps active collection open if browsing one)
  const handleClearInput = () => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
    latestRequestIdRef.current++;
    setSearchQuery('');
    setSearchResults([]);
    setHasSearched(false);
    setIsSearching(false);
    setSearchError(null);
  };

  // Exit collection view and clear collection-scoped search context
  const handleExitCollection = () => {
    handleClearInput();
    setSelectedCollectionId(null);
  };

  // Build a Destination object from GPS coordinates & reverse geocoding while preserving original coordinates
  const buildCurrentLocationDestination = useCallback(
    (
      coords: { lat: number; lng: number },
      rev: {
        name?: string;
        address?: string;
        shortAddress?: string;
        city?: string;
        state?: string;
        country?: string;
        isFallback?: boolean;
      } | null,
      customName?: string
    ): Destination => {
      const coordLabel = `GPS (${coords.lat.toFixed(4)}°, ${coords.lng.toFixed(4)}°)`;
      const detectedName =
        rev && !rev.isFallback && rev.name && rev.name !== 'Selected Location'
          ? rev.name
          : rev?.city || coordLabel;
      const trimmedCustom = customName?.trim() || '';
      const finalName = trimmedCustom || detectedName;
      const isEdited = Boolean(trimmedCustom && trimmedCustom !== detectedName);
      const address = rev?.address || `${coords.lat.toFixed(5)}°, ${coords.lng.toFixed(5)}°`;
      const shortAddress =
        rev?.shortAddress ||
        [rev?.city, rev?.state, rev?.country].filter(Boolean).join(', ') ||
        address;

      return {
        id: `geo_curr_${coords.lat.toFixed(5)}_${coords.lng.toFixed(5)}`,
        placeId: `curr_${coords.lat.toFixed(5)}_${coords.lng.toFixed(5)}`,
        name: finalName,
        originalName: detectedName,
        customName: isEdited ? trimmedCustom : undefined,
        isCurrentLocation: true,
        isCustomName: isEdited,
        address,
        shortAddress,
        city: rev?.city,
        state: rev?.state,
        country: rev?.country,
        description: 'Current GPS Location',
        coordinates: { lat: coords.lat, lng: coords.lng },
        category: 'modern',
        rating: 5.0,
        reviewsCount: 1,
        typicalVisitDurationMinutes: 30,
        photoUrl: '',
        tags: ['Current Location', 'GPS'],
      };
    },
    []
  );

  // Fetch fresh GPS coordinates and reverse-geocode via Geoapify proxy
  const resolveCurrentLocationDestination = useCallback(
    (forceFreshGps = true): Promise<{ destination: Destination | null; isFallback: boolean }> => {
      return new Promise((resolve) => {
        if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
          setLocationStatus('unsupported');
          setLocationStatusMsg('Geolocation is not supported on this browser or device.');
          resolve({ destination: null, isFallback: false });
          return;
        }

        // Reuse very recent fix (< 30s) if not forcing a brand-new GPS read
        const isFreshEnough =
          !forceFreshGps &&
          userCoords &&
          resolvedCurrentLoc &&
          Date.now() - userCoordsTimestampRef.current < 30000;

        if (isFreshEnough && userCoords && resolvedCurrentLoc) {
          resolve({
            destination: buildCurrentLocationDestination(userCoords, resolvedCurrentLoc),
            isFallback: resolvedCurrentLoc.isFallback,
          });
          return;
        }

        setIsLocatingCurrent(true);
        setLocationStatusMsg(null);

        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const { latitude, longitude } = pos.coords;
            setUserCoords({ lat: latitude, lng: longitude });
            userCoordsTimestampRef.current = Date.now();
            setLocationStatus('granted');
            setLocationStatusMsg(null);

            let rev: Awaited<ReturnType<typeof geoapifyReverseGeocode>> | null = null;
            try {
              rev = await geoapifyReverseGeocode(latitude, longitude);
            } catch {
              rev = null;
            }

            const isFallback = !rev || Boolean(rev.isFallback) || rev.name === 'Selected Location';
            const dest = buildCurrentLocationDestination({ lat: latitude, lng: longitude }, rev);

            setResolvedCurrentLoc({
              name: dest.name,
              address: dest.address,
              shortAddress: dest.shortAddress || dest.address,
              city: dest.city,
              state: dest.state,
              country: dest.country,
              lat: latitude,
              lng: longitude,
              isFallback,
            });

            setIsLocatingCurrent(false);
            resolve({ destination: dest, isFallback });
          },
          (err) => {
            setIsLocatingCurrent(false);
            if (err.code === 1) {
              setLocationStatus('denied');
              setLocationStatusMsg('Allow location access in your browser or device settings, then tap Retry.');
            } else if (err.code === 2) {
              setLocationStatus('unavailable');
              setLocationStatusMsg('Location could not be determined. Check your device location settings and tap Retry.');
            } else if (err.code === 3) {
              setLocationStatus('timeout');
              setLocationStatusMsg('Location request timed out. Tap Retry to try again.');
            } else {
              setLocationStatus('unavailable');
              setLocationStatusMsg('Could not retrieve your current location. Please try again.');
            }
            resolve({ destination: null, isFallback: false });
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: forceFreshGps ? 0 : 30000 }
        );
      });
    },
    [userCoords, resolvedCurrentLoc, buildCurrentLocationDestination]
  );

  const handleEnableOrRetryLocation = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isLocatingCurrent) return;
    setIsLocationEnabled(true);
    isLocationEnabledRef.current = true;
    const { destination } = await resolveCurrentLocationDestination(true);
    if (destination) {
      showToast({ type: 'success', title: `Location enabled: ${destination.name}` });
    } else {
      setIsLocationEnabled(false);
      isLocationEnabledRef.current = false;
    }
  };

  const handleToggleLocation = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isLocatingCurrent || locationStatus === 'unsupported') return;

    const currentlyOn = isLocationEnabled && locationStatus === 'granted' && Boolean(userCoords);
    if (currentlyOn) {
      setIsLocationEnabled(false);
      isLocationEnabledRef.current = false;
      setUserCoords(null);
      setResolvedCurrentLoc(null);
      userCoordsTimestampRef.current = 0;
      setLocationStatus('prompt');
      setLocationStatusMsg(null);
    } else {
      await handleEnableOrRetryLocation(e);
    }
  };

  const handleAddCurrentLocation = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isLocatingCurrent || addingDestId) return;

    const { destination, isFallback } = await resolveCurrentLocationDestination(true);
    if (!destination) return;

    const targetMode: 'collection' | 'modal' = selectedCollectionIdRef.current ? 'collection' : 'modal';

    setCustomPlaceNameInput(isFallback ? '' : destination.name);
    setCustomNamePrompt({
      coords: destination.coordinates,
      detectedName: destination.originalName || destination.name,
      address: destination.address,
      shortAddress: destination.shortAddress || destination.address,
      city: destination.city,
      state: destination.state,
      country: destination.country,
      isFallback,
      mode: targetMode,
    });
  };

  // Directly add a search suggestion into the currently opened collection (no modal, no redirect)
  const handleDirectAddToCollection = async (destination: Destination, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const targetTripId = selectedCollectionIdRef.current;
    if (!targetTripId || addingDestId) return;

    const targetTrip = trips.find((t) => t.id === targetTripId);
    if (!targetTrip) return;

    const isDup =
      hasDuplicateStop(targetTrip.stops, destination) ||
      Boolean(findDuplicateStop(targetTrip.stops, destination));
    if (isDup) {
      showToast({ type: 'warning', title: `Already in "${targetTrip.name}"` });
      return;
    }

    setAddingDestId(destination.id);
    try {
      const currentStops = targetTrip.stops || [];
      const newStop: SelectedStop = {
        ...destination,
        photoUrl: '',
        stopOrder: currentStops.length + 1,
        customDurationMinutes: destination.typicalVisitDurationMinutes || 60,
      };
      const nextStops = deduplicateStops([...currentStops, newStop]);
      const updatedMetrics = calculateRouteMetrics(nextStops, targetTrip.travelMode || 'DRIVING');

      const confirmedTrip = await updateUserTrip(
        targetTripId,
        {
          name: targetTrip.name,
          description: targetTrip.description,
          stops: updatedMetrics.enrichedStops,
          travelMode: targetTrip.travelMode || 'DRIVING',
          isOptimized: false,
        },
        userId,
        user?.token
      );

      setTrips((prev) => {
        const next = prev.map((t) => (t.id === targetTripId ? confirmedTrip : t));
        saveLocalTrips(next, userId);
        return next;
      });
      setRecentlyAddedIds((prev) => ({ ...prev, [destination.id]: true }));

      if (selectedCollectionIdRef.current === targetTripId) {
        showToast({ type: 'success', title: `Added ${destination.name} to ${targetTrip.name}` });
      }
    } catch (err: any) {
      showToast({
        type: 'warning',
        title: err?.message || `Failed to add to ${targetTrip.name}. Please retry.`,
      });
    } finally {
      setAddingDestId(null);
    }
  };

  // Select a trip collection to browse
  const handleSelectCollection = (collection: TripCollection) => {
    setSelectedCollectionId(collection.id);
    setSearchQuery('');
    setSearchResults([]);
    setHasSearched(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Click history item
  const handleSelectHistoryItem = (item: SearchHistoryItem) => {
    setSearchQuery(item.query);
    setSelectedCollectionId(null);
    executeSearch(item.query, true);
  };

  // Remove individual history item
  const handleRemoveHistoryItem = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const updated = removeSearchHistoryItem(id, userId);
    setSearchHistory(updated);
  };

  // Clear all history
  const handleClearAllHistory = () => {
    clearSearchHistory(userId);
    setSearchHistory([]);
  };

  const recordSuggestionToHistory = (destination: Destination) => {
    const subtitle =
      [destination.city, destination.state, destination.country]
        .filter((v, i, arr) => Boolean(v) && v !== destination.name && arr.indexOf(v) === i)
        .join(', ') ||
      destination.shortAddress ||
      destination.address;

    const updated = addSearchHistory(destination.name, userId, {
      placeName: destination.name,
      subtitle,
    });
    setSearchHistory(updated);
  };

  // Select a suggestion: record in history and add to trip collection without redirecting to Map
  const handleSelectSuggestion = (destination: Destination) => {
    recordSuggestionToHistory(destination);
    if (selectedCollectionIdRef.current) {
      handleDirectAddToCollection(destination);
    } else {
      setAddToFileDestination(destination);
    }
  };

  // View destination on map (explicit Map navigation action only)
  const handleViewOnMap = (destination: Destination) => {
    recordSuggestionToHistory(destination);
    navigate('/dashboard', {
      state: { previewDestination: destination },
    });
  };

  // Existing trip names for duplicate validation
  const existingTripNames = useMemo(() => trips.map((t) => t.name), [trips]);

  return (
    <div
      className={`min-h-[100dvh] flex flex-col font-sans transition-colors duration-200 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      <PullToRefreshIndicator {...pullToRefresh} />
      {/* Top Search Header */}
      <header
        className={`sticky top-0 z-30 pt-safe px-4 sm:px-6 py-4 pl-[max(16px,env(safe-area-inset-left,0px))] pr-[max(16px,env(safe-area-inset-right,0px))] backdrop-blur-xl border-b transition-colors duration-200 ${
          isDark
            ? 'bg-slate-950/90 border-slate-800/80'
            : 'bg-white/90 border-slate-200/90 shadow-xs'
        }`}
      >
        <div className="max-w-4xl mx-auto space-y-3">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Search
            </h1>
            {selectedCollection && (
              <button
                type="button"
                onClick={handleExitCollection}
                className={`text-xs font-bold flex items-center gap-1 px-2.5 py-1 rounded-xl transition ${
                  isDark ? 'text-indigo-400 hover:bg-slate-800' : 'text-indigo-600 hover:bg-slate-100'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>All Collections</span>
              </button>
            )}
          </div>

          {selectedCollection && (
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-400">
              <Folder className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">Searching inside "{selectedCollection.name}"</span>
            </div>
          )}

          {/* Search Input Bar */}
          <form onSubmit={handleSubmit} className="relative">
            <div className="relative flex items-center">
              <Search
                className={`absolute left-3.5 w-4 h-4 transition-colors pointer-events-none ${
                  isSearching
                    ? 'text-indigo-500 animate-pulse'
                    : isDark
                    ? 'text-slate-400'
                    : 'text-slate-500'
                }`}
              />

              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={handleInputChange}
                onFocus={() => setIsSearchFocused(true)}
                onBlur={() => {
                  // Delay blur slightly so button taps inside suggestions complete cleanly
                  setTimeout(() => {
                    if (document.activeElement !== searchInputRef.current) {
                      setIsSearchFocused(false);
                    }
                  }, 150);
                }}
                placeholder="People and destinations"
                aria-label="Search people and destinations"
                data-testid="search-input"
                className={`w-full pl-10 pr-10 py-3 rounded-2xl text-base font-medium border transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 ${
                  isDark
                    ? 'bg-slate-900 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500/50 shadow-inner'
                    : 'bg-slate-100 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-indigo-400 shadow-inner'
                }`}
              />

              {/* Clear button or spinner */}
              {isSearching ? (
                <div className="absolute right-3.5">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                </div>
              ) : searchQuery ? (
                <button
                  type="button"
                  onClick={handleClearInput}
                  className="absolute right-3 p-1 rounded-full text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 transition"
                  aria-label="Clear search input"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : null}
            </div>
          </form>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Compact Location Permission Card (Default Search Page when search input is not focused) */}
        {!isSearchFocused && !hasSearched && !selectedCollection && (
          <section aria-label="Location Permission">
            {(() => {
              const isLocationOn = isLocationEnabled && locationStatus === 'granted' && Boolean(userCoords);
              const isDenied = locationStatus === 'denied';
              const isLocating = isLocatingCurrent || (isLocationEnabled && locationStatus === 'checking');

              return (
                <div
                  data-testid="location-permission-card"
                  onClick={() => {
                    if (!isLocating && locationStatus !== 'unsupported') {
                      handleToggleLocation();
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (!isLocating && locationStatus !== 'unsupported' && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleToggleLocation();
                    }
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border transition-colors ${
                    locationStatus !== 'unsupported' ? 'cursor-pointer' : ''
                  } ${
                    isDenied
                      ? isDark
                        ? 'bg-amber-500/10 border-amber-500/30 text-slate-100'
                        : 'bg-amber-50 border-amber-200 text-slate-900'
                      : isLocationOn
                      ? isDark
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-slate-100'
                        : 'bg-emerald-50/80 border-emerald-200 text-slate-900'
                      : isDark
                      ? 'bg-slate-900/70 border-slate-800 hover:bg-slate-800/70 text-slate-100'
                      : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-900 shadow-xs'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                        isDenied
                          ? 'bg-amber-500/20 text-amber-500'
                          : isLocationOn
                          ? 'bg-emerald-500/20 text-emerald-500'
                          : 'bg-indigo-500/15 text-indigo-500'
                      }`}
                    >
                      {isLocating ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isDenied ? (
                        <AlertCircle className="w-4 h-4" />
                      ) : (
                        <LocateFixed className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold leading-snug truncate">
                        {isLocating
                          ? 'Locating...'
                          : isLocationOn
                          ? 'Location Enabled'
                          : isDenied
                          ? 'Location Access Required'
                          : 'Enable Location'}
                      </p>
                      <p
                        data-testid="current-location-status-text"
                        className={`text-[11px] mt-0.5 leading-snug ${
                          isDark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        {isLocating
                          ? 'Checking your location access...'
                          : isLocationOn
                          ? 'Your location is available'
                          : isDenied
                          ? 'Allow location access in your settings. Open your browser site settings or device Location Settings, then toggle ON to retry.'
                          : locationStatusMsg || 'Find places near you'}
                      </p>
                    </div>
                  </div>

                  {/* Modern Sliding ON/OFF Toggle Switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isLocationOn}
                    aria-label={isLocationOn ? 'Disable location access' : 'Enable location access'}
                    disabled={isLocating || locationStatus === 'unsupported'}
                    onClick={(e) => handleToggleLocation(e)}
                    data-testid="location-toggle-switch"
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-indigo-500/50 disabled:opacity-60 disabled:cursor-not-allowed ${
                      isLocationOn
                        ? 'bg-emerald-500'
                        : isDark
                        ? 'bg-slate-700'
                        : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition-transform duration-200 ease-in-out ${
                        isLocationOn ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })()}
          </section>
        )}

        {/* VIEW 1: Search Suggestions (Current Location always first on focus or query, followed by place results) */}
        {(isSearchFocused || hasSearched || searchQuery.trim().length > 0) && (
          <section
            className="space-y-2 animate-fade-in"
            aria-label="Search Suggestions"
            onMouseDown={(e) => e.preventDefault()}
          >
            <div
              data-testid="search-suggestions-list"
              className={`rounded-2xl border divide-y overflow-hidden shadow-xs overscroll-contain ${
                isDark
                  ? 'bg-slate-900/80 border-slate-800 divide-slate-800/80'
                  : 'bg-white border-slate-200 divide-slate-100'
              }`}
            >
              {/* First Suggestion Row: Current Location */}
              {(() => {
                const isGrantedWithCoords = isLocationEnabled && locationStatus === 'granted' && Boolean(userCoords);
                const isDenied = locationStatus === 'denied';
                const currentLocCandidate: Destination | null =
                  isGrantedWithCoords && userCoords
                    ? buildCurrentLocationDestination(userCoords, resolvedCurrentLoc)
                    : null;

                const isCurrentLocInSelectedCollection = Boolean(
                  selectedCollection &&
                    currentLocCandidate &&
                    (hasDuplicateStop(selectedCollection.stops, currentLocCandidate) ||
                      Boolean(findDuplicateStop(selectedCollection.stops, currentLocCandidate)))
                );
                const isCurrentLocRecentlyAdded = Boolean(
                  !selectedCollection &&
                    currentLocCandidate &&
                    recentlyAddedIds[currentLocCandidate.id]
                );

                return (
                  <div
                    data-testid="current-location-suggestion"
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors ${
                      isDark
                        ? 'bg-indigo-500/5 hover:bg-slate-800/70 text-slate-100'
                        : 'bg-indigo-50/40 hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                          isGrantedWithCoords
                            ? 'bg-emerald-500/20 text-emerald-500'
                            : isDenied
                            ? 'bg-amber-500/20 text-amber-500'
                            : 'bg-indigo-500/15 text-indigo-500'
                        }`}
                      >
                        {isLocatingCurrent ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : isDenied ? (
                          <AlertCircle className="w-4 h-4" />
                        ) : (
                          <LocateFixed className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-bold truncate leading-snug">
                            Current Location
                          </p>
                          <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-500">
                            GPS
                          </span>
                        </div>
                        <p
                          data-testid="current-location-locality"
                          className={`text-xs font-medium truncate mt-0.5 ${
                            isDark ? 'text-slate-200' : 'text-slate-700'
                          }`}
                        >
                          {isLocatingCurrent
                            ? 'Detecting location...'
                            : isGrantedWithCoords
                            ? resolvedCurrentLoc?.name ||
                              `GPS (${userCoords!.lat.toFixed(4)}°, ${userCoords!.lng.toFixed(4)}°)`
                            : isDenied
                            ? 'Location Access Required'
                            : 'Location unavailable'}
                        </p>
                        <p
                          data-testid="current-location-address"
                          className={`text-[11px] truncate ${
                            isDark ? 'text-slate-400' : 'text-slate-500'
                          }`}
                        >
                          {isLocatingCurrent
                            ? 'Retrieving GPS coordinates & place name...'
                            : isGrantedWithCoords
                            ? resolvedCurrentLoc?.address ||
                              `${userCoords!.lat.toFixed(5)}°, ${userCoords!.lng.toFixed(5)}°`
                            : isDenied
                            ? 'Allow location access in your browser or device settings'
                            : locationStatusMsg || 'Enable location to add your current position'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {!isGrantedWithCoords ? (
                        <button
                          type="button"
                          onClick={(e) => handleEnableOrRetryLocation(e)}
                          disabled={isLocatingCurrent}
                          data-testid="enable-location-suggestion-btn"
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold shadow-xs transition active:scale-95 disabled:opacity-50 ${
                            isDenied
                              ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          }`}
                        >
                          <LocateFixed className="w-3 h-3" />
                          <span>{isDenied ? 'Retry' : 'Enable Location'}</span>
                        </button>
                      ) : isCurrentLocInSelectedCollection || isCurrentLocRecentlyAdded ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            if (!selectedCollection) {
                              handleAddCurrentLocation(e);
                            } else {
                              e.stopPropagation();
                            }
                          }}
                          data-testid="current-location-added-badge"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30"
                        >
                          <Check className="w-3 h-3" />
                          <span>Added</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(addingDestId) || isLocatingCurrent}
                          onClick={handleAddCurrentLocation}
                          data-testid="current-location-add-btn"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white shadow-xs transition disabled:opacity-50"
                        >
                          {isLocatingCurrent ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          <span>Add</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Normal Search Suggestions below Current Location */}
              {hasSearched && searchError ? (
                <div className="text-center py-6 px-4">
                  <p className="text-xs font-semibold text-rose-400">{searchError}</p>
                </div>
              ) : hasSearched && searchResults.length === 0 && !isSearching ? (
                <div className="text-center py-8 px-4">
                  <Globe2 className="w-5 h-5 text-indigo-400 mx-auto mb-2" />
                  <h3 className="text-sm font-bold">No matching places found</h3>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto mt-1 leading-relaxed">
                    No results for "{searchQuery}". Try another village, city, landmark, or address.
                  </p>
                </div>
              ) : (
                hasSearched &&
                searchResults.slice(0, 8).map((dest) => {
                  const secondaryText = dest.shortAddress || dest.address;

                  const isAlreadyInCollection = selectedCollection
                    ? hasDuplicateStop(selectedCollection.stops, dest) ||
                      Boolean(findDuplicateStop(selectedCollection.stops, dest))
                    : false;
                  const isRecentlyAdded = !selectedCollection && Boolean(recentlyAddedIds[dest.id]);
                  const isAddingThis = addingDestId === dest.id;

                  return (
                    <div
                      key={dest.id}
                      onClick={() => handleSelectSuggestion(dest)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectSuggestion(dest);
                        }
                      }}
                      data-testid="search-suggestion-item"
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors cursor-pointer ${
                        isDark
                          ? 'hover:bg-slate-800/70 active:bg-slate-800 text-slate-100'
                          : 'hover:bg-slate-50 active:bg-slate-100 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                            isDark
                              ? 'bg-slate-800 text-indigo-400'
                              : 'bg-slate-100 text-indigo-600'
                          }`}
                        >
                          <MapPin className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate leading-snug">
                            {dest.name}
                          </p>
                          {secondaryText && (
                            <p
                              className={`text-xs truncate mt-0.5 ${
                                isDark ? 'text-slate-400' : 'text-slate-500'
                              }`}
                            >
                              {secondaryText}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleViewOnMap(dest);
                          }}
                          data-testid="view-on-map-btn"
                          className={`p-1.5 rounded-xl transition ${
                            isDark
                              ? 'text-slate-400 hover:text-indigo-400 hover:bg-slate-800'
                              : 'text-slate-500 hover:text-indigo-600 hover:bg-slate-100'
                          }`}
                          title="View on Map"
                          aria-label={`View ${dest.name} on Map`}
                        >
                          <Compass className="w-4 h-4" />
                        </button>

                        {isAlreadyInCollection || isRecentlyAdded ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!selectedCollection) {
                                setAddToFileDestination(dest);
                              }
                            }}
                            data-testid={
                              selectedCollection
                                ? 'collection-already-added-badge'
                                : 'search-already-added-badge'
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30"
                          >
                            <Check className="w-3 h-3" />
                            <span>Added</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(addingDestId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (selectedCollection) {
                                handleDirectAddToCollection(dest, e);
                              } else {
                                recordSuggestionToHistory(dest);
                                setAddToFileDestination(dest);
                              }
                            }}
                            data-testid={
                              selectedCollection
                                ? 'collection-direct-add-btn'
                                : 'search-add-btn'
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white shadow-xs transition disabled:opacity-50"
                          >
                            {isAddingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            <span>Add</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* VIEW 2: Selected Trip Collection Destinations View */}
        {!hasSearched && selectedCollection && (() => {
          const collectionTheme = getCollectionCardTheme(selectedCollection.id);
          const collectionStops = selectedCollection.stops || [];
          return (
            <section className="space-y-4 animate-fade-in" aria-label={`${selectedCollection.name} Places`}>
              {/* Collection Hero Banner */}
              <div
                className={`p-5 rounded-3xl bg-gradient-to-tr ${collectionTheme.gradientClass} text-white shadow-xl relative overflow-hidden`}
              >
                <div className="relative z-10 max-w-md">
                  <span className="text-[10px] font-extrabold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur-md inline-block mb-2">
                    Trip Collection
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight">
                    {selectedCollection.name}
                  </h2>
                  <p className="text-xs sm:text-sm text-white/90 mt-1 leading-relaxed">
                    {selectedCollection.description ||
                      `${collectionStops.length} ${collectionStops.length === 1 ? 'saved place' : 'saved places'} • ${selectedCollection.travelMode || 'DRIVING'}`}
                  </p>
                </div>

                {/* Watermark Folder Icon */}
                <div className="absolute -right-4 -bottom-4 opacity-20 pointer-events-none">
                  <Folder className="w-32 h-32 text-white" strokeWidth={1.5} />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <h3 className="text-sm sm:text-base font-bold tracking-tight">
                  Saved Places in {selectedCollection.name} ({collectionStops.length})
                </h3>
                <button
                  type="button"
                  onClick={handleExitCollection}
                  className="text-xs font-bold text-indigo-400 hover:text-indigo-300"
                >
                  Back to All
                </button>
              </div>

              {collectionStops.length === 0 ? (
                <div
                  className={`p-8 text-center rounded-3xl border ${
                    isDark ? 'bg-slate-900/40 border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-500 shadow-xs'
                  }`}
                >
                  <Folder className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-sm font-bold text-slate-300 dark:text-slate-200">No places saved in this collection yet</p>
                  <p className="text-xs opacity-80 mt-1">
                    Use the search bar above to find places and add them to "{selectedCollection.name}".
                  </p>
                </div>
              ) : (
                <div
                  data-testid="collection-saved-places-list"
                  className={`rounded-2xl border divide-y overflow-hidden shadow-xs ${
                    isDark
                      ? 'bg-slate-900/80 border-slate-800 divide-slate-800/80'
                      : 'bg-white border-slate-200 divide-slate-100'
                  }`}
                >
                  {collectionStops.map((dest) => {
                    const addressParts = [dest.city, dest.state, dest.country].filter(
                      (part, idx, arr) =>
                        Boolean(part) && part !== dest.name && arr.indexOf(part) === idx
                    );
                    const addressText =
                      dest.shortAddress ||
                      (addressParts.length > 0 ? addressParts.join(', ') : dest.address);

                    return (
                      <div
                        key={dest.id}
                        onClick={() => handleViewOnMap(dest)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleViewOnMap(dest);
                          }
                        }}
                        data-testid="collection-saved-place-row"
                        className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors cursor-pointer ${
                          isDark
                            ? 'hover:bg-slate-800/70 active:bg-slate-800 text-slate-100'
                            : 'hover:bg-slate-50 active:bg-slate-100 text-slate-900'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                              isDark
                                ? 'bg-slate-800 text-indigo-400'
                                : 'bg-slate-100 text-indigo-600'
                            }`}
                          >
                            <MapPin className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold truncate leading-snug">
                              {dest.name}
                            </p>
                            {addressText && (
                              <p
                                className={`text-xs truncate mt-0.5 ${
                                  isDark ? 'text-slate-400' : 'text-slate-500'
                                }`}
                              >
                                {addressText}
                              </p>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleViewOnMap(dest);
                          }}
                          className={`p-2 rounded-xl transition flex-shrink-0 ${
                            isDark
                              ? 'text-indigo-400 hover:bg-slate-800'
                              : 'text-indigo-600 hover:bg-slate-100'
                          }`}
                          title="View on Map"
                          aria-label={`View ${dest.name} on Map`}
                        >
                          <Compass className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })()}

        {/* VIEW 3: Default Overview (My Trip Collections & Search history) */}
        {!hasSearched && !selectedCollection && (
          <>
            {/* Section: My Trip Collections (User's Saved Collections) */}
            <section className="space-y-3" aria-label="My Trip Collections">
              <div className="flex items-center justify-between">
                <h2 className="text-base sm:text-lg font-bold tracking-tight">
                  My Trip Collections
                </h2>
                <span className="text-xs text-slate-400 font-medium">
                  {trips.length} {trips.length === 1 ? 'Collection' : 'Collections'}
                </span>
              </div>

              {trips.length === 0 ? (
                <div
                  data-testid="empty-collections-state"
                  className={`p-7 text-center rounded-3xl border ${
                    isDark ? 'bg-slate-900/40 border-slate-800 text-slate-300' : 'bg-white border-slate-200 text-slate-700 shadow-xs'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center mx-auto mb-3">
                    <Folder className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-bold">No trip collections yet</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Create your first trip and start exploring.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsCreateTripOpen(true)}
                    data-testid="empty-create-trip-btn"
                    className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow transition active:scale-95"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Trip</span>
                  </button>
                </div>
              ) : (
                /* Two-column grid on mobile, 3 cols on tablet */
                <div
                  data-testid="trip-collections-grid"
                  className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4"
                >
                  {trips.map((trip) => {
                    const cardTheme = getCollectionCardTheme(trip.id);
                    const stopsCount = trip.stops?.length || 0;
                    return (
                      <button
                        key={trip.id}
                        type="button"
                        onClick={() => handleSelectCollection(trip)}
                        data-testid="trip-collection-card"
                        className={`relative p-3.5 sm:p-4 rounded-3xl bg-gradient-to-tr ${cardTheme.gradientClass} text-white shadow-md ${cardTheme.glowColor} hover:shadow-lg active:scale-95 transition-all duration-200 text-left overflow-hidden group flex flex-col justify-between min-h-[115px] sm:min-h-[130px] border border-white/10`}
                      >
                        {/* Background Folder Icon */}
                        <div className="absolute -right-2 -bottom-2 opacity-25 group-hover:scale-110 transition-transform duration-300 pointer-events-none">
                          <Folder className="w-16 h-16 sm:w-18 sm:h-18 text-white" strokeWidth={1.6} />
                        </div>

                        <div className="relative z-10">
                          <span className="text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-black/20 backdrop-blur-xs inline-block">
                            {stopsCount} {stopsCount === 1 ? 'Place' : 'Places'}
                          </span>
                        </div>

                        <div className="relative z-10 mt-auto">
                          <h3 className="font-black text-sm sm:text-base tracking-tight leading-tight line-clamp-2">
                            {trip.name}
                          </h3>
                          <p className="text-[10px] text-white/80 line-clamp-1 mt-0.5">
                            Explore
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section: Search history (Recent searches) */}
            <section className="space-y-3 pt-2" aria-label="Recent searches">
              <div className="flex items-center justify-between">
                <h2 className="text-base sm:text-lg font-bold tracking-tight">
                  Recent searches
                </h2>
                {searchHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllHistory}
                    className="text-xs font-semibold text-rose-400 hover:text-rose-300 transition"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {searchHistory.length === 0 ? (
                <div
                  className={`p-6 text-center rounded-2xl border ${
                    isDark ? 'bg-slate-900/30 border-slate-800/80 text-slate-400' : 'bg-slate-100/60 border-slate-200 text-slate-500'
                  }`}
                >
                  <Clock className="w-6 h-6 mx-auto mb-2 opacity-40" />
                  <p className="text-xs font-semibold">No recent searches</p>
                  <p className="text-[11px] opacity-75 mt-0.5">
                    Places and destinations you search for will appear here.
                  </p>
                </div>
              ) : (
                <div
                  className={`rounded-2xl border divide-y overflow-hidden shadow-xs ${
                    isDark ? 'bg-slate-900/60 border-slate-800 divide-slate-800/80' : 'bg-white border-slate-200 divide-slate-100'
                  }`}
                >
                  {searchHistory.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => handleSelectHistoryItem(item)}
                      className={`flex items-center justify-between p-3.5 transition-colors cursor-pointer group ${
                        isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
                      }`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Search again for ${item.query}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${
                            isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          <Clock className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate group-hover:text-indigo-400 transition-colors">
                            {item.query}
                          </p>
                          {item.subtitle && (
                            <p className="text-[11px] text-slate-400 truncate">
                              {item.subtitle}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => handleRemoveHistoryItem(e, item.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition"
                          title="Remove from history"
                          aria-label={`Remove ${item.query} from history`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Navigation Modals */}
      <MyTripsModal
        isOpen={isMyTripsOpen}
        onClose={() => setIsMyTripsOpen(false)}
        trips={trips}
        activeTripId={loadLocalAllTripsPreferences(userId).activeTripId || 'ALL'}
        onSelectTrip={(id) => {
          const currentPrefs = loadLocalAllTripsPreferences(userId);
          const nextPrefs = {
            ...currentPrefs,
            activeTripId: id,
            updatedAt: new Date().toISOString(),
          };
          saveLocalAllTripsPreferences(nextPrefs, userId);
          saveAllTripsPreferences(nextPrefs, userId, user?.token).catch(() => {});
          setIsMyTripsOpen(false);
          navigate('/dashboard');
        }}
        onCreateNewTrip={() => {
          setIsMyTripsOpen(false);
          setIsCreateTripOpen(true);
        }}
        onEditTrip={() => {}}
        onShareTrip={() => {}}
        onDeleteTrip={() => {}}
        onAddPlaces={(trip) => {
          setIsMyTripsOpen(false);
          handleSelectCollection(trip);
        }}
      />

      <CreateEditTripModal
        isOpen={isCreateTripOpen}
        onClose={() => setIsCreateTripOpen(false)}
        onSubmit={async (data) => {
          try {
            const newTrip = await createUserTrip(
              { name: data.name, description: data.description || '', travelMode: 'DRIVING' },
              userId,
              user?.token
            );
            setTrips((prev) => [newTrip, ...prev.filter((t) => t.id !== newTrip.id)]);
            setIsCreateTripOpen(false);
            showToast({ type: 'success', title: `Created "${newTrip.name}"!` });
          } catch (err: any) {
            showToast({ type: 'warning', title: err?.message || 'Failed to create trip collection' });
          }
        }}
        existingTripNames={existingTripNames}
        isEditing={false}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        activeView="map"
        onSelectView={() => navigate('/dashboard')}
        stopsCount={trips.flatMap((t) => t.stops || []).length}
        tripsCount={trips.length}
        onOpenMyTrips={() => setIsMyTripsOpen(true)}
        onOpenShare={() => {}}
        onResetRoute={() => {}}
        onOpenHelp={() => {}}
      />

      {/* Add to Trip Collection Modal (Global Search Page — stays on Search after saving) */}
      <AddToFileModal
        isOpen={Boolean(addToFileDestination)}
        onClose={() => setAddToFileDestination(null)}
        destination={addToFileDestination}
        trips={trips}
        userId={userId}
        token={user?.token}
        onTripUpdated={(updatedTrip) => {
          setTrips((prev) => {
            const next = prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t));
            saveLocalTrips(next, userId);
            return next;
          });
          if (addToFileDestination) {
            setRecentlyAddedIds((prev) => ({ ...prev, [addToFileDestination.id]: true }));
          }
        }}
        onTripCreated={(newTrip) => {
          setTrips((prev) => {
            const next = [newTrip, ...prev.filter((t) => t.id !== newTrip.id)];
            saveLocalTrips(next, userId);
            return next;
          });
          if (addToFileDestination) {
            setRecentlyAddedIds((prev) => ({ ...prev, [addToFileDestination.id]: true }));
          }
        }}
        onSuccessToast={(msg) => showToast({ type: 'success', title: msg })}
        onWarningToast={(msg) => showToast({ type: 'warning', title: msg })}
      />

      {/* Save Current Location Dialog (Prefilled with detected place name & editable before saving) */}
      {customNamePrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 modal-overlay-safe"
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-location-name-title"
          data-testid="custom-location-name-modal"
        >
          <div
            className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl space-y-4 ${
              isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center flex-shrink-0">
                  <LocateFixed className="w-4 h-4" />
                </div>
                <h3 id="custom-location-name-title" className="text-base font-bold">
                  Save Current Location
                </h3>
              </div>

              {customNamePrompt.isFallback ? (
                <div className="space-y-1.5 pt-1">
                  <p className={`text-xs ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                    Could not look up a place name for {customNamePrompt.coords.lat.toFixed(4)}°,{' '}
                    {customNamePrompt.coords.lng.toFixed(4)}°. You can retry or enter a custom name.
                  </p>
                  <button
                    type="button"
                    disabled={isRetryingLookup}
                    onClick={async () => {
                      setIsRetryingLookup(true);
                      try {
                        const rev = await geoapifyReverseGeocode(
                          customNamePrompt.coords.lat,
                          customNamePrompt.coords.lng
                        );
                        const isStillFallback = !rev || Boolean(rev.isFallback) || rev.name === 'Selected Location';
                        if (!isStillFallback && rev) {
                          setCustomNamePrompt((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  detectedName: rev.name,
                                  address: rev.address,
                                  shortAddress: rev.shortAddress,
                                  city: rev.city,
                                  state: rev.state,
                                  country: rev.country,
                                  isFallback: false,
                                }
                              : null
                          );
                          setCustomPlaceNameInput(rev.name);
                        } else {
                          showToast({ type: 'warning', title: 'Still unable to look up address. Enter a custom name.' });
                        }
                      } finally {
                        setIsRetryingLookup(false);
                      }
                    }}
                    data-testid="retry-reverse-geocode-btn"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-400 hover:text-indigo-300 disabled:opacity-50"
                  >
                    {isRetryingLookup ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                    <span>{isRetryingLookup ? 'Detecting location...' : 'Retry lookup'}</span>
                  </button>
                </div>
              ) : (
                <div className="pt-1 space-y-1">
                  <p
                    data-testid="detected-place-name"
                    className={`text-xs font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}
                  >
                    Detected: {customNamePrompt.detectedName}
                  </p>
                  <p
                    data-testid="detected-place-address"
                    className={`text-xs leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                  >
                    {customNamePrompt.address}
                  </p>
                </div>
              )}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const dest = buildCurrentLocationDestination(
                  customNamePrompt.coords,
                  {
                    name: customNamePrompt.detectedName,
                    address: customNamePrompt.address,
                    shortAddress: customNamePrompt.shortAddress,
                    city: customNamePrompt.city,
                    state: customNamePrompt.state,
                    country: customNamePrompt.country,
                    isFallback: customNamePrompt.isFallback,
                  },
                  customPlaceNameInput.trim() || customNamePrompt.detectedName
                );
                const mode = customNamePrompt.mode;
                setCustomNamePrompt(null);
                if (mode === 'collection') {
                  await handleDirectAddToCollection(dest);
                } else {
                  setAddToFileDestination(dest);
                }
              }}
              className="space-y-3"
            >
              <div className="space-y-1">
                <label
                  htmlFor="save-current-location-input"
                  className={`text-[11px] font-semibold flex items-center gap-1.5 ${
                    isDark ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  <Pencil className="w-3 h-3 text-indigo-400" />
                  <span>Location Name</span>
                </label>
                <div className="relative flex items-center">
                  <input
                    id="save-current-location-input"
                    data-testid="save-current-location-input"
                    type="text"
                    value={customPlaceNameInput}
                    onChange={(e) => setCustomPlaceNameInput(e.target.value)}
                    placeholder={
                      customNamePrompt.isFallback
                        ? `GPS (${customNamePrompt.coords.lat.toFixed(4)}°, ${customNamePrompt.coords.lng.toFixed(4)}°)`
                        : customNamePrompt.detectedName
                    }
                    className={`w-full pl-3.5 pr-9 py-2.5 rounded-xl text-base border focus:outline-none focus:ring-2 focus:ring-indigo-500/50 ${
                      isDark
                        ? 'bg-slate-950 border-slate-800 text-white placeholder-slate-500'
                        : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400'
                    }`}
                    autoFocus
                  />
                  <Pencil
                    className={`w-3.5 h-3.5 absolute right-3 pointer-events-none ${
                      isDark ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCustomNamePrompt(null)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                    isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="save-current-location-submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition active:scale-95"
                >
                  Save Location
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (With highlighted Search tab) */}
      <MobileBottomNav
        activeTab="search"
        onSelectTab={(tab) => {
          if (tab === 'map') {
            navigate('/dashboard');
          } else if (tab === 'trips') {
            setIsMyTripsOpen(true);
          } else if (tab === 'plan') {
            navigate('/dashboard');
          }
        }}
        onOpenMyTrips={() => setIsMyTripsOpen(true)}
        onOpenProfile={() => navigate('/profile')}
        tripsCount={trips.length}
      />

      {/* Toast Notification */}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
};
