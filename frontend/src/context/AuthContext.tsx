import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  registerWithEmail,
  loginWithEmail,
  signInWithGoogle,
  quickDemoLogin,
  logout as authLogout,
  requestPasswordReset,
  getAuthErrorMessage,
  getSavedDemoUser,
  clearDemoUser,
  verifyBackendSession,
  fetchCurrentUserProfile,
  updateUserProfile as apiUpdateUserProfile,
  type AuthUser,
} from '../services/authService';
import { clearGuestSessionData } from '../services/tripService';
import { AuthContext } from './authContextInstance';

export interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  isConfigured: boolean;
  login: (email: string, pass: string, rememberMe?: boolean) => Promise<AuthUser>;
  signup: (email: string, pass: string, displayName: string, username?: string) => Promise<AuthUser>;
  loginWithGoogle: () => Promise<AuthUser>;
  loginDemo: () => Promise<AuthUser>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  updateProfile: (data: {
    displayName?: string;
    photoURL?: string | null;
    coverPhoto?: string | null;
    hometown?: string;
  }) => Promise<AuthUser>;
  refreshUserProfile: () => Promise<void>;
  formatAuthError: (error: unknown) => string;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    // Check for persisted backend session
    const savedDemo = getSavedDemoUser();
    if (savedDemo) {
      setUser(savedDemo);
      // Asynchronously verify token with backend if present
      if (savedDemo.token && !savedDemo.isDemo) {
        verifyBackendSession(savedDemo.token).then((isValid) => {
          // Only invalidate session if the token is explicitly rejected (HTTP 401)
          // Keep session if backend is warming up or device is temporarily offline
          if (isValid === false) {
            clearDemoUser();
            setUser(null);
          }
        });
      }
    }
    setLoading(false);
  }, []);

  const login = useCallback(async (email: string, pass: string, rememberMe: boolean = true) => {
    clearGuestSessionData();
    const authUser = await loginWithEmail(email, pass, rememberMe);
    setUser(authUser);
    return authUser;
  }, []);

  const signup = useCallback(async (email: string, pass: string, displayName: string, username?: string) => {
    clearGuestSessionData();
    const authUser = await registerWithEmail(email, pass, displayName, username);
    setUser(authUser);
    return authUser;
  }, []);

  const loginWithGoogle = useCallback(async () => {
    clearGuestSessionData();
    const authUser = await signInWithGoogle();
    setUser(authUser);
    return authUser;
  }, []);

  const loginDemo = useCallback(async () => {
    const authUser = await quickDemoLogin();
    setUser(authUser);
    return authUser;
  }, []);

  const logout = useCallback(async () => {
    clearGuestSessionData();
    await authLogout();
    setUser(null);
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    return requestPasswordReset(email);
  }, []);

  const updateProfile = useCallback(async (data: {
    displayName?: string;
    photoURL?: string | null;
    coverPhoto?: string | null;
    hometown?: string;
  }) => {
    const updatedUser = await apiUpdateUserProfile(data);
    setUser(updatedUser);
    return updatedUser;
  }, []);

  const refreshUserProfile = useCallback(async () => {
    if (!user?.token || user?.isDemo) return;
    const fresh = await fetchCurrentUserProfile(user.token);
    if (fresh) {
      setUser((prev) => {
        if (!prev) return fresh;
        if (
          prev.displayName === fresh.displayName &&
          (prev.photoURL || null) === (fresh.photoURL || null) &&
          (prev.coverPhoto || null) === (fresh.coverPhoto || null) &&
          (prev.hometown || '') === (fresh.hometown || '')
        ) {
          return prev;
        }
        return { ...prev, ...fresh };
      });
    }
  }, [user?.token, user?.isDemo]);

  const value: AuthContextType = useMemo(
    () => ({
      user,
      loading,
      isConfigured: true,
      login,
      signup,
      loginWithGoogle,
      loginDemo,
      logout,
      resetPassword,
      updateProfile,
      refreshUserProfile,
      formatAuthError: getAuthErrorMessage,
    }),
    [
      user,
      loading,
      login,
      signup,
      loginWithGoogle,
      loginDemo,
      logout,
      resetPassword,
      updateProfile,
      refreshUserProfile,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
