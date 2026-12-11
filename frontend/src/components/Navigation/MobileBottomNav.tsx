import React from 'react';
import { Map, Compass, Sparkles, User, Search } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

export interface MobileBottomNavProps {
  activeTab: 'map' | 'search' | 'trips' | 'plan' | 'profile';
  onSelectTab: (tab: 'map' | 'search' | 'trips' | 'plan' | 'profile') => void;
  onOptimizeRoute?: () => void;
  onOpenShare?: () => void;
  onOpenMyTrips?: () => void;
  onOpenProfile?: () => void;
  stopsCount?: number;
  tripsCount?: number;
  isOptimized?: boolean;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  onOptimizeRoute,
  onOpenMyTrips,
  onOpenProfile,
  stopsCount = 0,
  tripsCount = 0,
  isOptimized = false,
}) => {
  const { isDark } = useTheme();

  return (
    <nav 
      data-testid="mobile-bottom-nav"
      className={`lg:hidden fixed bottom-0 inset-x-0 w-full z-40 pb-safe overflow-hidden transition-colors duration-200 ${
        isDark 
          ? 'bg-slate-950/95 backdrop-blur-xl border-t border-slate-800/90 text-slate-400' 
          : 'bg-white/95 backdrop-blur-xl border-t border-slate-200/90 text-slate-600 shadow-lg'
      }`}
      aria-label="Mobile Bottom Navigation"
    >
      <div
        className="w-full grid grid-cols-5 grid-flow-col items-center h-14 px-2"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}
      >
        {/* 1. Map / Explore */}
        <button
          type="button"
          onClick={() => onSelectTab('map')}
          className={`flex flex-col items-center justify-center w-full min-w-0 py-1 transition-all duration-150 active:scale-95 ${
            activeTab === 'map'
              ? isDark 
                ? 'text-cyan-400 font-bold' 
                : 'text-indigo-600 font-bold'
              : isDark
                ? 'hover:text-slate-100'
                : 'hover:text-slate-900'
          }`}
          aria-label="Interactive Map"
        >
          <div className="relative">
            <Map className="w-5 h-5" />
            {activeTab === 'map' && (
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-current" />
            )}
          </div>
          <span className="text-[10px] mt-1 tracking-tight whitespace-nowrap">Map</span>
        </button>

        {/* 2. Search / Explore Destinations */}
        <button
          type="button"
          onClick={() => onSelectTab('search')}
          className={`flex flex-col items-center justify-center w-full min-w-0 py-1 transition-all duration-150 active:scale-95 ${
            activeTab === 'search'
              ? isDark 
                ? 'text-cyan-400 font-bold' 
                : 'text-indigo-600 font-bold'
              : isDark
                ? 'hover:text-slate-100'
                : 'hover:text-slate-900'
          }`}
          aria-label="Search"
          data-testid="bottom-nav-search"
        >
          <div className="relative">
            <Search className="w-5 h-5" />
            {activeTab === 'search' && (
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-current" />
            )}
          </div>
          <span className="text-[10px] mt-1 tracking-tight whitespace-nowrap">Search</span>
        </button>

        {/* 3. Optimize Action Button (Exact Horizontal Center) */}
        <button
          type="button"
          onClick={onOptimizeRoute}
          disabled={stopsCount < 2}
          className={`flex flex-col items-center justify-center w-full min-w-0 py-1 transition-all duration-150 active:scale-95 ${
            stopsCount < 2 
              ? 'opacity-40 cursor-not-allowed'
              : isOptimized
                ? 'text-emerald-500 font-bold'
                : isDark 
                  ? 'text-indigo-400 font-bold' 
                  : 'text-indigo-600 font-bold'
          }`}
          aria-label="Optimize Route"
          title={stopsCount < 2 ? 'Add at least 2 stops to optimize' : 'Optimize route sequence'}
        >
          <div className="relative">
            <div className={`p-1.5 rounded-xl transition-all ${
              stopsCount >= 2
                ? isOptimized
                  ? 'bg-emerald-500/15 border border-emerald-500/30'
                  : 'bg-indigo-600/15 border border-indigo-500/30'
                : ''
            }`}>
              <Sparkles className="w-4 h-4" />
            </div>
          </div>
          <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">
            {isOptimized ? 'Optimized' : 'Optimize'}
          </span>
        </button>

        {/* 4. My Trips */}
        <button
          type="button"
          onClick={() => {
            if (onOpenMyTrips) onOpenMyTrips();
            else onSelectTab('trips');
          }}
          className={`flex flex-col items-center justify-center w-full min-w-0 py-1 transition-all duration-150 active:scale-95 ${
            activeTab === 'trips'
              ? isDark 
                ? 'text-purple-400 font-bold' 
                : 'text-indigo-600 font-bold'
              : isDark
                ? 'hover:text-slate-100'
                : 'hover:text-slate-900'
          }`}
          aria-label="My Trips"
        >
          <div className="relative">
            <Compass className="w-5 h-5" />
            {tripsCount > 0 && (
              <span className={`absolute -top-1 -right-2 text-[9px] font-bold px-1 rounded-full ${
                isDark ? 'bg-purple-500 text-white' : 'bg-indigo-600 text-white'
              }`}>
                {tripsCount}
              </span>
            )}
          </div>
          <span className="text-[10px] mt-1 tracking-tight whitespace-nowrap">Trips</span>
        </button>

        {/* 5. Profile & Settings */}
        <button
          type="button"
          onClick={() => {
            if (onOpenProfile) onOpenProfile();
            else onSelectTab('profile');
          }}
          className={`flex flex-col items-center justify-center w-full min-w-0 py-1 transition-all duration-150 active:scale-95 ${
            activeTab === 'profile'
              ? isDark
                ? 'text-cyan-400 font-bold'
                : 'text-indigo-600 font-bold'
              : isDark
                ? 'hover:text-slate-100'
                : 'hover:text-slate-900'
          }`}
          aria-label="User Profile & Settings"
          data-testid="bottom-nav-profile"
        >
          <div className="relative">
            <User className="w-5 h-5" />
            {activeTab === 'profile' && (
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-current" />
            )}
          </div>
          <span className="text-[10px] mt-1 tracking-tight whitespace-nowrap">Profile</span>
        </button>
      </div>
    </nav>
  );
};
