import { warmCoverPalette } from '../utils/coverPalette';
import { API_ORIGIN } from '../config/apiBase';
import { prefetchBookDescription } from './bookDescriptionService';

const API_BASE_URL = `${API_ORIGIN}/api/books`;
const PROGRESS_API_URL = `${API_ORIGIN}/api/progress`;
const PDF_WARM_URL = `${API_ORIGIN}/api/proxy-pdf/warm`;

const availabilityCache = new Map();
const aiSessionAvailabilityCache = new Map();
const searchSessionAvailabilityCache = new Map();
const exploreSessionAvailabilityCache = new Map();
const inFlightAvailability = new Map();
const MONTHLY_SHELF_URLS_KEY = 'folio_monthly_shelf_urls_v1';

function getCurrentMonthKeyUtc() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Ensures browser-cached shelf URLs belong strictly to the current calendar month (UTC).
 * As soon as a new month starts, all previous month's shelf URLs are deleted and replaced
 * (while Currently Reading URLs in LibraryContext stay intact until those books are completed).
 */
function ensureCurrentMonthShelfCache() {
  const currentMonth = getCurrentMonthKeyUtc();
  try {
    const raw = window.localStorage.getItem(MONTHLY_SHELF_URLS_KEY);
    if (!raw) {
      window.localStorage.setItem(
        MONTHLY_SHELF_URLS_KEY,
        JSON.stringify({ month: currentMonth, urls: {} })
      );
      return { month: currentMonth, urls: {} };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.month !== currentMonth || typeof parsed.urls !== 'object') {
      // Month rolled over! Delete all previous month's shelf URLs immediately.
      window.localStorage.removeItem(MONTHLY_SHELF_URLS_KEY);
      availabilityCache.clear();
      const fresh = { month: currentMonth, urls: {} };
      window.localStorage.setItem(MONTHLY_SHELF_URLS_KEY, JSON.stringify(fresh));
      return fresh;
    }
    return parsed;
  } catch {
    return { month: currentMonth, urls: {} };
  }
}

// Hydrate only the active month's shelf URLs on startup (purging any stale month automatically)
(function initMonthlyShelfCache() {
  if (typeof window === 'undefined') return;
  const store = ensureCurrentMonthShelfCache();
  for (const [key, avail] of Object.entries(store.urls || {})) {
    if (avail && (avail.pdfUrl || avail.textUrl)) {
      availabilityCache.set(key, avail);
    }
  }
})();

function primeAvailabilityFromBookList(list = []) {
  if (!Array.isArray(list)) return;
  const store = ensureCurrentMonthShelfCache();
  let updated = false;

  for (const b of list) {
    const pdfUrl = b?.pdfUrl || b?.directPdfUrl;
    const textUrl = b?.textUrl || b?.directTextUrl;
    if (!pdfUrl && !textUrl) continue;
    const key = `pdf:${b.olid || ''}:${(b.title || '').toLowerCase()}`;
    const avail = {
      isAvailable: true,
      format: textUrl ? 'text' : 'pdf',
      identifier: b.iaId || b.olid || null,
      pdfUrl: pdfUrl || null,
      textUrl: textUrl || null,
      source: textUrl ? 'gutenberg' : 'archive',
      pageCount: b.pageCount || b.pages || null,
      volumes: [],
      author: b.author || '',
      coverUrl: b.coverUrl || null,
      month: store.month,
      verification: {
        approved: true,
        confidence: 0.96,
        reason: `Verified Internet Archive edition (${store.month} catalog)`,
      },
    };
    availabilityCache.set(key, avail);
    store.urls[key] = avail;
    updated = true;
  }

  if (updated) {
    try {
      window.localStorage.setItem(MONTHLY_SHELF_URLS_KEY, JSON.stringify(store));
    } catch {}
  }
}

export const evictCachedAvailability = (bookId, title) => {
  const lowerTitle = (title || '').toLowerCase();
  for (const k of [...availabilityCache.keys()]) {
    if ((bookId && k.includes(`:${bookId}:`)) || (lowerTitle && k.endsWith(`:${lowerTitle}`))) {
      availabilityCache.delete(k);
    }
  }
  try {
    const store = ensureCurrentMonthShelfCache();
    let changed = false;
    for (const k of Object.keys(store.urls || {})) {
      if ((bookId && k.includes(`:${bookId}:`)) || (lowerTitle && k.endsWith(`:${lowerTitle}`))) {
        delete store.urls[k];
        changed = true;
      }
    }
    if (changed) {
      window.localStorage.setItem(MONTHLY_SHELF_URLS_KEY, JSON.stringify(store));
    }
  } catch {}
};

export const getTrendingBooks = async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/trending`);
    if (!response.ok) throw new Error('Network response was not ok');
    const list = await response.json();
    primeAvailabilityFromBookList(list);
    return list;
  } catch (error) {
    console.error('Error fetching trending books:', error);
    return [];
  }
};

const recommendationsClientCache = new Map();

const buildRecCacheKey = (seedTitle = '', excludeTitles = [], isManga = false) => {
  const seed = String(seedTitle || '').trim().toLowerCase() || '__starter__';
  const kind = isManga ? 'manga' : 'book';
  const excl = (Array.isArray(excludeTitles) ? excludeTitles : [])
    .map((t) => String(t || '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('|');
  return `${kind}::${seed}::${excl}`;
};

export const getCachedPersonalizedRecommendations = (
  seedTitle = '',
  excludeTitles = [],
  isManga = false
) => {
  const key = buildRecCacheKey(seedTitle, excludeTitles, isManga);
  const hit = recommendationsClientCache.get(key);
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) {
    return hit.data;
  }
  return null;
};

export const getPersonalizedRecommendations = async ({
  seedTitle = '',
  seedAuthor = '',
  seedOlid = '',
  isManga = false,
  excludeTitles = [],
  limit = 4,
} = {}) => {
  const cacheKey = buildRecCacheKey(seedTitle, excludeTitles, isManga);
  const cached = getCachedPersonalizedRecommendations(seedTitle, excludeTitles, isManga);
  if (cached && Array.isArray(cached.books) && cached.books.length > 0) {
    return cached;
  }
  try {
    const params = new URLSearchParams({ limit: String(limit) });
    if (seedTitle) params.set('seedTitle', seedTitle);
    if (seedAuthor) params.set('seedAuthor', seedAuthor);
    if (seedOlid) params.set('seedOlid', seedOlid);
    if (isManga) params.set('isManga', '1');
    if (Array.isArray(excludeTitles) && excludeTitles.length > 0) {
      params.set('exclude', excludeTitles.slice(0, 30).join('||'));
    }
    const response = await fetch(`${API_BASE_URL}/recommendations?${params}`);
    if (!response.ok) throw new Error('Failed to load recommendations');
    const data = await response.json();
    if (Array.isArray(data?.books)) {
      if (!isManga) {
        primeAvailabilityFromBookList(data.books);
      }
      recommendationsClientCache.set(cacheKey, { data, ts: Date.now() });
    }
    return data;
  } catch (error) {
    console.error('Error fetching personalized recommendations:', error);
    return { books: [], exploreGenre: isManga ? 'Manga' : 'Fiction' };
  }
};

export const getExploreBooks = async (categorySlug = '', limit = 18) => {
  try {
    const slug = categorySlug || 'explore-all';
    const response = await fetch(`${API_BASE_URL}/category/${encodeURIComponent(slug)}?limit=${limit}`);
    if (!response.ok) throw new Error('Network response was not ok');
    const list = await response.json();
    // Store Explore URLs strictly in the temporary Explore session cache (0 KB permanent localStorage!)
    registerExploreSessionBooks(list);
    return list;
  } catch (error) {
    console.error('Error fetching explore books:', error);
    return [];
  }
};

export const getBooksByCategory = async (categoryName, limit) => {
  try {
    const url = limit
      ? `${API_BASE_URL}/category/${categoryName}?limit=${limit}`
      : `${API_BASE_URL}/category/${categoryName}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Network response was not ok');
    const list = await response.json();
    primeAvailabilityFromBookList(list);

    // Pre-fetch volume & chapter lists + cover palettes in the background for manga so clicking any card is 100% instant
    if (categoryName === 'manga-graphic-novels' || categoryName === 'manga') {
      (list || []).slice(0, 18).forEach((b) => {
        if (b?.coverUrl) warmCoverPalette(b.coverUrl);
        if (b?.title) {
          checkArchiveAvailability(b.title, b.author || '', b.olid || 'unknown', 'manga').catch(() => {});
        }
      });
    }
    return list;
  } catch (error) {
    console.error('Error fetching books by category:', error);
    return [];
  }
};

export const searchBooks = async (query) => {
  try {
    const response = await fetch(`${API_BASE_URL}/search?q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error('Network response was not ok');
    const list = await response.json();
    (list || []).slice(0, 12).forEach((b) => {
      if (b?.isManga) {
        if (b.coverUrl) warmCoverPalette(b.coverUrl);
        if (b.title) {
          checkArchiveAvailability(b.title, b.author || '', b.olid || 'unknown', 'manga').catch(() => {});
        }
      }
    });
    return list;
  } catch (error) {
    console.error('Error searching books:', error);
    return [];
  }
};

export const getReadingUrls = async (bookId, title, author) => {
  try {
    let url = `${API_BASE_URL}/${bookId}/read?title=${encodeURIComponent(title)}`;
    if (author) url += `&author=${encodeURIComponent(author)}`;
    const response = await fetch(url);
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    console.error('Error fetching reading URLs:', error);
    return null;
  }
};

/**
 * Ask the backend detector to find + verify the correct Internet Archive
 * or MangaDex edition (correct book/series, English language, valid pages) before reading.
 */
export const resolveArchiveBook = async ({
  title,
  author,
  olid,
  lang = 'eng',
  type = 'pdf',
  includePages = false,
  chapterIds = null,
}) => {
  const params = new URLSearchParams({ title: title || 'Manga', lang });
  if (type) params.set('type', type);
  if (author && !/unknown/i.test(author)) params.set('author', author);
  if (olid && olid !== 'unknown') params.set('olid', olid);
  if (includePages) params.set('includePages', 'true');
  if (chapterIds) params.set('chapterIds', Array.isArray(chapterIds) ? chapterIds.join(',') : String(chapterIds));
  const response = await fetch(`${API_BASE_URL}/resolve?${params}`);
  if (!response.ok) throw new Error(`Resolver returned ${response.status}`);
  return response.json();
};

export const verifySearchCandidateBook = async (book) => {
  if (!book?.title) return { available: false };
  if (book.isManga || book.pdfUrl || book.textUrl) {
    return {
      available: true,
      pdfUrl: book.pdfUrl || null,
      textUrl: book.textUrl || null,
      iaId: book.iaId || null,
      pageCount: book.pageCount || null,
    };
  }

  // Check if already cached in memory
  const alreadyCached = getCachedAvailability(book.title, book.author || '', book.olid || '', 'pdf');
  if (alreadyCached?.isAvailable && (alreadyCached.pdfUrl || alreadyCached.textUrl)) {
    return {
      available: true,
      pdfUrl: alreadyCached.pdfUrl || null,
      textUrl: alreadyCached.textUrl || null,
      iaId: alreadyCached.identifier || book.iaId || null,
      pageCount: alreadyCached.pageCount || null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const params = new URLSearchParams({
      title: book.title,
      type: 'pdf',
      lang: 'eng',
    });
    if (book.author && !/unknown/i.test(book.author)) params.set('author', book.author);
    if (book.olid && book.olid !== 'unknown') params.set('olid', book.olid);
    if (book.iaId) params.set('iaId', book.iaId);

    const response = await fetch(`${API_BASE_URL}/resolve?${params}`, {
      signal: controller.signal,
    });
    if (!response.ok) return { available: false };
    const result = await response.json();
    if (result?.status === 'available' && (result.pdf?.url || result.textUrl)) {
      return {
        available: true,
        pdfUrl: result.pdf?.url || null,
        textUrl: result.textUrl || null,
        iaId: result.identifier || book.iaId || null,
        pageCount: result.pageCount || null,
      };
    }
    return { available: false };
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
};

function populateTemporarySessionMap(targetMap, list = [], reasonLabel = 'Temporary session') {
  if (!Array.isArray(list)) return;
  for (const b of list) {
    if (!b || b.isManga) continue;
    const pdfUrl = b.pdfUrl || b.directPdfUrl || null;
    const textUrl = b.textUrl || b.directTextUrl || null;
    if (!pdfUrl && !textUrl) continue;
    const idPart = b.olid || b.id || '';
    const titlePart = (b.title || '').toLowerCase();
    const key = `pdf:${idPart}:${titlePart}`;
    const avail = {
      isAvailable: true,
      format: textUrl ? 'text' : 'pdf',
      identifier: b.iaId || idPart || null,
      pdfUrl,
      textUrl,
      source: textUrl ? 'gutenberg' : 'archive',
      pageCount: b.pageCount || b.pages || null,
      volumes: [],
      author: b.author || '',
      coverUrl: b.coverUrl || null,
      verification: {
        approved: true,
        confidence: 0.96,
        reason: reasonLabel,
      },
    };
    targetMap.set(key, avail);
    if (titlePart) {
      targetMap.set(`pdf::${titlePart}`, avail);
    }
  }
}

export const registerAiSessionBooks = (list = []) => {
  populateTemporarySessionMap(
    aiSessionAvailabilityCache,
    list,
    'Verified Internet Archive edition (AI Scholar temporary session)'
  );
};

export const clearAiSessionBooks = () => {
  aiSessionAvailabilityCache.clear();
};

export const registerSearchSessionBooks = (list = []) => {
  populateTemporarySessionMap(
    searchSessionAvailabilityCache,
    list,
    'Verified Internet Archive edition (Search temporary session)'
  );
};

export const clearSearchSessionBooks = () => {
  searchSessionAvailabilityCache.clear();
};

export const registerExploreSessionBooks = (list = []) => {
  populateTemporarySessionMap(
    exploreSessionAvailabilityCache,
    list,
    'Verified Internet Archive edition (Explore temporary session)'
  );
};

export const clearExploreSessionBooks = () => {
  exploreSessionAvailabilityCache.clear();
};

export const getCachedAvailability = (title, author, olid, type = 'pdf') => {
  ensureCurrentMonthShelfCache();
  const titleLower = (title || '').toLowerCase();
  const key = `${type}:${olid || ''}:${titleLower}`;
  return (
    exploreSessionAvailabilityCache.get(key) ||
    (type === 'pdf' && titleLower ? exploreSessionAvailabilityCache.get(`pdf::${titleLower}`) : null) ||
    searchSessionAvailabilityCache.get(key) ||
    (type === 'pdf' && titleLower ? searchSessionAvailabilityCache.get(`pdf::${titleLower}`) : null) ||
    aiSessionAvailabilityCache.get(key) ||
    (type === 'pdf' && titleLower ? aiSessionAvailabilityCache.get(`pdf::${titleLower}`) : null) ||
    availabilityCache.get(key) ||
    null
  );
};

export const checkArchiveAvailability = async (title, author, olid, type = 'pdf') => {
  const titleLower = (title || '').toLowerCase();
  const key = `${type}:${olid || ''}:${titleLower}`;
  if (exploreSessionAvailabilityCache.has(key)) {
    return exploreSessionAvailabilityCache.get(key);
  }
  if (searchSessionAvailabilityCache.has(key)) {
    return searchSessionAvailabilityCache.get(key);
  }
  if (aiSessionAvailabilityCache.has(key)) {
    return aiSessionAvailabilityCache.get(key);
  }
  if (availabilityCache.has(key)) {
    return availabilityCache.get(key);
  }
  if (type !== 'manga' && inFlightAvailability.has(key)) {
    return inFlightAvailability.get(key);
  }

  const runCheck = async () => {
    try {
      const result = await resolveArchiveBook({ title, author, olid, type, includePages: false });
      if (result.status === 'available') {
        const avail = {
          isAvailable: true,
          format: result.format || (result.pdf?.url ? 'pdf' : type),
          identifier: result.identifier,
          chapterId: result.chapterId || null,
          chapterNumber: result.chapterNumber || null,
          volumeNumber: result.volumeNumber || null,
          pdfUrl: result.pdf?.url || null,
          textUrl: result.textUrl || null,
          source: result.source || 'archive',
          pages: result.pages || null,
          pageCount: result.pageCount,
          volumes: result.volumes || [],
          totalVolumes: result.totalVolumes || 0,
          totalChapters: result.totalChapters || 0,
          totalSeriesPages: result.totalSeriesPages || 0,
          coverUrl: result.coverUrl || null,
          description: result.description || '',
          seriesStatus: result.seriesStatus || 'Ongoing',
          year: result.year || null,
          genres: result.genres || [],
          author: result.author || author || '',
          verification: result.verification,
        };
        availabilityCache.set(key, avail);
        return avail;
      }
      return {
        isAvailable: false,
        message: result.message,
        source: result.source || null,
        identifier: result.identifier || olid || null,
        coverUrl: result.coverUrl || null,
        description: result.description || '',
        seriesStatus: result.seriesStatus || 'Ongoing',
        year: result.year || null,
        genres: result.genres || [],
        author: result.author || author || '',
        volumes: [],
      };
    } catch (error) {
      console.error('Error checking archive availability:', error);
      return { isAvailable: false };
    }
  };

  if (type === 'manga') {
    return runCheck();
  }

  const promise = runCheck().finally(() => {
    inFlightAvailability.delete(key);
  });
  inFlightAvailability.set(key, promise);
  return promise;
};

/**
 * Pre-warm a verified Archive PDF into backend localhost RAM while the user is on BookDetail,
 * so clicking "Read Book" opens in <0.5s with zero sequential Range RTT penalties.
 */
export const warmBookPdf = (pdfUrl) => {
  if (!pdfUrl || !pdfUrl.startsWith('https://archive.org/download/')) return;
  fetch(PDF_WARM_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: pdfUrl }),
  }).catch(() => {});
};

export const prefetchBookOnHover = (book, categorySlug = '') => {
  if (!book?.title || book?.isManga || categorySlug === 'manga-graphic-novels' || categorySlug === 'manga') {
    return;
  }
  prefetchBookDescription(book.title, book.author || '', book.olid || '');
};
export const cancelBookHoverPrefetch = () => {};

export const getGutenbergText = async (textUrl) => {
  try {
    const response = await fetch(`${API_BASE_URL}/text?textUrl=${encodeURIComponent(textUrl)}`);
    if (!response.ok) throw new Error('Failed to fetch text content');
    return await response.text();
  } catch (error) {
    console.error('Error fetching Gutenberg text:', error);
    return null;
  }
};

export const saveProgress = async (bookId, progress) => {
  try {
    const response = await fetch(PROGRESS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId, progress })
    });
    return response.ok;
  } catch (error) {
    console.error('Error saving progress:', error);
    return false;
  }
};

export const getProgress = async (bookId) => {
  try {
    const response = await fetch(`${PROGRESS_API_URL}/${bookId}`);
    if (!response.ok) return null;
    const data = await response.json();
    return data.progress || null;
  } catch (error) {
    console.error('Error getting progress:', error);
    return null;
  }
};
