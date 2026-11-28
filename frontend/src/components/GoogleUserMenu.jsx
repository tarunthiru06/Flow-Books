import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';

function GoogleLogoSvg({ className = 'w-4 h-4' }) {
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

function UserAvatar({ user, sizeClass = 'w-8 h-8', textClass = 'text-xs' }) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [user?.picture]);

  const initials = (user?.name || user?.email || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  if (user?.picture && !imgFailed) {
    return (
      <img
        src={user.picture}
        alt={user.name || user.email}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover ring-1 ring-outline-variant/40 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} ${textClass} rounded-full bg-primary text-on-primary font-semibold flex items-center justify-center shrink-0`}
    >
      {initials || 'G'}
    </div>
  );
}

export default function GoogleUserMenu({ variant = 'header' }) {
  const navigate = useNavigate();
  const {
    user,
    isSigningIn,
    authError,
    clearAuthError,
    signInWithGoogle,
    switchGoogleAccount,
    signOut,
  } = useAuth();
  const { savedBooks, readingBooks, completedBooks } = useLibrary();

  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  if (variant === 'sidebar') {
    if (!user) {
      return (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={isSigningIn}
            className="w-full flex items-center justify-center gap-2.5 bg-white hover:bg-surface-container text-[#1f1a16] border border-outline-variant/40 rounded-xl px-3.5 py-2.5 shadow-2xs transition-all cursor-pointer disabled:opacity-60"
          >
            <GoogleLogoSvg className="w-4 h-4 shrink-0" />
            <span className="font-label-md text-[13px] font-semibold">
              {isSigningIn ? 'Opening Google...' : 'Sign in with Google'}
            </span>
          </button>
          <p className="text-[11px] text-on-surface-variant text-center px-1">
            Sync books &amp; reading pages to your Gmail
          </p>
        </div>
      );
    }

    return (
      <div ref={menuRef} className="relative">
        <div
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-3 bg-surface-container rounded-xl p-2 cursor-pointer hover:bg-surface-container-high transition-colors border border-outline-variant/20"
        >
          <UserAvatar user={user} sizeClass="w-9 h-9" />
          <div className="flex flex-col flex-1 min-w-0">
            <span className="font-label-md text-[13px] text-on-surface font-semibold truncate">
              {user.name}
            </span>
            <span className="font-body-sm text-[11px] text-on-surface-variant truncate">
              {user.email}
            </span>
          </div>
          <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
            unfold_more
          </span>
        </div>

        {open && (
          <div className="absolute bottom-full left-0 right-0 mb-2 rounded-xl bg-white border border-outline-variant/30 shadow-xl p-2 z-50 flex flex-col gap-1 text-[#1f1a16]">
            <div className="px-2.5 py-1.5 border-b border-outline-variant/20">
              <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 inline-block" />
                Synced to Gmail
              </p>
              <p className="text-[11px] text-on-surface-variant truncate mt-0.5">
                {savedBooks.length} saved · {readingBooks.length} reading · {completedBooks.length} done
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                switchGoogleAccount();
              }}
              className="w-full text-left px-2.5 py-2 rounded-lg text-[12.5px] font-medium hover:bg-surface-container flex items-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">switch_account</span>
              <span>Switch Gmail account</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                signOut();
              }}
              className="w-full text-left px-2.5 py-2 rounded-lg text-[12.5px] font-medium text-error hover:bg-error/10 flex items-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">logout</span>
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // Header / Topbar variant
  return (
    <div ref={menuRef} className="relative flex items-center">
      {!user ? (
        <button
          type="button"
          onClick={signInWithGoogle}
          disabled={isSigningIn}
          className="flex items-center gap-2 rounded-full bg-white hover:bg-[#f8f6f2] text-[#1f1a16] border border-[#dcd6cc] px-3.5 py-1.5 text-[13px] font-semibold shadow-2xs transition-all cursor-pointer disabled:opacity-60 shrink-0"
        >
          <GoogleLogoSvg className="w-4 h-4 shrink-0" />
          <span>{isSigningIn ? 'Signing in...' : 'Sign in with Google'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          title={`Signed in as ${user.email}`}
          className="flex items-center gap-2 rounded-full bg-white hover:bg-[#f8f6f2] text-[#1f1a16] border border-[#e2dcd3] pl-1.5 pr-3 py-1 shadow-2xs transition-all cursor-pointer shrink-0"
        >
          <UserAvatar user={user} sizeClass="w-7 h-7" textClass="text-[11px]" />
          <span className="hidden sm:inline text-[12.5px] font-semibold max-w-[130px] truncate">
            {user.name?.split(' ')[0] || user.email}
          </span>
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Synced to Gmail" />
        </button>
      )}

      {authError && (
        <div className="absolute right-0 top-full mt-2 w-80 rounded-xl bg-white border border-red-200 shadow-xl p-3 z-50 text-left">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[12px] text-red-700 leading-snug">{authError}</p>
            <button
              type="button"
              onClick={clearAuthError}
              className="text-xs text-gray-400 hover:text-gray-700 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {open && user && (
        <div className="absolute right-0 top-full mt-2 w-72 rounded-2xl bg-white border border-[#e7e1d8] shadow-xl p-3 z-50 text-[#1f1a16]">
          <div className="flex items-center gap-3 pb-3 border-b border-[#e7e1d8]">
            <UserAvatar user={user} sizeClass="w-10 h-10" />
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold truncate">{user.name}</p>
              <p className="text-[11.5px] text-[#6f655b] truncate">{user.email}</p>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                Books synced to Gmail
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 py-2.5 border-b border-[#e7e1d8] text-center">
            <div className="rounded-lg bg-[#faf8f5] py-1.5">
              <p className="text-[13px] font-bold">{savedBooks.length}</p>
              <p className="text-[10px] text-[#6f655b]">Saved</p>
            </div>
            <div className="rounded-lg bg-[#faf8f5] py-1.5">
              <p className="text-[13px] font-bold">{readingBooks.length}</p>
              <p className="text-[10px] text-[#6f655b]">Reading</p>
            </div>
            <div className="rounded-lg bg-[#faf8f5] py-1.5">
              <p className="text-[13px] font-bold">{completedBooks.length}</p>
              <p className="text-[10px] text-[#6f655b]">Finished</p>
            </div>
          </div>

          <div className="pt-2 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/library');
              }}
              className="w-full text-left px-3 py-2 rounded-lg text-[12.5px] font-medium hover:bg-[#faf8f5] flex items-center gap-2.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px] text-[#6f655b]">menu_book</span>
              <span>My Gmail Library</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                switchGoogleAccount();
              }}
              className="w-full text-left px-3 py-2 rounded-lg text-[12.5px] font-medium hover:bg-[#faf8f5] flex items-center gap-2.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px] text-[#6f655b]">switch_account</span>
              <span>Switch Gmail account</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                signOut();
              }}
              className="w-full text-left px-3 py-2 rounded-lg text-[12.5px] font-medium text-red-600 hover:bg-red-50 flex items-center gap-2.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">logout</span>
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
