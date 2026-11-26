const NON_ENGLISH_TITLE_RE = /\b(au congo|en am[eé]rique|au tibet|objectif lune|les aventures de|los cinco|un fin de semana|para todos os garotos|a todos los chicos|edici[oó]n en espa[nñ]ol|[eé]dition fran[cç]aise|deutsche ausgabe)\b/i;
const FOREIGN_ARTICLE_START_RE = /^((o|os|el|le|los|las|les|il|lo|gli|der|das|het|une|um|uma|ein|eine)\s+\p{L}|[ld]['’]\p{L})/iu;
const FOREIGN_STOPWORDS = new Set(['el', 'la', 'de', 'los', 'las', 'del', 'y', 'en', 'les', 'des', 'du', 'et', 'le', 'au', 'aux', 'der', 'die', 'das', 'und', 'von', 'mit', 'il', 'di', 'della', 'e', 'o', 'os', 'da', 'do', 'dos', 'para', 'com', 'het', 'een', 'van', 'och', 'og']);
const ENGLISH_STOPWORDS = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'on', 'with', 'for', 'is', 'my', 'your', 'from', 'at', 'by']);

function isEnglishTitle(title, languages, requireLanguage = false) {
  if (!title) return false;
  if (requireLanguage && (!Array.isArray(languages) || languages.length === 0)) return false;
  const letters = (title.match(/\p{L}/gu) || []).length;
  const latin = (title.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  if (letters > 0 && latin / letters < 0.7) return false;
  if (NON_ENGLISH_TITLE_RE.test(title)) return false;
  if (FOREIGN_ARTICLE_START_RE.test(title.trim())) return false;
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
  const olid = book.cover_edition_key || (book.edition_key && book.edition_key[0]) || book.key?.replace('/works/', '');

  let author = 'Unknown Author';
  if (book.authors && book.authors.length > 0) {
    author = book.authors[0].name;
  } else if (book.author_name && book.author_name.length > 0) {
    author = book.author_name[0];
  }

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
// In-memory cache + short circuit breaker when OpenLibrary is experiencing an outage
// ---------------------------------------------------------------------------
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FALLBACK_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes for fallback results
const cache = new Map();
let olDownUntil = 0;

function getCached(key) {
  const entry = cache.get(key);
  if (entry && Date.now() < entry.expiry) {
    return entry.data;
  }
  if (entry) cache.delete(key);
  return null;
}

function setCache(key, data, ttl = CACHE_TTL_MS) {
  cache.set(key, { data, expiry: Date.now() + ttl });
}

const FETCH_TIMEOUT_MS = 6_000; // 6 seconds so outages never hang the UI

async function fetchWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'FolioBookExplorer/1.0' },
    });
    clearTimeout(timer);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    return await response.json();
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs / 1000}s: ${url}`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Outage fallback: curated shelves + Internet Archive live search
// ---------------------------------------------------------------------------
const FALLBACK_SHELVES = {
  fiction: [
    { olid: 'OL35621358M', title: 'Tomorrow, and Tomorrow, and Tomorrow', author: 'Gabrielle Zevin', firstPublishYear: 2022, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593321201-L.jpg', isManga: false },
    { olid: 'OL24364628M', title: 'Pride and Prejudice', author: 'Jane Austen', firstPublishYear: 1813, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439518-L.jpg', isManga: false },
    { olid: 'OL26455269M', title: 'The Great Gatsby', author: 'F. Scott Fitzgerald', firstPublishYear: 1925, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780743273565-L.jpg', isManga: false },
    { olid: 'OL24215603M', title: 'Frankenstein', author: 'Mary Shelley', firstPublishYear: 1818, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439471-L.jpg', isManga: false },
    { olid: 'OL23275503M', title: 'Dracula', author: 'Bram Stoker', firstPublishYear: 1897, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439846-L.jpg', isManga: false },
    { olid: 'OL24331817M', title: 'The Picture of Dorian Gray', author: 'Oscar Wilde', firstPublishYear: 1890, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439570-L.jpg', isManga: false },
    { olid: 'OL24347578M', title: 'Jane Eyre', author: 'Charlotte Brontë', firstPublishYear: 1847, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141441146-L.jpg', isManga: false },
    { olid: 'OL24166677M', title: 'Wuthering Heights', author: 'Emily Brontë', firstPublishYear: 1847, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439556-L.jpg', isManga: false },
    { olid: 'OL7103274M', title: 'The Time Machine', author: 'H. G. Wells', firstPublishYear: 1895, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439976-L.jpg', isManga: false },
    { olid: 'OL24382006M', title: 'Moby Dick', author: 'Herman Melville', firstPublishYear: 1851, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780142437247-L.jpg', isManga: false },
    { olid: 'OL24364310M', title: 'Crime and Punishment', author: 'Fyodor Dostoyevsky', firstPublishYear: 1866, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140449136-L.jpg', isManga: false },
    { olid: 'OL24344880M', title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', firstPublishYear: 1892, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140439076-L.jpg', isManga: false },
  ],
  new_arrivals: [
    { olid: 'OL52310726M', title: 'Intermezzo', author: 'Sally Rooney', firstPublishYear: 2024, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780374602635-L.jpg', isManga: false },
    { olid: 'OL51721899M', title: 'James', author: 'Percival Everett', firstPublishYear: 2024, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780385550369-L.jpg', isManga: false },
    { olid: 'OL51084321M', title: 'The Anxious Generation', author: 'Jonathan Haidt', firstPublishYear: 2024, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593655030-L.jpg', isManga: false },
    { olid: 'OL51492108M', title: 'The Women', author: 'Kristin Hannah', firstPublishYear: 2024, coverUrl: 'https://covers.openlibrary.org/b/isbn/9781250178633-L.jpg', isManga: false },
    { olid: 'OL52640119M', title: 'Nexus', author: 'Yuval Noah Harari', firstPublishYear: 2024, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593734223-L.jpg', isManga: false },
    { olid: 'OL47318204M', title: 'Fourth Wing', author: 'Rebecca Yarros', firstPublishYear: 2023, coverUrl: 'https://covers.openlibrary.org/b/isbn/9781649374042-L.jpg', isManga: false },
    { olid: 'OL46821955M', title: 'The Creative Act', author: 'Rick Rubin', firstPublishYear: 2023, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593652886-L.jpg', isManga: false },
    { olid: 'OL35621358M', title: 'Tomorrow, and Tomorrow, and Tomorrow', author: 'Gabrielle Zevin', firstPublishYear: 2022, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593321201-L.jpg', isManga: false },
    { olid: 'OL38102491M', title: 'Demon Copperhead', author: 'Barbara Kingsolver', firstPublishYear: 2022, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780063251922-L.jpg', isManga: false },
    { olid: 'OL36619422M', title: 'Lessons in Chemistry', author: 'Bonnie Garmus', firstPublishYear: 2022, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780385547345-L.jpg', isManga: false },
  ],
  new_york_times_bestseller: [
    { olid: 'OL36647151M', title: 'Atomic Habits', author: 'James Clear', firstPublishYear: 2018, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780735211292-L.jpg', isManga: false },
    { olid: 'OL32189401M', title: 'Project Hail Mary', author: 'Andy Weir', firstPublishYear: 2021, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593135204-L.jpg', isManga: false },
    { olid: 'OL25901124M', title: 'Dune', author: 'Frank Herbert', firstPublishYear: 1965, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780441172719-L.jpg', isManga: false },
    { olid: 'OL26234146M', title: 'Sapiens', author: 'Yuval Noah Harari', firstPublishYear: 2014, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780062316097-L.jpg', isManga: false },
    { olid: 'OL29984102M', title: 'The Psychology of Money', author: 'Morgan Housel', firstPublishYear: 2020, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780857197689-L.jpg', isManga: false },
    { olid: 'OL29402115M', title: 'The Midnight Library', author: 'Matt Haig', firstPublishYear: 2020, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780525559474-L.jpg', isManga: false },
    { olid: 'OL26991840M', title: 'Circe', author: 'Madeline Miller', firstPublishYear: 2018, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780316556347-L.jpg', isManga: false },
    { olid: 'OL26401209M', title: 'The Seven Husbands of Evelyn Hugo', author: 'Taylor Jenkins Reid', firstPublishYear: 2017, coverUrl: 'https://covers.openlibrary.org/b/isbn/9781501161933-L.jpg', isManga: false },
    { olid: 'OL26451202M', title: 'Educated', author: 'Tara Westover', firstPublishYear: 2018, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780399590504-L.jpg', isManga: false },
    { olid: 'OL24912088M', title: 'Thinking, Fast and Slow', author: 'Daniel Kahneman', firstPublishYear: 2011, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780374533557-L.jpg', isManga: false },
  ],
  classic_literature: [
    { olid: 'OL24364701M', title: 'Meditations', author: 'Marcus Aurelius', firstPublishYear: 180, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780812968255-L.jpg', isManga: false },
    { olid: 'OL24364215M', title: 'The Count of Monte Cristo', author: 'Alexandre Dumas', firstPublishYear: 1844, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140449266-L.jpg', isManga: false },
    { olid: 'OL28286614M', title: 'Klara and the Sun', author: 'Kazuo Ishiguro', firstPublishYear: 2021, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593318171-L.jpg', isManga: false },
    { olid: 'OL28593204M', title: 'Piranesi', author: 'Susanna Clarke', firstPublishYear: 2020, coverUrl: 'https://covers.openlibrary.org/b/isbn/9781635575637-L.jpg', isManga: false },
    { olid: 'OL25684110M', title: 'The Three-Body Problem', author: 'Cixin Liu', firstPublishYear: 2014, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780765382030-L.jpg', isManga: false },
    { olid: 'OL24364310M', title: 'Crime and Punishment', author: 'Fyodor Dostoyevsky', firstPublishYear: 1866, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140449136-L.jpg', isManga: false },
    { olid: 'OL24331817M', title: 'The Picture of Dorian Gray', author: 'Oscar Wilde', firstPublishYear: 1890, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439570-L.jpg', isManga: false },
    { olid: 'OL24364628M', title: 'Pride and Prejudice', author: 'Jane Austen', firstPublishYear: 1813, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439518-L.jpg', isManga: false },
    { olid: 'OL26391812M', title: 'Pachinko', author: 'Min Jin Lee', firstPublishYear: 2017, coverUrl: 'https://covers.openlibrary.org/b/isbn/9781455563920-L.jpg', isManga: false },
    { olid: 'OL24365750M', title: 'The Metamorphosis', author: 'Franz Kafka', firstPublishYear: 1915, coverUrl: 'https://covers.openlibrary.org/b/isbn/9780553213690-L.jpg', isManga: false },
  ],
};

async function searchInternetArchiveFallback(query, limit = 15) {
  const cleanTokens = String(query || '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!cleanTokens.length) return [];

  const iaQuery = `title:(${cleanTokens.join(' AND ')}) AND mediatype:texts`;
  const params = new URLSearchParams({ q: iaQuery, rows: String(limit * 2), output: 'json' });
  ['identifier', 'title', 'creator', 'year', 'language'].forEach((f) => params.append('fl[]', f));
  params.append('sort[]', 'downloads desc');

  const data = await fetchWithTimeout(`https://archive.org/advancedsearch.php?${params}`, 8_000);
  const docs = data?.response?.docs || [];
  const seen = new Set();
  const out = [];

  for (const d of docs) {
    const rawTitle = Array.isArray(d.title) ? d.title[0] : d.title;
    const title = String(rawTitle || '').trim();
    if (!title || /\.(pdf|epub|zip)$/i.test(title)) continue;
    const langs = [].concat(d.language || []).map((l) => String(l).toLowerCase());
    if (langs.length > 0 && !langs.some((l) => l === 'eng' || l === 'en' || l === 'english')) continue;
    if (!isEnglishTitle(title, [], false)) continue;

    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      title,
      author: String(Array.isArray(d.creator) ? d.creator[0] : d.creator || 'Unknown Author').trim(),
      coverUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
      firstPublishYear: parseInt(String(d.year || '').slice(0, 4), 10) || null,
      olid: d.identifier,
      isManga: false,
    });
    if (out.length >= limit) break;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
const getBooksBySubject = async (subject, limit = 6) => {
  const fetchLimit = Math.max(limit * 2, 20);
  const fields = 'key,title,author_name,cover_edition_key,edition_key,first_publish_year,subject,language';
  const isNewArrivals = subject === 'new_arrivals';
  const q = isNewArrivals
    ? 'subject_key:fiction first_publish_year:[2021 TO 2026] language:eng'
    : `subject_key:${subject} language:eng`;
  const sortParam = isNewArrivals ? 'new' : 'readinglog';
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&sort=${sortParam}&fields=${fields}&limit=${fetchLimit}`;

  const cached = getCached(url);
  if (cached) {
    console.log(`[cache hit] ${url}`);
    return cached.slice(0, limit);
  }

  if (Date.now() >= olDownUntil) {
    try {
      console.log(`[cache miss] ${url}`);
      const data = await fetchWithTimeout(url);
      const books = (data.docs || [])
        .filter((w) => isEnglishTitle(w.title, w.language, true))
        .map(formatBookData);
      if (books.length > 0) {
        setCache(url, books);
        return books.slice(0, limit);
      }
    } catch (err) {
      console.warn(`[openLibraryService] OpenLibrary unavailable (${err.message}); using fast fallback for "${subject}"`);
      olDownUntil = Date.now() + 60_000;
    }
  }

  // Fallback when OpenLibrary is experiencing an outage
  const curated = FALLBACK_SHELVES[subject];
  if (curated) {
    setCache(url, curated, FALLBACK_CACHE_TTL_MS);
    return curated.slice(0, limit);
  }

  try {
    const iaFallback = await searchInternetArchiveFallback(subject.replace(/_/g, ' '), limit);
    if (iaFallback.length >= 4) {
      setCache(url, iaFallback, FALLBACK_CACHE_TTL_MS);
      return iaFallback.slice(0, limit);
    }
  } catch {
    // fall through to curated fiction shelf
  }

  return FALLBACK_SHELVES.fiction.slice(0, limit);
};

const searchBooks = async (query, limit = 20) => {
  const fields = 'key,title,author_name,cover_edition_key,edition_key,first_publish_year,subject,language';
  const q = `${query} language:eng`;
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&lang=en&fields=${fields}&limit=${limit * 2}`;

  const cached = getCached(url);
  if (cached) {
    console.log(`[cache hit] ${url}`);
    return cached.slice(0, limit);
  }

  if (Date.now() >= olDownUntil) {
    try {
      console.log(`[cache miss] ${url}`);
      const data = await fetchWithTimeout(url);
      const books = (data.docs || [])
        .filter((d) => isEnglishTitle(d.title, d.language, true))
        .slice(0, limit)
        .map(formatBookData);
      if (books.length > 0) {
        setCache(url, books);
        return books;
      }
    } catch (err) {
      console.warn(`[openLibraryService] OpenLibrary search unavailable (${err.message}); falling back to Internet Archive`);
      olDownUntil = Date.now() + 60_000;
    }
  }

  // Outage fallback: live Internet Archive search
  try {
    const iaResults = await searchInternetArchiveFallback(query, limit);
    setCache(url, iaResults, FALLBACK_CACHE_TTL_MS);
    return iaResults;
  } catch (iaErr) {
    console.warn(`[openLibraryService] IA search fallback failed: ${iaErr.message}`);
    return [];
  }
};

module.exports = {
  getBooksBySubject,
  searchBooks
};
