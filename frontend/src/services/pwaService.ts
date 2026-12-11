/**
 * Vazhikatti PWA Service
 * Handles Service Worker registration, updates, installation prompts (Android beforeinstallprompt),
 * iOS Safari Add to Home Screen detection, and standalone state.
 */

import { trackPWAInstalled } from './analyticsService';
import { isNativeApp } from './platform';

export interface PWAInstallChoice {
  outcome: 'accepted' | 'dismissed';
  platform: string;
}

// Track beforeinstallprompt event globally across module
let deferredPrompt: any = null;
let promptListeners: Set<() => void> = new Set();
let isAppInstalled = false;

// Initialize global event listeners immediately
if (typeof window !== 'undefined' && !isNativeApp()) {
  // Check if early inline script already caught the beforeinstallprompt event
  if ((window as any).__vazhikattiDeferredPrompt) {
    deferredPrompt = (window as any).__vazhikattiDeferredPrompt;
  }
  if ((window as any).__vazhikattiInstalled) {
    isAppInstalled = true;
  }

  // Listen for custom events dispatched by the early index.html capture script
  window.addEventListener('vazhikatti:installpromptready', () => {
    deferredPrompt = (window as any).__vazhikattiDeferredPrompt;
    promptListeners.forEach((listener) => listener());
    console.log('[Vazhikatti PWA] Deferred prompt synced from early capture');
  });

  window.addEventListener('vazhikatti:appinstalled', () => {
    isAppInstalled = true;
    deferredPrompt = null;
    promptListeners.forEach((listener) => listener());
    console.log('[Vazhikatti PWA] App installed event synced from early capture');
  });

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    // Prevent default mini-infobar from appearing automatically on mobile
    e.preventDefault();
    deferredPrompt = e;
    (window as any).__vazhikattiDeferredPrompt = e;
    promptListeners.forEach((listener) => listener());
    console.log('[Vazhikatti PWA] beforeinstallprompt event captured and deferred');
  });

  window.addEventListener('appinstalled', () => {
    isAppInstalled = true;
    deferredPrompt = null;
    (window as any).__vazhikattiDeferredPrompt = null;
    promptListeners.forEach((listener) => listener());
    console.log('[Vazhikatti PWA] Application was successfully installed');
    trackPWAInstalled();
  });
}

/**
 * Checks whether the app is currently running in standalone (installed) mode
 */
export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.startsWith('android-app://') ||
    isAppInstalled
  );
}

/**
 * Checks whether the current device is running Apple iOS (iPhone/iPad/iPod)
 */
export function isIOSDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  const isIos = /iphone|ipad|ipod/.test(ua);
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isIos || isIpadOs;
}

/**
 * Checks whether the user is on mobile Safari (where Add to Home Screen works on iOS)
 */
export function isIOSSafari(): boolean {
  if (!isIOSDevice()) return false;
  const ua = navigator.userAgent.toLowerCase();
  const isNotChrome = !ua.includes('crios');
  const isNotFirefox = !ua.includes('fxios');
  const isNotOpera = !ua.includes('opios');
  const isSafari = ua.includes('safari') && !ua.includes('edgiOS');
  return isSafari && isNotChrome && isNotFirefox && isNotOpera;
}

/**
 * Checks whether the current device is Android
 */
export function isAndroidDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return /android/.test(navigator.userAgent.toLowerCase());
}

/**
 * Returns whether an installation prompt is available
 */
export function canTriggerNativeInstall(): boolean {
  return Boolean(deferredPrompt && !isRunningStandalone());
}

/**
 * Triggers the browser's native beforeinstallprompt dialog
 */
export async function promptNativeInstall(): Promise<PWAInstallChoice | null> {
  if (!deferredPrompt) {
    return null;
  }
  try {
    const promptEvent = deferredPrompt;
    await promptEvent.prompt();
    const choiceResult: PWAInstallChoice = await promptEvent.userChoice;
    if (choiceResult.outcome === 'accepted') {
      deferredPrompt = null;
      isAppInstalled = true;
    }
    promptListeners.forEach((listener) => listener());
    return choiceResult;
  } catch (err) {
    console.warn('[Vazhikatti PWA] Prompt install exception:', err);
    return null;
  }
}

/**
 * Registers callback for install prompt readiness changes
 */
export function onInstallPromptChange(callback: () => void): () => void {
  promptListeners.add(callback);
  return () => {
    promptListeners.delete(callback);
  };
}

export interface AppVersionInfo {
  version: string;
  commit: string;
  builtAt: string;
}

export const APP_VERSION_INFO: AppVersionInfo = {
  version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev',
  commit: typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'local',
  builtAt: typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '',
};

/**
 * Fetches /version.json bypassing browser/SW caches to compare running vs. deployed build.
 */
export async function fetchLatestDeployedVersion(): Promise<AppVersionInfo | null> {
  if (typeof window === 'undefined' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return null;
  }
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const data = await res.json();
    if (data && typeof data.version === 'string') {
      return data as AppVersionInfo;
    }
  } catch {}
  return null;
}

let serviceWorkerInitialized = false;
let activeRegistration: ServiceWorkerRegistration | null = null;
let updateFoundCallback: (() => void) | undefined;
let lastUpdateCheckAt = 0;
let inFlightUpdateCheck: Promise<boolean> | null = null;

const MIN_UPDATE_CHECK_INTERVAL_MS = 15 * 1000;
const PERIODIC_UPDATE_INTERVAL_MS = 15 * 60 * 1000;
const SW_RELOAD_GUARD_KEY = 'vazhikatti_last_sw_reload';
const SW_RELOAD_COOLDOWN_MS = 10 * 1000;

function notifyIfWaiting(registration: ServiceWorkerRegistration | null): boolean {
  if (registration?.waiting && navigator.serviceWorker.controller) {
    updateFoundCallback?.();
    return true;
  }
  return false;
}

/**
 * Checks for a new Service Worker or deployed version, throttled to prevent duplicate requests.
 * Returns true if an update is waiting/ready.
 */
export async function checkForAppUpdate(force = false): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  if (inFlightUpdateCheck) {
    return inFlightUpdateCheck;
  }
  const now = Date.now();
  if (!force && now - lastUpdateCheckAt < MIN_UPDATE_CHECK_INTERVAL_MS) {
    return notifyIfWaiting(activeRegistration);
  }

  lastUpdateCheckAt = now;
  inFlightUpdateCheck = (async () => {
    try {
      const reg = activeRegistration || (await navigator.serviceWorker.getRegistration('/'));
      if (!reg) return false;
      activeRegistration = reg;

      if (notifyIfWaiting(reg)) {
        return true;
      }

      await reg.update();

      if (notifyIfWaiting(reg)) {
        return true;
      }

      return false;
    } catch {
      return false;
    } finally {
      inFlightUpdateCheck = null;
    }
  })();

  return inFlightUpdateCheck;
}

/**
 * Registers the Service Worker and sets up update listeners (idempotent across StrictMode/re-mounts)
 */
export function registerServiceWorker(onUpdateFound?: () => void): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  updateFoundCallback = onUpdateFound;
  if (serviceWorkerInitialized) {
    notifyIfWaiting(activeRegistration);
    return;
  }
  serviceWorkerInitialized = true;

  const watchInstallingWorker = (registration: ServiceWorkerRegistration) => {
    const installingWorker = registration.installing;
    if (!installingWorker) return;

    installingWorker.addEventListener('statechange', () => {
      if (installingWorker.state === 'installed') {
        if (navigator.serviceWorker.controller) {
          console.log('[Vazhikatti PWA] New update is ready to activate');
          updateFoundCallback?.();
        } else {
          console.log('[Vazhikatti PWA] Content is cached for offline use');
        }
      }
    });
  };

  const runRegistration = () => {
    const swUrl = '/sw.js';

    navigator.serviceWorker
      .register(swUrl, { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        activeRegistration = registration;
        console.log('[Vazhikatti PWA] Service Worker registered with scope:', registration.scope);

        // If a waiting worker already exists from a previous session, notify immediately
        notifyIfWaiting(registration);

        // If a worker is already installing, track it
        if (registration.installing) {
          watchInstallingWorker(registration);
        }

        registration.addEventListener('updatefound', () => {
          watchInstallingWorker(registration);
        });

        // Initial update check on startup
        checkForAppUpdate(true).catch(() => {});

        // Periodic update check while app is active
        setInterval(() => {
          if (document.visibilityState === 'visible') {
            checkForAppUpdate(false).catch(() => {});
          }
        }, PERIODIC_UPDATE_INTERVAL_MS);
      })
      .catch((error) => {
        console.warn('[Vazhikatti PWA] Service Worker registration failed:', error);
      });
  };

  if (document.readyState === 'complete') {
    runRegistration();
  } else {
    window.addEventListener('load', runRegistration, { once: true });
  }

  // Check for updates when returning from background (Android, iOS PWA, desktop)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForAppUpdate(false).catch(() => {});
    }
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      checkForAppUpdate(false).catch(() => {});
    }
  });

  // Check for updates when internet connection is restored
  window.addEventListener('online', () => {
    checkForAppUpdate(true).catch(() => {});
  });

  // Reload window once when new service worker takes control (with loop protection)
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    try {
      const lastReload = Number(sessionStorage.getItem(SW_RELOAD_GUARD_KEY) || '0');
      if (lastReload && Date.now() - lastReload < SW_RELOAD_COOLDOWN_MS) {
        console.warn('[Vazhikatti PWA] Skipping reload to prevent controllerchange loop');
        return;
      }
      sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
    } catch {}
    refreshing = true;
    window.location.reload();
  });
}

/**
 * Forces the waiting Service Worker to activate and update the app
 */
export function applyAppUpdate(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    window.location.reload();
    return;
  }

  navigator.serviceWorker.getRegistration('/').then((reg) => {
    if (reg && reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    } else if (reg) {
      reg.update().then(() => {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }).catch(() => {});
    }
  });
}
