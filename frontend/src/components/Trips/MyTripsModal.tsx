import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TripCollection } from '../../types';
import { useTheme } from '../../context/ThemeContext';
import {
  X,
  Plus,
  MapPin,
  Calendar,
  Share2,
  Edit3,
  Trash2,
  Folder,
  FolderOpen,
  Check,
  ArrowUpRight,
  Layers,
  Search,
  MoreVertical,
  ArrowUpDown,
  MapPinned,
} from 'lucide-react';

interface MyTripsModalProps {
  isOpen: boolean;
  onClose: () => void;
  trips: TripCollection[];
  activeTripId: string | 'ALL';
  onSelectTrip: (tripId: string | 'ALL') => void;
  onCreateNewTrip: () => void;
  onEditTrip: (trip: TripCollection) => void;
  onShareTrip: (trip: TripCollection) => void;
  onDeleteTrip: (trip: TripCollection) => void;
  onAddPlaces?: (trip: TripCollection) => void;
}

type SortOption = 'updated' | 'created' | 'name' | 'destinations';

const COLLECTION_ACCENTS = [
  {
    iconDark: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/25',
    iconLight: 'bg-indigo-50 text-indigo-600 border-indigo-200/80',
  },
  {
    iconDark: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25',
    iconLight: 'bg-emerald-50 text-emerald-600 border-emerald-200/80',
  },
  {
    iconDark: 'bg-amber-500/15 text-amber-400 border-amber-500/25',
    iconLight: 'bg-amber-50 text-amber-600 border-amber-200/80',
  },
  {
    iconDark: 'bg-rose-500/15 text-rose-400 border-rose-500/25',
    iconLight: 'bg-rose-50 text-rose-600 border-rose-200/80',
  },
  {
    iconDark: 'bg-teal-500/15 text-teal-400 border-teal-500/25',
    iconLight: 'bg-teal-50 text-teal-600 border-teal-200/80',
  },
  {
    iconDark: 'bg-sky-500/15 text-sky-400 border-sky-500/25',
    iconLight: 'bg-sky-50 text-sky-600 border-sky-200/80',
  },
  {
    iconDark: 'bg-violet-500/15 text-violet-400 border-violet-500/25',
    iconLight: 'bg-violet-50 text-violet-600 border-violet-200/80',
  },
  {
    iconDark: 'bg-orange-500/15 text-orange-400 border-orange-500/25',
    iconLight: 'bg-orange-50 text-orange-600 border-orange-200/80',
  },
];

function getCollectionAccent(tripId: string) {
  let hash = 0;
  for (let i = 0; i < tripId.length; i++) {
    hash = (hash * 31 + tripId.charCodeAt(i)) >>> 0;
  }
  return COLLECTION_ACCENTS[hash % COLLECTION_ACCENTS.length];
}

function formatTripDate(iso?: string): string {
  if (!iso) return 'Recently';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Recently';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const MyTripsModal: React.FC<MyTripsModalProps> = ({
  isOpen,
  onClose,
  trips,
  activeTripId,
  onSelectTrip,
  onCreateNewTrip,
  onEditTrip,
  onShareTrip,
  onDeleteTrip,
  onAddPlaces,
}) => {
  const { isDark } = useTheme();
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('updated');
  const [openMenuTripId, setOpenMenuTripId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const activeMenuTripId = isOpen ? openMenuTripId : null;

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeMenuTripId) {
          setOpenMenuTripId(null);
        } else {
          onClose();
        }
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (
        activeMenuTripId &&
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuTripId(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, activeMenuTripId, onClose]);

  const totalDestinationsAllTrips = useMemo(
    () => trips.reduce((acc, t) => acc + (t.stops?.length || 0), 0),
    [trips]
  );

  const filteredAndSortedTrips = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = query
      ? trips.filter(
          (t) =>
            t.name.toLowerCase().includes(query) ||
            (t.description && t.description.toLowerCase().includes(query))
        )
      : [...trips];

    filtered.sort((a, b) => {
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      }
      if (sortBy === 'destinations') {
        const diff = (b.stops?.length || 0) - (a.stops?.length || 0);
        if (diff !== 0) return diff;
      }
      if (sortBy === 'created') {
        const bTime = new Date(b.createdAt || b.updatedAt || 0).getTime();
        const aTime = new Date(a.createdAt || a.updatedAt || 0).getTime();
        return bTime - aTime;
      }
      const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
      const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
      return bTime - aTime;
    });

    return filtered;
  }, [trips, searchQuery, sortBy]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 pt-[max(10px,env(safe-area-inset-top,0px))] pb-[max(10px,env(safe-area-inset-bottom,0px))] pl-[max(10px,env(safe-area-inset-left,0px))] pr-[max(10px,env(safe-area-inset-right,0px))] backdrop-blur-xs animate-fade-in ${
        isDark ? 'bg-slate-950/75' : 'bg-slate-900/45'
      }`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="my-trips-modal-title"
    >
      <div
        className={`w-full max-w-2xl max-h-[calc(100dvh-1.25rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] rounded-2xl border flex flex-col overflow-hidden shadow-2xl relative ${
          isDark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 sm:py-4 border-b shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200/80 bg-white'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                isDark
                  ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-400'
                  : 'bg-indigo-50 border-indigo-200/80 text-indigo-600'
              }`}
            >
              <FolderOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="my-trips-modal-title"
                className={`text-base sm:text-lg font-bold tracking-tight truncate ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                My Trips
              </h3>
              <p
                className={`text-xs truncate ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Your journeys, all in one place
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCreateNewTrip}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Trip</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close My Trips"
              className={`p-2 rounded-xl transition cursor-pointer min-w-[38px] min-h-[38px] flex items-center justify-center ${
                isDark
                  ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Overview, Create (mobile), Search & Sort Controls */}
        <div
          className={`px-4 py-3 sm:px-5 border-b shrink-0 space-y-2.5 ${
            isDark
              ? 'border-slate-800/80 bg-slate-950/40'
              : 'border-slate-200/80 bg-slate-50/70'
          }`}
        >
          {/* Compact Summary Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            <div
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border ${
                isDark
                  ? 'bg-slate-900/90 border-slate-800'
                  : 'bg-white border-slate-200/90'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  isDark
                    ? 'bg-indigo-500/15 text-indigo-400'
                    : 'bg-indigo-50 text-indigo-600'
                }`}
              >
                <Folder className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-sm sm:text-base font-bold leading-tight tabular-nums ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {trips.length}
                </p>
                <p
                  className={`text-[11px] font-medium truncate ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {trips.length === 1 ? 'Trip collection' : 'Trip collections'}
                </p>
              </div>
            </div>

            <div
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border ${
                isDark
                  ? 'bg-slate-900/90 border-slate-800'
                  : 'bg-white border-slate-200/90'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  isDark
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-emerald-50 text-emerald-600'
                }`}
              >
                <MapPinned className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-sm sm:text-base font-bold leading-tight tabular-nums ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {totalDestinationsAllTrips}
                </p>
                <p
                  className={`text-[11px] font-medium truncate ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {totalDestinationsAllTrips === 1
                    ? 'Saved destination'
                    : 'Saved destinations'}
                </p>
              </div>
            </div>
          </div>

          {/* Mobile Create New Trip Button */}
          <div className="sm:hidden">
            <button
              type="button"
              onClick={onCreateNewTrip}
              className="w-full flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Trip</span>
            </button>
          </div>

          {/* Search, Sort & All Trips Toolbar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search
                className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                  isDark ? 'text-slate-500' : 'text-slate-400'
                }`}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search trip collections..."
                aria-label="Search trip collections"
                className={`w-full rounded-xl pl-8.5 pr-8 py-2 text-xs border focus:outline-none focus:ring-2 focus:ring-indigo-500/30 transition ${
                  isDark
                    ? 'bg-slate-900 border-slate-700/80 text-white placeholder-slate-500 focus:border-indigo-500'
                    : 'bg-white border-slate-300/90 text-slate-900 placeholder-slate-400 focus:border-indigo-500'
                }`}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md transition cursor-pointer ${
                    isDark
                      ? 'text-slate-400 hover:text-white'
                      : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Sort Select */}
              <div className="relative flex-1 sm:flex-initial">
                <ArrowUpDown
                  className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  aria-label="Sort trips by"
                  className={`w-full sm:w-auto rounded-xl pl-8 pr-7 py-2 text-xs font-medium border focus:outline-none focus:ring-2 focus:ring-indigo-500/30 transition cursor-pointer ${
                    isDark
                      ? 'bg-slate-900 border-slate-700/80 text-slate-200 focus:border-indigo-500'
                      : 'bg-white border-slate-300/90 text-slate-700 focus:border-indigo-500'
                  }`}
                >
                  <option value="updated">Recently updated</option>
                  <option value="created">Recently created</option>
                  <option value="name">Name A–Z</option>
                  <option value="destinations">Number of destinations</option>
                </select>
              </div>

              {/* All Trips Button */}
              <button
                type="button"
                onClick={() => {
                  onSelectTrip('ALL');
                  onClose();
                }}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition border cursor-pointer ${
                  activeTripId === 'ALL'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : isDark
                    ? 'bg-slate-900 text-slate-200 border-slate-700/80 hover:border-slate-600 hover:text-white'
                    : 'bg-white text-slate-700 border-slate-300/90 hover:bg-slate-100 hover:text-slate-900'
                }`}
                title="Show all destinations organized by trip"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>All Trips ({totalDestinationsAllTrips})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Independent Scrollable Trip Collections List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 sm:p-5">
          {trips.length === 0 ? (
            <div
              className={`text-center py-10 px-4 rounded-2xl border border-dashed ${
                isDark
                  ? 'bg-slate-950/40 border-slate-800'
                  : 'bg-slate-50 border-slate-300/80'
              }`}
            >
              <div
                className={`w-12 h-12 rounded-2xl mx-auto mb-3 flex items-center justify-center ${
                  isDark
                    ? 'bg-slate-800/80 text-slate-400'
                    : 'bg-white border border-slate-200 text-slate-500'
                }`}
              >
                <FolderOpen className="w-6 h-6" />
              </div>
              <h4
                className={`text-sm font-bold ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                No trip collections yet
              </h4>
              <p
                className={`text-xs mt-1 max-w-sm mx-auto leading-relaxed ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Create a trip collection like &ldquo;Mumbai Weekend&rdquo; or &ldquo;South Goa&rdquo; to organize your destinations and routes.
              </p>
              <button
                type="button"
                onClick={onCreateNewTrip}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Trip</span>
              </button>
            </div>
          ) : filteredAndSortedTrips.length === 0 ? (
            <div
              className={`text-center py-10 px-4 rounded-2xl border border-dashed ${
                isDark
                  ? 'bg-slate-950/40 border-slate-800'
                  : 'bg-slate-50 border-slate-300/80'
              }`}
            >
              <Search
                className={`w-8 h-8 mx-auto mb-2.5 ${
                  isDark ? 'text-slate-600' : 'text-slate-400'
                }`}
              />
              <h4
                className={`text-sm font-bold ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                No matching trips found
              </h4>
              <p
                className={`text-xs mt-1 max-w-sm mx-auto ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                No trip collection matches &ldquo;{searchQuery}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className={`mt-3.5 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredAndSortedTrips.map((trip) => {
                const isActive = activeTripId === trip.id;
                const stopsCount = trip.stops?.length || 0;
                const accent = getCollectionAccent(trip.id);
                const isMenuOpen = activeMenuTripId === trip.id;

                const showCreated = sortBy === 'created' && Boolean(trip.createdAt);
                const dateLabel = showCreated
                  ? `Created ${formatTripDate(trip.createdAt)}`
                  : trip.updatedAt
                  ? `Updated ${formatTripDate(trip.updatedAt)}`
                  : `Created ${formatTripDate(trip.createdAt)}`;

                return (
                  <div
                    key={trip.id}
                    className={`rounded-2xl border p-3.5 flex flex-col justify-between transition-colors relative min-w-0 ${
                      isActive
                        ? isDark
                          ? 'bg-slate-950/80 border-indigo-500/70 ring-1 ring-indigo-500/25'
                          : 'bg-indigo-50/35 border-indigo-500/70 ring-1 ring-indigo-500/20'
                        : isDark
                        ? 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
                        : 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                    }`}
                  >
                    {/* Card Top: Folder Icon, Title, Active Badge & Description */}
                    <div className="min-w-0">
                      <div className="flex items-start gap-2.5 mb-2">
                        <div
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                            isDark ? accent.iconDark : accent.iconLight
                          }`}
                        >
                          <Folder className="w-4 h-4" />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h4
                              title={trip.name}
                              className={`text-sm font-bold truncate ${
                                isDark ? 'text-white' : 'text-slate-900'
                              }`}
                            >
                              {trip.name}
                            </h4>
                            {isActive && (
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                                  isDark
                                    ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35'
                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                }`}
                              >
                                <Check className="w-2.5 h-2.5" />
                                <span>Active</span>
                              </span>
                            )}
                          </div>

                          {/* Destination Count & Date */}
                          <div
                            className={`flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[11px] ${
                              isDark ? 'text-slate-400' : 'text-slate-500'
                            }`}
                          >
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                stopsCount === 0
                                  ? isDark
                                    ? 'text-slate-400'
                                    : 'text-slate-500'
                                  : isDark
                                  ? 'text-slate-200'
                                  : 'text-slate-700'
                              }`}
                            >
                              <MapPin className="w-3 h-3 shrink-0 opacity-80" />
                              <span>
                                {stopsCount === 0
                                  ? 'No destinations yet'
                                  : `${stopsCount} ${
                                      stopsCount === 1 ? 'destination' : 'destinations'
                                    }`}
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3 shrink-0 opacity-75" />
                              <span>{dateLabel}</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Optional Description */}
                      {trip.description && (
                        <p
                          className={`text-xs line-clamp-2 mb-2.5 leading-relaxed ${
                            isDark ? 'text-slate-400' : 'text-slate-600'
                          }`}
                        >
                          {trip.description}
                        </p>
                      )}

                      {/* Empty Collection Add Places Prompt */}
                      {stopsCount === 0 && (
                        <div
                          className={`mb-2.5 px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                            isDark
                              ? 'bg-slate-900/70 border-slate-800/90'
                              : 'bg-slate-50 border-slate-200/80'
                          }`}
                        >
                          <span
                            className={`text-[11px] truncate ${
                              isDark ? 'text-slate-400' : 'text-slate-600'
                            }`}
                          >
                            Start building this trip
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (onAddPlaces) {
                                onAddPlaces(trip);
                              } else {
                                onSelectTrip(trip.id);
                                onClose();
                              }
                            }}
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg transition shrink-0 cursor-pointer ${
                              isDark
                                ? 'bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                                : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                            }`}
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add places</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Card Footer: Open Trip + Share, Edit, Three-Dot Menu */}
                    <div
                      className={`flex items-center justify-between pt-2.5 mt-1 border-t gap-2 ${
                        isDark ? 'border-slate-800/80' : 'border-slate-200/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTrip(trip.id);
                          onClose();
                        }}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold transition cursor-pointer ${
                          isActive
                            ? isDark
                              ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40 hover:bg-indigo-500/30'
                              : 'bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100'
                            : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                        }`}
                      >
                        <span>Open Trip</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>

                      <div
                        className="flex items-center gap-0.5 shrink-0 relative"
                        ref={isMenuOpen ? menuContainerRef : undefined}
                      >
                        <button
                          type="button"
                          onClick={() => onShareTrip(trip)}
                          className={`p-2 rounded-lg transition cursor-pointer ${
                            isDark
                              ? 'text-slate-400 hover:text-indigo-400 hover:bg-slate-800'
                              : 'text-slate-500 hover:text-indigo-600 hover:bg-slate-100'
                          }`}
                          title="Share trip"
                          aria-label={`Share ${trip.name}`}
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditTrip(trip)}
                          className={`p-2 rounded-lg transition cursor-pointer ${
                            isDark
                              ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                              : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                          title="Edit trip"
                          aria-label={`Edit ${trip.name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuTripId((prev) =>
                              prev === trip.id ? null : trip.id
                            );
                          }}
                          className={`p-2 rounded-lg transition cursor-pointer ${
                            isMenuOpen
                              ? isDark
                                ? 'bg-slate-800 text-white'
                                : 'bg-slate-200 text-slate-900'
                              : isDark
                              ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                              : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                          title="More options"
                          aria-label={`More options for ${trip.name}`}
                          aria-expanded={isMenuOpen}
                          aria-haspopup="menu"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {isMenuOpen && (
                          <div
                            role="menu"
                            className={`absolute right-0 bottom-full mb-1.5 w-44 rounded-xl border shadow-lg py-1 z-20 ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-200'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            {onAddPlaces && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuTripId(null);
                                  onAddPlaces(trip);
                                }}
                                className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-left transition cursor-pointer ${
                                  isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                                }`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add places</span>
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuTripId(null);
                                onEditTrip(trip);
                              }}
                              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-left transition cursor-pointer ${
                                isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                              }`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit trip</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuTripId(null);
                                onShareTrip(trip);
                              }}
                              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-left transition cursor-pointer ${
                                isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                              }`}
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Share trip</span>
                            </button>
                            <div
                              className={`my-1 border-t ${
                                isDark ? 'border-slate-800' : 'border-slate-100'
                              }`}
                            />
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuTripId(null);
                                onDeleteTrip(trip);
                              }}
                              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-left transition cursor-pointer ${
                                isDark
                                  ? 'text-rose-400 hover:bg-rose-500/10'
                                  : 'text-rose-600 hover:bg-rose-50'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete trip</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
