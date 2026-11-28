import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const AUTH_API_BASE = 'http://localhost:5000/api/auth';
const DEFAULT_GOOGLE_CLIENT_ID =
  '163291413318-t7i0mckftp24ptt9suqlkvm8os58orid.apps.googleusercontent.com';

const TOKEN_STORAGE_KEY = 'folio_google_auth_token';
const USER_STORAGE_KEY = 'folio_google_auth_user';

const AuthContext = createContext(null);

export function useAuth() {
  return useContext(AuthContext);
}

function loadGisScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve(window.google);
      return;
    }
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      let attempts = 0;
      const timer = setInterval(() => {
        attempts += 1;
        if (window.google?.accounts?.oauth2) {
          clearInterval(timer);
          resolve(window.google);
        } else if (attempts > 50) {
          clearInterval(timer);
          reject(new Error('Google Sign-In script took too long to load. Check your internet connection.'));
        }
      }, 100);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => reject(new Error('Failed to load Google Sign-In SDK.'));
    document.head.appendChild(script);
  });
}

export function AuthProvider({ children }) {
  const [googleClientId, setGoogleClientId] = useState(DEFAULT_GOOGLE_CLIENT_ID);
  const [token, setToken] = useState(() => {
    try {
      return window.localStorage.getItem(TOKEN_STORAGE_KEY) || null;
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState(() => {
    try {
      const raw = window.localStorage.getItem(USER_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [serverLibraryBundle, setServerLibraryBundle] = useState(null); // { userId, library, syncedAt }
  const [isAuthLoading, setIsAuthLoading] = useState(Boolean(token));
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState(null);

  // Fetch configured Google Client ID from backend (falls back to built-in Client ID)
  useEffect(() => {
    fetch(`${AUTH_API_BASE}/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg?.googleClientId) setGoogleClientId(cfg.googleClientId);
      })
      .catch(() => {});
  }, []);

  // Restore verified session + pull latest server library on app load
  useEffect(() => {
    if (!token) {
      setIsAuthLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${AUTH_API_BASE}/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          if (res.status === 401 && !cancelled) {
            setToken(null);
            setUser(null);
            setServerLibraryBundle(null);
            window.localStorage.removeItem(TOKEN_STORAGE_KEY);
            window.localStorage.removeItem(USER_STORAGE_KEY);
          }
          return;
        }
        const data = await res.json();
        if (!cancelled && data?.user) {
          setUser(data.user);
          window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
          setServerLibraryBundle({
            userId: data.user.id,
            library: data.library || null,
            syncedAt: Date.now(),
          });
        }
      } catch (err) {
        console.warn('[Auth] Could not reach backend session endpoint:', err.message);
      } finally {
        if (!cancelled) setIsAuthLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      const googleObj = await loadGisScript();
      if (!googleObj?.accounts?.oauth2) {
        throw new Error('Google Identity Services is unavailable in this browser.');
      }

      const tokenClient = googleObj.accounts.oauth2.initTokenClient({
        client_id: googleClientId,
        scope: 'openid email profile',
        prompt: 'select_account',
        callback: async (tokenResponse) => {
          if (tokenResponse?.error) {
            setIsSigningIn(false);
            if (tokenResponse.error !== 'popup_closed_by_user' && tokenResponse.error !== 'access_denied') {
              setAuthError(`Google Sign-In error: ${tokenResponse.error_description || tokenResponse.error}`);
            }
            return;
          }
          if (!tokenResponse?.access_token) {
            setIsSigningIn(false);
            return;
          }

          try {
            const verifyRes = await fetch(`${AUTH_API_BASE}/google`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ accessToken: tokenResponse.access_token }),
            });
            const data = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(data?.message || data?.error || 'Backend could not verify Google token.');
            }

            window.localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
            window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
            setServerLibraryBundle({
              userId: data.user.id,
              library: data.library || null,
              syncedAt: Date.now(),
            });
            setUser(data.user);
            setToken(data.token);
            setAuthError(null);
          } catch (err) {
            console.error('[Auth] Backend Google verification error:', err);
            setAuthError(err.message || 'Failed to complete Google sign-in.');
          } finally {
            setIsSigningIn(false);
          }
        },
        error_callback: (err) => {
          setIsSigningIn(false);
          if (err?.type === 'popup_closed') return;
          if (err?.type === 'popup_failed_to_open') {
            setAuthError('Popup was blocked by your browser. Please allow popups for localhost.');
          } else if (err?.message) {
            setAuthError(err.message);
          }
        },
      });

      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      setIsSigningIn(false);
      setAuthError(err.message || 'Could not start Google Sign-In.');
    }
  }, [googleClientId]);

  const signOut = useCallback(() => {
    try {
      window.google?.accounts?.id?.disableAutoSelect?.();
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      window.localStorage.removeItem(USER_STORAGE_KEY);
    } catch {}
    setToken(null);
    setUser(null);
    setServerLibraryBundle(null);
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        serverLibraryBundle,
        isAuthLoading,
        isSigningIn,
        authError,
        clearAuthError: () => setAuthError(null),
        signInWithGoogle,
        switchGoogleAccount: signInWithGoogle,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
