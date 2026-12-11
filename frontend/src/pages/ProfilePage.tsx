import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MapPin,
  Edit3,
  CheckCircle2,
  Route,
  Bookmark,
  Settings,
  RefreshCw,
  HelpCircle,
  Info,
  ChevronRight,
  LogOut,
  User as UserIcon,
  ArrowLeft,
  Loader2,
  X,
  Sun,
  Moon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { usePWA } from '../context/PWAContext';
import {
  fetchUserTravelStats,
  type UserTravelStats,
} from '../services/authService';
import { fetchUserTrips, loadLocalTrips, saveLocalTrips } from '../services/tripService';
import { EditProfileModal } from '../components/EditProfileModal';
import { OnboardingModal } from '../components/OnboardingModal';
import { MobileBottomNav } from '../components/Navigation/MobileBottomNav';
import { PullToRefreshIndicator } from '../components/Navigation/PullToRefreshIndicator';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { Toast } from '../components/Toast';
import type { ToastMessage } from '../components/Toast';

export const ProfilePage: React.FC = () => {
  const { user, logout, refreshUserProfile } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const { isNative, isInstalled, canInstall, openInstallModal, promptInstall, appVersion, checkForUpdate } = usePWA();
  const navigate = useNavigate();

  const userId = user?.uid || user?.email || user?.displayName || 'guest';

  const [stats, setStats] = useState<UserTravelStats | null>(() => {
    if (user?.isDemo) {
      const localTrips = loadLocalTrips(userId);
      return {
        tripsCompleted: localTrips.filter((t: any) => t?.isCompleted === true).length,
        optimizedRoutes: localTrips.filter((t) => Boolean(t.isOptimized)).length,
        savedPlaces: localTrips.reduce((sum, t) => sum + (t.stops?.length || 0), 0),
      };
    }
    return null;
  });
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [tripsCount, setTripsCount] = useState<number>(() => loadLocalTrips(userId).length);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isSettingsSheetOpen, setIsSettingsSheetOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const isFetchingRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);

  const showToast = (msg: Omit<ToastMessage, 'id'>) => {
    setToast({ ...msg, id: Date.now().toString() });
  };

  const loadProfileData = useCallback(
    async (signal?: AbortSignal) => {
      if (isFetchingRef.current && !signal) return;
      isFetchingRef.current = true;
      setStatsLoading(true);
      setStatsError(null);

      try {
        const tripsPromise = fetchUserTrips(userId, user?.token);
        const statsPromise =
          user?.token && !user?.isDemo
            ? fetchUserTravelStats(user.token, signal)
            : Promise.resolve(null);

        const [remoteTrips, backendStats] = await Promise.all([
          tripsPromise,
          statsPromise,
          refreshUserProfile(),
        ]);

        if (signal?.aborted) return;

        if (Array.isArray(remoteTrips)) {
          saveLocalTrips(remoteTrips, userId);
          setTripsCount(remoteTrips.length);
          if (user?.isDemo || !user?.token) {
            setStats({
              tripsCompleted: remoteTrips.filter((t: any) => t?.isCompleted === true).length,
              optimizedRoutes: remoteTrips.filter((t) => Boolean(t.isOptimized)).length,
              savedPlaces: remoteTrips.reduce((sum, t) => sum + (t.stops?.length || 0), 0),
            });
          }
        }

        if (backendStats) {
          setStats(backendStats);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) return;
        setStatsError('Could not load travel statistics. Tap to retry.');
      } finally {
        if (!signal?.aborted) {
          isFetchingRef.current = false;
          setStatsLoading(false);
        }
      }
    },
    [userId, user?.token, user?.isDemo, refreshUserProfile]
  );

  useEffect(() => {
    const controller = new AbortController();
    activeAbortRef.current = controller;
    loadProfileData(controller.signal);

    return () => {
      controller.abort();
      isFetchingRef.current = false;
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
    };
  }, [userId, user?.token]);

  const handlePullRefresh = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('Offline');
    }
    await Promise.all([loadProfileData(), checkForUpdate(true)]);
  }, [loadProfileData, checkForUpdate]);

  const pullToRefresh = usePullToRefresh({
    onRefresh: handlePullRefresh,
    enabled: !isEditModalOpen && !isSettingsSheetOpen && !isHelpOpen && !isAboutOpen && !isLogoutModalOpen,
  });

  const handleSyncBackup = async () => {
    if (isSyncing) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast({ type: 'warning', title: 'You appear to be offline. Connect to sync.' });
      return;
    }
    setIsSyncing(true);
    try {
      await loadProfileData();
      showToast({ type: 'success', title: 'Profile and trips synchronized.' });
    } catch {
      showToast({ type: 'warning', title: 'Sync failed. Please try again.' });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConfirmLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch {
      setIsLoggingOut(false);
      showToast({ type: 'warning', title: 'Could not log out. Please try again.' });
    }
  };

  const displayName =
    user?.displayName || user?.username || user?.email?.split('@')[0] || 'Traveler';
  const hometown = user?.hometown?.trim() || '';

  return (
    <div
      className={`min-h-[100dvh] flex flex-col font-sans transition-colors duration-200 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      <PullToRefreshIndicator {...pullToRefresh} />

      {/* Desktop Top Bar */}
      <header
        className={`hidden lg:flex items-center justify-between px-6 py-3.5 border-b ${
          isDark ? 'bg-slate-950 border-slate-800/80' : 'bg-white border-slate-200'
        }`}
      >
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className={`inline-flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-xl transition cursor-pointer ${
            isDark
              ? 'text-slate-300 hover:text-white hover:bg-slate-800'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Map</span>
        </button>
        <span className="text-sm font-bold tracking-tight">Profile</span>
        <div className="w-24" />
      </header>

      <main className="flex-1 w-full max-w-xl mx-auto px-4 sm:px-6 pt-[max(16px,env(safe-area-inset-top,0px))] lg:pt-6 pb-6 space-y-5">
        {/* 1. Profile Header Card */}
        <section
          aria-label="Profile Header"
          className={`rounded-2xl border overflow-hidden ${
            isDark
              ? 'bg-slate-900/90 border-slate-800'
              : 'bg-white border-slate-200 shadow-xs'
          }`}
        >
          {/* Cover Photo */}
          <div className="relative h-32 sm:h-36 w-full overflow-hidden">
            {user?.coverPhoto ? (
              <img
                src={user.coverPhoto}
                alt="Profile cover"
                className="w-full h-full object-cover"
              />
            ) : (
              <div
                className={`w-full h-full ${
                  isDark ? 'bg-slate-800/75' : 'bg-slate-200/75'
                }`}
              />
            )}

            {/* Small Edit Profile Icon Button */}
            <button
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              aria-label="Edit profile"
              title="Edit profile"
              data-testid="edit-profile-btn"
              className={`absolute top-3 right-3 w-9 h-9 rounded-full border flex items-center justify-center transition cursor-pointer ${
                isDark
                  ? 'bg-slate-950/75 border-slate-700/80 text-slate-200 hover:bg-slate-900 hover:text-white'
                  : 'bg-white/90 border-slate-200 text-slate-700 hover:bg-white hover:text-slate-900 shadow-xs'
              }`}
            >
              <Edit3 className="w-4 h-4" />
            </button>
          </div>

          {/* Overlapping Avatar + Name + Hometown */}
          <div className="px-4 sm:px-5 pb-5">
            <div className="relative -mt-10 sm:-mt-12 mb-3 flex items-end justify-between">
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={displayName}
                  className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover border-4 ${
                    isDark ? 'border-slate-900 bg-slate-800' : 'border-white bg-slate-100'
                  }`}
                />
              ) : (
                <div
                  className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full border-4 flex items-center justify-center ${
                    isDark
                      ? 'border-slate-900 bg-slate-800 text-slate-300'
                      : 'border-white bg-slate-100 text-slate-500'
                  }`}
                >
                  <UserIcon className="w-9 h-9" strokeWidth={1.75} />
                </div>
              )}
            </div>

            <div className="min-w-0">
              <h1
                className={`text-lg sm:text-xl font-bold tracking-tight truncate ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                {displayName}
              </h1>

              {hometown ? (
                <p
                  className={`mt-1 inline-flex items-center gap-1.5 text-xs ${
                    isDark ? 'text-slate-400' : 'text-slate-600'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                  <span className="truncate">{hometown}</span>
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(true)}
                  className={`mt-1 inline-flex items-center gap-1.5 text-xs transition cursor-pointer ${
                    isDark
                      ? 'text-slate-500 hover:text-cyan-400'
                      : 'text-slate-400 hover:text-indigo-600'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span>Add hometown</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* 2. Travel Statistics (3 Equally Spaced Items) */}
        <section
          aria-label="Travel Statistics"
          className={`rounded-2xl border grid grid-cols-3 divide-x ${
            isDark
              ? 'bg-slate-900/90 border-slate-800 divide-slate-800'
              : 'bg-white border-slate-200 divide-slate-200 shadow-xs'
          }`}
        >
          <div className="py-3.5 px-2 text-center">
            <CheckCircle2
              className={`w-4 h-4 mx-auto mb-1 ${
                isDark ? 'text-cyan-400' : 'text-indigo-600'
              }`}
              strokeWidth={1.75}
            />
            <p
              className={`text-lg sm:text-xl font-bold tabular-nums leading-tight ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {stats ? stats.tripsCompleted : statsLoading ? '…' : '—'}
            </p>
            <p
              className={`text-[11px] mt-0.5 leading-tight ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              Trips Completed
            </p>
          </div>

          <div className="py-3.5 px-2 text-center">
            <Route
              className={`w-4 h-4 mx-auto mb-1 ${
                isDark ? 'text-purple-400' : 'text-indigo-600'
              }`}
              strokeWidth={1.75}
            />
            <p
              className={`text-lg sm:text-xl font-bold tabular-nums leading-tight ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {stats ? stats.optimizedRoutes : statsLoading ? '…' : '—'}
            </p>
            <p
              className={`text-[11px] mt-0.5 leading-tight ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              Optimized Routes
            </p>
          </div>

          <div className="py-3.5 px-2 text-center">
            <Bookmark
              className={`w-4 h-4 mx-auto mb-1 ${
                isDark ? 'text-cyan-400' : 'text-indigo-600'
              }`}
              strokeWidth={1.75}
            />
            <p
              className={`text-lg sm:text-xl font-bold tabular-nums leading-tight ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {stats ? stats.savedPlaces : statsLoading ? '…' : '—'}
            </p>
            <p
              className={`text-[11px] mt-0.5 leading-tight ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              Saved Places
            </p>
          </div>
        </section>

        {statsError && (
          <div
            className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-xs ${
              isDark
                ? 'bg-slate-900/80 border-rose-500/30 text-rose-300'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            <span>{statsError}</span>
            <button
              type="button"
              onClick={() => loadProfileData()}
              className="font-semibold underline underline-offset-2 shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* 3. Account & Application Options */}
        <section
          aria-label="Account Options"
          className={`rounded-2xl border divide-y overflow-hidden ${
            isDark
              ? 'bg-slate-900/90 border-slate-800 divide-slate-800/80'
              : 'bg-white border-slate-200 divide-slate-200/80 shadow-xs'
          }`}
        >
          <button
            type="button"
            onClick={() => setIsSettingsSheetOpen(true)}
            className={`w-full flex items-center justify-between px-4 py-3.5 text-left transition cursor-pointer ${
              isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <Settings
                className={`w-4.5 h-4.5 shrink-0 ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
                strokeWidth={1.75}
              />
              <span className="text-sm font-medium">Settings</span>
            </div>
            <ChevronRight
              className={`w-4 h-4 shrink-0 ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={handleSyncBackup}
            disabled={isSyncing}
            className={`w-full flex items-center justify-between px-4 py-3.5 text-left transition cursor-pointer disabled:opacity-60 ${
              isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <RefreshCw
                className={`w-4.5 h-4.5 shrink-0 ${isSyncing ? 'animate-spin' : ''} ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
                strokeWidth={1.75}
              />
              <span className="text-sm font-medium">
                {isSyncing ? 'Syncing...' : 'Sync & Backup'}
              </span>
            </div>
            <ChevronRight
              className={`w-4 h-4 shrink-0 ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setIsHelpOpen(true)}
            className={`w-full flex items-center justify-between px-4 py-3.5 text-left transition cursor-pointer ${
              isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <HelpCircle
                className={`w-4.5 h-4.5 shrink-0 ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
                strokeWidth={1.75}
              />
              <span className="text-sm font-medium">Help & Support</span>
            </div>
            <ChevronRight
              className={`w-4 h-4 shrink-0 ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setIsAboutOpen(true)}
            className={`w-full flex items-center justify-between px-4 py-3.5 text-left transition cursor-pointer ${
              isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <Info
                className={`w-4.5 h-4.5 shrink-0 ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
                strokeWidth={1.75}
              />
              <span className="text-sm font-medium">About</span>
            </div>
            <ChevronRight
              className={`w-4 h-4 shrink-0 ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
            />
          </button>
        </section>

        {/* 4. Subtle Red-Outlined Log Out Button */}
        <section aria-label="Session">
          <button
            type="button"
            onClick={() => setIsLogoutModalOpen(true)}
            data-testid="profile-logout-btn"
            className={`w-full flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border text-sm font-semibold transition cursor-pointer ${
              isDark
                ? 'border-rose-500/35 text-rose-400 hover:bg-rose-500/10 active:bg-rose-500/15'
                : 'border-rose-300 text-rose-600 hover:bg-rose-50 active:bg-rose-100'
            }`}
          >
            <LogOut className="w-4 h-4" strokeWidth={1.75} />
            <span>Log Out</span>
          </button>
        </section>
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav
        activeTab="profile"
        onSelectTab={(tab) => {
          if (tab === 'search') navigate('/search');
          else if (tab === 'map') navigate('/dashboard');
        }}
        onOptimizeRoute={() => navigate('/dashboard')}
        onOpenMyTrips={() => navigate('/dashboard')}
        onOpenProfile={() => {}}
        tripsCount={tripsCount}
      />

      {/* Edit Profile Modal */}
      <EditProfileModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        onSuccess={(msg) => showToast({ type: 'success', title: msg })}
      />

      {/* Minimal Settings Modal (Theme & PWA Install) */}
      {isSettingsSheetOpen && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs ${
            isDark ? 'bg-slate-950/75' : 'bg-slate-900/40'
          }`}
          onClick={() => setIsSettingsSheetOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-4 ${
              isDark
                ? 'bg-slate-900 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">Settings</h2>
              <button
                type="button"
                onClick={() => setIsSettingsSheetOpen(false)}
                aria-label="Close settings"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={toggleTheme}
                className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl border text-sm font-medium transition cursor-pointer ${
                  isDark
                    ? 'bg-slate-950/60 border-slate-800 hover:bg-slate-800'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {isDark ? (
                    <Sun className="w-4 h-4 text-amber-400" />
                  ) : (
                    <Moon className="w-4 h-4 text-indigo-600" />
                  )}
                  <span>Appearance</span>
                </span>
                <span className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {isDark ? 'Dark' : 'Light'}
                </span>
              </button>

              {!isNative && !isInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsSheetOpen(false);
                    if (canInstall) promptInstall();
                    else openInstallModal();
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl border text-sm font-medium transition cursor-pointer ${
                    isDark
                      ? 'bg-slate-950/60 border-slate-800 hover:bg-slate-800'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>Install App</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Help & Support (Existing Onboarding Guide) */}
      <OnboardingModal
        isOpen={isHelpOpen}
        onClose={() => setIsHelpOpen(false)}
        onComplete={() => setIsHelpOpen(false)}
      />

      {/* About Modal */}
      {isAboutOpen && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs ${
            isDark ? 'bg-slate-950/75' : 'bg-slate-900/40'
          }`}
          onClick={() => setIsAboutOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="About Vazhikatti"
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-3 ${
              isDark
                ? 'bg-slate-900 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">About Vazhikatti</h2>
              <button
                type="button"
                onClick={() => setIsAboutOpen(false)}
                aria-label="Close about dialog"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
              Vazhikatti helps you organize destinations into trip collections, optimize multi-stop routes, and share itineraries across your devices.
            </p>
            <p className={`text-[11px] font-mono ${isDark ? 'text-slate-500' : 'text-slate-400'}`} data-testid="about-app-version">
              Version {appVersion.version}
            </p>
          </div>
        </div>
      )}

      {/* Log Out Confirmation Modal */}
      {isLogoutModalOpen && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs ${
            isDark ? 'bg-slate-950/80' : 'bg-slate-900/45'
          }`}
          onClick={() => {
            if (!isLoggingOut) setIsLogoutModalOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-confirm-title"
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-4 ${
              isDark
                ? 'bg-slate-900 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h2 id="logout-confirm-title" className="text-base font-bold">
                Log out?
              </h2>
              <p className={`text-xs leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                Are you sure you want to log out of Vazhikatti?
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={() => setIsLogoutModalOpen(false)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                  isDark
                    ? 'text-slate-300 hover:bg-slate-800'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={handleConfirmLogout}
                data-testid="confirm-logout-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition cursor-pointer disabled:opacity-60"
              >
                {isLoggingOut ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Logging out...</span>
                  </>
                ) : (
                  <span>Log Out</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
};
