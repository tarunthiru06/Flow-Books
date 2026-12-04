import { registerExploreSessionBooks, clearExploreSessionBooks } from './api';

const EXPLORE_SESSION_KEY = 'folio_explore_session_v1';

let memoryExplore = null;

function hydrateExploreSession() {
  if (memoryExplore) return memoryExplore;
  if (typeof window === 'undefined') {
    memoryExplore = { active: false, bySlug: {} };
    return memoryExplore;
  }
  try {
    const raw = window.sessionStorage.getItem(EXPLORE_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.bySlug && typeof parsed.bySlug === 'object') {
        memoryExplore = {
          active: Boolean(parsed.active),
          bySlug: parsed.bySlug,
        };
        if (memoryExplore.active) {
          const allBooks = Object.values(memoryExplore.bySlug).flat();
          if (allBooks.length > 0) registerExploreSessionBooks(allBooks);
        }
        return memoryExplore;
      }
    }
  } catch {
    // ignore storage errors
  }
  memoryExplore = { active: false, bySlug: {} };
  return memoryExplore;
}

function persistExploreSession() {
  if (typeof window === 'undefined' || !memoryExplore) return;
  try {
    if (!memoryExplore.active && Object.keys(memoryExplore.bySlug || {}).length === 0) {
      window.sessionStorage.removeItem(EXPLORE_SESSION_KEY);
      return;
    }
    window.sessionStorage.setItem(EXPLORE_SESSION_KEY, JSON.stringify(memoryExplore));
  } catch {
    // ignore storage errors
  }
}

export function getExploreSessionBooks(slug = '') {
  const s = hydrateExploreSession();
  const key = String(slug || 'all').toLowerCase();
  if (!s.active || !Array.isArray(s.bySlug?.[key]) || s.bySlug[key].length === 0) {
    return null;
  }
  return s.bySlug[key];
}

export function saveExploreSessionBooks(slug = '', books = []) {
  const s = hydrateExploreSession();
  const key = String(slug || 'all').toLowerCase();
  s.active = true;
  s.bySlug[key] = Array.isArray(books) ? books : [];
  registerExploreSessionBooks(s.bySlug[key]);
  persistExploreSession();
}

export function clearExploreSession() {
  memoryExplore = { active: false, bySlug: {} };
  clearExploreSessionBooks();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(EXPLORE_SESSION_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Keeps Explore genre books & temporary Internet Archive PDF URLs alive ONLY while inside
 * `/explore` OR when viewing/reading a book directly from Explore (`/book/*` or `/read/*`).
 * Navigating to Home, Library, Search, or AI Scholar immediately wipes all temporary Explore
 * session URLs (0 KB permanent storage, Continue Reading untouched!).
 */
export function syncExploreSessionRoute(pathname = '') {
  const s = hydrateExploreSession();
  if (pathname === '/explore') {
    if (!s.active) {
      s.active = true;
      persistExploreSession();
    } else {
      const allBooks = Object.values(s.bySlug || {}).flat();
      if (allBooks.length > 0) registerExploreSessionBooks(allBooks);
    }
    return;
  }

  if (s.active && (pathname.startsWith('/book/') || pathname.startsWith('/read/'))) {
    return;
  }

  if (s.active || Object.keys(s.bySlug || {}).length > 0) {
    clearExploreSession();
  }
}
