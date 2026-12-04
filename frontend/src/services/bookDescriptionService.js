/**
 * bookDescriptionService.js
 * ---------------------------------------------------------------------------
 * Standalone book metadata / synopsis fetcher powered by the Google Books API
 * (with simultaneous US ebook catalog & Open Library Works fallback if Google's
 * public keyless quota returns HTTP 429).
 *
 * Completely independent from Internet Archive PDF detection (`archiveBookFinder`).
 * Runs simultaneously in parallel when clicking or hovering a book card.
 * ---------------------------------------------------------------------------
 */

const GOOGLE_BOOKS_API = 'https://www.googleapis.com/books/v1/volumes';
const ITUNES_EBOOK_API = 'https://itunes.apple.com/search';
const OPEN_LIBRARY_API = 'https://openlibrary.org';
const SESSION_CACHE_KEY = 'folio_book_descriptions_v1';

const memoryCache = new Map();
const inFlightRequests = new Map();
let googleQuotaCooldownUntil = 0;

// Hydrate session cache so back/forward navigation is 0ms instant
(function hydrateSessionCache() {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.length > 0) {
          memoryCache.set(k, v);
        }
      }
    }
  } catch {}
})();

function persistSessionCache() {
  if (typeof window === 'undefined') return;
  try {
    const obj = {};
    let count = 0;
    for (const [k, v] of memoryCache.entries()) {
      if (v && count < 120) {
        obj[k] = v;
        count++;
      }
    }
    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(obj));
  } catch {}
}

function makeDescKey(title, author) {
  const t = String(title || '').trim().toLowerCase();
  const a = String(author || '')
    .replace(/unknown\s*author/i, '')
    .trim()
    .toLowerCase();
  return `${t}::${a}`;
}

function normWords(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

const JUNK_EDITION_RE =
  /\b(summary\s+of|study\s+guide|sparknotes|cliffsnotes|bookcaps|worth\s+books|instaread|analysis\s+of|workbook|companion\s+to|trivia|coloring\s+book)\b/i;

function decodeHtmlEntities(str) {
  const named = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
    '&#39;': "'",
    '&nbsp;': ' ',
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&lsquo;': '‘',
    '&rsquo;': '’',
  };
  return String(str || '')
    .replace(/&(amp|lt|gt|quot|apos|#39|nbsp|mdash|ndash|hellip|ldquo|rdquo|lsquo|rsquo);/gi, (m) => named[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

export function cleanBookDescription(raw) {
  if (!raw) return '';
  const text = typeof raw === 'object' && raw.value ? String(raw.value) : String(raw);
  const cleaned = decodeHtmlEntities(
    text
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li)\s*>/gi, '\n\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/^an?\s+apple\s+(?:books\s+)?classic\s+edition\.?\s*/i, '')
    .split(/\n\s*---\s*\n/)[0]
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length < 55) return '';
  // Require unmistakable English function words (blocks Dutch/German/French/Spanish blurbs)
  const padded = ` ${cleaned.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ')} `;
  const enHits = [
    ' the ',
    ' and ',
    ' with ',
    ' from ',
    ' that ',
    ' this ',
    ' when ',
    ' into ',
    ' their ',
    ' her ',
    ' his ',
    ' she ',
  ].filter((w) => padded.includes(w)).length;
  if (enHits < 2 || !padded.includes(' the ')) return '';
  // Reject scanned library catalog cards ("284 p. ; 22 cm. Includes bibliographical references")
  if (/^\d+\s*p\.\s*;/i.test(cleaned) || /^digitized\s+by\s+google/i.test(cleaned)) return '';

  return cleaned;
}

function scoreTitleAuthorMatch(wantTitle, wantAuthor, candTitle, candAuthors) {
  if (!candTitle) return 0;
  if (JUNK_EDITION_RE.test(candTitle) && !JUNK_EDITION_RE.test(wantTitle)) return -1;

  const wantMain = String(wantTitle || '').split(/\s*[:(–—-]\s*/)[0].trim();
  const candMain = String(candTitle || '').split(/\s*[:(–—-]\s*/)[0].trim();
  const wTokens = normWords(wantMain.length >= 3 ? wantMain : wantTitle);
  const cTokens = new Set(normWords(candTitle));
  const cMainTokens = new Set(normWords(candMain));
  if (!wTokens.length || !cTokens.size) return 0;

  const hits = wTokens.filter((w) => cTokens.has(w)).length;
  const ratio = hits / wTokens.length;
  if (ratio < 0.6) return 0;

  let score = ratio * 60;
  if (wTokens.every((w) => cMainTokens.has(w)) && cMainTokens.size <= wTokens.length + 2) {
    score += 25;
  }

  const cleanAuthor = String(wantAuthor || '').replace(/unknown\s*author/i, '').trim();
  if (cleanAuthor) {
    const wantLast = normWords(cleanAuthor).pop();
    const candAuthorStr = Array.isArray(candAuthors) ? candAuthors.join(' ') : String(candAuthors || '');
    const candAuthorWords = new Set(normWords(candAuthorStr));
    if (wantLast && wantLast.length >= 3 && candAuthorWords.size > 0) {
      if (candAuthorWords.has(wantLast)) score += 25;
      else score -= 35;
    }
  }

  return score;
}

async function fetchWithStatus(url, timeoutMs = 3200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: await res.json() };
  } catch {
    return { status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithTimeout(url, timeoutMs = 3500) {
  const { data } = await fetchWithStatus(url, timeoutMs);
  return data;
}

async function fetchFromGoogleBooks(title, author) {
  const apiKey = import.meta.env?.VITE_GOOGLE_BOOKS_API_KEY || '';
  if (!apiKey && Date.now() < googleQuotaCooldownUntil) {
    return '';
  }

  const cleanTitle = String(title || '').split(/\s*[:(]\s*/)[0].trim() || title;
  const cleanAuthor = String(author || '').replace(/unknown\s*author/i, '').trim();

  const qParts = [`intitle:"${cleanTitle.replace(/"/g, '')}"`];
  if (cleanAuthor) {
    const last = cleanAuthor.split(/\s+/).pop().replace(/"/g, '');
    if (last) qParts.push(`inauthor:"${last}"`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' '),
    langRestrict: 'en',
    printType: 'books',
    maxResults: '8',
    fields: 'items(volumeInfo(title,subtitle,authors,description,language))',
  });
  if (apiKey) params.set('key', apiKey);

  let first = await fetchWithStatus(`${GOOGLE_BOOKS_API}?${params}`, 2500);
  if (first.status === 429 || first.status === 403) {
    googleQuotaCooldownUntil = Date.now() + 5 * 60 * 1000;
    return '';
  }

  let data = first.data;
  if (!data?.items?.length) {
    const broadParams = new URLSearchParams({
      q: `${cleanTitle} ${cleanAuthor}`.trim(),
      langRestrict: 'en',
      printType: 'books',
      maxResults: '8',
      fields: 'items(volumeInfo(title,subtitle,authors,description,language))',
    });
    if (apiKey) broadParams.set('key', apiKey);
    const second = await fetchWithStatus(`${GOOGLE_BOOKS_API}?${broadParams}`, 2500);
    if (second.status === 429 || second.status === 403) {
      googleQuotaCooldownUntil = Date.now() + 5 * 60 * 1000;
      return '';
    }
    data = second.data;
  }
  if (!data?.items?.length) return '';

  let bestDesc = '';
  let bestScore = 35;

  for (const item of data.items) {
    const info = item?.volumeInfo || {};
    const desc = cleanBookDescription(info.description);
    if (!desc) continue;
    const fullTitle = info.subtitle ? `${info.title}: ${info.subtitle}` : info.title;
    const sc = scoreTitleAuthorMatch(title, cleanAuthor, fullTitle, info.authors);
    if (sc > bestScore) {
      bestScore = sc;
      bestDesc = desc;
    }
  }
  return bestDesc;
}

async function fetchFromPublicCatalogFallback(title, author, olid) {
  const cleanTitle = String(title || '').split(/\s*[:(]\s*/)[0].trim() || title;
  const cleanAuthor = String(author || '').replace(/unknown\s*author/i, '').trim();

  // 1. Fast US Ebook Catalog lookup (~250-400ms, CORS *, clean publisher blurbs)
  const term = `${cleanTitle} ${cleanAuthor}`.trim();
  const itunesParams = new URLSearchParams({
    term,
    country: 'us',
    lang: 'en_us',
    media: 'ebook',
    entity: 'ebook',
    limit: '12',
  });
  const itunesData = await fetchWithTimeout(`${ITUNES_EBOOK_API}?${itunesParams}`, 3500);
  if (itunesData?.results?.length) {
    let bestDesc = '';
    let bestScore = 35;
    for (const item of itunesData.results) {
      const desc = cleanBookDescription(item?.description);
      if (!desc) continue;
      const sc = scoreTitleAuthorMatch(title, cleanAuthor, item.trackName, item.artistName);
      if (sc > bestScore) {
        bestScore = sc;
        bestDesc = desc;
      }
    }
    if (bestDesc) return bestDesc;
  }

  // 2. Open Library Works API fallback (for older public-domain classics)
  try {
    let workKey = null;
    if (olid && /^OL\d+W$/i.test(olid)) {
      workKey = `/works/${olid}`;
    } else if (olid && /^OL\d+M$/i.test(olid)) {
      const ed = await fetchWithTimeout(`${OPEN_LIBRARY_API}/books/${olid}.json`, 3000);
      workKey = ed?.works?.[0]?.key || null;
    }
    if (!workKey) {
      const sp = new URLSearchParams({ title: cleanTitle, limit: '3', fields: 'key,title,author_name' });
      if (cleanAuthor) sp.set('author', cleanAuthor);
      const sr = await fetchWithTimeout(`${OPEN_LIBRARY_API}/search.json?${sp}`, 3000);
      workKey = sr?.docs?.[0]?.key || null;
    }
    if (workKey) {
      const work = await fetchWithTimeout(`${OPEN_LIBRARY_API}${workKey}.json`, 3000);
      const desc = cleanBookDescription(work?.description);
      if (desc) return desc;
    }
  } catch {}

  return '';
}

export function getCachedBookDescription(title, author) {
  if (!title) return '';
  return memoryCache.get(makeDescKey(title, author)) || memoryCache.get(makeDescKey(title, '')) || '';
}

/**
 * Fetches the book description simultaneously (Google Books primary + simultaneous
 * catalog fallback if Google Books keyless quota returns 429).
 */
export async function getBookDescription(title, author = '', olid = '') {
  if (!title || title === 'Unknown Title') return '';

  const hit = getCachedBookDescription(title, author);
  if (hit) return hit;

  const key = makeDescKey(title, author);
  if (inFlightRequests.has(key)) {
    return inFlightRequests.get(key);
  }

  const promise = (async () => {
    // Launch Google Books API and fallback catalog in parallel so there is zero retry delay!
    const googlePromise = fetchFromGoogleBooks(title, author);
    const fallbackPromise = fetchFromPublicCatalogFallback(title, author, olid);

    const googleDesc = await googlePromise;
    const finalDesc = googleDesc || (await fallbackPromise) || '';

    if (finalDesc) {
      memoryCache.set(key, finalDesc);
      memoryCache.set(makeDescKey(title, ''), finalDesc);
      persistSessionCache();
    }
    return finalDesc;
  })().finally(() => {
    inFlightRequests.delete(key);
  });

  inFlightRequests.set(key, promise);
  return promise;
}

export function prefetchBookDescription(title, author = '', olid = '') {
  if (!title) return;
  if (getCachedBookDescription(title, author)) return;
  getBookDescription(title, author, olid).catch(() => {});
}
