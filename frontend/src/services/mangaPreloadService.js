import { resolveArchiveBook } from './api';
import { resolveImageUrl } from '../components/BookCover';

// MangaDex @Home tokens are valid for ~15 minutes; cache chapter page lists for 10 minutes.
const CHAPTER_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_CHAPTERS = 30;
const MAX_DECODED_IMAGES = 48;

const chapterCache = new Map(); // key -> { ts, data }
const inFlightChapters = new Map(); // key -> Promise
const decodedImageCache = new Map(); // resolvedUrl -> HTMLImageElement
const inFlightImages = new Map(); // resolvedUrl -> Promise

function normalizeChapterKey({ olid = '', title = '', chapterIds = '' }) {
  const ch = Array.isArray(chapterIds)
    ? chapterIds.filter(Boolean).join(',')
    : String(chapterIds || '').trim();
  if (ch) return `ch:${ch}`;
  const idPart = String(olid || '').trim().toLowerCase();
  const titlePart = String(title || '').trim().toLowerCase();
  return `series:${idPart}:${titlePart}`;
}

function pruneMapOldest(map, maxSize) {
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function getCachedMangaChapter(params) {
  const key = normalizeChapterKey(params);
  const hit = chapterCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CHAPTER_CACHE_TTL_MS) {
    chapterCache.delete(key);
    return null;
  }
  // Refresh LRU order
  chapterCache.delete(key);
  chapterCache.set(key, hit);
  return hit.data;
}

/**
 * Resolves a manga chapter's page list with 10-minute in-memory caching
 * and in-flight promise deduplication (0ms on cache hit).
 * Strictly for manga only — never touches Internet Archive books.
 */
export async function resolveMangaChapterCached({
  title,
  author = '',
  olid = '',
  chapterIds = null,
}) {
  const key = normalizeChapterKey({ olid, title, chapterIds });
  const cached = getCachedMangaChapter({ olid, title, chapterIds });
  if (cached) return cached;

  if (inFlightChapters.has(key)) {
    return inFlightChapters.get(key);
  }

  const promise = resolveArchiveBook({
    title,
    author,
    olid,
    type: 'manga',
    includePages: true,
    chapterIds,
  })
    .then((result) => {
      if (
        result &&
        result.status === 'available' &&
        result.format !== 'pdf' &&
        Array.isArray(result.pages) &&
        result.pages.length > 0
      ) {
        const entry = { ts: Date.now(), data: result };
        chapterCache.set(key, entry);
        // Also index by resolved chapterId if different from series key
        const firstCh = Array.isArray(chapterIds)
          ? chapterIds[0]
          : String(chapterIds || '').split(',')[0].trim();
        const resolvedId = firstCh || result.chapterId;
        if (resolvedId) {
          const chKey = `ch:${resolvedId}`;
          if (chKey !== key) {
            chapterCache.set(chKey, entry);
          }
        }
        pruneMapOldest(chapterCache, MAX_CACHED_CHAPTERS);
      }
      return result;
    })
    .finally(() => {
      inFlightChapters.delete(key);
    });

  inFlightChapters.set(key, promise);
  return promise;
}

/**
 * Preloads and decodes a single manga page image into RAM so rendering it is 0ms.
 */
export function preloadMangaImage(rawUrl) {
  if (!rawUrl || typeof window === 'undefined') return Promise.resolve(null);
  const url = resolveImageUrl(rawUrl);
  if (!url) return Promise.resolve(null);

  if (decodedImageCache.has(url)) {
    const existing = decodedImageCache.get(url);
    decodedImageCache.delete(url);
    decodedImageCache.set(url, existing);
    return Promise.resolve(existing);
  }

  if (inFlightImages.has(url)) {
    return inFlightImages.get(url);
  }

  const promise = new Promise((resolve) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';

    const finish = (ok) => {
      inFlightImages.delete(url);
      if (ok) {
        decodedImageCache.set(url, img);
        pruneMapOldest(decodedImageCache, MAX_DECODED_IMAGES);
        resolve(img);
      } else {
        resolve(null);
      }
    };

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(() => finish(true)).catch(() => finish(true));
      } else {
        finish(true);
      }
    };
    img.onerror = () => finish(false);
    img.src = url;
  });

  inFlightImages.set(url, promise);
  return promise;
}

/**
 * Rolling background manga page preloader:
 * Immediately pre-decodes the next few pages in parallel, then gently fills the
 * rest of the lookahead/lookbehind window so forward & backward page turns are 0ms.
 */
export function preloadMangaWindow(
  pages,
  currentIndex,
  { ahead = 8, behind = 2, signal } = {}
) {
  if (!Array.isArray(pages) || pages.length === 0) return;

  const priorityIndices = [];
  const backgroundIndices = [];

  // Immediate priority: current spread + next 2 pages
  for (let offset = 0; offset <= Math.min(3, ahead); offset++) {
    const idx = currentIndex + offset;
    if (idx >= 0 && idx < pages.length) priorityIndices.push(idx);
  }
  // Background lookahead (+4..+ahead)
  for (let offset = 4; offset <= ahead; offset++) {
    const idx = currentIndex + offset;
    if (idx >= 0 && idx < pages.length) backgroundIndices.push(idx);
  }
  // Background lookbehind (-1..-behind)
  for (let offset = 1; offset <= behind; offset++) {
    const idx = currentIndex - offset;
    if (idx >= 0 && idx < pages.length) backgroundIndices.push(idx);
  }

  // Fire immediate priority pages right away in parallel
  const priorityPromises = priorityIndices.map((idx) => preloadMangaImage(pages[idx]));

  // After priority pages settle (or start), trickle background pages with concurrency 3
  Promise.allSettled(priorityPromises).then(async () => {
    if (signal?.aborted) return;
    const concurrency = 3;
    let cursor = 0;
    const worker = async () => {
      while (cursor < backgroundIndices.length) {
        if (signal?.aborted) return;
        const idx = backgroundIndices[cursor++];
        await preloadMangaImage(pages[idx]);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  });
}

/**
 * Silently pre-warms a manga chapter's page URLs + first few decoded images
 * (used on BookDetail before clicking Read, on chapter hover, and near the end of a chapter).
 */
export function prewarmMangaChapter({
  title,
  author = '',
  olid = '',
  chapterId,
  startPageIndex = 0,
  imageCount = 3,
}) {
  if (!chapterId && !title) return;
  resolveMangaChapterCached({
    title,
    author,
    olid,
    chapterIds: chapterId || null,
  })
    .then((result) => {
      if (!result || !Array.isArray(result.pages) || result.pages.length === 0) return;
      const safeStart = Math.max(0, Math.min(Number(startPageIndex) || 0, result.pages.length - 1));
      const slice = result.pages.slice(safeStart, safeStart + imageCount);
      slice.forEach((rawUrl) => {
        preloadMangaImage(rawUrl);
      });
    })
    .catch(() => {
      // Silent best-effort pre-warm; never disrupts UI
    });
}
