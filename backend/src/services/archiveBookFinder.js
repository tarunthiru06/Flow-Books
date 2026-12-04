/**
 * archiveBookFinder.js
 * ---------------------------------------------------------------------------
 * Detects the CORRECT, freely downloadable edition of any book on the
 * Internet Archive (IA) and verifies it before it is handed to the reader.
 *
 * Pipeline
 *   1. OpenLibrary lookup  -> exact IA edition ids (`ia` / `ocaid`) + expected page count
 *   2. IA advanced search  -> several strategies (OL ids, exact phrase, title+author, keywords)
 *   3. Heuristic scoring   -> title similarity, author, metadata language, page count, not-the-work filters
 *   4. Deep inspection     -> IA metadata, best PDF file, OCR text sample
 *   5. Book detector       -> deterministic checks: correct book + correct language + plausible page count
 *   6. Download check      -> HEAD request on the chosen PDF so we never serve a dead link
 *
 * All decision logic (scoring, filters, language detection, verdicts) lives in
 * ./bookDetector.js — this file only gathers data. No LLM is used.
 *
 * Only openly downloadable items are returned as "available". Lending-library
 * items (access-restricted / inlibrary / printdisabled) are returned as
 * "restricted" so the UI can send the user to the official IA borrow flow.
 * ---------------------------------------------------------------------------
 */
const dns = require('dns');
dns.setDefaultResultOrder?.('ipv4first');
const fs = require('fs');
const os = require('os');
const path = require('path');
const detector = require('./bookDetector');

const {
  normText, titleTokens, mainTitleOf, normalizeLang, langList,
  titleSimilarity, authorLastName, preScore, prefilterReason, verifyCandidates,
} = detector;

const IA = 'https://archive.org';
const OL = 'https://openlibrary.org';
const TIMEOUT_MS = 8_000;
const OL_TIMEOUT_MS = 4_500;
const IA_SEARCH_TIMEOUT_MS = 9_000;
const IA_META_TIMEOUT_MS = 6_500;
const TEXT_SAMPLE_TIMEOUT_MS = 3_500;
const HEAD_TIMEOUT_MS = 4_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (in-memory fallback / not_found)
const PERSISTENT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for verified available books
const MAX_CANDIDATES_TO_INSPECT = 6;
const TEXT_SAMPLE_BYTES = 12_000;
const RESTRICTED_COLLECTIONS = new Set(['inlibrary', 'printdisabled', 'lendinglibrary']);
const USER_AGENT = 'FolioBookExplorer/1.0 (book detection service)';
const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL
);
// Use .cache extension so nodemon (which watches .js/.json by default) never restarts on cache writes
const VERIFIED_CACHE_FILE = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'folio-data', 'verified-books.cache')
  : path.join(__dirname, '../../data/verified-books.cache');

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
async function http(url, { timeout = TIMEOUT_MS, headers = {}, ...opts } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, {
      ...opts,
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, ...headers },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url, timeout = TIMEOUT_MS) {
  const res = await http(url, { timeout });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------
function luceneEscape(s) {
  return String(s).replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');
}

function isRestricted(doc) {
  const flag = doc['access-restricted-item'];
  if (flag === true || flag === 'true') return true;
  return [].concat(doc.collection || []).some((c) => RESTRICTED_COLLECTIONS.has(c));
}

// ---------------------------------------------------------------------------
// Step 1 — OpenLibrary: exact IA edition ids + expected page count (parallel)
// ---------------------------------------------------------------------------
async function lookupOpenLibrary({ title, author, olid }) {
  const out = { iaIds: [], expectedPages: null, author: null, workTitle: null };

  const editionPromise = (olid && /^OL\d+M$/i.test(olid))
    ? getJson(`${OL}/books/${olid}.json`, OL_TIMEOUT_MS)
    : Promise.resolve(null);

  const searchParams = new URLSearchParams({
    title: mainTitleOf(title),
    fields: 'key,title,author_name,ia,number_of_pages_median',
    limit: '5',
  });
  if (authorLastName(author)) searchParams.set('author', author);
  const searchPromise = getJson(`${OL}/search.json?${searchParams}`, OL_TIMEOUT_MS);

  const [edRes, searchRes] = await Promise.allSettled([editionPromise, searchPromise]);

  if (edRes.status === 'fulfilled' && edRes.value) {
    const ed = edRes.value;
    if (ed.ocaid) out.iaIds.push(ed.ocaid); // IA scan of this exact edition
    out.expectedPages = ed.number_of_pages || null;
    out.workTitle = ed.title || null;
  } else if (edRes.status === 'rejected') {
    console.warn(`[bookFinder] OL edition lookup failed: ${edRes.reason?.message}`);
  }

  if (searchRes.status === 'fulfilled' && searchRes.value) {
    const data = searchRes.value;
    const docs = (data.docs || [])
      .map((d) => ({ d, s: titleSimilarity(title, d.title) }))
      .sort((a, b) => b.s - a.s);
    const best = docs[0]?.s >= 0.6 ? docs[0].d : null;
    if (best) {
      out.iaIds.push(...(best.ia || []));
      out.expectedPages = out.expectedPages || best.number_of_pages_median || null;
      out.author = Array.isArray(best.author_name) ? best.author_name.join('; ') : null;
      out.workTitle = out.workTitle || best.title;
    }
  } else if (searchRes.status === 'rejected') {
    console.warn(`[bookFinder] OL search failed: ${searchRes.reason?.message}`);
  }

  out.iaIds = [...new Set(out.iaIds)].slice(0, 40);
  return out;
}

// ---------------------------------------------------------------------------
// Step 2 — Internet Archive search (multiple strategies, merged)
// ---------------------------------------------------------------------------
const SEARCH_FIELDS = ['identifier', 'title', 'creator', 'language', 'imagecount', 'year', 'downloads', 'access-restricted-item', 'collection'];

async function iaSearch(q, rows = 25) {
  const p = new URLSearchParams({ q, rows: String(rows), output: 'json' });
  SEARCH_FIELDS.forEach((f) => p.append('fl[]', f));
  p.append('sort[]', 'downloads desc');
  const data = await getJson(`${IA}/advancedsearch.php?${p}`, IA_SEARCH_TIMEOUT_MS);
  return data.response?.docs || [];
}

async function gatherCandidates(ctx, olIaIds) {
  const words = titleTokens(ctx.mainTitle).map(luceneEscape);
  const phrase = normText(ctx.mainTitle).replace(/"/g, '');
  const last = authorLastName(ctx.author);

  const strategies = [];
  if (olIaIds.length) {
    strategies.push({ name: 'openlibrary', q: `identifier:(${olIaIds.map(luceneEscape).join(' OR ')})`, rows: 50 });
  }
  if (phrase) strategies.push({ name: 'phrase', q: `title:("${phrase}") AND mediatype:texts` });
  if (words.length && last) strategies.push({ name: 'title+author', q: `title:(${words.join(' AND ')}) AND creator:(${luceneEscape(last)}) AND mediatype:texts` });
  if (words.length) strategies.push({ name: 'keywords', q: `title:(${words.join(' AND ')}) AND mediatype:texts` });

  const results = await Promise.allSettled(strategies.map((s) => iaSearch(s.q, s.rows)));
  const byId = new Map();
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') {
      console.warn(`[bookFinder] IA search "${strategies[i].name}" failed: ${r.reason?.message}`);
      return;
    }
    for (const doc of r.value) {
      const existing = byId.get(doc.identifier);
      const fromOL = strategies[i].name === 'openlibrary' || olIaIds.includes(doc.identifier);
      byId.set(doc.identifier, { ...(existing || doc), _fromOL: fromOL || existing?._fromOL || false });
    }
  });
  return [...byId.values()];
}

// ---------------------------------------------------------------------------
// Step 4 — deep inspection of a public candidate (data only, no decisions)
// ---------------------------------------------------------------------------
function pickPdf(files) {
  const pdfs = files.filter((f) => {
    if (!/\.pdf$/i.test(f.name) || /encrypted/i.test(`${f.name} ${f.format || ''}`)) return false;
    const sz = Number(f.size) || 0;
    // Reject tiny sample / cover-only PDFs (< 120 KB)
    if (sz > 0 && sz < 120_000) return false;
    return true;
  });
  const rank = (f) => {
    if (f.format === 'Additional Text PDF') return 0; // compressed OCR-layered derivative of the same scan (~85% smaller)
    if (f.format === 'Black and White PDF') return 1; // lightweight B&W derivative of the same scan
    if (f.format === 'Text PDF') return 2;
    if (f.source === 'original') return 3;
    return 4;
  };
  const stemOf = (name) => String(name).replace(/_(?:text|bw)\.pdf$|\.pdf$/i, '');
  // Natural sort by base stem first (so multi-part items pick Vol/Issue 1 before 10/24), then format rank
  return pdfs.sort((a, b) => (
    stemOf(a.name).localeCompare(stemOf(b.name), undefined, { numeric: true, sensitivity: 'base' })
    || rank(a) - rank(b)
    || Number(a.size || 0) - Number(b.size || 0)
  ))[0] || null;
}

async function fetchTextSample(identifier, fileName) {
  try {
    const res = await http(`${IA}/download/${encodeURIComponent(identifier)}/${encodeURIComponent(fileName)}`, {
      headers: { Range: `bytes=0-${TEXT_SAMPLE_BYTES - 1}` },
      timeout: TEXT_SAMPLE_TIMEOUT_MS,
    });
    if (!res.ok) return '';
    const text = await res.text();
    return text.slice(0, TEXT_SAMPLE_BYTES).replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

async function fetchPdfPageCount(identifier, files, pdfStem) {
  const isPageJson = (f) => f.format === 'Page Numbers JSON' || /_page_numbers\.json$/i.test(f.name);
  const pgFile = files.find((f) => f.name === `${pdfStem}_page_numbers.json`)
    || files.find((f) => isPageJson(f) && f.name.startsWith(`${pdfStem}_`))
    || files.find(isPageJson);
  if (!pgFile) return null;
  try {
    const data = await getJson(`${IA}/download/${encodeURIComponent(identifier)}/${encodeURIComponent(pgFile.name)}`, TEXT_SAMPLE_TIMEOUT_MS);
    return Array.isArray(data?.pages) && data.pages.length ? data.pages.length : null;
  } catch {
    return null;
  }
}

async function inspectCandidate(cand) {
  const id = cand.doc.identifier;
  const meta = await getJson(`${IA}/metadata/${encodeURIComponent(id)}`, IA_META_TIMEOUT_MS);
  if (meta.is_dark || !Array.isArray(meta.files)) return null;

  const m = meta.metadata || {};
  if (isRestricted(m)) return { ...cand, restricted: true };

  const pdf = pickPdf(meta.files);
  if (!pdf) return null;

  const pdfStem = pdf.name.replace(/_(?:text|bw)\.pdf$|\.pdf$/i, '');
  const isTxt = (f) => f.format === 'DjVuTXT' || /_djvu\.txt$/i.test(f.name);
  const txtFile = meta.files.find((f) => f.name === `${pdfStem}_djvu.txt`)
    || meta.files.find((f) => isTxt(f) && f.name.startsWith(`${pdfStem}_`))
    || meta.files.find(isTxt);

  // Determine exact page count for this PDF (fall back to *_page_numbers.json when metadata.imagecount is missing)
  let imagecount = Number(m.imagecount || cand.doc.imagecount) || null;
  const multiPdfCount = meta.files.filter((f) => /\.pdf$/i.test(f.name) && f.source === 'original').length;
  const [textSample, jsonPages] = await Promise.all([
    txtFile ? fetchTextSample(id, txtFile.name) : Promise.resolve(''),
    (!imagecount || multiPdfCount > 1) ? fetchPdfPageCount(id, meta.files, pdfStem) : Promise.resolve(null),
  ]);
  if (jsonPages) imagecount = jsonPages;

  return {
    ...cand,
    restricted: false,
    identifier: id,
    iaTitle: m.title || cand.doc.title,
    creator: m.creator || cand.doc.creator || null,
    year: m.date || m.year || cand.doc.year || null,
    metaLanguages: langList(m.language).length ? langList(m.language) : cand.metaLanguages,
    imagecount,
    textSample,
    pdf: {
      name: pdf.name,
      format: pdf.format,
      size: Number(pdf.size) || null,
      url: `${IA}/download/${encodeURIComponent(id)}/${encodeURIComponent(pdf.name)}`,
    },
  };
}

// ---------------------------------------------------------------------------
// Step 6 — make sure the PDF is actually downloadable
// ---------------------------------------------------------------------------
async function isDownloadable(url) {
  try {
    const res = await http(url, { method: 'HEAD', timeout: HEAD_TIMEOUT_MS });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Public API + Persistent Verified Cache
// ---------------------------------------------------------------------------
const cache = new Map();
const inFlight = new Map();

let activeShelfMonth = null;
const activeShelfCacheKeys = new Set();

/**
 * Registers direct URLs ONLY for the active calendar month's displayed shelf books.
 * When the month rolls over (`monthKey !== activeShelfMonth`), all previous month's
 * shelf URLs are immediately deleted from cache before storing the new month's URLs.
 */
function syncMonthlyShelfUrls(monthKey, resolvedBooks, monthEndTimestamp) {
  if (activeShelfMonth && activeShelfMonth !== monthKey) {
    for (const oldKey of activeShelfCacheKeys) {
      cache.delete(oldKey);
    }
    activeShelfCacheKeys.clear();
  }
  activeShelfMonth = monthKey;

  for (const b of resolvedBooks || []) {
    if (!b?.title || !b?.pdfUrl) continue;
    const payload = {
      status: 'available',
      format: 'pdf',
      source: 'archive',
      identifier: b.iaId || b.olid,
      title: b.title,
      creator: b.author || null,
      year: b.firstPublishYear || null,
      language: 'eng',
      pageCount: b.pageCount || null,
      pdf: {
        name: decodeURIComponent(b.pdfUrl.split('/').pop() || 'book.pdf'),
        format: 'Text PDF',
        url: b.pdfUrl,
      },
      verification: {
        approved: true,
        confidence: 0.96,
        reason: `Verified English edition on Internet Archive (${b.iaId || 'archive.org'})`,
      },
    };
    const keys = [
      JSON.stringify([normText(b.title), normText(b.author), b.olid || '', 'eng', false]),
      JSON.stringify([normText(b.title), normText(b.author), '', 'eng', false]),
      JSON.stringify([normText(b.title), '', b.olid || '', 'eng', false]),
      JSON.stringify([normText(b.title), '', '', 'eng', false]),
    ];
    for (const k of keys) {
      cache.set(k, { data: payload, expiry: monthEndTimestamp, monthlyShelf: monthKey });
      activeShelfCacheKeys.add(k);
    }
  }
}

(function loadPersistentCache() {
  try {
    if (fs.existsSync(VERIFIED_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(VERIFIED_CACHE_FILE, 'utf8'));
      const now = Date.now();
      for (const [key, entry] of Object.entries(raw || {})) {
        if (entry && entry.expiry > now && entry.data?.status === 'available' && !entry.monthlyShelf) {
          cache.set(key, entry);
        }
      }
    }
  } catch (e) {
    console.warn(`[bookFinder] Could not load persistent cache: ${e.message}`);
  }
})();

let persistTimer = null;
function schedulePersistCache() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const dir = path.dirname(VERIFIED_CACHE_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const now = Date.now();
      const serializable = {};
      for (const [key, entry] of cache.entries()) {
        if (entry && entry.expiry > now && entry.data?.status === 'available') {
          serializable[key] = entry;
        }
      }
      fs.writeFileSync(VERIFIED_CACHE_FILE, JSON.stringify(serializable, null, 2));
    } catch (e) {
      console.warn(`[bookFinder] Could not persist cache: ${e.message}`);
    }
  }, 500);
}

/**
 * Find + verify the correct Internet Archive edition for a book.
 * @param {{title: string, author?: string, olid?: string, lang?: string, allowComic?: boolean}} input
 */
async function findBook({ title, author, olid, lang = 'eng', allowComic = false }) {
  if (!title || !title.trim()) throw new Error('title is required');

  const cacheKey = JSON.stringify([normText(title), normText(author), olid || '', lang, !!allowComic]);
  const hit = cache.get(cacheKey);
  if (hit && Date.now() < hit.expiry) return { ...hit.data, cached: true };

  if (inFlight.has(cacheKey)) {
    return inFlight.get(cacheKey);
  }

  const runPromise = (async () => {
    const started = Date.now();
    const ol = await lookupOpenLibrary({ title, author, olid });
    const combinedAuthor = [author, ol.author].filter((a) => a && !/unknown/i.test(a)).join('; ') || null;
    const ctx = {
      title: title.trim(),
      mainTitle: mainTitleOf(title),
      author: combinedAuthor,
      lang: normalizeLang(lang) || 'eng',
      expectedPages: ol.expectedPages,
      allowComic: !!allowComic,
    };

    // Step 3 — heuristic pre-score + cheap rejection
    const docs = await gatherCandidates(ctx, ol.iaIds);
    const scored = docs
      .map((doc) => ({ doc, restricted: isRestricted(doc), ...preScore(doc, ctx) }))
      .sort((a, b) => b.score - a.score);

    const rejected = [];
    const plausible = scored.filter((c) => {
      const reason = prefilterReason(c);
      if (reason) rejected.push({ identifier: c.doc.identifier, reason });
      return !reason;
    });

    const publicCands = plausible.filter((c) => !c.restricted).slice(0, MAX_CANDIDATES_TO_INSPECT);
    const restrictedCands = plausible.filter((c) => c.restricted);

    const inspected = (await Promise.allSettled(publicCands.map((c) => inspectCandidate(c))))
      .map((r) => (r.status === 'fulfilled' ? r.value : null))
      .filter(Boolean);

    inspected.filter((c) => c.restricted).forEach((c) => restrictedCands.push(c));
    const readable = inspected.filter((c) => !c.restricted && c.pdf);

    // Step 5 — deterministic book detector (all 6 candidates preserved)
    const verification = verifyCandidates(ctx, readable);
    verification.verdicts
      .filter((v) => !v.approved)
      .forEach((v) => rejected.push({ identifier: v.identifier, reason: v.reason }));

    let chosen = null;
    for (const approved of verification.approved) {
      const cand = readable.find((c) => c.identifier === approved.identifier);
      if (cand && (await isDownloadable(cand.pdf.url))) {
        chosen = { cand, verdict: approved };
        break;
      }
      rejected.push({ identifier: approved.identifier, reason: 'PDF not downloadable' });
    }

    const query = { title: ctx.title, author: ctx.author || null, lang: ctx.lang, expectedPages: ctx.expectedPages };
    let result;

    if (chosen) {
      const { cand, verdict } = chosen;
      const { detectedLanguage, signals, ...verdictSummary } = verdict;
      result = {
        status: 'available',
        query,
        identifier: cand.identifier,
        title: cand.iaTitle,
        creator: cand.creator,
        year: cand.year,
        language: detectedLanguage.lang || cand.metaLanguages?.[0] || null,
        pageCount: cand.imagecount,
        pdf: cand.pdf,
        verification: { method: verification.method, ...verdictSummary, signals },
      };
    } else {
      result = {
        status: 'not_found',
        query,
        message: `No verified, freely downloadable English edition of "${ctx.title}" was found on the Internet Archive.`,
      };
    }

    result.candidatesFound = docs.length;
    result.candidatesInspected = readable.length;
    result.rejected = rejected.slice(0, 10);
    result.tookMs = Date.now() - started;

    const ttl = result.status === 'available' ? PERSISTENT_CACHE_TTL_MS : CACHE_TTL_MS;
    cache.set(cacheKey, { data: result, expiry: Date.now() + ttl });
    if (result.status === 'available') {
      schedulePersistCache();
    }
    return result;
  })();

  inFlight.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlight.delete(cacheKey);
  }
}

async function resolveIaItemLive(iaId) {
  if (!iaId) return null;
  try {
    const meta = await getJson(`${IA}/metadata/${encodeURIComponent(iaId)}`, IA_META_TIMEOUT_MS);
    if (meta.is_dark || !Array.isArray(meta.files)) return null;
    const m = meta.metadata || {};
    if (isRestricted(m)) return null;
    const pdf = pickPdf(meta.files);
    if (!pdf) return null;
    const pageCount = Number(m.imagecount) || null;
    return {
      iaId,
      pdfUrl: `${IA}/download/${encodeURIComponent(iaId)}/${encodeURIComponent(pdf.name)}`,
      pageCount,
    };
  } catch {
    return null;
  }
}

function getActiveMonthlyUrlCount() {
  return { month: activeShelfMonth, keyCount: activeShelfCacheKeys.size };
}

module.exports = {
  findBook,
  resolveIaItemLive,
  syncMonthlyShelfUrls,
  getActiveMonthlyUrlCount,
  // re-exported for testing / reuse (logic lives in bookDetector.js)
  detectLanguage: detector.detectLanguage,
  titleSimilarity: detector.titleSimilarity,
  authorMatches: detector.authorMatches,
  pageCheck: detector.pageCheck,
  normalizeLang: detector.normalizeLang,
};
