import { registerSearchSessionBooks, clearSearchSessionBooks } from './api';

const SEARCH_SESSION_KEY = 'folio_search_session_v1';

let memorySearch = null;

function hydrateSearchSession() {
  if (memorySearch) return memorySearch;
  if (typeof window === 'undefined') {
    memorySearch = { active: false, query: '', books: [] };
    return memorySearch;
  }
  try {
    const raw = window.sessionStorage.getItem(SEARCH_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.books)) {
        memorySearch = {
          active: Boolean(parsed.active),
          query: String(parsed.query || ''),
          books: parsed.books,
        };
        if (memorySearch.active && memorySearch.books.length > 0) {
          registerSearchSessionBooks(memorySearch.books);
        }
        return memorySearch;
      }
    }
  } catch {
    // ignore storage errors
  }
  memorySearch = { active: false, query: '', books: [] };
  return memorySearch;
}

function persistSearchSession() {
  if (typeof window === 'undefined' || !memorySearch) return;
  try {
    if (!memorySearch.active && (!memorySearch.books || memorySearch.books.length === 0)) {
      window.sessionStorage.removeItem(SEARCH_SESSION_KEY);
      return;
    }
    window.sessionStorage.setItem(SEARCH_SESSION_KEY, JSON.stringify(memorySearch));
  } catch {
    // ignore storage errors
  }
}

export function getSearchSessionBooks(query = '') {
  const s = hydrateSearchSession();
  const cleanQ = String(query || '').trim().toLowerCase();
  if (!s.active || !cleanQ || s.query.trim().toLowerCase() !== cleanQ) {
    return null;
  }
  return s.books;
}

export function saveSearchSessionBooks(query = '', books = []) {
  const s = hydrateSearchSession();
  s.active = true;
  s.query = String(query || '').trim();
  s.books = Array.isArray(books) ? books : [];
  registerSearchSessionBooks(s.books);
  persistSearchSession();
}

export function clearSearchSession() {
  memorySearch = { active: false, query: '', books: [] };
  clearSearchSessionBooks();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(SEARCH_SESSION_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Keeps Search results + temporary Internet Archive PDF URLs alive ONLY while inside `/search`
 * OR when viewing/reading a book directly from Search (`/book/*` or `/read/*`).
 * Navigating anywhere else (Home, Explore, Library, AI Scholar, Category) immediately wipes
 * ONLY the temporary Search session URLs — leaving Continue Reading (`LibraryContext`) untouched!
 */
export function syncSearchSessionRoute(pathname = '') {
  const s = hydrateSearchSession();
  if (pathname === '/search') {
    if (!s.active) {
      s.active = true;
      persistSearchSession();
    } else if (s.books.length > 0) {
      registerSearchSessionBooks(s.books);
    }
    return;
  }

  if (s.active && (pathname.startsWith('/book/') || pathname.startsWith('/read/'))) {
    return;
  }

  if (s.active || (s.books && s.books.length > 0)) {
    clearSearchSession();
  }
}
