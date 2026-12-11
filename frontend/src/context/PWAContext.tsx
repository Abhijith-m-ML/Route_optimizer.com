import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  isRunningStandalone,
  isIOSDevice,
  isIOSSafari,
  isAndroidDevice,
  canTriggerNativeInstall,
  promptNativeInstall,
  onInstallPromptChange,
  registerServiceWorker,
  applyAppUpdate,
  checkForAppUpdate,
  APP_VERSION_INFO,
  type AppVersionInfo,
} from '../services/pwaService';
import { trackPWAInstalled } from '../services/analyticsService';
import { isNativeApp } from '../services/platform';

export interface PWAContextType {
  isNative: boolean;
  isInstalled: boolean;
  canInstall: boolean;
  isIOS: boolean;
  isIOSSafari: boolean;
  isAndroid: boolean;
  hasUpdate: boolean;
  isUpdating: boolean;
  appVersion: AppVersionInfo;
  isInstallModalOpen: boolean;
  openInstallModal: () => void;
  closeInstallModal: () => void;
  promptInstall: () => Promise<void>;
  applyUpdate: () => void;
  checkForUpdate: (force?: boolean) => Promise<boolean>;
  setUnsavedOperation: (key: string, isBusy: boolean) => void;
}

const PWAContext = createContext<PWAContextType | undefined>(undefined);

export const PWAProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [canInstall, setCanInstall] = useState<boolean>(false);
  const [hasUpdate, setHasUpdate] = useState<boolean>(false);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [hasUnsavedOperations, setHasUnsavedOperations] = useState<boolean>(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState<boolean>(false);
  const busyKeysRef = useRef<Set<string>>(new Set());
  const autoApplyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasTriggeredUpdateRef = useRef<boolean>(false);

  const isIOS = isIOSDevice();
  const isSafari = isIOSSafari();
  const isAndroid = isAndroidDevice();
  const isNative = isNativeApp();

  useEffect(() => {
    if (isNative) return;
    // 1. Initial check for standalone state
    const standalone = isRunningStandalone();
    setIsInstalled(standalone);
    setCanInstall(canTriggerNativeInstall());

    // 2. Listen for display-mode media query changes (when user installs)
    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = (e: MediaQueryListEvent) => {
      setIsInstalled(e.matches);
      if (e.matches) {
        setCanInstall(false);
      }
    };
    mediaQuery.addEventListener?.('change', handleDisplayChange);

    // 3. Listen for install prompt readiness changes
    const unsubscribePrompt = onInstallPromptChange(() => {
      const isStandalone = isRunningStandalone();
      setIsInstalled(isStandalone);
      setCanInstall(canTriggerNativeInstall());
    });

    // 4. Register Service Worker with automatic update detection
    registerServiceWorker(() => {
      setHasUpdate(true);
    });

    return () => {
      mediaQuery.removeEventListener?.('change', handleDisplayChange);
      unsubscribePrompt();
      if (autoApplyTimerRef.current) {
        clearTimeout(autoApplyTimerRef.current);
      }
    };
  }, [isNative]);

  // Automatically apply waiting update when no unsaved edits/operations are active
  useEffect(() => {
    if (!hasUpdate || hasUnsavedOperations || hasTriggeredUpdateRef.current) return;

    hasTriggeredUpdateRef.current = true;
    setIsUpdating(true);
    autoApplyTimerRef.current = setTimeout(() => {
      applyAppUpdate();
      // Safety fallback: never leave the Updating pill stuck if controllerchange does not fire
      setTimeout(() => {
        setIsUpdating(false);
        setHasUpdate(false);
        hasTriggeredUpdateRef.current = false;
      }, 4000);
    }, 650);
  }, [hasUpdate, hasUnsavedOperations]);

  const setUnsavedOperation = useCallback((key: string, isBusy: boolean) => {
    if (isBusy) {
      busyKeysRef.current.add(key);
    } else {
      busyKeysRef.current.delete(key);
    }
    setHasUnsavedOperations(busyKeysRef.current.size > 0);
  }, []);

  const openInstallModal = useCallback(() => {
    if (!isNative) setIsInstallModalOpen(true);
  }, [isNative]);

  const closeInstallModal = useCallback(() => {
    setIsInstallModalOpen(false);
  }, []);

  const promptInstall = useCallback(async () => {
    if (isNative) return;
    if (canTriggerNativeInstall()) {
      const choice = await promptNativeInstall();
      if (choice?.outcome === 'accepted') {
        setIsInstalled(true);
        setCanInstall(false);
        setIsInstallModalOpen(false);
        trackPWAInstalled(isAndroid ? 'android' : 'desktop');
      }
    } else {
      // If native prompt is unavailable (e.g. iOS or manual browser), open the visual guide modal
      setIsInstallModalOpen(true);
    }
  }, [isAndroid, isNative]);

  const handleApplyUpdate = useCallback(() => {
    if (isNative) return;
    setIsUpdating(true);
    applyAppUpdate();
  }, [isNative]);

  const handleCheckForUpdate = useCallback(async (force = false) => {
    if (isNative) return false;
    const found = await checkForAppUpdate(force);
    if (found) {
      setHasUpdate(true);
    }
    return found;
  }, [isNative]);

  return (
    <PWAContext.Provider
      value={{
        isNative,
        isInstalled,
        canInstall,
        isIOS,
        isIOSSafari: isSafari,
        isAndroid,
        hasUpdate,
        isUpdating,
        appVersion: APP_VERSION_INFO,
        isInstallModalOpen,
        openInstallModal,
        closeInstallModal,
        promptInstall,
        applyUpdate: handleApplyUpdate,
        checkForUpdate: handleCheckForUpdate,
        setUnsavedOperation,
      }}
    >
      {children}
      {isUpdating && (
        <div
          role="status"
          aria-live="polite"
          data-testid="pwa-updating-toast"
          className="fixed top-[max(14px,env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[60] px-3.5 py-1.5 rounded-full bg-slate-900/95 text-white text-xs font-semibold shadow-xl border border-slate-700/80 backdrop-blur-md flex items-center gap-2 pointer-events-none"
        >
          <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
          <span>Updating Vazhikatti...</span>
        </div>
      )}
    </PWAContext.Provider>
  );
};

export function usePWA(): PWAContextType {
  const context = useContext(PWAContext);
  if (!context) {
    throw new Error('usePWA must be used within a PWAProvider');
  }
  return context;
}
