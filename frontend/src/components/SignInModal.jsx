import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';

function GoogleLogo({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export default function SignInModal() {
  const {
    showAuthModal,
    closeAuthModal,
    isSigningIn,
    authError,
    clearAuthError,
    isEmbeddedWebView,
    launchGoogleOAuth,
    signInWithEmail,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPass, setShowPass] = useState(false);

  if (!showAuthModal) return null;

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    try {
      await signInWithEmail({ email, password, name });
      setPassword('');
    } catch {
      // authError is already populated in context
    }
  };

  const openInSystemChrome = () => {
    const url = window.location.href;
    if (/Android/i.test(navigator.userAgent || '')) {
      const stripped = url.replace(/^https?:\/\//i, '');
      window.location.href = `intent://${stripped}#Intent;scheme=https;package=com.android.chrome;end`;
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      onClick={closeAuthModal}
      className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-[3px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[420px] bg-[#faf8f5] text-[#1f1a16] rounded-t-3xl sm:rounded-2xl border border-[#e7e1d8] shadow-2xl p-5 sm:p-6 pb-8 sm:pb-6 flex flex-col gap-4 max-h-[92dvh] overflow-y-auto"
      >
        {/* Drag handle on mobile */}
        <div className="w-10 h-1 rounded-full bg-[#d8d0c5] mx-auto -mt-1 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              className="text-[22px] font-semibold tracking-tight text-[#1f1a16] leading-tight"
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
            >
              Sign in to Folio Books
            </h2>
            <p className="text-[12.5px] text-[#6f655b] mt-0.5">
              Sync your library, bookmarks, and reading pages across devices.
            </p>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="Close sign in"
            className="w-8 h-8 rounded-full bg-white border border-[#e7e1d8] flex items-center justify-center text-[#6f655b] hover:text-[#1f1a16] cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Error / WebView Notice */}
        {(authError || isEmbeddedWebView) && (
          <div className="rounded-xl bg-[#fff5f2] border border-[#f2c6b8] p-3 text-[12px] text-[#8f2d14] flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <p className="leading-relaxed">
                {authError ||
                  'Embedded app browsers block Google OAuth popups ("not supported"). Sign in directly with your Gmail below — it works anywhere!'}
              </p>
              {authError && (
                <button
                  type="button"
                  onClick={clearAuthError}
                  className="text-[#8f2d14]/60 hover:text-[#8f2d14] text-xs shrink-0"
                >
                  ✕
                </button>
              )}
            </div>
            {isEmbeddedWebView && (
              <button
                type="button"
                onClick={openInSystemChrome}
                className="self-start inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#e7c4b8] px-2.5 py-1 text-[11.5px] font-semibold text-[#1f1a16] shadow-2xs"
              >
                <span className="material-symbols-outlined text-[15px]">open_in_new</span>
                <span>Open in Chrome</span>
              </button>
            )}
          </div>
        )}

        {/* Primary Email / Gmail Direct Sign-In (works in every mobile browser, PWA, and WebView) */}
        <form onSubmit={handleEmailSubmit} className="flex flex-col gap-3">
          <div>
            <label className="block text-[11.5px] font-semibold text-[#5a5047] mb-1">
              Gmail or Email address
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@gmail.com"
              className="w-full rounded-xl bg-white border border-[#dcd6cc] px-3.5 py-2.5 text-[14px] text-[#1f1a16] placeholder:text-[#9a9087] outline-none focus:border-[#b4471f]"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#5a5047] mb-1">
              Password <span className="font-normal text-[#8b8075]">(creates account if new)</span>
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                required
                minLength={4}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 4 characters"
                className="w-full rounded-xl bg-white border border-[#dcd6cc] px-3.5 py-2.5 pr-14 text-[14px] text-[#1f1a16] placeholder:text-[#9a9087] outline-none focus:border-[#b4471f]"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[11.5px] font-medium text-[#6f655b] hover:text-[#1f1a16]"
              >
                {showPass ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#5a5047] mb-1">
              Display name <span className="font-normal text-[#8b8075]">(optional)</span>
            </label>
            <input
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Reader name"
              className="w-full rounded-xl bg-white border border-[#dcd6cc] px-3.5 py-2.5 text-[14px] text-[#1f1a16] placeholder:text-[#9a9087] outline-none focus:border-[#b4471f]"
            />
          </div>

          <button
            type="submit"
            disabled={isSigningIn}
            className="mt-1 w-full rounded-xl bg-[#b4471f] hover:bg-[#9d3e1a] text-white font-semibold py-3 text-[14px] shadow-sm transition-all cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
          >
            <span className="material-symbols-outlined text-[18px]">login</span>
            <span>{isSigningIn ? 'Signing in...' : 'Continue with Email'}</span>
          </button>
        </form>

        {/* Divider */}
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-[#e7e1d8]" />
          <span className="text-[11px] uppercase tracking-wider text-[#8b8075] font-medium">or</span>
          <div className="h-px flex-1 bg-[#e7e1d8]" />
        </div>

        {/* Google OAuth Button */}
        <button
          type="button"
          onClick={launchGoogleOAuth}
          disabled={isSigningIn}
          className="w-full flex items-center justify-center gap-2.5 rounded-xl bg-white hover:bg-[#f4f0ea] text-[#1f1a16] border border-[#dcd6cc] py-2.5 px-4 text-[13.5px] font-semibold shadow-2xs transition-all cursor-pointer disabled:opacity-60"
        >
          <GoogleLogo className="w-4 h-4 shrink-0" />
          <span>Continue with Google OAuth</span>
        </button>
      </div>
    </div>
  );
}
