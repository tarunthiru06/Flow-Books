const NON_ENGLISH_TITLE_RE = /\b(au congo|en am[eé]rique|au tibet|objectif lune|les aventures de|los cinco|un fin de semana|para todos os garotos|a todos los chicos|edici[oó]n en espa[nñ]ol|[eé]dition fran[cç]aise|deutsche ausgabe)\b/i;
const FOREIGN_ARTICLE_START_RE = /^((o|os|el|le|los|las|les|il|lo|gli|der|das|het|une|um|uma|ein|eine)\s+\p{L}|[ld]['’]\p{L})/iu;
const FOREIGN_STOPWORDS = new Set(['el', 'la', 'de', 'los', 'las', 'del', 'y', 'en', 'les', 'des', 'du', 'et', 'le', 'au', 'aux', 'der', 'die', 'das', 'und', 'von', 'mit', 'il', 'di', 'della', 'e', 'o', 'os', 'da', 'do', 'dos', 'para', 'com', 'het', 'een', 'van', 'och', 'og']);
const ENGLISH_STOPWORDS = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'on', 'with', 'for', 'is', 'my', 'your', 'from', 'at', 'by']);

function isEnglishTitle(title, languages, requireLanguage = false) {
  if (!title) return false;
  // When language metadata is required, books with no language info are rejected.
  if (requireLanguage && (!Array.isArray(languages) || languages.length === 0)) return false;
  // Reject non-Latin script titles (Japanese, Chinese, Cyrillic, Arabic, etc.)
  const letters = (title.match(/\p{L}/gu) || []).length;
  const latin = (title.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  if (letters > 0 && latin / letters < 0.7) return false;
  if (NON_ENGLISH_TITLE_RE.test(title)) return false;
  // Titles starting with a foreign article (e.g. "O Alquimista", "El Principito", "Les Misérables")
  if (FOREIGN_ARTICLE_START_RE.test(title.trim())) return false;
  // Titles with several foreign function words and no English ones
  const words = title.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
  const foreign = words.filter((w) => FOREIGN_STOPWORDS.has(w)).length;
  const english = words.filter((w) => ENGLISH_STOPWORDS.has(w)).length;
  if (foreign >= 2 && english === 0) return false;
  if (Array.isArray(languages) && languages.length > 0 && !languages.includes('eng') && !languages.includes('en')) {
    return false;
  }
  return true;
}

const formatBookData = (book) => {
  // Extract OLID from available fields depending on the endpoint
  const olid = book.cover_edition_key || (book.edition_key && book.edition_key[0]) || book.key?.replace('/works/', '');
  
  // Extract author name
  let author = 'Unknown Author';
  if (book.authors && book.authors.length > 0) {
    author = book.authors[0].name;
  } else if (book.author_name && book.author_name.length > 0) {
    author = book.author_name[0];
  }

  // Determine if it's manga based on OpenLibrary subjects (strictly Japanese/Korean/Chinese manga tags,
  // never generic "comic" / "graphic novel" tags which OpenLibrary attaches to classic novels with comic adaptations)
  let isManga = false;
  const pubYear = Number(book.first_publish_year) || 0;
  if ((!pubYear || pubYear >= 1950) && book.subject && Array.isArray(book.subject)) {
    const mangaSubjectHits = book.subject.filter(s => {
      const subj = String(s).toLowerCase();
      return /\b(manga|manhwa|manhua|shonen|shojo|seinen|josei)\b/.test(subj);
    }).length;
    isManga = mangaSubjectHits >= 1 && /\b(manga|manhwa|manhua|vol\.|volume)\b/i.test(book.title || '');
  }

  return {
    title: book.title,
    author: author,
    coverUrl: olid ? `https://covers.openlibrary.org/b/olid/${olid}-L.jpg` : null,
    firstPublishYear: book.first_publish_year || null,
    olid: olid,
    isManga: isManga
  };
};

// ---------------------------------------------------------------------------
// In-memory cache: key → { data, expiry }
// TTL = 1 hour. Simple Map-based cache suitable for single-process servers.
// ---------------------------------------------------------------------------
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (entry && Date.now() < entry.expiry) {
    return entry.data;
  }
  if (entry) cache.delete(key); // expired
  return null;
}

function setCache(key, data) {
  cache.set(key, { data, expiry: Date.now() + CACHE_TTL_MS });
}

// ---------------------------------------------------------------------------
// Fetch wrapper with 10-second timeout via AbortController
// ---------------------------------------------------------------------------
const FETCH_TIMEOUT_MS = 30_000; // 30 seconds

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) {
      throw new Error(`Open Library API error: ${response.status} ${response.statusText}`);
    }
    return await response.json();
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      throw new Error(`Open Library request timed out after ${FETCH_TIMEOUT_MS / 1000}s: ${url}`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
const getBooksBySubject = async (subject, limit = 6) => {
  const fetchLimit = Math.max(limit * 2, 20);
  // Use the search API (not /subjects) so we can restrict results to English-language works.
  const fields = 'key,title,author_name,cover_edition_key,edition_key,first_publish_year,subject,language';
  const isNewArrivals = subject === 'new_arrivals';
  const q = isNewArrivals
    ? 'subject_key:fiction first_publish_year:[2021 TO 2026] language:eng'
    : `subject_key:${subject} language:eng`;
  const sortParam = isNewArrivals ? 'new' : 'readinglog';
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&sort=${sortParam}&fields=${fields}&limit=${fetchLimit}`;

  // Return cached response if available
  const cached = getCached(url);
  if (cached) {
    console.log(`[cache hit] ${url}`);
    return cached.slice(0, limit);
  }

  console.log(`[cache miss] ${url}`);
  const data = await fetchWithTimeout(url);
  const books = (data.docs || [])
    .filter((w) => isEnglishTitle(w.title, w.language, true))
    .map(formatBookData);
  setCache(url, books);
  return books.slice(0, limit);
};

const searchBooks = async (query, limit = 20) => {
  const fields = 'key,title,author_name,cover_edition_key,edition_key,first_publish_year,subject,language';
  // `language:eng` strictly limits results to works that have an English edition.
  const q = `${query} language:eng`;
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&lang=en&fields=${fields}&limit=${limit * 2}`;

  const cached = getCached(url);
  if (cached) {
    console.log(`[cache hit] ${url}`);
    return cached.slice(0, limit);
  }

  console.log(`[cache miss] ${url}`);
  const data = await fetchWithTimeout(url);
  const books = (data.docs || [])
    .filter((d) => isEnglishTitle(d.title, d.language, true))
    .slice(0, limit)
    .map(formatBookData);
  setCache(url, books);
  return books;
};

module.exports = {
  getBooksBySubject,
  searchBooks
};
