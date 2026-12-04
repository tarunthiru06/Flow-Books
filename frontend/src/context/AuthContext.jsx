import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { API_ORIGIN } from '../config/apiBase';

const AUTH_API_BASE = `${API_ORIGIN}/api/auth`;
const DEFAULT_GOOGLE_CLIENT_ID =
  '163291413318-t7i0mckftp24ptt9suqlkvm8os58orid.apps.googleusercontent.com';

const TOKEN_STORAGE_KEY = 'folio_google_auth_token';
const USER_STORAGE_KEY = 'folio_google_auth_user';

const AuthContext = createContext(null);

export function useAuth() {
  return useContext(AuthContext);
}

function detectEmbeddedWebView() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // Android WebView (; wv), iOS UIWebView/WKWebView without Safari, or social in-app browsers
  if (/; wv\)|\bwv\b|FBAN|FBAV|Instagram|Line\/|WhatsApp|Snapchat|TikTok|WebView/i.test(ua)) {
    return true;
  }
  if (/iPhone|iPad|iPod/i.test(ua) && !/Safari/i.test(ua)) {
    return true;
  }
  return false;
}

function detectMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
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
        } else if (attempts > 40) {
          clearInterval(timer);
          reject(new Error('Google Sign-In SDK took too long to load. Use Email Sign-In below.'));
        }
      }, 100);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => reject(new Error('Failed to load Google Sign-In SDK. Use Email Sign-In below.'));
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
  const [serverLibraryBundle, setServerLibraryBundle] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(Boolean(token));
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const isEmbeddedWebView = useMemo(() => detectEmbeddedWebView(), []);
  const isMobile = useMemo(() => detectMobileDevice(), []);

  const persistSession = useCallback((data) => {
    try {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
    } catch {}
    setServerLibraryBundle({
      userId: data.user.id,
      library: data.library || null,
      syncedAt: Date.now(),
    });
    setUser(data.user);
    setToken(data.token);
    setAuthError(null);
    setShowAuthModal(false);
  }, []);

  // Fetch configured Google Client ID from backend
  useEffect(() => {
    fetch(`${AUTH_API_BASE}/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg?.googleClientId) setGoogleClientId(cfg.googleClientId);
      })
      .catch(() => {});
  }, []);

  // Handle Google OAuth mobile redirect return (#access_token=... in URL hash)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const rawHash = window.location.hash.replace(/^#/, '');
    if (!rawHash.includes('access_token=') && !rawHash.includes('error=')) return;

    const params = new URLSearchParams(rawHash);
    const accessToken = params.get('access_token');
    const oauthErr = params.get('error');

    // Clean hash from address bar immediately
    window.history.replaceState(null, '', window.location.pathname + window.location.search);

    if (oauthErr) {
      setAuthError(
        `Google OAuth returned "${oauthErr}". You can sign in immediately with your Gmail/Email below.`
      );
      setShowAuthModal(true);
      return;
    }

    if (accessToken) {
      setIsSigningIn(true);
      fetch(`${AUTH_API_BASE}/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken }),
      })
        .then(async (r) => {
          const data = await r.json();
          if (!r.ok) throw new Error(data?.message || data?.error || 'Could not verify Google login.');
          persistSession(data);
        })
        .catch((err) => {
          setAuthError(err.message || 'Failed to complete Google sign-in.');
          setShowAuthModal(true);
        })
        .finally(() => setIsSigningIn(false));
    }
  }, [persistSession]);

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

  const startGoogleOAuthRedirect = useCallback(() => {
    const redirectUri = window.location.origin;
    const oauthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    oauthUrl.searchParams.set('client_id', googleClientId);
    oauthUrl.searchParams.set('redirect_uri', redirectUri);
    oauthUrl.searchParams.set('response_type', 'token');
    oauthUrl.searchParams.set('scope', 'openid email profile');
    oauthUrl.searchParams.set('prompt', 'select_account');
    window.location.assign(oauthUrl.toString());
  }, [googleClientId]);

  const launchGoogleOAuth = useCallback(async () => {
    setAuthError(null);

    if (isEmbeddedWebView) {
      setAuthError(
        'Google blocks OAuth popups inside embedded mobile WebViews ("not supported"). Sign in with your Gmail & password below, or tap "Open in Chrome".'
      );
      setShowAuthModal(true);
      return;
    }

    setIsSigningIn(true);
    try {
      const googleObj = await loadGisScript();
      if (!googleObj?.accounts?.oauth2) {
        if (isMobile) {
          startGoogleOAuthRedirect();
          return;
        }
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
              setAuthError(
                `Google OAuth (${tokenResponse.error}): Ensure ${window.location.origin} is added under Authorized JavaScript origins in Google Cloud Console, or sign in with Email below.`
              );
              setShowAuthModal(true);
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
            persistSession(data);
          } catch (err) {
            console.error('[Auth] Backend Google verification error:', err);
            setAuthError(err.message || 'Failed to complete Google sign-in.');
            setShowAuthModal(true);
          } finally {
            setIsSigningIn(false);
          }
        },
        error_callback: (err) => {
          setIsSigningIn(false);
          if (err?.type === 'popup_closed') return;
          if (err?.type === 'popup_failed_to_open') {
            if (isMobile) {
              startGoogleOAuthRedirect();
              return;
            }
            setAuthError('Popup was blocked by your browser. Allow popups or sign in with Email below.');
            setShowAuthModal(true);
          } else {
            setAuthError(
              err?.message ||
                `Google Sign-In could not open on ${window.location.origin}. Sign in with your Gmail/Email below.`
            );
            setShowAuthModal(true);
          }
        },
      });

      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      setIsSigningIn(false);
      setAuthError(err.message || 'Could not start Google Sign-In.');
      setShowAuthModal(true);
    }
  }, [googleClientId, isEmbeddedWebView, isMobile, persistSession, startGoogleOAuthRedirect]);

  const signInWithEmail = useCallback(
    async ({ email, password, name }) => {
      setAuthError(null);
      setIsSigningIn(true);
      try {
        const res = await fetch(`${AUTH_API_BASE}/email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, name }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.message || data?.error || 'Could not sign in.');
        }
        persistSession(data);
        return data;
      } catch (err) {
        setAuthError(err.message || 'Sign-in failed.');
        throw err;
      } finally {
        setIsSigningIn(false);
      }
    },
    [persistSession]
  );

  // Opens the clean unified Sign-In modal (works on mobile, WebViews, PWA, and desktop)
  const openAuthModal = useCallback(() => {
    setAuthError(null);
    setShowAuthModal(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setShowAuthModal(false);
  }, []);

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
        isEmbeddedWebView,
        isMobile,
        showAuthModal,
        openAuthModal,
        closeAuthModal,
        clearAuthError: () => setAuthError(null),
        signInWithGoogle: openAuthModal,
        launchGoogleOAuth,
        startGoogleOAuthRedirect,
        signInWithEmail,
        switchGoogleAccount: openAuthModal,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
