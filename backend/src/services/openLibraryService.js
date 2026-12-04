const dns = require('dns');
dns.setDefaultResultOrder?.('ipv4first');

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
// ---------------------------------------------------------------------------
// Monthly Catalog & Ephemeral URL Lifecycle (Slider, New Arrivals, Bestsellers, Staff Picks)
// - iaCatalogPools.json stores ONLY book metadata + iaId (zero permanent pdfUrls).
// - For the active calendar month (YYYY-MM UTC), only this month's selected books resolve and
//   temporarily cache their live Internet Archive direct PDF URLs.
// - If an item is unavailable on Internet Archive, it is skipped and replaced by another verified item.
// - When a new month starts, ALL previous month's cached shelf URLs are deleted and replaced!
// ---------------------------------------------------------------------------
const archiveBookFinder = require('./archiveBookFinder');
const IA_CATALOG_POOLS = require('../catalog/iaCatalogPools.json');

const MONTHLY_SUBJECT_TO_POOL = {
  featured_this_month: { poolKey: 'spotlight', shelfSize: 5 },
  new_arrivals: { poolKey: 'new_arrivals', shelfSize: 18 },
  new_york_times_bestseller: { poolKey: 'bestsellers', shelfSize: 18 },
  bestsellers: { poolKey: 'bestsellers', shelfSize: 18 },
  classic_literature: { poolKey: 'staff_picks', shelfSize: 18 },
  staff_picks: { poolKey: 'staff_picks', shelfSize: 18 },
};

let activeUrlCacheMonth = null;
const activeMonthShelves = new Map();
const previousMonthTitlesByPool = new Map();
const shelfResolutionInFlight = new Map();

function monthKeyFor(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function startOfNextMonthUtc(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 0, 0, 0);
}

function seedFromString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const bookIdOf = (b) => String(b.title || b.olid || '').trim().toLowerCase();

function rankedBySeed(list, seedStr) {
  return list
    .map((b) => ({ b, r: seedFromString(`${seedStr}:${bookIdOf(b)}`) }))
    .sort((x, y) => x.r - y.r)
    .map((x) => x.b);
}

function monthIndexFor(date) {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/**
 * Orders candidates for `date` starting with this month's slot, followed by spare replacements,
 * while strictly excluding last month's slot so last month's books always rotate off the shelf.
 */
function buildCandidateQueueForMonth(pool, slotSize, date, salt) {
  const ordered = rankedBySeed(pool, `folio-pool-${salt}`);
  const slots = Math.max(1, Math.floor(ordered.length / slotSize));
  if (slots < 2) return ordered;

  const currentSlot = monthIndexFor(date) % slots;
  const prevDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
  const prevSlot = monthIndexFor(prevDate) % slots;
  const nextDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  const nextSlot = monthIndexFor(nextDate) % slots;

  const prevSlice = new Set([
    ...ordered.slice(prevSlot * slotSize, prevSlot * slotSize + slotSize).map(bookIdOf),
    ...(previousMonthTitlesByPool.get(salt) || []),
  ]);
  const primarySlice = ordered
    .slice(currentSlot * slotSize, currentSlot * slotSize + slotSize)
    .filter((b) => !prevSlice.has(bookIdOf(b)));
  const primaryIds = new Set(primarySlice.map(bookIdOf));
  const nextSliceIds = new Set(
    ordered.slice(nextSlot * slotSize, nextSlot * slotSize + slotSize).map(bookIdOf)
  );

  // Pull dedicated overflow reserve items first (outside all slots & outside nextSlot) so spares never collide with next month!
  const dedicatedReserve = ordered.filter(
    (b) =>
      !primaryIds.has(bookIdOf(b)) &&
      !prevSlice.has(bookIdOf(b)) &&
      !nextSliceIds.has(bookIdOf(b))
  );
  const secondarySpares = ordered.filter(
    (b) =>
      !primaryIds.has(bookIdOf(b)) &&
      !prevSlice.has(bookIdOf(b)) &&
      nextSliceIds.has(bookIdOf(b))
  );
  return [...primarySlice, ...dedicatedReserve, ...secondarySpares];
}

function ensureActiveMonthUrlStore(mKey, nextMonthTs) {
  if (activeUrlCacheMonth && activeUrlCacheMonth !== mKey) {
    // Save which titles were actually shown in the outgoing month so the new month never repeats them,
    // while deleting ALL of the outgoing month's cached direct PDF URLs!
    for (const [k, books] of activeMonthShelves.entries()) {
      const poolKey = k.split(':')[1];
      if (poolKey && Array.isArray(books)) {
        previousMonthTitlesByPool.set(poolKey, new Set(books.map(bookIdOf)));
      }
    }
    activeMonthShelves.clear();
    archiveBookFinder.syncMonthlyShelfUrls(mKey, [], nextMonthTs);
  }
  activeUrlCacheMonth = mKey;
}

async function resolveShelfForMonth(poolKey, targetCount, date) {
  const mKey = monthKeyFor(date);
  const nextMonthTs = startOfNextMonthUtc(date);
  ensureActiveMonthUrlStore(mKey, nextMonthTs);

  const cacheId = `${mKey}:${poolKey}`;
  const existing = activeMonthShelves.get(cacheId);
  if (existing && existing.length >= targetCount) {
    return existing.slice(0, targetCount);
  }

  if (shelfResolutionInFlight.has(cacheId)) {
    const res = await shelfResolutionInFlight.get(cacheId);
    return res.slice(0, targetCount);
  }

  const runPromise = (async () => {
    const rawPool = Array.isArray(IA_CATALOG_POOLS?.[poolKey]) ? IA_CATALOG_POOLS[poolKey] : [];
    const desiredCount = Math.max(targetCount, poolKey === 'spotlight' ? 5 : 18);
    const queue = buildCandidateQueueForMonth(rawPool, desiredCount, date, poolKey);

    const resolved = [];
    let idx = 0;
    const concurrency = 6;

    const worker = async () => {
      while (idx < queue.length && resolved.length < desiredCount) {
        const myIdx = idx++;
        const candidate = queue[myIdx];
        const live = await archiveBookFinder.resolveIaItemLive(candidate.iaId);
        if (live && live.pdfUrl && resolved.length < desiredCount) {
          resolved.push({
            olid: candidate.olid,
            title: candidate.title,
            author: candidate.author,
            firstPublishYear: candidate.firstPublishYear || null,
            rating: candidate.rating || null,
            coverUrl: candidate.coverUrl || null,
            isManga: false,
            iaId: live.iaId,
            pdfUrl: live.pdfUrl,
            pageCount: live.pageCount || null,
            _order: myIdx,
          });
        }
        // If `live` is null (restricted/removed on Internet Archive), loop automatically picks next replacement!
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    resolved.sort((a, b) => a._order - b._order);
    const cleanResolved = resolved.slice(0, desiredCount).map(({ _order, ...rest }) => rest);

    // Re-ensure month hasn't changed while resolving, then store ONLY for active month
    ensureActiveMonthUrlStore(mKey, nextMonthTs);
    activeMonthShelves.set(cacheId, cleanResolved);
    archiveBookFinder.syncMonthlyShelfUrls(mKey, cleanResolved, nextMonthTs);
    return cleanResolved;
  })();

  shelfResolutionInFlight.set(cacheId, runPromise);
  try {
    const list = await runPromise;
    return list.slice(0, targetCount);
  } finally {
    shelfResolutionInFlight.delete(cacheId);
  }
}

/**
 * Supports: 'featured_this_month', 'new_arrivals', 'new_york_times_bestseller' ('bestsellers'),
 * and 'classic_literature' ('staff_picks'). `date` is injectable for testing month-to-month rotation & URL purge.
 */
const getMonthlyBooks = async (kind, limit = 18, date = new Date()) => {
  const cfg = MONTHLY_SUBJECT_TO_POOL[kind] || MONTHLY_SUBJECT_TO_POOL.new_arrivals;
  const effectiveLimit = Math.min(limit || cfg.shelfSize, cfg.shelfSize);
  return resolveShelfForMonth(cfg.poolKey, effectiveLimit, date);
};

const EXPLORE_SUBJECT_TO_GENRES = {
  explore_all: null, // All genres: diverse 18-book Trending mix (This week / This month / All time)
  fiction: ['Literary Fiction', 'Classics', 'Thriller', 'Horror'],
  nonfiction: ['Memoir & Business', 'Mindset & Psychology', 'History & Ideas', 'Non-Fiction'],
  non_fiction: ['Memoir & Business', 'Mindset & Psychology', 'History & Ideas', 'Non-Fiction'],
  science: ['Science', 'Sci-Fi'],
  history: ['History & Ideas'],
  philosophy: ['Philosophy'],
  art: ['Art & Craft'],
  romance: ['Romance', 'Romantasy'],
  fantasy: ['Fantasy', 'Romantasy'],
};

const exploreSubjectCache = new Map();

async function getExploreSubjectBooks(subject, limit = 18) {
  const normSubj = String(subject || '').toLowerCase().replace(/-/g, '_');
  if (!Object.prototype.hasOwnProperty.call(EXPLORE_SUBJECT_TO_GENRES, normSubj)) {
    return null;
  }

  const cacheKey = `${normSubj}::${limit}`;
  const cached = exploreSubjectCache.get(cacheKey);
  if (cached && Date.now() < cached.expiry) {
    return cached.data;
  }

  const targetGenres = EXPLORE_SUBJECT_TO_GENRES[normSubj];
  const allCatalog = Object.values(IA_CATALOG_POOLS || {}).flat();
  const seen = new Set();
  const unique = [];
  for (const b of allCatalog) {
    const k = bookIdOf(b);
    if (!k || !b?.iaId || seen.has(k)) continue;
    seen.add(k);
    unique.push(b);
  }

  let candidates;
  if (!targetGenres) {
    // explore_all: spotlight first, then highest-rated diverse mix across genres (18 distinct books for Week/Month/All-time)
    const spotlightTitles = new Set((IA_CATALOG_POOLS.spotlight || []).map((b) => bookIdOf(b)));
    candidates = [...unique].sort((a, b) => {
      const aSpot = spotlightTitles.has(bookIdOf(a)) ? 1 : 0;
      const bSpot = spotlightTitles.has(bookIdOf(b)) ? 1 : 0;
      if (aSpot !== bSpot) return bSpot - aSpot;
      return (Number(b.rating) || 4.0) - (Number(a.rating) || 4.0);
    });
  } else {
    const allowed = new Set(targetGenres);
    const primaryGenre = targetGenres[0];
    candidates = unique
      .filter((b) => allowed.has(b.genre))
      .sort((a, b) => {
        const aPrim = a.genre === primaryGenre ? 1 : 0;
        const bPrim = b.genre === primaryGenre ? 1 : 0;
        if (aPrim !== bPrim) return bPrim - aPrim;
        return (Number(b.rating) || 4.0) - (Number(a.rating) || 4.0);
      });
  }

  const verified = [];
  let cursor = 0;
  while (cursor < candidates.length && verified.length < limit) {
    const batch = candidates.slice(cursor, cursor + 6);
    cursor += batch.length;
    const checks = await Promise.all(
      batch.map(async (cand) => {
        const live = await archiveBookFinder.resolveIaItemLive(cand.iaId);
        if (!live || !live.pdfUrl) return null;
        return {
          olid: cand.olid,
          title: cand.title,
          author: cand.author,
          firstPublishYear: cand.firstPublishYear || null,
          rating: cand.rating || 4.2,
          genre: cand.genre || 'Fiction',
          coverUrl: cand.coverUrl || null,
          isManga: false,
          iaId: live.iaId,
          pdfUrl: live.pdfUrl,
          pageCount: live.pageCount || null,
        };
      })
    );
    for (const hit of checks) {
      if (hit && verified.length < limit) verified.push(hit);
    }
  }

  if (verified.length > 0) {
    exploreSubjectCache.set(cacheKey, {
      data: verified,
      expiry: Date.now() + 30 * 60 * 1000,
    });
  }
  return verified;
}

const getBooksBySubject = async (subject, limit = 6) => {
  if (MONTHLY_SUBJECT_TO_POOL[subject]) {
    return getMonthlyBooks(subject, limit);
  }

  const exploreVerified = await getExploreSubjectBooks(subject, limit);
  if (exploreVerified !== null && exploreVerified.length > 0) {
    return exploreVerified;
  }

  const fetchLimit = Math.max(limit * 2, 20);
  const fields = 'key,title,author_name,cover_edition_key,edition_key,first_publish_year,subject,language';
  const q = `subject_key:${subject} language:eng`;
  const sortParam = 'readinglog';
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

const DIGIT_TO_WORD = {
  '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five',
  '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine', '10': 'ten',
};
const WORD_TO_DIGIT = Object.fromEntries(Object.entries(DIGIT_TO_WORD).map(([d, w]) => [w, d]));

const BOX_SET_STUB_RE =
  /\(series\)\s*\d|\b(box\s*set|boxed\s*set|collection\s*\d\s*[-–]\s*\d|complete\s+collection|coloring\s+book|sticker\s+book)\b/i;

function raceTimeout(promise, ms, fallback = null) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

function expandTokenVariants(tok) {
  const low = String(tok || '').toLowerCase();
  const out = [low];
  if (DIGIT_TO_WORD[low]) out.push(DIGIT_TO_WORD[low]);
  if (WORD_TO_DIGIT[low]) out.push(WORD_TO_DIGIT[low]);
  return out;
}

function charBigramSim(a, b) {
  const s1 = String(a || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const s2 = String(b || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const bigrams = (s) => {
    const out = new Set();
    for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
    return out;
  };
  const b1 = bigrams(s1);
  const b2 = bigrams(s2);
  let overlap = 0;
  for (const g of b1) if (b2.has(g)) overlap++;
  return (2 * overlap) / (b1.size + b2.size || 1);
}

/**
 * Smart typo correction when Open Library returns < 2 relevant matches
 * (e.g. "famosu 5" -> "famous 5", "anne franl" -> "anne frank", "harri poter" -> "harry potter").
 * Strictly validates similarity so unrelated titles like "5 Ingredients Mediterranean" are NEVER accepted!
 */
async function suggestCorrectedQuery(rawQuery) {
  const cleanRaw = String(rawQuery || '').trim();
  const words = cleanRaw.split(/\s+/).filter(Boolean);
  if (!words.length) return null;

  const [dmFixed, itunesFixed] = await Promise.all([
    raceTimeout(
      (async () => {
        const fixedWords = await Promise.all(
          words.map(async (w) => {
            if (/^\d+$/.test(w) || w.length <= 2) return w;
            const res = await fetchWithTimeout(
              `https://api.datamuse.com/sug?s=${encodeURIComponent(w)}&max=5`,
              2400
            );
            const best = (res || [])
              .map((r) => ({ word: r.word, sim: charBigramSim(w, r.word) }))
              .sort((a, b) => b.sim - a.sim)[0];
            return best && best.sim >= 0.45 ? best.word : w;
          })
        );
        const joined = fixedWords.join(' ').trim();
        return joined.toLowerCase() !== cleanRaw.toLowerCase() ? joined : null;
      })().catch(() => null),
      2600,
      null
    ),
    raceTimeout(
      (async () => {
        const res = await fetchWithTimeout(
          `https://itunes.apple.com/search?term=${encodeURIComponent(cleanRaw)}&country=us&media=ebook&entity=ebook&limit=5`,
          2200
        );
        for (const hit of res?.results || []) {
          const track = String(hit?.trackName || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
          const artist = String(hit?.artistName || '').trim();
          // Accept iTunes suggestion ONLY if the title or author actually resembles the user's typo!
          if (artist && charBigramSim(cleanRaw, artist) >= 0.55) return artist;
          if (track && charBigramSim(cleanRaw, track) >= 0.55) return track;
        }
        return null;
      })().catch(() => null),
      2400,
      null
    ),
  ]);

  return dmFixed || itunesFixed || null;
}

function filterRelevantOpenLibraryDocs(docs, queryStr, userAskedBoxSet = false, isAuthorQuery = false) {
  const tokens = String(queryStr || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t.length >= 2 || /^\d+$/.test(t));

  const formatted = (docs || [])
    .filter((d) => isEnglishTitle(d.title, d.language, true))
    .filter((d) => userAskedBoxSet || !BOX_SET_STUB_RE.test(d.title || ''))
    .map(formatBookData);

  if (!tokens.length || formatted.length === 0) return formatted;

  const matchesToken = (hay, tok) => expandTokenVariants(tok).some((v) => hay.includes(v));

  if (isAuthorQuery) {
    return formatted.filter((b) => {
      const aLow = String(b.author || '').toLowerCase();
      return tokens.every((t) => matchesToken(aLow, t));
    });
  }

  // Identify lead author if top result strongly matches query tokens (e.g. Enid Blyton for "famous 5", J. K. Rowling for "harry potter")
  let leadAuthor = '';
  for (const b of formatted.slice(0, 4)) {
    const hay = `${String(b.title || '').toLowerCase()} ${String(b.author || '').toLowerCase()}`;
    const hits = tokens.filter((t) => matchesToken(hay, t)).length;
    if (hits >= Math.min(2, tokens.length) && b.author && !/unknown/i.test(b.author)) {
      leadAuthor = b.author.toLowerCase();
      break;
    }
  }

  return formatted.filter((b) => {
    const hay = `${String(b.title || '').toLowerCase()} ${String(b.author || '').toLowerCase()}`;
    const tokenHits = tokens.filter((t) => matchesToken(hay, t)).length;
    const sameLeadAuthor = Boolean(leadAuthor && String(b.author || '').toLowerCase() === leadAuthor);
    if (tokens.length === 1) return tokenHits >= 1 || sameLeadAuthor;
    return tokenHits >= 2 || (sameLeadAuthor && tokenHits >= 1);
  });
}

const searchResultCache = new Map();

/**
 * Hybrid Open Library (Title + Author) + Curated Pool Search:
 *   1. Runs general Open Library search AND author-specific Open Library search in parallel
 *      so both book titles ("famous 5", "harry potter") AND author names ("Enid Blyton", "Anne Frank") work!
 *   2. Automatically corrects typos ("famosu 5" -> "famous 5", "anne franl" -> "anne frank") with strict
 *      similarity validation so unrelated books are never substituted.
 *   3. Matches curated `IA_CATALOG_POOLS` titles/authors and pre-locks their live `pdfUrl`s.
 */
const searchBooks = async (query, limit = 16) => {
  const rawQ = String(query || '').trim();
  if (!rawQ) return [];

  const cacheKey = `hybrid_ol_search_v4::${rawQ.toLowerCase()}::${limit}`;
  const cached = searchResultCache.get(cacheKey);
  if (cached && Date.now() < cached.expiry) {
    return cached.data;
  }

  const cleanTokens = rawQ
    .replace(/[^a-zA-Z0-9\s']/g, ' ')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t.length >= 2 || /^\d+$/.test(t));

  if (!cleanTokens.length) return [];

  const userAskedBoxSet = /\b(box\s*set|omnibus|collection)\b/i.test(rawQ);
  const qLower = rawQ.toLowerCase();
  const fields = 'key,title,author_name,cover_edition_key,edition_key,first_publish_year,subject,language';

  const fetchOlForQuery = async (qStr) => {
    const wordCount = String(qStr || '').trim().split(/\s+/).filter(Boolean).length;
    const generalUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(`${qStr} language:eng`)}&lang=en&fields=${fields}&limit=24`;
    const authorUrl = `https://openlibrary.org/search.json?author=${encodeURIComponent(qStr)}&language=eng&sort=readinglog&fields=${fields}&limit=14`;

    const [genRes, authRes] = await Promise.allSettled([
      fetchWithTimeout(generalUrl, 3000),
      fetchWithTimeout(authorUrl, 3000),
    ]);

    const generalBooks =
      genRes.status === 'fulfilled'
        ? filterRelevantOpenLibraryDocs(genRes.value?.docs || [], qStr, userAskedBoxSet, false)
        : [];
    const authorBooks =
      authRes.status === 'fulfilled'
        ? filterRelevantOpenLibraryDocs(authRes.value?.docs || [], qStr, userAskedBoxSet, true)
        : [];

    // Only prioritize authorBooks ahead of generalBooks when the user typed a 2+ word author name
    // (e.g. "Enid Blyton", "Stephen King", "Agatha Christie") — never let a single word like "tinkle"
    // get hijacked by an obscure author's last name ("Lon Tinkle")!
    const primaryOrder = wordCount >= 2 ? [...authorBooks, ...generalBooks] : [...generalBooks, ...authorBooks];
    const seen = new Set();
    const merged = [];
    for (const b of primaryOrder) {
      const k = String(b.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!k || seen.has(k)) continue;
      seen.add(k);
      merged.push(b);
    }
    return merged;
  };

  // Direct Internet Archive title/publisher supplement for comic digests, magazines & publishers
  // (e.g. "Tinkle", "Amar Chitra Katha", "Champak") that Open Library does not catalog well!
  const fetchDirectIaPublisherOrTitle = async (qStr) => {
    const qClean = String(qStr || '').replace(/[^a-zA-Z0-9\s']/g, ' ').trim();
    if (!qClean || qClean.length < 3) return [];
    const iaQ = `(title:("${qClean}") OR publisher:("${qClean}")) AND mediatype:texts AND format:"Text PDF" AND -collection:inlibrary AND -collection:printdisabled AND -access-restricted-item:true`;
    const params = new URLSearchParams({ q: iaQ, rows: '10', output: 'json' });
    ['identifier', 'title', 'creator', 'year', 'language'].forEach((f) => params.append('fl[]', f));
    params.append('sort[]', 'downloads desc');

    const data = await fetchWithTimeout(`https://archive.org/advancedsearch.php?${params}`, 2200);
    const docs = data?.response?.docs || [];
    const seen = new Set();
    const out = [];
    for (const d of docs) {
      if (!d?.identifier) continue;
      const rawT = Array.isArray(d.title) ? d.title[0] : d.title;
      const title = String(rawT || '').replace(/\.(pdf|epub|zip)$/i, '').trim();
      if (!title || !isEnglishTitle(title, [], false)) continue;
      if (/\b(fanfic|fanfiction|pokesluts)\b/i.test(title)) continue;
      const langs = [].concat(d.language || []).map((l) => String(l).toLowerCase());
      if (langs.length > 0 && !langs.some((l) => l === 'eng' || l === 'en' || l === 'english')) continue;
      const normKey = title.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!normKey || seen.has(normKey)) continue;
      seen.add(normKey);
      out.push({
        olid: d.identifier,
        iaId: d.identifier,
        title,
        author: String(Array.isArray(d.creator) ? d.creator[0] : d.creator || qClean).trim(),
        coverUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
        firstPublishYear: parseInt(String(d.year || '').slice(0, 4), 10) || null,
        isManga: false,
      });
      if (out.length >= 6) break;
    }
    return out;
  };

  let effectiveQuery = rawQ;
  let olBooks = [];
  let directIaHits = [];

  const [olSettled, iaSettled] = await Promise.allSettled([
    Date.now() >= olDownUntil
      ? (async () => {
          let res = await fetchOlForQuery(rawQ);
          if (res.length < 2) {
            const corrected = await suggestCorrectedQuery(rawQ);
            if (corrected && corrected.toLowerCase() !== qLower) {
              const retryBooks = await fetchOlForQuery(corrected);
              if (retryBooks.length > res.length) {
                res = retryBooks;
                effectiveQuery = corrected;
              }
            }
          }
          return res;
        })()
      : Promise.resolve([]),
    fetchDirectIaPublisherOrTitle(rawQ).catch(() => []),
  ]);

  if (olSettled.status === 'fulfilled') {
    olBooks = olSettled.value || [];
  } else {
    console.warn(`[openLibraryService] OpenLibrary search unavailable (${olSettled.reason?.message}); falling back to IA`);
    olDownUntil = Date.now() + 60_000;
  }
  if (iaSettled.status === 'fulfilled') {
    directIaHits = iaSettled.value || [];
  }

  // Promote & pre-lock direct Internet Archive publisher/magazine/series hits whenever:
  //   (a) Open Library has no exact title/author match, OR
  //   (b) Internet Archive has >= 2 direct downloadable PDFs whose title starts with the query
  //       (e.g. "Tinkle" -> "Tinkle Digest 001", "Tinkle Double Digest March 2018", "Tinkle 185"!)
  const effLowerCheck = effectiveQuery.toLowerCase();
  const olHasTitleOrExactAuthorMatch = olBooks.slice(0, 4).some((b) => {
    const tLow = String(b.title || '').toLowerCase();
    const aLow = String(b.author || '').toLowerCase();
    const isMultiWord = effectiveQuery.trim().split(/\s+/).length >= 2;
    return tLow.includes(effLowerCheck) || (isMultiWord && aLow.includes(effLowerCheck));
  });
  const iaSeriesHitsCount = directIaHits.filter((d) =>
    String(d.title || '').toLowerCase().startsWith(effLowerCheck)
  ).length;

  if ((!olHasTitleOrExactAuthorMatch || iaSeriesHitsCount >= 2) && directIaHits.length > 0) {
    const lockedDirectIa = (
      await Promise.all(
        directIaHits.slice(0, 6).map(async (item) => {
          const live = await raceTimeout(archiveBookFinder.resolveIaItemLive(item.iaId), 1600, null);
          if (!live || !live.pdfUrl) return null;
          return { ...item, pdfUrl: live.pdfUrl, pageCount: live.pageCount || null };
        })
      )
    ).filter(Boolean);
    if (lockedDirectIa.length > 0) {
      olBooks = [...lockedDirectIa, ...olBooks];
    }
  }

  // Match curated 144-book IA catalog using effectiveQuery tokens too!
  const effTokens = effectiveQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 || /^\d+$/.test(t));
  const effLower = effectiveQuery.toLowerCase();

  const allCurated = Object.values(IA_CATALOG_POOLS || {}).flat();
  const seenCurated = new Set();
  const curatedMatches = [];
  for (const b of allCurated) {
    const tLower = String(b?.title || '').toLowerCase();
    const aLower = String(b?.author || '').toLowerCase();
    if (!tLower || !b?.iaId || seenCurated.has(tLower)) continue;
    const hay = `${tLower} ${aLower}`;
    const exactPhrase = tLower.includes(effLower) || aLower.includes(effLower);
    const allTokensHit =
      effTokens.length > 0 &&
      effTokens.every((tok) => expandTokenVariants(tok).some((v) => hay.includes(v)));
    if (exactPhrase || allTokensHit) {
      seenCurated.add(tLower);
      curatedMatches.push({
        olid: b.olid || b.iaId,
        iaId: b.iaId,
        title: b.title,
        author: b.author || 'Unknown Author',
        coverUrl: b.coverUrl || null,
        firstPublishYear: b.firstPublishYear || null,
        rating: b.rating || null,
        isManga: false,
        _priority: exactPhrase ? 2 : 1,
      });
    }
  }
  curatedMatches.sort((a, b) => b._priority - a._priority);

  // Pre-lock curated matches live on IA in parallel (~400ms, max 1200ms race)
  const verifiedCurated = (
    await Promise.all(
      curatedMatches.slice(0, 6).map(async (item) => {
        const live = await raceTimeout(archiveBookFinder.resolveIaItemLive(item.iaId), 1200, null);
        if (!live || !live.pdfUrl) return null;
        const { _priority, ...clean } = item;
        return {
          ...clean,
          pdfUrl: live.pdfUrl,
          pageCount: live.pageCount || null,
        };
      })
    )
  ).filter(Boolean);

  // Outage fallback if Open Library itself was down
  if (olBooks.length === 0 && verifiedCurated.length === 0 && Date.now() < olDownUntil) {
    try {
      olBooks = await searchInternetArchiveFallback(effectiveQuery, limit);
    } catch {}
  }

  // Merge verified curated hits first, followed by deduplicated Open Library canonical books
  const seenNormTitles = new Set(
    verifiedCurated.map((b) => String(b.title || '').toLowerCase().replace(/[^a-z0-9]/g, ''))
  );
  const combined = [...verifiedCurated];

  for (const b of olBooks) {
    const normT = String(b.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!normT || seenNormTitles.has(normT)) continue;
    seenNormTitles.add(normT);
    combined.push(b);
    if (combined.length >= limit) break;
  }

  if (combined.length > 0) {
    searchResultCache.set(cacheKey, {
      data: combined,
      expiry: Date.now() + 10 * 60 * 1000,
    });
  }
  return combined;
};

const RELATED_GENRES = {
  'Romantasy': ['Fantasy', 'Romance'],
  'Fantasy': ['Romantasy', 'Sci-Fi', 'Classics'],
  'Romance': ['Romantasy', 'Literary Fiction'],
  'Thriller': ['Literary Fiction', 'Sci-Fi'],
  'Sci-Fi': ['Fantasy', 'Thriller', 'Classics'],
  'Memoir & Business': ['Mindset & Psychology', 'History & Ideas', 'Non-Fiction'],
  'Mindset & Psychology': ['Memoir & Business', 'Philosophy', 'History & Ideas'],
  'History & Ideas': ['Memoir & Business', 'Philosophy', 'Classics'],
  'Philosophy': ['Mindset & Psychology', 'History & Ideas', 'Classics'],
  'Art & Craft': ['Non-Fiction', 'History & Ideas'],
  'Non-Fiction': ['Memoir & Business', 'Mindset & Psychology', 'History & Ideas'],
  'Literary Fiction': ['Classics', 'Romance', 'Thriller'],
  'Classics': ['Literary Fiction', 'Philosophy', 'Sci-Fi'],
};

const GENRE_TO_EXPLORE_PILL = {
  'Romantasy': 'Fantasy',
  'Fantasy': 'Fantasy',
  'Romance': 'Romance',
  'Thriller': 'Fiction',
  'Sci-Fi': 'Science',
  'Memoir & Business': 'Non-Fiction',
  'Mindset & Psychology': 'Non-Fiction',
  'History & Ideas': 'History',
  'Philosophy': 'Philosophy',
  'Art & Craft': 'Art',
  'Non-Fiction': 'Non-Fiction',
  'Literary Fiction': 'Fiction',
  'Classics': 'Fiction',
};

function inferGenreFromTitleAuthor(seedTitle, seedAuthor, allCatalog) {
  const sLower = String(seedTitle || '').trim().toLowerCase();
  const aLower = String(seedAuthor || '').trim().toLowerCase();
  const exact = allCatalog.find((b) => String(b.title || '').toLowerCase() === sLower);
  if (exact?.genre) return { genre: exact.genre, author: exact.author };

  if (aLower) {
    const byAuthor = allCatalog.find((b) => String(b.author || '').toLowerCase() === aLower);
    if (byAuthor?.genre) return { genre: byAuthor.genre, author: byAuthor.author };
  }

  if (/\b(habit|money|work|rich|power|mind|think|leader|business|shoe|startup)\b/i.test(sLower)) {
    return { genre: 'Memoir & Business', author: seedAuthor || '' };
  }
  if (/\b(court|wing|flame|prince|queen|throne|dragon|magic|shadow|crow)\b/i.test(sLower)) {
    return { genre: 'Romantasy', author: seedAuthor || '' };
  }
  if (/\b(love|kiss|heart|beach|vacation|wedding|bride)\b/i.test(sLower)) {
    return { genre: 'Romance', author: seedAuthor || '' };
  }
  if (/\b(murder|girl|lie|silent|housemaid|patient|adeline|blood)\b/i.test(sLower)) {
    return { genre: 'Thriller', author: seedAuthor || '' };
  }
  if (/\b(mars|dune|space|time|world|star|robot|future)\b/i.test(sLower)) {
    return { genre: 'Sci-Fi', author: seedAuthor || '' };
  }
  return { genre: 'Literary Fiction', author: seedAuthor || '' };
}

const recommendationCache = new Map();

/**
 * Returns `limit` personalized book recommendations strictly verified LIVE on Internet Archive.
 * Any candidate that is unavailable or restricted on Internet Archive is skipped and replaced!
 */
const getRecommendations = async ({ seedTitle = '', seedAuthor = '', excludeTitles = [], limit = 4, date = new Date() } = {}) => {
  const mKey = monthKeyFor(date);
  const nextMonthTs = startOfNextMonthUtc(date);
  ensureActiveMonthUrlStore(mKey, nextMonthTs);

  const cleanSeed = String(seedTitle || '').trim();
  const excludeSet = new Set(
    [cleanSeed, ...(Array.isArray(excludeTitles) ? excludeTitles : [])]
      .map((t) => String(t || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const cacheKey = `${mKey}::${cleanSeed.toLowerCase()}::${[...excludeSet].sort().join('|')}::${limit}`;
  const cached = recommendationCache.get(cacheKey);
  if (cached && Date.now() < cached.expiry) {
    return cached.data;
  }

  const allCatalog = Object.values(IA_CATALOG_POOLS || {}).flat();
  const seenTitles = new Set();
  const uniqueCatalog = allCatalog.filter((b) => {
    const k = bookIdOf(b);
    if (!k || seenTitles.has(k) || excludeSet.has(k)) return false;
    seenTitles.add(k);
    return true;
  });

  let targetGenre = 'Literary Fiction';
  let targetAuthor = '';

  if (cleanSeed) {
    const inferred = inferGenreFromTitleAuthor(cleanSeed, seedAuthor, allCatalog);
    targetGenre = inferred.genre;
    targetAuthor = String(inferred.author || seedAuthor || '').trim().toLowerCase();
  }

  const relatedSet = new Set(RELATED_GENRES[targetGenre] || []);
  const seedSalt = cleanSeed || `starter-${mKey}`;

  // Score candidates by author/genre affinity + reader rating + deterministic seed tie-breaker
  const scored = uniqueCatalog
    .map((b) => {
      let score = (Number(b.rating) || 4.0) * 3;
      const bAuthor = String(b.author || '').trim().toLowerCase();
      const sameAuthor = Boolean(targetAuthor && bAuthor === targetAuthor);
      if (cleanSeed) {
        if (sameAuthor) score += 45;
        if (b.genre === targetGenre) score += 38;
        else if (relatedSet.has(b.genre)) score += 20;
      } else {
        // Starter mix for brand-new users: highlight diverse top-rated accessible favorites
        if (Number(b.rating) >= 4.2) score += 25;
      }
      const tie = (seedFromString(`${seedSalt}:${bookIdOf(b)}`) % 1000) / 1000;
      return { b, sameAuthor, score: score + tie };
    })
    .sort((x, y) => y.score - x.score);

  // Limit at most 1 book by the exact same author so the 4 recommendations stay varied
  let sameAuthorPicked = 0;
  const orderedCandidates = [];
  for (const item of scored) {
    if (item.sameAuthor) {
      if (sameAuthorPicked >= 1) continue;
      sameAuthorPicked++;
    }
    orderedCandidates.push(item.b);
  }

  // Verify LIVE on Internet Archive (`resolveIaItemLive`), automatically skipping any unavailable item!
  const verified = [];
  let cursor = 0;
  while (cursor < orderedCandidates.length && verified.length < limit) {
    const batch = orderedCandidates.slice(cursor, cursor + 6);
    cursor += batch.length;
    const checks = await Promise.all(
      batch.map(async (cand) => {
        const live = await archiveBookFinder.resolveIaItemLive(cand.iaId);
        if (!live || !live.pdfUrl) return null;
        return {
          olid: cand.olid,
          title: cand.title,
          author: cand.author,
          firstPublishYear: cand.firstPublishYear || null,
          rating: cand.rating || 4.2,
          genre: cand.genre || targetGenre,
          coverUrl: cand.coverUrl || null,
          isManga: false,
          iaId: live.iaId,
          pdfUrl: live.pdfUrl,
          pageCount: live.pageCount || null,
        };
      })
    );
    for (const hit of checks) {
      if (hit && verified.length < limit) {
        verified.push(hit);
      }
    }
  }

  archiveBookFinder.syncMonthlyShelfUrls(mKey, verified, nextMonthTs);

  const payload = {
    seedTitle: cleanSeed || null,
    genre: targetGenre,
    exploreGenre: GENRE_TO_EXPLORE_PILL[targetGenre] || 'Fiction',
    books: verified,
  };
  recommendationCache.set(cacheKey, {
    data: payload,
    expiry: Math.min(nextMonthTs, Date.now() + 60 * 60 * 1000),
  });
  return payload;
};

module.exports = {
  getBooksBySubject,
  getMonthlyBooks,
  getRecommendations,
  searchBooks
};
