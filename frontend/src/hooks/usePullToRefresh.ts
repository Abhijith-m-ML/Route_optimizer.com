import { useCallback, useEffect, useRef, useState } from 'react';

export interface UsePullToRefreshOptions {
  /** Async callback executed when the user pulls past the threshold and releases */
  onRefresh: () => Promise<void>;
  /** Optional ref to a scrollable container; if omitted, uses window/document scroll */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  /** Whether pull-to-refresh is enabled (e.g. false on desktop or when disabled) */
  enabled?: boolean;
  /** Pull distance (in px after damping) required to trigger refresh */
  thresholdPx?: number;
}

export interface UsePullToRefreshReturn {
  pullDistance: number;
  progress: number;
  isPulling: boolean;
  isRefreshing: boolean;
  refreshError: string | null;
  clearRefreshError: () => void;
}

const DEFAULT_THRESHOLD_PX = 64;
const MAX_PULL_PX = 104;
const RESTING_REFRESH_PX = 52;
const DAMPING = 0.48;

function isIgnoredTouchTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (
    target.closest(
      '.maplibregl-map, .maplibregl-canvas, [data-drag-handle="true"], [data-polarsteps-sheet="true"], [data-no-pull-refresh="true"], input, textarea, select'
    )
  ) {
    return true;
  }
  return false;
}

function hasScrolledAncestor(target: EventTarget | null, boundaryEl: HTMLElement | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  let curr: Element | null = target;
  while (curr && curr !== boundaryEl && curr !== document.body) {
    if (curr instanceof HTMLElement && curr.scrollTop > 1) {
      const style = window.getComputedStyle(curr);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        return true;
      }
    }
    curr = curr.parentElement;
  }
  return false;
}

export function usePullToRefresh({
  onRefresh,
  scrollContainerRef,
  enabled = true,
  thresholdPx = DEFAULT_THRESHOLD_PX,
}: UsePullToRefreshOptions): UsePullToRefreshReturn {
  const [pullDistance, setPullDistance] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const isRefreshingRef = useRef(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const gestureStateRef = useRef<'idle' | 'tracking' | 'pulling' | 'rejected'>('idle');
  const pullDistanceRef = useRef(0);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearRefreshError = useCallback(() => {
    setRefreshError(null);
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    // Only enable touch pull-to-refresh on touch-capable devices
    const isTouchCapable =
      'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouchCapable) return;

    const targetEl: HTMLElement | Document =
      scrollContainerRef?.current ?? document;

    const getScrollTop = (): number => {
      if (scrollContainerRef?.current) {
        return scrollContainerRef.current.scrollTop;
      }
      return (
        window.scrollY ||
        document.documentElement.scrollTop ||
        document.body.scrollTop ||
        0
      );
    };

    const handleTouchStart = (e: Event) => {
      const te = e as TouchEvent;
      if (isRefreshingRef.current || te.touches.length !== 1) {
        gestureStateRef.current = 'rejected';
        return;
      }
      if (isIgnoredTouchTarget(te.target)) {
        gestureStateRef.current = 'rejected';
        return;
      }
      if (getScrollTop() > 1) {
        gestureStateRef.current = 'rejected';
        return;
      }
      if (hasScrolledAncestor(te.target, scrollContainerRef?.current ?? null)) {
        gestureStateRef.current = 'rejected';
        return;
      }

      startXRef.current = te.touches[0].clientX;
      startYRef.current = te.touches[0].clientY;
      gestureStateRef.current = 'tracking';
      pullDistanceRef.current = 0;
    };

    const handleTouchMove = (e: Event) => {
      const te = e as TouchEvent;
      if (
        isRefreshingRef.current ||
        gestureStateRef.current === 'idle' ||
        gestureStateRef.current === 'rejected'
      ) {
        return;
      }
      if (te.touches.length !== 1) {
        gestureStateRef.current = 'rejected';
        pullDistanceRef.current = 0;
        setPullDistance(0);
        setIsPulling(false);
        return;
      }

      const dx = te.touches[0].clientX - startXRef.current;
      const dy = te.touches[0].clientY - startYRef.current;

      if (gestureStateRef.current === 'tracking') {
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        if (absDx < 6 && absDy < 6) return;

        // Reject horizontal swipes, upward scrolls, or non-top positions
        if (dy <= 0 || absDx > absDy * 0.85 || getScrollTop() > 1) {
          gestureStateRef.current = 'rejected';
          return;
        }

        gestureStateRef.current = 'pulling';
        setIsPulling(true);
        clearRefreshError();
      }

      if (gestureStateRef.current === 'pulling') {
        if (dy <= 0) {
          pullDistanceRef.current = 0;
          setPullDistance(0);
          return;
        }
        if (te.cancelable) {
          te.preventDefault();
        }
        const damped = Math.min(MAX_PULL_PX, dy * DAMPING);
        pullDistanceRef.current = damped;
        setPullDistance(damped);
      }
    };

    const handleTouchEnd = async () => {
      if (gestureStateRef.current !== 'pulling') {
        gestureStateRef.current = 'idle';
        setIsPulling(false);
        return;
      }

      const finalPull = pullDistanceRef.current;
      gestureStateRef.current = 'idle';
      setIsPulling(false);

      if (finalPull >= thresholdPx && !isRefreshingRef.current) {
        isRefreshingRef.current = true;
        setIsRefreshing(true);
        pullDistanceRef.current = RESTING_REFRESH_PX;
        setPullDistance(RESTING_REFRESH_PX);

        try {
          await onRefreshRef.current();
        } catch {
          setRefreshError('Unable to refresh. Try again.');
          if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
          errorTimerRef.current = setTimeout(() => {
            setRefreshError(null);
          }, 3500);
        } finally {
          isRefreshingRef.current = false;
          setIsRefreshing(false);
          pullDistanceRef.current = 0;
          setPullDistance(0);
        }
      } else {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
    };

    targetEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    targetEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    targetEl.addEventListener('touchend', handleTouchEnd, { passive: true });
    targetEl.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      targetEl.removeEventListener('touchstart', handleTouchStart);
      targetEl.removeEventListener('touchmove', handleTouchMove);
      targetEl.removeEventListener('touchend', handleTouchEnd);
      targetEl.removeEventListener('touchcancel', handleTouchEnd);
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    };
  }, [enabled, scrollContainerRef, thresholdPx, clearRefreshError]);

  const progress = Math.min(1, pullDistance / thresholdPx);

  return {
    pullDistance,
    progress,
    isPulling,
    isRefreshing,
    refreshError,
    clearRefreshError,
  };
}
