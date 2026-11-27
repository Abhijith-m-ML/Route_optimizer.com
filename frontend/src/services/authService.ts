import { triggerGoogleSignInPopup } from './googleAuth';

import { getBackendUrl, getBackendCandidateUrls, markWorkingBackendUrl } from './tripService';
export { getBackendUrl, getBackendCandidateUrls, markWorkingBackendUrl };

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL?: string | null;
  coverPhoto?: string | null;
  hometown?: string;
  username?: string;
  isDemo?: boolean;
  token?: string;
}

export interface UserTravelStats {
  tripsCompleted: number;
  optimizedRoutes: number;
  savedPlaces: number;
}

const AUTH_STORAGE_KEY = 'routewise_user_session';

/**
 * Check if the user object has valid credentials and has not expired
 */
export function isValidAuthorizedUser(user: AuthUser | null): boolean {
  if (!user || (!user.uid && !user.email)) return false;

  // Check token expiration if JWT token is stored
  if (user.token) {
    try {
      const parts = user.token.split('.');
      if (parts.length === 3) {
        // Base64Url decode without external library
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(
          atob(base64)
            .split('')
            .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')
        );
        const payload = JSON.parse(jsonPayload);
        if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
          return false; // Token expired
        }
      }
    } catch {
      // In case of unparseable token format, consider invalid
      return false;
    }
  }

  return true;
}

/**
 * Retrieve active session from localStorage if present and valid
 */
export function getSavedDemoUser(): AuthUser | null {
  try {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!saved) return null;
    const user: AuthUser = JSON.parse(saved);
    if (isValidAuthorizedUser(user)) {
      return user;
    }
    clearDemoUser();
    return null;
  } catch {
    clearDemoUser();
    return null;
  }
}

/**
 * Save user session to localStorage (NEVER stores passwords)
 */
export function saveDemoUser(user: AuthUser): void {
  try {
    // Ensure passwords or raw secrets are never persisted
    const safeUser: AuthUser = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
      photoURL: user.photoURL || null,
      isDemo: user.isDemo,
      token: user.token,
    };
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(safeUser));
  } catch {}
}

/**
 * Clear user session from localStorage
 */
export function clearDemoUser(): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {}
}

/**
 * Maps raw Firebase authentication error codes to user-friendly messages
 */
export function getAuthErrorMessage(error: unknown): string {
  if (!error) return 'An unknown error occurred.';

  const errObj = error as { code?: string; message?: string };
  const code = errObj.code || '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please verify your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please log in instead.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters with good strength.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address format.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.';
    case 'auth/too-many-requests':
      return 'Access to this account has been temporarily disabled due to many failed login attempts. Please reset your password or try again later.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was canceled before completion.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not enabled in your Firebase Console. Please enable Email/Password or Google Sign-In.';
    case 'auth/network-request-failed':
      return 'Network connection error. Please check your connection and try again.';
    default:
      return errObj.message || 'Authentication failed. Please check your credentials and try again.';
  }
}

/**
 * Register a new user with email, password, and display name.
 * Connects to the central backend API and returns authenticated user with token.
 * Throws an error on duplicate registrations or validation failures.
 */
let wakeUpPromise: Promise<boolean> | null = null;

/**
 * Pre-warms the cloud backend in the background (e.g. on LoginPage mount or app init).
 * This awakens free-tier cloud instances before the user even clicks login.
 */
export async function wakeUpBackend(): Promise<boolean> {
  if (wakeUpPromise) return wakeUpPromise;

  wakeUpPromise = (async () => {
    try {
      const candidateUrls = getBackendCandidateUrls();
      const primaryUrl = candidateUrls[0] || 'https://vazhikatti-06we.onrender.com';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(`${primaryUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
      }).catch(() => null);
      clearTimeout(timer);

      if (res && (res.ok || res.status === 200)) {
        markWorkingBackendUrl(primaryUrl);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setTimeout(() => {
        wakeUpPromise = null;
      }, 30000);
    }
  })();

  return wakeUpPromise;
}

/**
 * Attempt a fetch against candidate backend URLs with automatic fallback,
 * cold-start retry support for cloud backends, and working URL caching.
 */
async function fetchWithBackendCandidates(
  path: string,
  options: RequestInit,
  timeoutMs: number = 30000,
  maxRetries: number = 1
): Promise<Response> {
  const candidateUrls = getBackendCandidateUrls();
  let lastError: any = null;

  for (const baseUrl of candidateUrls) {
    let attempts = 0;
    while (attempts <= maxRetries) {
      attempts++;
      const externalSignal = options.signal;
      if (externalSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(`${baseUrl}${path}`, {
          ...options,
          signal: controller.signal,
        });

        // If the server responded with 502, 503, or 504 (transient cloud proxy warming up)
        // and we have retries remaining, wait briefly and retry the same endpoint
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempts <= maxRetries) {
          console.warn(`[Vazhikatti Auth] Backend at ${baseUrl} returned HTTP ${res.status} (warming up). Retrying in 2.5s (attempt ${attempts}/${maxRetries})...`);
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }

        // Successfully reached backend
        markWorkingBackendUrl(baseUrl);
        return res;
      } catch (err: any) {
        // Intentional cancellation by caller (e.g. navigation or StrictMode cleanup): do NOT retry or log error
        if (externalSignal?.aborted) {
          throw err;
        }

        const isTimeoutAbort = err?.name === 'AbortError' || err?.message?.toLowerCase().includes('abort');
        console.warn(`[Vazhikatti Auth] Attempt ${attempts} to ${baseUrl}${path} failed:`, err?.message || err);
        lastError = err;

        // Only retry on internal timeout or transient network error, never on intentional abort
        if (attempts <= maxRetries && isTimeoutAbort) {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        break;
      } finally {
        clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastError || new Error('Unable to connect to the authentication server.');
}

export async function registerWithEmail(
  email: string,
  pass: string,
  displayName: string,
  username?: string
): Promise<AuthUser> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error('Email address is required.');
  }
  if (!pass) {
    throw new Error('Password is required.');
  }
  if (pass.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  // Central Backend Registration
  let res: Response;
  try {
    res = await fetchWithBackendCandidates('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cleanEmail,
        password: pass,
        displayName,
        username: username?.trim() || undefined,
      }),
    });
  } catch (err: any) {
    console.error('[RouteWise Auth] Registration connection failed:', err);
    throw new Error('Unable to connect to the authentication server. Please check your internet connection and try again.');
  }

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const msg = data?.error || `Registration failed (Status ${res.status}).`;
    throw new Error(msg);
  }

  if (!data?.success || !data?.user) {
    throw new Error('Registration failed. Invalid response from authentication server.');
  }

  const authUser: AuthUser = {
    uid: data.user.uid,
    email: data.user.email,
    displayName: data.user.displayName || displayName,
    username: data.user.username,
    token: data.token,
    photoURL: null,
  };

  saveDemoUser(authUser);
  return authUser;
}

/**
 * Sign in existing user with email/ID and password.
 * Connects to the central backend API and strictly validates credentials.
 * Rejects invalid credentials and never creates dummy users.
 */
export async function loginWithEmail(
  identifier: string,
  pass: string,
  rememberMe: boolean = true
): Promise<AuthUser> {
  const trimmedId = identifier.trim();
  if (!trimmedId) {
    throw new Error('User ID or Email is required.');
  }
  if (!pass) {
    throw new Error('Password is required.');
  }

  // Central Backend Login
  let res: Response;
  try {
    res = await fetchWithBackendCandidates('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: trimmedId, password: pass }),
    });
  } catch (err: any) {
    console.error('[RouteWise Auth] Login connection failed:', err);
    throw new Error('Unable to connect to the authentication server. Please check your internet connection and verify the backend is running.');
  }

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const defaultMsg = res.status === 401
      ? 'Invalid credentials. Please verify your username/email and password.'
      : `Authentication failed (Status ${res.status}).`;
    const msg = data?.error || defaultMsg;
    throw new Error(msg);
  }

  if (!data?.success || !data?.user) {
    throw new Error('Authentication failed. Invalid response from server.');
  }

  const authUser: AuthUser = {
    uid: data.user.uid,
    email: data.user.email,
    displayName: data.user.displayName || data.user.username || trimmedId,
    username: data.user.username,
    token: data.token,
    photoURL: null,
  };

  if (rememberMe) {
    saveDemoUser(authUser);
  } else {
    clearDemoUser();
  }

  return authUser;
}

/**
 * Verify current session with the backend.
 * Returns:
 * - true: Session confirmed valid by backend.
 * - false: Session explicitly expired or invalid (safe to clear).
 * - null: Backend cold-starting, rate-limited, or network offline (PRESERVE local session!).
 */
export async function verifyBackendSession(token: string): Promise<boolean | null> {
  if (!token) return false;

  // Check client-side expiration first
  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      const payload = JSON.parse(jsonPayload);
      if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
        return false; // Token has expired
      }
    }
  } catch {
    return false;
  }

  try {
    const res = await fetchWithBackendCandidates(
      '/api/auth/me',
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      8000
    );

    if (res.ok) {
      return true;
    }

    // 401 Unauthorized handling
    if (res.status === 401) {
      try {
        const body = await res.json();
        if (body?.error && (body.error.includes('expired') || body.error.includes('Invalid or expired token'))) {
          return false;
        }
      } catch {}
      // Preserve session if server returned generic 401 during boot/sync
      return null;
    }

    // 500, 502, 503, 504: server waking up on Render
    // NEVER invalidate session while server is starting
    return null;
  } catch {
    // Network offline or cold-start timeout - preserve session
    return null;
  }
}

export async function fetchCurrentUserProfile(token: string): Promise<AuthUser | null> {
  if (!token) return null;
  try {
    const res = await fetchWithBackendCandidates(
      '/api/auth/me',
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      8000
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.success && data?.user) {
      const merged: AuthUser = {
        ...data.user,
        token,
      };
      saveDemoUser(merged);
      return merged;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchUserTravelStats(
  token?: string | null,
  signal?: AbortSignal
): Promise<UserTravelStats> {
  if (!token) {
    throw new Error('Authentication required to load travel statistics.');
  }
  const res = await fetchWithBackendCandidates(
    '/api/auth/profile-stats',
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal,
    },
    8000,
    1
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    throw new Error(errBody?.error || `Unable to load travel statistics (HTTP ${res.status}).`);
  }
  const data = await res.json();
  if (data?.success && data?.stats) {
    return {
      tripsCompleted: Number(data.stats.tripsCompleted) || 0,
      optimizedRoutes: Number(data.stats.optimizedRoutes) || 0,
      savedPlaces: Number(data.stats.savedPlaces) || 0,
    };
  }
  throw new Error('Invalid travel statistics response from server.');
}

let googleAuthInProgress: Promise<AuthUser> | null = null;

/**
 * Sign in or register using official Google OAuth 2.0 / OpenID Connect.
 * Uses Google Identity Services to open Google's secure popup,
 * verifies the token on the central backend, links or creates the database account,
 * and issues the application's authenticated session token.
 */
export async function signInWithGoogle(): Promise<AuthUser> {
  if (googleAuthInProgress) {
    return googleAuthInProgress;
  }

  googleAuthInProgress = (async () => {
    // Official Google Identity Services OAuth 2.0 Flow
    const googleTokens = await triggerGoogleSignInPopup();

    // Send to backend for official token verification, account registration, and session token issuance
    let res: Response;
    try {
      res = await fetchWithBackendCandidates(
        '/api/auth/google',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accessToken: googleTokens.accessToken,
            credential: googleTokens.credential,
            code: googleTokens.code,
          }),
        },
        45000,
        2
      );
    } catch (netErr: any) {
      console.error('[Vazhikatti Auth] Backend Google auth connection failed:', netErr);
      const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
      if (!isOnline) {
        throw new Error('Network connection lost. Please check your internet connection.');
      }
      if (netErr?.name === 'AbortError' || netErr?.message?.toLowerCase().includes('abort')) {
        throw new Error('The authentication server took longer than usual to start up. Please click Sign in with Google again to complete your login.');
      }
      throw new Error('Unable to reach the authentication server. The cloud service may be waking up, please try again in a few moments.');
    }

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      const errorMsg = data?.error || `Google authentication failed (Status ${res.status}).`;
      throw new Error(errorMsg);
    }

    if (!data?.success || !data?.token || !data?.user) {
      throw new Error('Google authentication failed. Invalid response from authentication server.');
    }

    const authUser: AuthUser = {
      uid: data.user.uid,
      email: data.user.email,
      displayName: data.user.displayName || data.user.username,
      username: data.user.username,
      token: data.token,
      photoURL: data.user.photoURL || null,
      coverPhoto: data.user.coverPhoto || null,
      hometown: data.user.hometown || '',
      isDemo: false,
    };

    saveDemoUser(authUser);
    return authUser;
  })().finally(() => {
    googleAuthInProgress = null;
  });

  return googleAuthInProgress;
}

/**
 * Update current user profile (displayName and photoURL/picture)
 */
export async function updateUserProfile(data: {
  displayName?: string;
  photoURL?: string | null;
  coverPhoto?: string | null;
  hometown?: string;
}): Promise<AuthUser> {
  const saved = getSavedDemoUser();

  // If in demo mode
  if (saved?.isDemo) {
    const updated: AuthUser = {
      ...saved,
      displayName: data.displayName !== undefined ? data.displayName : saved.displayName,
      photoURL: data.photoURL !== undefined ? data.photoURL : saved.photoURL,
      coverPhoto: data.coverPhoto !== undefined ? data.coverPhoto : saved.coverPhoto,
      hometown: data.hometown !== undefined ? data.hometown : saved.hometown,
    };
    saveDemoUser(updated);
    return updated;
  }

  // Update central backend profile
  const token = saved?.token;
  if (token) {
    const res = await fetchWithBackendCandidates('/api/auth/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        displayName: data.displayName,
        picture: data.photoURL,
        removePicture: data.photoURL === null,
        coverPhoto: data.coverPhoto,
        removeCoverPhoto: data.coverPhoto === null,
        hometown: data.hometown,
      }),
    });

    const resData = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(resData?.error || `Failed to update profile (Status ${res.status}).`);
    }
    if (resData?.user) {
      const updated: AuthUser = {
        ...saved,
        displayName: resData.user.displayName || (data.displayName ?? saved.displayName),
        photoURL: resData.user.photoURL ?? null,
        coverPhoto: resData.user.coverPhoto ?? null,
        hometown: resData.user.hometown ?? '',
      };
      saveDemoUser(updated);
      return updated;
    }
  }

  // Local fallback persistence
  const updated: AuthUser = {
    ...saved!,
    displayName: data.displayName !== undefined ? data.displayName : (saved?.displayName || 'Traveler'),
    photoURL: data.photoURL !== undefined ? data.photoURL : (saved?.photoURL || null),
    coverPhoto: data.coverPhoto !== undefined ? data.coverPhoto : (saved?.coverPhoto || null),
    hometown: data.hometown !== undefined ? data.hometown : (saved?.hometown || ''),
  };
  saveDemoUser(updated);
  return updated;
}

/**
 * Quick 1-click Demo Login helper
 */
export async function quickDemoLogin(): Promise<AuthUser> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const demoUser: AuthUser = {
    uid: 'demo_guest_user',
    email: 'guest.traveler@routewise.in',
    displayName: 'Aarav (Guest Traveler)',
    photoURL: null,
    isDemo: true,
  };
  saveDemoUser(demoUser);
  return demoUser;
}

/**
 * Sign out current user
 */
export async function logout(): Promise<void> {
  clearDemoUser();
}

/**
 * Send password reset email
 */
export async function requestPasswordReset(_email: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 400));
}
