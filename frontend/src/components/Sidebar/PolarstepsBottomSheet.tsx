import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  Plus, 
  BarChart3, 
  Share2, 
  ChevronUp, 
  Sparkles, 
  Route, 
  Folder, 
  Car, 
  Navigation,
  Compass,
  ArrowRight,
  Edit2,
  Settings
} from 'lucide-react';
import type { RouteMetrics, SelectedStop, TravelMode, TripCollection } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';

export type SheetSnapPosition = 'collapsed' | 'half' | 'expanded';

export interface PolarstepsBottomSheetProps {
  stops: SelectedStop[];
  metrics?: RouteMetrics;
  isOptimized: boolean;
  onOptimizeRoute: () => void;
  trips: TripCollection[];
  activeTripId: string | 'ALL';
  onSelectTrip: (tripId: string | 'ALL') => void;
  onCreateNewTrip: () => void;
  onOpenMyTrips: () => void;
  onOpenShare: () => void;
  onOpenEditProfile?: () => void;
  onOpenSettings?: () => void;
  onOpenTripPlan?: () => void;
  onOpenStats?: () => void;
  travelMode?: TravelMode;
  initialPosition?: SheetSnapPosition;
  onPositionChange?: (position: SheetSnapPosition) => void;
  forceSnapPosition?: SheetSnapPosition | null;
}

export const PolarstepsBottomSheet: React.FC<PolarstepsBottomSheetProps> = ({
  stops,
  metrics,
  isOptimized,
  onOptimizeRoute,
  trips,
  activeTripId,
  onSelectTrip,
  onCreateNewTrip,
  onOpenMyTrips,
  onOpenShare,
  onOpenEditProfile,
  onOpenSettings,
  onOpenTripPlan,
  onOpenStats,
  travelMode: _travelMode = 'DRIVING',
  initialPosition = 'half',
  onPositionChange,
  forceSnapPosition,
}) => {
  const { user } = useAuth();
  const { isDark } = useTheme();

  // 3-position draggable snap state: 'collapsed' (~48px) | 'half' (~320px) | 'expanded' (~85vh)
  const [snapPosition, setSnapPosition] = useState<SheetSnapPosition>(initialPosition);
  const [isActivelyDragging, setIsActivelyDragging] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);

  // Backward compatibility aliases for tests and external listeners
  const isExpanded = snapPosition === 'expanded';
  const isCollapsed = snapPosition === 'collapsed' && !isActivelyDragging;
  const isHalf = snapPosition === 'half';

  // High-performance drag refs (zero React re-renders during pointer movement)
  const DRAG_THRESHOLD_PX = 6;
  const COLLAPSED_HEIGHT_PX = 48;
  const HALF_HEIGHT_PX = 320;
  const dragStartYRef = useRef<number | null>(null);
  const dragStartXRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const currentDragYRef = useRef<number>(0);
  const sheetRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef<boolean>(false);
  const hasMovedBeyondThresholdRef = useRef<boolean>(false);
  const justDraggedRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const rafPendingRef = useRef<boolean>(false);
  const baseHeightRef = useRef<number>(HALF_HEIGHT_PX);
  const targetHeightRef = useRef<number>(HALF_HEIGHT_PX);
  const maxHeightRef = useRef<number>(640);

  const isInteractiveHeaderTarget = (target: EventTarget | null): boolean => {
    if (!target || !(target instanceof Element)) return false;
    if (target.closest('[data-drag-handle="true"]')) return false;
    return Boolean(target.closest('button, a, input, select, textarea, [data-no-drag="true"]'));
  };

  // Dynamic height values for the 3 snap positions (bottom edge stays permanently anchored)
  const getHeightForPosition = (pos: SheetSnapPosition) => {
    switch (pos) {
      case 'expanded':
        return 'calc(85dvh - env(safe-area-inset-bottom, 0px))';
      case 'half':
        return `${HALF_HEIGHT_PX}px`;
      case 'collapsed':
        return `${COLLAPSED_HEIGHT_PX}px`;
    }
  };

  const getMaxSheetHeightPx = () => {
    if (typeof window === 'undefined') return 640;
    const vh = window.visualViewport?.height || window.innerHeight;
    return Math.max(HALF_HEIGHT_PX + 80, Math.min(Math.round(vh * 0.85), vh - 72));
  };

  // Clean up any pending animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  const snapTo = (newPos: SheetSnapPosition) => {
    if (sheetRef.current) {
      // Hardware-accelerated spring-like cubic bezier transition on height (bottom stays anchored)
      sheetRef.current.style.transition = 'height 0.35s cubic-bezier(0.16, 1, 0.3, 1)';
      sheetRef.current.style.height = getHeightForPosition(newPos);
    }
    setSnapPosition(newPos);
    onPositionChange?.(newPos);
  };

  // Synchronize snap position when parent requests collapse (e.g. marker selected on mobile)
  useEffect(() => {
    if (forceSnapPosition) {
      snapTo(forceSnapPosition);
    }
  }, [forceSnapPosition]);

  const toggleExpand = () => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    if (snapPosition === 'collapsed') {
      snapTo('half');
    } else if (isHalf) {
      snapTo('expanded');
    } else {
      snapTo('half');
    }
  };

  const userDisplayName = user?.displayName || user?.username || 'Traveler';
  const userInitials = (userDisplayName.split(' ').map((n) => n[0]).join('') || 'TR').slice(0, 2).toUpperCase();

  // Compute travel statistics from real stops & trips
  const travelStats = useMemo(() => {
    // Unique states/cities visited
    const visitedLocations = new Set<string>();
    stops.forEach((s) => {
      if (s.state) visitedLocations.add(s.state);
      if (s.city) visitedLocations.add(s.city);
      if (!s.state && !s.city && s.name) visitedLocations.add(s.name);
    });

    const totalDistance = metrics?.totalDistanceKm || 0;
    const totalDuration = metrics?.totalDurationMinutes || 0;

    return {
      visitedCount: Math.max(visitedLocations.size, stops.length),
      tripsCount: trips.length,
      followersCount: 124, // Community stat
      followingCount: 38,
      totalDistanceKm: totalDistance,
      totalDurationMinutes: totalDuration,
    };
  }, [stops, trips, metrics]);

  // Transition decision based on drag distance & flick velocity
  const finalizeDrag = (deltaY: number, timeMs: number) => {
    const velocity = deltaY / Math.max(timeMs, 1); // px/ms

    if (snapPosition === 'half') {
      // Swiping upward (negative delta) expands full; swiping downward (positive delta) collapses completely
      if (deltaY < -35 || velocity < -0.3) {
        snapTo('expanded');
      } else if (deltaY > 35 || velocity > 0.3) {
        snapTo('collapsed');
      } else {
        snapTo('half');
      }
    } else if (snapPosition === 'expanded') {
      // Swiping downward from expanded
      if (deltaY > 160 || velocity > 0.75) {
        snapTo('collapsed');
      } else if (deltaY > 40 || velocity > 0.3) {
        snapTo('half');
      } else {
        snapTo('expanded');
      }
    } else if (snapPosition === 'collapsed') {
      // Swiping upward from collapsed
      if (deltaY < -160 || velocity < -0.75) {
        snapTo('expanded');
      } else if (deltaY < -25 || velocity < -0.25) {
        snapTo('half');
      } else {
        snapTo('collapsed');
      }
    }
  };

  // High-performance touch gesture drag handlers (height-based update via requestAnimationFrame)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    if (isInteractiveHeaderTarget(e.target)) return;

    e.stopPropagation();
    dragStartYRef.current = e.touches[0].clientY;
    dragStartXRef.current = e.touches[0].clientX;
    dragStartTimeRef.current = performance.now();
    currentDragYRef.current = 0;
    isDraggingRef.current = false;
    hasMovedBeyondThresholdRef.current = false;
    maxHeightRef.current = getMaxSheetHeightPx();

    if (sheetRef.current) {
      baseHeightRef.current = sheetRef.current.offsetHeight;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartYRef.current === null) return;
    e.stopPropagation();

    const currentY = e.touches[0].clientY;
    const currentX = e.touches[0].clientX;
    const deltaY = currentY - dragStartYRef.current;
    const deltaX = dragStartXRef.current !== null ? currentX - dragStartXRef.current : 0;

    if (!hasMovedBeyondThresholdRef.current) {
      if (Math.abs(deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }
      // Do not hijack predominantly horizontal gestures
      if (Math.abs(deltaX) > Math.abs(deltaY)) {
        dragStartYRef.current = null;
        dragStartXRef.current = null;
        return;
      }
      hasMovedBeyondThresholdRef.current = true;
      isDraggingRef.current = true;
      setIsActivelyDragging(true);
      if (sheetRef.current) {
        // Kill CSS transition only once drag threshold is crossed
        sheetRef.current.style.transition = 'none';
      }
    }

    currentDragYRef.current = deltaY;

    const maxH = maxHeightRef.current;
    // Dragging upward (deltaY < 0) increases height; downward decreases height
    let targetH = baseHeightRef.current - deltaY;

    // Apply gentle rubber-band damping beyond outer bounds while keeping bottom anchored
    if (targetH > maxH) {
      targetH = maxH + (targetH - maxH) * 0.2;
    } else if (targetH < COLLAPSED_HEIGHT_PX) {
      targetH = Math.max(36, COLLAPSED_HEIGHT_PX - (COLLAPSED_HEIGHT_PX - targetH) * 0.2);
    }

    targetHeightRef.current = targetH;

    // Direct height update on animation frame (0 React re-renders during movement)
    if (!rafPendingRef.current) {
      rafPendingRef.current = true;
      rafIdRef.current = requestAnimationFrame(() => {
        if (sheetRef.current && isDraggingRef.current) {
          sheetRef.current.style.height = `${targetHeightRef.current}px`;
        }
        rafPendingRef.current = false;
      });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (dragStartYRef.current === null) return;
    e.stopPropagation();
    if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    rafPendingRef.current = false;

    const didDrag = hasMovedBeyondThresholdRef.current;
    const startY = dragStartYRef.current;
    isDraggingRef.current = false;
    hasMovedBeyondThresholdRef.current = false;
    dragStartYRef.current = null;
    dragStartXRef.current = null;
    setIsActivelyDragging(false);

    if (!didDrag) {
      currentDragYRef.current = 0;
      return;
    }

    justDraggedRef.current = true;
    setTimeout(() => {
      justDraggedRef.current = false;
    }, 100);

    const endY = e.changedTouches[0]?.clientY ?? startY;
    const deltaY = endY - startY;
    const timeElapsed = Math.max(performance.now() - dragStartTimeRef.current, 1);
    currentDragYRef.current = 0;

    finalizeDrag(deltaY, timeElapsed);
  };

  const handleTouchCancel = () => {
    if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
    rafPendingRef.current = false;
    const didDrag = hasMovedBeyondThresholdRef.current;
    isDraggingRef.current = false;
    hasMovedBeyondThresholdRef.current = false;
    dragStartYRef.current = null;
    dragStartXRef.current = null;
    currentDragYRef.current = 0;
    setIsActivelyDragging(false);
    if (didDrag) {
      snapTo(snapPosition);
    }
  };

  // High-performance mouse gesture drag handlers (desktop & tablets)
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return; // Left button only
    if (isInteractiveHeaderTarget(e.target)) return;

    e.stopPropagation();
    dragStartYRef.current = e.clientY;
    dragStartXRef.current = e.clientX;
    dragStartTimeRef.current = performance.now();
    currentDragYRef.current = 0;
    isDraggingRef.current = false;
    hasMovedBeyondThresholdRef.current = false;
    maxHeightRef.current = getMaxSheetHeightPx();

    if (sheetRef.current) {
      baseHeightRef.current = sheetRef.current.offsetHeight;
    }

    const onMouseMove = (moveEv: MouseEvent) => {
      if (dragStartYRef.current === null) return;
      const currentY = moveEv.clientY;
      const deltaY = currentY - dragStartYRef.current;

      if (!hasMovedBeyondThresholdRef.current) {
        if (Math.abs(deltaY) < DRAG_THRESHOLD_PX) {
          return;
        }
        hasMovedBeyondThresholdRef.current = true;
        isDraggingRef.current = true;
        setIsActivelyDragging(true);
        if (sheetRef.current) {
          sheetRef.current.style.transition = 'none';
        }
      }

      currentDragYRef.current = deltaY;

      const maxH = maxHeightRef.current;
      let targetH = baseHeightRef.current - deltaY;
      if (targetH > maxH) {
        targetH = maxH + (targetH - maxH) * 0.2;
      } else if (targetH < COLLAPSED_HEIGHT_PX) {
        targetH = Math.max(36, COLLAPSED_HEIGHT_PX - (COLLAPSED_HEIGHT_PX - targetH) * 0.2);
      }

      targetHeightRef.current = targetH;

      if (!rafPendingRef.current) {
        rafPendingRef.current = true;
        rafIdRef.current = requestAnimationFrame(() => {
          if (sheetRef.current && isDraggingRef.current) {
            sheetRef.current.style.height = `${targetHeightRef.current}px`;
          }
          rafPendingRef.current = false;
        });
      }
    };

    const onMouseUp = (upEv: MouseEvent) => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);

      if (dragStartYRef.current === null) return;
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      rafPendingRef.current = false;

      const didDrag = hasMovedBeyondThresholdRef.current;
      const startY = dragStartYRef.current;
      isDraggingRef.current = false;
      hasMovedBeyondThresholdRef.current = false;
      dragStartYRef.current = null;
      dragStartXRef.current = null;
      currentDragYRef.current = 0;
      setIsActivelyDragging(false);

      if (!didDrag) return;

      justDraggedRef.current = true;
      setTimeout(() => {
        justDraggedRef.current = false;
      }, 100);

      const deltaY = upEv.clientY - startY;
      const timeElapsed = Math.max(performance.now() - dragStartTimeRef.current, 1);

      finalizeDrag(deltaY, timeElapsed);
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mouseup', onMouseUp);
  };

  const activeTrip = useMemo(() => {
    if (activeTripId === 'ALL') return null;
    return trips.find((t) => t.id === activeTripId) || null;
  }, [trips, activeTripId]);

  // Snap position heights specification:
  // - FULLY EXPANDED: 'h-[85vh] sm:h-[88vh]'
  // - HALF EXPANDED: 'h-[38vh] min-h-[290px] max-h-[350px]'
  // - FULLY COLLAPSED: 'h-[46px] sm:h-[48px] sm:h-[50px]'
  const getSnapHeightClass = () => {
    // Keep max-h constraint while allowing dynamic height from 48px to 85vh anchored at bottom
    return 'max-h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom,0px)-env(safe-area-inset-top,0px)-0.5rem)]';
  };

  return (
    <div
      ref={sheetRef}
      data-testid="polarsteps-bottom-sheet"
      data-polarsteps-sheet="true"
      data-snap-position={snapPosition}
      className={`lg:hidden fixed inset-x-0 bottom-14 bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] z-30 flex flex-col rounded-t-[28px] sm:rounded-t-[32px] overflow-hidden will-change-transform shadow-2xl ${getSnapHeightClass()} ${
        isDark
          ? 'bg-slate-900/98 border-t border-slate-800 text-slate-100'
          : 'bg-white/98 border-t border-slate-200 text-slate-900'
      }`}
      style={{
        bottom: 'calc(3.5rem + env(safe-area-inset-bottom, 0px))',
        height: getHeightForPosition(snapPosition),
        transform: 'translate3d(0, 0, 0)',
        boxShadow: isDark
          ? '0 -10px 40px -10px rgba(0, 0, 0, 0.7)'
          : '0 -10px 40px -10px rgba(0, 0, 0, 0.12)',
        transition: isActivelyDragging ? 'none' : 'height 0.35s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* ------------------------------------------------------------- */}
      {/* Draggable Top Header Section (Handle + Profile Row)           */}
      {/* ------------------------------------------------------------- */}
      <div
        data-testid="bottom-sheet-header"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        onMouseDown={handleMouseDown}
        className="w-full pt-2 pb-1.5 px-4 flex flex-col items-center justify-center cursor-grab active:cursor-grabbing select-none flex-shrink-0 touch-none"
        style={{ touchAction: 'none' }}
        aria-label="Drag or tap to resize bottom sheet"
        aria-expanded={isExpanded}
      >
        {/* Pill handle bar */}
        <div
          data-drag-handle="true"
          onClick={toggleExpand}
          className={`w-11 h-1.5 rounded-full transition-colors cursor-pointer ${
            isDark ? 'bg-slate-700 hover:bg-slate-500' : 'bg-slate-300 hover:bg-slate-400'
          }`}
        />

        {/* State-specific header navigation & label */}
        {isCollapsed ? (
          /* FULLY COLLAPSED VIEW: Minimal indicator bar, reveals almost entire map */
          <div
            data-drag-handle="true"
            onClick={() => {
              if (!justDraggedRef.current) snapTo('half');
            }}
            className="w-full flex items-center justify-between mt-1 text-xs font-bold cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm select-none" title="India">🇮🇳</span>
              <span className="truncate font-extrabold text-[12px]">{userDisplayName}</span>
            </div>
            <div className="flex items-center gap-1 text-[11px] font-bold text-indigo-500 hover:text-indigo-400">
              <ChevronUp className="w-3.5 h-3.5" />
            </div>
          </div>
        ) : (
          /* 1. User Profile Row (Part of Draggable Header Area) */
          <div className="w-full sm:px-2 pt-2.5 pb-1 flex items-center gap-3.5">
            {/* User Avatar */}
            <div className="relative flex-shrink-0">
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={userDisplayName}
                  className="w-13 h-13 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-indigo-500/60 shadow-md pointer-events-none"
                />
              ) : (
                <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-full bg-gradient-to-tr from-indigo-600 via-blue-600 to-cyan-400 flex items-center justify-center text-white font-extrabold text-base shadow-md shadow-indigo-500/20">
                  {userInitials}
                </div>
              )}
              {onOpenEditProfile && (
                <button
                  type="button"
                  onClick={onOpenEditProfile}
                  onTouchStart={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow hover:bg-indigo-500 transition touch-manipulation"
                  title="Edit profile photo"
                  aria-label="Edit photo"
                >
                  <Edit2 className="w-2.5 h-2.5" />
                </button>
              )}
            </div>

            {/* Name & Origin Flag */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="font-extrabold text-base sm:text-lg tracking-tight truncate">
                    {userDisplayName}
                  </h3>
                  {/* Country Flag Badge (India default for Vazhikatti) */}
                  <span className="text-base select-none flex-shrink-0" title="India">
                    🇮🇳
                  </span>
                </div>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    onTouchStart={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    className={`p-2 rounded-xl transition flex-shrink-0 touch-manipulation ${
                      isDark
                        ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                    }`}
                    title="Settings & App Installation"
                    aria-label="Settings"
                    data-testid="bottom-sheet-settings-btn"
                  >
                    <Settings className="w-5 h-5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------- */}
      {/* Scrollable Sheet Body (Hidden when fully collapsed to reveal map) */}
      {/* Content scroll is completely decoupled from drag gestures */}
      {/* ------------------------------------------------------------- */}
      <div 
        className={`flex-1 overflow-y-auto px-4 sm:px-6 pb-6 pt-2 space-y-4 overscroll-contain ${
          isCollapsed ? 'hidden' : 'block'
        }`}
      >

        {/* 2. Main Action Buttons Row (Polarsteps Inspired) */}
        <div className="grid grid-cols-12 gap-2 pt-1">
          {/* Button 1: Add Trip (Primary) */}
          <button
            type="button"
            onClick={onCreateNewTrip}
            className="col-span-6 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md shadow-indigo-600/30 transition-all active:scale-[0.98]"
            aria-label="Add Trip"
          >
            <Plus className="w-4 h-4 flex-shrink-0" />
            <span className="truncate">Add Trip</span>
          </button>

          {/* Button 2: Travel Stats (Secondary) */}
          <button
            type="button"
            onClick={() => {
              if (onOpenStats) onOpenStats();
              else setShowStatsModal(true);
            }}
            className={`col-span-4 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl font-bold text-xs border transition-all active:scale-[0.98] ${
              isDark
                ? 'bg-slate-800/90 hover:bg-slate-700/90 text-slate-200 border-slate-700/80'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
            }`}
            aria-label="Travel Stats"
          >
            <BarChart3 className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
            <span className="truncate">Stats</span>
          </button>

          {/* Button 3: Find/Add Friends & Share (Icon) */}
          <button
            type="button"
            onClick={onOpenShare}
            className={`col-span-2 flex items-center justify-center py-2.5 rounded-2xl border transition-all active:scale-[0.98] ${
              isDark
                ? 'bg-slate-800/90 hover:bg-slate-700/90 text-slate-300 border-slate-700/80 hover:text-white'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 hover:text-slate-900'
            }`}
            title="Share Trips with Friends"
            aria-label="Share Trips"
          >
            <Share2 className="w-4 h-4" />
          </button>
        </div>

        {/* 3. Active Route Status Pill (if active stops exist) */}
        {stops.length > 0 && (
          <div
            className={`rounded-2xl p-3 border flex items-center justify-between gap-2.5 shadow-sm ${
              isDark
                ? 'bg-slate-800/60 border-slate-800 text-slate-200'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400 flex-shrink-0">
                <Route className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {activeTrip ? activeTrip.name : 'All Trips'}
                  </span>
                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-indigo-500/20 text-indigo-400">
                    {stops.length} {stops.length === 1 ? 'Stop' : 'Stops'}
                  </span>
                </div>
                <p className="text-xs font-bold truncate">
                  {metrics ? `${metrics.totalDistanceKm} km · ~${metrics.totalDurationMinutes} mins` : `${stops.length} destinations`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              {stops.length >= 2 && (
                <button
                  type="button"
                  onClick={onOptimizeRoute}
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition shadow-sm ${
                    isOptimized
                      ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                      : 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-indigo-600/20'
                  }`}
                  aria-label="Optimize route"
                >
                  <Sparkles className="w-3 h-3 text-amber-300" />
                  <span>{isOptimized ? 'Active' : 'Optimize'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 4. Dedicated Trips Section */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider opacity-70">
                My Trips
              </h4>
              <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${
                isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'
              }`}>
                {trips.length}
              </span>
            </div>

            {trips.length > 0 && (
              <button
                type="button"
                onClick={onOpenMyTrips}
                className="text-[11px] font-bold text-indigo-500 hover:text-indigo-400 transition"
              >
                View All
              </button>
            )}
          </div>

          {/* Empty Trips State */}
          {trips.length === 0 ? (
            <div
              className={`rounded-2xl p-5 border text-center space-y-3 ${
                isDark
                  ? 'bg-slate-950/40 border-slate-800 text-slate-400'
                  : 'bg-slate-50 border-slate-200 text-slate-500'
              }`}
            >
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mx-auto text-indigo-400">
                <Compass className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className={`text-xs font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  No trips yet
                </p>
                <p className="text-[11px] leading-relaxed max-w-xs mx-auto">
                  Create your first trip collection to organize stops, optimize travel time, and track your journeys.
                </p>
              </div>
              <button
                type="button"
                onClick={onCreateNewTrip}
                className="inline-flex items-center gap-1.5 py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md shadow-indigo-600/30 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Your First Trip</span>
              </button>
            </div>
          ) : (
            /* Active Trip Cards Grid */
            <div className="space-y-2">
              {/* "All Trips" Overview Card */}
              <div
                onClick={() => onSelectTrip('ALL')}
                className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                  activeTripId === 'ALL'
                    ? isDark
                      ? 'bg-indigo-600/20 border-indigo-500/50 text-white'
                      : 'bg-indigo-50 border-indigo-300 text-indigo-950 font-semibold'
                    : isDark
                      ? 'bg-slate-800/40 border-slate-800 hover:bg-slate-800/70'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${
                    activeTripId === 'ALL'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}>
                    <Folder className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">All Trips (Master)</p>
                    <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {stops.length} Total destinations across all collections
                    </p>
                  </div>
                </div>

                {activeTripId === 'ALL' && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-600 text-white flex-shrink-0">
                    Active
                  </span>
                )}
              </div>

              {/* Individual Trips */}
              {trips.slice(0, 4).map((trip) => {
                const isActive = activeTripId === trip.id;
                const tripStopsCount = trip.stops?.length || 0;

                return (
                  <div
                    key={trip.id}
                    onClick={() => onSelectTrip(trip.id)}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      isActive
                        ? isDark
                          ? 'bg-indigo-600/20 border-indigo-500/50 text-white'
                          : 'bg-indigo-50 border-indigo-300 text-indigo-950 font-semibold'
                        : isDark
                          ? 'bg-slate-800/40 border-slate-800 hover:bg-slate-800/70'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${
                        isActive
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                      }`}>
                        <Car className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{trip.name}</p>
                        <p className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          {tripStopsCount} {tripStopsCount === 1 ? 'place' : 'places'} · {trip.travelMode || 'Driving'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {isActive ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                          Selected
                        </span>
                      ) : (
                        <span className={`text-[11px] font-semibold ${isDark ? 'text-indigo-400' : 'text-indigo-600'}`}>
                          Select →
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 5. Quick Actions Section */}
        {onOpenTripPlan && (
          <div className="pt-2">
            <button
              type="button"
              onClick={onOpenTripPlan}
              className={`w-full flex items-center justify-between p-3 rounded-2xl border text-xs font-bold transition-all ${
                isDark
                  ? 'bg-slate-800/50 border-slate-800 text-slate-200 hover:bg-slate-800'
                  : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Navigation className="w-4 h-4 text-indigo-400" />
                <span>View Full Turn-by-Turn Trip Plan</span>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>
          </div>
        )}

      </div>

      {/* ------------------------------------------------------------- */}
      {/* Travel Stats Quick Modal (when clicking Stats button) */}
      {/* ------------------------------------------------------------- */}
      {showStatsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className={`w-full max-w-sm rounded-3xl p-5 border shadow-2xl space-y-4 ${
            isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className="flex items-center justify-between border-b pb-3 border-current/10">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-indigo-400" />
                <h3 className="font-extrabold text-sm">Travel Statistics</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowStatsModal(false)}
                className="w-7 h-7 rounded-full bg-current/10 flex items-center justify-center text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-2xl bg-current/5 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-60">Total Distance</span>
                <p className="text-lg font-black text-indigo-400">{travelStats.totalDistanceKm} km</p>
              </div>
              <div className="p-3 rounded-2xl bg-current/5 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-60">Travel Time</span>
                <p className="text-lg font-black text-cyan-400">~{travelStats.totalDurationMinutes} mins</p>
              </div>
              <div className="p-3 rounded-2xl bg-current/5 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-60">Destinations</span>
                <p className="text-lg font-black text-emerald-400">{stops.length} stops</p>
              </div>
              <div className="p-3 rounded-2xl bg-current/5 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-60">Trip Collections</span>
                <p className="text-lg font-black text-purple-400">{trips.length} saved</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowStatsModal(false)}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition"
            >
              Close Stats
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
