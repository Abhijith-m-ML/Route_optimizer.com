import React from 'react';
import { RefreshCw, AlertCircle } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface PullToRefreshIndicatorProps {
  pullDistance: number;
  progress: number;
  isPulling: boolean;
  isRefreshing: boolean;
  refreshError: string | null;
}

export const PullToRefreshIndicator: React.FC<PullToRefreshIndicatorProps> = ({
  pullDistance,
  progress,
  isPulling,
  isRefreshing,
  refreshError,
}) => {
  const { isDark } = useTheme();
  const isVisible = pullDistance > 4 || isRefreshing;

  return (
    <>
      {/* Floating Circular Pull-to-Refresh Indicator */}
      <div
        aria-live="polite"
        aria-label={isRefreshing ? 'Refreshing data' : undefined}
        className="fixed left-0 right-0 top-0 z-40 flex justify-center pointer-events-none pt-[env(safe-area-inset-top,0px)]"
      >
        <div
          style={{
            transform: isVisible
              ? `translate3d(0, ${Math.max(8, pullDistance - 12)}px, 0) scale(${
                  isRefreshing ? 1 : 0.72 + progress * 0.28
                })`
              : 'translate3d(0, -48px, 0) scale(0.7)',
            opacity: isVisible ? (isRefreshing ? 1 : Math.min(1, progress * 1.25)) : 0,
            transition: isPulling
              ? 'none'
              : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
          }}
          className={`w-10 h-10 rounded-full border flex items-center justify-center shadow-lg ${
            isDark
              ? 'bg-slate-900/95 border-slate-700/90 text-indigo-400 shadow-black/40'
              : 'bg-white/95 border-slate-200 text-indigo-600 shadow-slate-900/10'
          }`}
        >
          <RefreshCw
            className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
            style={
              isRefreshing
                ? undefined
                : { transform: `rotate(${Math.round(progress * 270)}deg)` }
            }
          />
        </div>
      </div>

      {/* Non-intrusive Error Banner on Refresh Failure */}
      {refreshError && (
        <div
          role="status"
          className="fixed left-0 right-0 top-3 z-40 flex justify-center px-4 pointer-events-none pt-[env(safe-area-inset-top,0px)] animate-fade-in"
        >
          <div
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-medium shadow-lg ${
              isDark
                ? 'bg-slate-900/95 border-rose-500/40 text-rose-300 shadow-black/40'
                : 'bg-white/95 border-rose-200 text-rose-600 shadow-slate-900/10'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{refreshError}</span>
          </div>
        </div>
      )}
    </>
  );
};
