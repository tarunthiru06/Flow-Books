import { warmCoverPalette } from '../utils/coverPalette';

const API_BASE_URL = 'http://localhost:5000/api/books';
const PROGRESS_API_URL = 'http://localhost:5000/api/progress';

export const getTrendingBooks = async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/trending`);
    if (!response.ok) throw new Error('Network response was not ok');
    return await response.json();
  } catch (error) {
    console.error('Error fetching trending books:', error);
    return [];
  }
};

const availabilityCache = new Map();
const inFlightAvailability = new Map();
const hoverPrefetchTimers = new Map();

export const getBooksByCategory = async (categoryName, limit) => {
  try {
    const url = limit
      ? `${API_BASE_URL}/category/${categoryName}?limit=${limit}`
      : `${API_BASE_URL}/category/${categoryName}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Network response was not ok');
    const list = await response.json();

    // Pre-fetch volume & chapter lists + cover palettes in the background for manga so clicking any card is 100% instant
    if (categoryName === 'manga-graphic-novels' || categoryName === 'manga') {
      (list || []).slice(0, 12).forEach((b) => {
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
    // Also pre-warm top 2 non-manga book results in the background so opening a searched book is near-instant
    (list || [])
      .filter((b) => b && !b.isManga && b.title)
      .slice(0, 2)
      .forEach((b) => {
        checkArchiveAvailability(b.title, b.author || '', b.olid || 'unknown', 'pdf').catch(() => {});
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

export const getCachedAvailability = (title, author, olid, type = 'pdf') => {
  const key = `${type}:${olid || ''}:${(title || '').toLowerCase()}`;
  return availabilityCache.get(key) || null;
};

export const checkArchiveAvailability = async (title, author, olid, type = 'pdf') => {
  const key = `${type}:${olid || ''}:${(title || '').toLowerCase()}`;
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
      return { isAvailable: false, message: result.message };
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
 * Lightweight debounced hover pre-resolver strictly for regular books (ignores manga).
 */
export const prefetchBookOnHover = (book, categorySlug = '') => {
  if (!book || book.isManga || !book.title) return;
  const slug = String(categorySlug || '').toLowerCase();
  if (slug === 'manga-graphic-novels' || slug === 'manga') return;

  const key = `pdf:${book.olid || ''}:${book.title.toLowerCase()}`;
  if (availabilityCache.has(key) || inFlightAvailability.has(key) || hoverPrefetchTimers.has(key)) {
    return;
  }

  const timer = setTimeout(() => {
    hoverPrefetchTimers.delete(key);
    checkArchiveAvailability(book.title, book.author || '', book.olid || 'unknown', 'pdf').catch(() => {});
  }, 160);
  hoverPrefetchTimers.set(key, timer);
};

export const cancelBookHoverPrefetch = (book) => {
  if (!book || !book.title) return;
  const key = `pdf:${book.olid || ''}:${book.title.toLowerCase()}`;
  const timer = hoverPrefetchTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    hoverPrefetchTimers.delete(key);
  }
};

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
