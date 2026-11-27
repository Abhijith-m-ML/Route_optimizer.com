import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Search, 
  X, 
  Clock, 
  MapPin, 
  Compass, 
  ArrowLeft, 
  ArrowUpRight,
  Loader2, 
  Globe2,
  Folder,
  Plus,
  Check,
  LocateFixed,
  RefreshCw,
  AlertCircle
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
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
import { loadLocalTrips, fetchUserTrips, saveLocalTrips, createUserTrip, updateUserTrip } from '../services/tripService';
import { hasDuplicateStop, findDuplicateStop, deduplicateStops } from '../utils/placeMatching';
import { calculateRouteMetrics } from '../utils/routeOptimizer';
import { MobileBottomNav } from '../components/Navigation/MobileBottomNav';
import { MyTripsModal } from '../components/Trips/MyTripsModal';
import { CreateEditTripModal } from '../components/Trips/CreateEditTripModal';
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
  const [locationStatus, setLocationStatus] = useState<LocationAccessStatus>('checking');
  const [locationStatusMsg, setLocationStatusMsg] = useState<string | null>(null);
  const [isLocatingCurrent, setIsLocatingCurrent] = useState<boolean>(false);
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
    ]);
    if (!Array.isArray(remoteTrips)) {
      throw new Error('Unable to refresh');
    }
    setTrips(remoteTrips);
    saveLocalTrips(remoteTrips, userId);
  }, [userId, user?.token, refreshUserProfile]);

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

  // Check geolocation support, permission state, and device GPS availability
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationStatus('unsupported');
      setLocationStatusMsg('Geolocation is not supported on this browser or device.');
      return;
    }

    let permStatusObj: PermissionStatus | null = null;
    const probePosition = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          setLocationStatus('granted');
          setLocationStatusMsg(null);
        },
        (err) => {
          if (err.code === 1) {
            setLocationStatus('denied');
            setLocationStatusMsg('Location permission is blocked. Enable it in your browser or device settings, then tap Retry.');
          } else if (err.code === 2) {
            setLocationStatus('unavailable');
            setLocationStatusMsg('Device location services appear to be turned off. Please turn on GPS and tap Retry.');
          } else if (err.code === 3) {
            setLocationStatus('timeout');
            setLocationStatusMsg('Location request timed out. Check your GPS signal and tap Retry.');
          }
        },
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 120000 }
      );
    };

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          permStatusObj = perm;
          const applyPerm = () => {
            if (perm.state === 'granted') {
              // Do not assume granted browser permission means device GPS is enabled
              probePosition();
            } else if (perm.state === 'denied') {
              setLocationStatus('denied');
              setLocationStatusMsg('Location permission is blocked. Enable it in your browser or device settings, then tap Retry.');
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
  }, []);

  // Derive geographic ranking bias from active collection stops, user location, or other trips
  const searchBiasCoords = useMemo(() => {
    if (selectedCollection?.stops?.length) {
      const firstStop = selectedCollection.stops[0];
      if (firstStop?.coordinates) {
        return { lat: firstStop.coordinates.lat, lng: firstStop.coordinates.lng };
      }
    }
    if (userCoords) return userCoords;
    const allStops = trips.flatMap((t) => t.stops || []);
    if (allStops.length > 0) {
      const latest = allStops[0];
      if (latest?.coordinates) {
        return { lat: latest.coordinates.lat, lng: latest.coordinates.lng };
      }
    }
    return null;
  }, [selectedCollection, userCoords, trips]);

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

  // Fetch fresh GPS coordinates and reverse-geocode via Geoapify proxy
  const resolveCurrentLocationDestination = useCallback((): Promise<Destination | null> => {
    return new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setLocationStatus('unsupported');
        setLocationStatusMsg('Geolocation is not supported on this browser or device.');
        resolve(null);
        return;
      }

      setIsLocatingCurrent(true);
      setLocationStatusMsg(null);

      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const { latitude, longitude } = pos.coords;
          setUserCoords({ lat: latitude, lng: longitude });
          setLocationStatus('granted');
          setLocationStatusMsg(null);

          let placeName = 'Current Location';
          let address = `${latitude.toFixed(5)}°, ${longitude.toFixed(5)}°`;
          let shortAddress = address;
          let city: string | undefined;
          let state: string | undefined;
          let country: string | undefined;

          try {
            const rev = await geoapifyReverseGeocode(latitude, longitude);
            if (rev) {
              placeName = rev.name && rev.name !== 'Selected Location' ? rev.name : (rev.city || 'Current Location');
              address = rev.address || address;
              shortAddress = rev.shortAddress || [rev.city, rev.state, rev.country].filter(Boolean).join(', ') || address;
              city = rev.city;
              state = rev.state;
              country = rev.country;
            }
          } catch {}

          setIsLocatingCurrent(false);
          resolve({
            id: `geo_curr_${latitude.toFixed(4)}_${longitude.toFixed(4)}`,
            placeId: `curr_${latitude.toFixed(4)}_${longitude.toFixed(4)}`,
            name: placeName,
            originalName: placeName,
            isCurrentLocation: true,
            address,
            shortAddress,
            city,
            state,
            country,
            description: 'Current GPS Location',
            coordinates: { lat: latitude, lng: longitude },
            category: 'modern',
            rating: 5.0,
            reviewsCount: 1,
            typicalVisitDurationMinutes: 30,
            photoUrl: '',
            tags: ['Current Location', 'GPS'],
          });
        },
        (err) => {
          setIsLocatingCurrent(false);
          if (err.code === 1) {
            setLocationStatus('denied');
            setLocationStatusMsg('Location permission is blocked. Enable it in your browser or device settings, then tap Retry.');
          } else if (err.code === 2) {
            setLocationStatus('unavailable');
            setLocationStatusMsg('Device location services appear to be turned off. Please turn on GPS and tap Retry.');
          } else if (err.code === 3) {
            setLocationStatus('timeout');
            setLocationStatusMsg('Location request timed out. Check your GPS signal and tap Retry.');
          } else {
            setLocationStatus('unavailable');
            setLocationStatusMsg('Could not retrieve your current location. Please try again.');
          }
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }, []);

  const handleEnableOrRetryLocation = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isLocatingCurrent) return;
    const dest = await resolveCurrentLocationDestination();
    if (dest) {
      showToast({ type: 'success', title: 'Location enabled' });
    }
  };

  const handleSelectCurrentLocation = async () => {
    if (isLocatingCurrent) return;
    if (locationStatus === 'unsupported') return;
    const dest = await resolveCurrentLocationDestination();
    if (!dest) return;
    navigate('/dashboard', {
      state: { previewDestination: dest },
    });
  };

  const handleAddCurrentLocationToCollection = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isLocatingCurrent || addingDestId) return;
    const dest = await resolveCurrentLocationDestination();
    if (!dest) return;
    await handleDirectAddToCollection(dest, e);
  };

  // Directly add a search suggestion into the currently opened collection (no modal)
  const handleDirectAddToCollection = async (destination: Destination, e: React.MouseEvent) => {
    e.stopPropagation();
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

      if (selectedCollectionIdRef.current === targetTripId) {
        showToast({ type: 'success', title: `Added to ${targetTrip.name}` });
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

  // Select a suggestion: record in history and preview on the map without auto-adding
  const handleSelectSuggestion = (destination: Destination) => {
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

    navigate('/dashboard', {
      state: { previewDestination: destination },
    });
  };

  // View destination on map (navigate to dashboard and center/focus)
  const handleViewOnMap = (destination: Destination) => {
    handleSelectSuggestion(destination);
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
                type="text"
                value={searchQuery}
                onChange={handleInputChange}
                placeholder="People and destinations"
                aria-label="Search people and destinations"
                data-testid="search-input"
                className={`w-full pl-10 pr-10 py-3 rounded-2xl text-sm font-medium border transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 ${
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
        {/* Always-Visible First Suggestion: Current Location */}
        <section aria-label="Current Location Option">
          {(() => {
            const isLocationError =
              locationStatus === 'denied' ||
              locationStatus === 'unavailable' ||
              locationStatus === 'timeout' ||
              locationStatus === 'unsupported';
            const hasCurrentLocInCollection = Boolean(
              selectedCollection &&
                userCoords &&
                selectedCollection.stops?.some(
                  (s) =>
                    s.isCurrentLocation ||
                    (Math.abs(s.coordinates.lat - userCoords.lat) < 0.001 &&
                      Math.abs(s.coordinates.lng - userCoords.lng) < 0.001)
                )
            );

            return (
              <div
                data-testid="current-location-suggestion"
                onClick={() => {
                  if (locationStatus !== 'unsupported') {
                    handleSelectCurrentLocation();
                  }
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && locationStatus !== 'unsupported') {
                    e.preventDefault();
                    handleSelectCurrentLocation();
                  }
                }}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl border transition-colors cursor-pointer ${
                  isLocationError
                    ? isDark
                      ? 'bg-amber-500/10 border-amber-500/30 hover:bg-amber-500/15 text-slate-100'
                      : 'bg-amber-50 border-amber-200 hover:bg-amber-100/70 text-slate-900'
                    : isDark
                    ? 'bg-indigo-500/10 border-indigo-500/30 hover:bg-indigo-500/15 text-slate-100'
                    : 'bg-indigo-50/80 border-indigo-200 hover:bg-indigo-100/70 text-slate-900'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                      isLocationError
                        ? 'bg-amber-500/20 text-amber-500'
                        : 'bg-emerald-500/20 text-emerald-500'
                    }`}
                  >
                    {isLocatingCurrent ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isLocationError ? (
                      <AlertCircle className="w-4 h-4" />
                    ) : (
                      <LocateFixed className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold truncate leading-snug">
                        Current Location
                      </p>
                      <span
                        className={`text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md ${
                          isLocationError
                            ? 'bg-amber-500/20 text-amber-500'
                            : 'bg-emerald-500/20 text-emerald-500'
                        }`}
                      >
                        GPS
                      </span>
                    </div>
                    <p
                      data-testid="current-location-status-text"
                      className={`text-xs mt-0.5 line-clamp-2 ${
                        isDark ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      {isLocatingCurrent
                        ? 'Obtaining your current GPS position...'
                        : locationStatusMsg
                        ? locationStatusMsg
                        : selectedCollection
                        ? `Use GPS to add your current location to "${selectedCollection.name}"`
                        : 'Use your device GPS position'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  {isLocatingCurrent ? (
                    <span className="text-[11px] font-semibold text-emerald-500">Locating...</span>
                  ) : locationStatus === 'denied' || locationStatus === 'unavailable' || locationStatus === 'timeout' ? (
                    <button
                      type="button"
                      onClick={handleEnableOrRetryLocation}
                      data-testid="retry-location-btn"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-xs transition active:scale-95"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  ) : locationStatus === 'prompt' || locationStatus === 'checking' ? (
                    <button
                      type="button"
                      onClick={handleEnableOrRetryLocation}
                      data-testid="enable-location-btn"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition active:scale-95"
                    >
                      <LocateFixed className="w-3 h-3" />
                      <span>Enable Location</span>
                    </button>
                  ) : locationStatus === 'granted' && selectedCollection ? (
                    hasCurrentLocInCollection ? (
                      <span
                        data-testid="current-location-added-badge"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30"
                      >
                        <Check className="w-3 h-3" />
                        <span>Added</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(addingDestId)}
                        onClick={handleAddCurrentLocationToCollection}
                        data-testid="current-location-add-btn"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white shadow-xs transition disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add</span>
                      </button>
                    )
                  ) : locationStatus === 'granted' ? (
                    <ArrowUpRight
                      className={`w-4 h-4 ${isDark ? 'text-indigo-400' : 'text-indigo-600'}`}
                    />
                  ) : null}
                </div>
              </div>
            );
          })()}
        </section>
        {/* VIEW 1: Google Maps-Style Compact Live Autocomplete Suggestions */}
        {hasSearched && (
          <section className="space-y-2 animate-fade-in" aria-label="Search Suggestions">
            {searchError ? (
              <div
                className={`text-center py-8 px-4 rounded-2xl border ${
                  isDark ? 'bg-slate-900/50 border-slate-800 text-slate-300' : 'bg-white border-slate-200 text-slate-700 shadow-xs'
                }`}
              >
                <p className="text-xs font-semibold">{searchError}</p>
              </div>
            ) : searchResults.length === 0 && !isSearching ? (
              <div
                className={`text-center py-10 px-4 rounded-2xl border ${
                  isDark ? 'bg-slate-900/40 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
                }`}
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center mx-auto mb-2.5">
                  <Globe2 className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-bold">No matching places found</h3>
                <p className="text-xs text-slate-400 max-w-xs mx-auto mt-1 leading-relaxed">
                  No results for "{searchQuery}". Try another village, city, landmark, or address.
                </p>
              </div>
            ) : (
              <div
                data-testid="search-suggestions-list"
                className={`rounded-2xl border divide-y overflow-hidden shadow-xs overscroll-contain ${
                  isDark
                    ? 'bg-slate-900/80 border-slate-800 divide-slate-800/80'
                    : 'bg-white border-slate-200 divide-slate-100'
                }`}
              >
                {searchResults.slice(0, 8).map((dest) => {
                  const secondaryText = dest.shortAddress || dest.address;

                  const isAlreadyInCollection = selectedCollection
                    ? hasDuplicateStop(selectedCollection.stops, dest) ||
                      Boolean(findDuplicateStop(selectedCollection.stops, dest))
                    : false;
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

                      {selectedCollection ? (
                        isAlreadyInCollection ? (
                          <span
                            data-testid="collection-already-added-badge"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 flex-shrink-0"
                          >
                            <Check className="w-3 h-3" />
                            <span>Added</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(addingDestId)}
                            onClick={(e) => handleDirectAddToCollection(dest, e)}
                            data-testid="collection-direct-add-btn"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white shadow-xs transition disabled:opacity-50 flex-shrink-0"
                          >
                            {isAddingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            <span>Add</span>
                          </button>
                        )
                      ) : (
                        <ArrowUpRight
                          className={`w-4 h-4 flex-shrink-0 ${
                            isDark ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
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
        activeTripId="ALL"
        onSelectTrip={() => {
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
        onOpenProfile={() => setIsSettingsOpen(true)}
        tripsCount={trips.length}
      />

      {/* Toast Notification */}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
};
