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
const detector = require('./bookDetector');

const {
  normText, titleTokens, mainTitleOf, normalizeLang, langList,
  titleSimilarity, authorLastName, preScore, prefilterReason, verifyCandidates,
} = detector;

const IA = 'https://archive.org';
const OL = 'https://openlibrary.org';
const TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CANDIDATES_TO_INSPECT = 6;
const TEXT_SAMPLE_BYTES = 12_000;
const RESTRICTED_COLLECTIONS = new Set(['inlibrary', 'printdisabled', 'lendinglibrary']);
const USER_AGENT = 'FolioBookExplorer/1.0 (book detection service)';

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

async function getJson(url) {
  const res = await http(url);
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
// Step 1 — OpenLibrary: exact IA edition ids + expected page count
// ---------------------------------------------------------------------------
async function lookupOpenLibrary({ title, author, olid }) {
  const out = { iaIds: [], expectedPages: null, author: null, workTitle: null };

  if (olid && /^OL\d+M$/i.test(olid)) {
    try {
      const ed = await getJson(`${OL}/books/${olid}.json`);
      if (ed.ocaid) out.iaIds.push(ed.ocaid); // IA scan of this exact edition
      out.expectedPages = ed.number_of_pages || null;
      out.workTitle = ed.title || null;
    } catch (e) {
      console.warn(`[bookFinder] OL edition lookup failed: ${e.message}`);
    }
  }

  try {
    const params = new URLSearchParams({
      title: mainTitleOf(title),
      fields: 'key,title,author_name,ia,number_of_pages_median',
      limit: '5',
    });
    if (authorLastName(author)) params.set('author', author);
    const data = await getJson(`${OL}/search.json?${params}`);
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
  } catch (e) {
    console.warn(`[bookFinder] OL search failed: ${e.message}`);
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
  const data = await getJson(`${IA}/advancedsearch.php?${p}`);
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
    if (f.format === 'Text PDF') return 0;
    if (f.format === 'Additional Text PDF') return 1; // fast, OCR-layered derivative
    if (f.source === 'original') return 2;
    return 3;
  };
  const stemOf = (name) => String(name).replace(/_text\.pdf$|\.pdf$/i, '');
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
      timeout: 15_000,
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
    const data = await getJson(`${IA}/download/${encodeURIComponent(identifier)}/${encodeURIComponent(pgFile.name)}`);
    return Array.isArray(data?.pages) && data.pages.length ? data.pages.length : null;
  } catch {
    return null;
  }
}

async function inspectCandidate(cand) {
  const id = cand.doc.identifier;
  const meta = await getJson(`${IA}/metadata/${encodeURIComponent(id)}`);
  if (meta.is_dark || !Array.isArray(meta.files)) return null;

  const m = meta.metadata || {};
  if (isRestricted(m)) return { ...cand, restricted: true };

  const pdf = pickPdf(meta.files);
  if (!pdf) return null;

  const pdfStem = pdf.name.replace(/_text\.pdf$|\.pdf$/i, '');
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
    const res = await http(url, { method: 'HEAD', timeout: 15_000 });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
const cache = new Map();

/**
 * Find + verify the correct Internet Archive edition for a book.
 * @param {{title: string, author?: string, olid?: string, lang?: string, allowComic?: boolean}} input
 */
async function findBook({ title, author, olid, lang = 'eng', allowComic = false }) {
  if (!title || !title.trim()) throw new Error('title is required');

  const cacheKey = JSON.stringify([normText(title), normText(author), olid || '', lang, !!allowComic]);
  const hit = cache.get(cacheKey);
  if (hit && Date.now() < hit.expiry) return { ...hit.data, cached: true };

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

  // Step 5 — deterministic book detector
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

  cache.set(cacheKey, { data: result, expiry: Date.now() + CACHE_TTL_MS });
  return result;
}

module.exports = {
  findBook,
  // re-exported for testing / reuse (logic lives in bookDetector.js)
  detectLanguage: detector.detectLanguage,
  titleSimilarity: detector.titleSimilarity,
  authorMatches: detector.authorMatches,
  pageCheck: detector.pageCheck,
  normalizeLang: detector.normalizeLang,
};
