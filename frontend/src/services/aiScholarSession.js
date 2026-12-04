import { registerAiSessionBooks, clearAiSessionBooks } from './api';

const AI_SCHOLAR_SESSION_KEY = 'folio_ai_scholar_session_v1';

let memorySession = null;

function hydrateSession() {
  if (memorySession) return memorySession;
  if (typeof window === 'undefined') {
    memorySession = { active: false, messages: [] };
    return memorySession;
  }
  try {
    const raw = window.sessionStorage.getItem(AI_SCHOLAR_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.messages)) {
        memorySession = {
          active: Boolean(parsed.active),
          messages: parsed.messages,
        };
        const allBooks = parsed.messages.flatMap((m) => (Array.isArray(m?.books) ? m.books : []));
        if (allBooks.length > 0 && memorySession.active) {
          registerAiSessionBooks(allBooks);
        }
        return memorySession;
      }
    }
  } catch {
    // ignore storage errors
  }
  memorySession = { active: false, messages: [] };
  return memorySession;
}

function persistSession() {
  if (typeof window === 'undefined' || !memorySession) return;
  try {
    if (!memorySession.active && (!memorySession.messages || memorySession.messages.length === 0)) {
      window.sessionStorage.removeItem(AI_SCHOLAR_SESSION_KEY);
      return;
    }
    window.sessionStorage.setItem(AI_SCHOLAR_SESSION_KEY, JSON.stringify(memorySession));
  } catch {
    // ignore storage errors
  }
}

export function getAiScholarMessages() {
  const s = hydrateSession();
  return s.active ? s.messages : [];
}

export function saveAiScholarMessages(messages = []) {
  const s = hydrateSession();
  s.active = true;
  s.messages = Array.isArray(messages) ? messages : [];
  const allBooks = s.messages.flatMap((m) => (Array.isArray(m?.books) ? m.books : []));
  registerAiSessionBooks(allBooks);
  persistSession();
}

export function clearAiScholarSession() {
  memorySession = { active: false, messages: [] };
  clearAiSessionBooks();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(AI_SCHOLAR_SESSION_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Keeps AI Scholar chat + temporary book URLs alive ONLY while inside `/ai` OR
 * when opening/reading a book directly from AI Scholar (`/book/*` or `/read/*`)
 * so clicking Back restores everything.
 * Navigating to any other main section (Home, Explore, Library, Search, Category)
 * immediately closes the AI Scholar session and purges all temporary AI URLs.
 */
export function syncAiScholarRoute(pathname = '') {
  const s = hydrateSession();
  if (pathname === '/ai') {
    if (!s.active) {
      s.active = true;
      s.messages = [];
      persistSession();
    } else {
      const allBooks = s.messages.flatMap((m) => (Array.isArray(m?.books) ? m.books : []));
      if (allBooks.length > 0) registerAiSessionBooks(allBooks);
    }
    return;
  }

  if (s.active && (pathname.startsWith('/book/') || pathname.startsWith('/read/'))) {
    // Keep AI Scholar session & temporary URLs alive while viewing/reading a recommended book
    return;
  }

  if (s.active || (s.messages && s.messages.length > 0)) {
    clearAiScholarSession();
  }
}
