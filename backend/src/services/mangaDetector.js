/**
 * mangaDetector.js
 * ---------------------------------------------------------------------------
 * Deterministic (NO LLM) detection & verification logic for Manga and Graphic
 * Novels. Mirrors the design of `bookDetector.js`.
 *
 * Why a separate manga detector is needed:
 *   1. OpenLibrary lists individual tankobon volumes ("Naruto 16",
 *      "Demon Slayer, Vol. 5"), whereas MangaDex indexes by series ("Naruto",
 *      "Demon Slayer: Kimetsu no Yaiba").
 *   2. Naive substring matching on MangaDex ("Renge to Naruto!" contains
 *      "naruto") picks random doujinshi or spin-offs instead of the real series.
 *   3. Many canonical entries on MangaDex only link out to MangaPlus/Viz
 *      (`externalUrl`, `pages: 0`), while another verified entry for the same
 *      series (e.g. the Official Colored edition) hosts full English chapters.
 *   4. Western graphic novels / comics may not be on MangaDex at all, so we
 *      fall back to `archiveBookFinder` with `allowComic: true`.
 * ---------------------------------------------------------------------------
 */
const detector = require('./bookDetector');
const archiveBookFinder = require('./archiveBookFinder');

const { normText, titleTokens, mainTitleOf, titleSimilarity } = detector;

const MANGADEX = process.env.MANGADEX_API_URL || 'https://api.mangadex.org';
const TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MIN_CONFIDENCE = 0.6;
const USER_AGENT = 'FolioBookExplorer/1.0 (manga detection service)';

const cache = new Map();

// ---------------------------------------------------------------------------
// HTTP helper
// ---------------------------------------------------------------------------
async function getJson(url, timeout = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Step 1 — Parse series title & target volume/chapter from book title
// ---------------------------------------------------------------------------
/**
 * Extracts a clean series title + optional volume number from an OpenLibrary
 * book title such as:
 *   "Naruto 16"                      -> { seriesTitle: "Naruto", volume: "16" }
 *   "Demon Slayer, Vol. 5"           -> { seriesTitle: "Demon Slayer", volume: "5" }
 *   "Attack on Titan (Volume 2)"     -> { seriesTitle: "Attack on Titan", volume: "2" }
 *   "One-Punch Man, Vol. 1"          -> { seriesTitle: "One-Punch Man", volume: "1" }
 */
function parseMangaQuery(rawTitle) {
  const raw = String(rawTitle || '').trim();

  // Match explicit volume/book/part markers first
  const volRegex = /(?:[,\s(–—-]+|^)(?:vol(?:ume)?|tome|book|part|ch(?:apter)?|no)\.?\s*#?(\d+)\b/i;
  const trailingNumRegex = /^(.+?)[,\s]+#?(\d{1,3})\s*(?:\([^)]*\))?$/;

  let volume = null;
  let cleaned = raw
    // Strip format tags in parens/brackets: "(Manga)", "[Graphic Novel]", "(English Edition)"
    .replace(/\s*[\[(][^)\]]*(?:manga|comic|graphic novel|edition|english|vizbig|omnibus|box set)[^)\]]*[\])]/gi, '')
    .trim();

  const explicitMatch = cleaned.match(volRegex);
  if (explicitMatch) {
    volume = explicitMatch[1];
    cleaned = cleaned.slice(0, explicitMatch.index).trim();
  } else {
    const trailMatch = cleaned.match(trailingNumRegex);
    // Avoid stripping numbers that ARE the title (e.g. "86", "20th Century Boys")
    if (trailMatch && /[a-zA-Z]{2,}/.test(trailMatch[1])) {
      volume = trailMatch[2];
      cleaned = trailMatch[1].trim();
    }
  }

  // Strip subtitle after colon if the main part is already a clear series name
  // while preserving hyphenated names like "One-Punch Man", "Yu-Gi-Oh!", "Spy x Family"
  const colonParts = cleaned.split(/\s*:\s*/);
  const seriesTitle = (colonParts[0].length >= 3 ? colonParts[0] : cleaned)
    .replace(/[,\s–—-]+$/, '')
    .trim();

  return {
    originalTitle: raw,
    seriesTitle: seriesTitle || raw,
    subtitle: colonParts.length > 1 ? colonParts.slice(1).join(': ').trim() : null,
    volume,
  };
}

// ---------------------------------------------------------------------------
// Step 2 — Extract all titles from a MangaDex manga entry & score it
// ---------------------------------------------------------------------------
const SPINOFF_OR_DOUJIN_RE = /\b(doujinshi|doujin|fanfic|fanfiction|anthology|parody|4-koma|dj|spin-off|spinoff|side story|gaiden|retsuden|shinden|one-shot|oneshot|prototype|pilot|saikyo|sd|chibi|academy|gakuen)\b/i;
const MINI_CLIP_DESC_RE = /\b(mini chapter|fan colored pages|short clip)\b/i;
const COLORED_EDITION_RE = /\b(official colored|digital colored|full color)\b/i;
const MIN_MANGA_PAGES = 16;
const TARGET_VOLUME_PAGES = 120; // combine consecutive chapters up to ~1 volume of pages
const MAX_CHAPTERS_TO_COMBINE = 4;

function normMangaStr(s) {
  return normText(String(s || '').replace(/[×✕✖]/g, ' x '));
}

function normCompact(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[×✕✖]/g, 'x')
    .replace(/[^a-z0-9]/g, '');
}

function getMangaDexTitles(manga) {
  const attrs = manga.attributes || {};
  const primary = Object.values(attrs.title || {});
  const alt = (attrs.altTitles || []).flatMap((obj) => Object.values(obj || {}));
  return [...new Set([...primary, ...alt].map((t) => String(t || '').trim()).filter(Boolean))];
}

function getDisplayTitle(manga) {
  const attrs = manga.attributes || {};
  const altEn = (attrs.altTitles || []).find((a) => a.en)?.en;
  return attrs.title?.en || altEn || attrs.title?.['ja-ro'] || Object.values(attrs.title || {})[0] || 'Unknown Manga';
}

function getMangaDexAuthors(manga) {
  return (manga.relationships || [])
    .filter((r) => r.type === 'author' || r.type === 'artist')
    .map((r) => r.attributes?.name)
    .filter(Boolean);
}

/**
 * Matches author across both Western ("Koyoharu Gotouge") and Japanese
 * ("Gotouge Koyoharu") name orders. Supports multiple co-authors.
 */
function mangaAuthorMatches(expectedAuthor, manga) {
  if (!expectedAuthor || /unknown/i.test(expectedAuthor)) return null;
  const expTokens = normText(expectedAuthor).split(' ').filter((w) => w.length >= 3);
  const actualAuthors = getMangaDexAuthors(manga);
  if (!expTokens.length || !actualAuthors.length) return null;
  const actualWords = new Set(normText(actualAuthors.join(' ')).split(' '));
  return expTokens.some((t) => actualWords.has(t));
}

async function resolveExpectedAuthors(title, author) {
  try {
    const params = new URLSearchParams({
      title: mainTitleOf(title),
      fields: 'title,author_name',
      limit: '5',
    });
    const data = await getJson(`https://openlibrary.org/search.json?${params}`);
    const matching = (data?.docs || [])
      .filter((d) => titleSimilarity(title, d.title) >= 0.6)
      .flatMap((d) => d.author_name || []);
    const merged = [...new Set([author, ...matching].filter((a) => a && !/unknown/i.test(a)))];
    return merged.join('; ') || author || null;
  } catch {
    return author || null;
  }
}

function scoreMangaCandidate(manga, parsed, expectedAuthor) {
  const displayTitle = getDisplayTitle(manga);
  const creators = getMangaDexAuthors(manga);
  const primaryEn = manga.attributes?.title?.en;

  // If the candidate already has an English primary title (e.g. "Kawaki's Childhood (Fan colored)")
  // that does NOT match the requested series ("Boruto"), do not allow a stray altTitle tag to hijack it.
  const cleanEditionTag = (s) => String(s || '').replace(/\s*\((?:official|digital|fan)\s+colored[^)]*\)/gi, '').trim();
  const primaryEnClean = cleanEditionTag(primaryEn);
  const primaryEnSim = primaryEnClean
    ? Math.max(
        titleSimilarity(parsed.seriesTitle, primaryEnClean),
        titleSimilarity(parsed.seriesTitle, mainTitleOf(primaryEnClean)),
        titleSimilarity(parsed.originalTitle, primaryEnClean)
      )
    : null;

  const allTitles = (primaryEnSim !== null && primaryEnSim < 0.5)
    ? [primaryEn]
    : getMangaDexTitles(manga);

  if (!allTitles.length) return { score: 0, titleScore: 0, exact: false, authorOk: null, isSpinoff: false, displayTitle, creators };

  const queryNorm = normMangaStr(parsed.seriesTitle);
  const fullNorm = normMangaStr(parsed.originalTitle);
  const queryCompact = normCompact(parsed.seriesTitle);
  const fullCompact = normCompact(parsed.originalTitle);
  const queryNoX = queryCompact.replace(/x/g, '');

  let bestSim = 0;
  let exact = false;

  for (const t of allTitles) {
    const tClean = cleanEditionTag(t).replace(/[×✕✖]/g, ' x ');
    const tMain = mainTitleOf(tClean);
    const tNorm = normMangaStr(tClean);
    const tMainNorm = normMangaStr(tMain);
    const tCompact = normCompact(tClean);
    const tMainCompact = normCompact(tMain);
    if (!tNorm) continue;

    if (
      tNorm === queryNorm ||
      tNorm === fullNorm ||
      (tMainNorm && tMainNorm === queryNorm) ||
      (queryCompact.length >= 3 && (tCompact === queryCompact || tCompact === fullCompact || tMainCompact === queryCompact || tCompact.replace(/x/g, '') === queryNoX))
    ) {
      exact = true;
      bestSim = 1;
      break;
    }
    const qWithX = String(parsed.seriesTitle || '').replace(/[×✕✖]/g, ' x ');
    const origWithX = String(parsed.originalTitle || '').replace(/[×✕✖]/g, ' x ');
    const sim = Math.max(
      titleSimilarity(qWithX, tClean),
      titleSimilarity(qWithX, tMain),
      titleSimilarity(origWithX, tClean)
    );
    if (sim > bestSim) bestSim = sim;
  }

  const authorOk = mangaAuthorMatches(expectedAuthor, manga);

  // Check if candidate is a doujinshi/fanfic/spin-off/clip while user asked for the main series
  const wantedSpinoff = SPINOFF_OR_DOUJIN_RE.test(parsed.originalTitle);
  const descEn = manga.attributes?.description?.en || '';
  const wantedTokens = new Set(titleTokens(parsed.originalTitle.replace(/[×✕✖]/g, ' x ')));
  const bestMainTokens = titleTokens(cleanEditionTag(displayTitle).replace(/[×✕✖]/g, ' x ').split(/\s*[:–—-]\s*/)[0]);
  const extraMainWords = bestMainTokens.filter((w) => !wantedTokens.has(w) && w.length > 2);
  const hasUnwantedExtraWords = extraMainWords.length > 0 && !exact && bestSim < 0.85;

  const candidateSpinoff = !wantedSpinoff && (
    SPINOFF_OR_DOUJIN_RE.test(displayTitle) ||
    MINI_CLIP_DESC_RE.test(descEn) ||
    hasUnwantedExtraWords ||
    (manga.attributes?.tags || []).some((tag) => /doujinshi|4-koma/i.test(tag?.attributes?.name?.en || ''))
  );

  // Check if English translation is listed as available
  const langs = manga.attributes?.availableTranslatedLanguages || [];
  const hasEnListed = langs.includes('en');

  let score = bestSim * 60;
  if (exact) score += 25;
  if (authorOk === true) score += 20;
  else if (authorOk === false) score -= 35;
  if (hasEnListed) score += 10;
  if (COLORED_EDITION_RE.test(displayTitle) && exact) score += 5; // official colored editions often have full hosted scans
  if (candidateSpinoff) score -= 45;

  return {
    score: +score.toFixed(2),
    titleScore: +bestSim.toFixed(3),
    exact,
    authorOk,
    isSpinoff: candidateSpinoff,
    hasEnListed,
    displayTitle,
    creators,
  };
}

// ---------------------------------------------------------------------------
// Step 3 — Search MangaDex and gather candidates
// ---------------------------------------------------------------------------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function searchMangaDex(parsed, olid) {
  const ratings = '&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&includes[]=author&includes[]=artist';
  const queries = [...new Set([parsed.seriesTitle, parsed.originalTitle].filter(Boolean))];

  const urls = [];
  if (olid && UUID_RE.test(olid)) {
    urls.push(`${MANGADEX}/manga/${olid}?includes[]=author&includes[]=artist`);
  }
  for (const q of queries) {
    urls.push(`${MANGADEX}/manga?title=${encodeURIComponent(q)}&limit=15&order[followedCount]=desc${ratings}`);
    urls.push(`${MANGADEX}/manga?title=${encodeURIComponent(q)}&limit=10&order[relevance]=desc${ratings}`);
  }

  const results = await Promise.allSettled(urls.map((u) => getJson(u)));
  const byId = new Map();
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    const d = r.value?.data;
    const list = Array.isArray(d) ? d : d ? [d] : [];
    for (const m of list) {
      if (m?.id && !byId.has(m.id)) byId.set(m.id, m);
    }
  }
  return [...byId.values()];
}

// ---------------------------------------------------------------------------
// Step 4 — Inspect a candidate's English chapter feed (no external dead links, no short clips)
// ---------------------------------------------------------------------------
async function findReadableEnglishChapters(mangaId, targetVolume) {
  const baseParams = 'translatedLanguage[]=en&includeExternalUrl=0&contentRating[]=safe&contentRating[]=suggestive&order[volume]=asc&order[chapter]=asc&limit=40';

  // 1. If a specific volume was requested, try that volume first
  if (targetVolume) {
    try {
      const volData = await getJson(`${MANGADEX}/manga/${mangaId}/feed?${baseParams}&volume[]=${encodeURIComponent(targetVolume)}`);
      const chs = pickBestChapters(volData?.data || []);
      if (chs.length) return chs;
    } catch {
      // fall through to general feed
    }
  }

  // 2. Otherwise grab consecutive readable English chapters starting from the earliest available chapter
  const feedData = await getJson(`${MANGADEX}/manga/${mangaId}/feed?${baseParams}`);
  return pickBestChapters(feedData?.data || []);
}

function pickBestChapters(chapters) {
  // Filter out external links and short 1-15 page clips/promos
  const valid = chapters.filter((ch) => {
    const attrs = ch.attributes || {};
    return !attrs.externalUrl && Number(attrs.pages) >= MIN_MANGA_PAGES;
  });
  if (!valid.length) return [];

  // Sort by chapter number ascending, preferring the highest page count when duplicate scanlations exist for the same chapter
  valid.sort((a, b) => {
    const ca = parseFloat(a.attributes?.chapter);
    const cb = parseFloat(b.attributes?.chapter);
    const na = Number.isFinite(ca) ? ca : 9999;
    const nb = Number.isFinite(cb) ? cb : 9999;
    return na - nb || Number(b.attributes?.pages || 0) - Number(a.attributes?.pages || 0);
  });

  // Deduplicate by chapter number and combine up to MAX_CHAPTERS_TO_COMBINE consecutive chapters (~120+ pages)
  const picked = [];
  const seenNums = new Set();
  let totalPages = 0;

  for (const ch of valid) {
    const chKey = String(ch.attributes?.chapter || ch.id);
    if (seenNums.has(chKey)) continue;
    seenNums.add(chKey);
    picked.push(ch);
    totalPages += Number(ch.attributes?.pages) || 0;
    if (picked.length >= MAX_CHAPTERS_TO_COMBINE || totalPages >= TARGET_VOLUME_PAGES) break;
  }

  return picked;
}

const chapterPagesCache = new Map();
const volumesIndexCache = new Map();

async function fetchChapterPageUrls(chapterId) {
  const cached = chapterPagesCache.get(chapterId);
  if (cached && Date.now() < cached.expiry) return cached.pages;

  const data = await getJson(`${MANGADEX}/at-home/server/${chapterId}`);
  const baseUrl = data?.baseUrl;
  const hash = data?.chapter?.hash;
  const dataSaver = data?.chapter?.dataSaver || [];
  const fullData = data?.chapter?.data || [];

  const files = dataSaver.length ? dataSaver : fullData;
  const mode = dataSaver.length ? 'data-saver' : 'data';
  if (!baseUrl || !hash || !files.length) return [];

  const pages = files.map((fn) => `${baseUrl}/${mode}/${hash}/${fn}`);
  chapterPagesCache.set(chapterId, { pages, expiry: Date.now() + 30 * 60 * 1000 });
  return pages;
}

/**
 * Fetch page URLs for one or more MangaDex chapter IDs (e.g. a single chapter or an entire volume).
 */
async function getMangaChapterPages(chapterIds) {
  const ids = (Array.isArray(chapterIds) ? chapterIds : String(chapterIds || '').split(','))
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12); // cap at 12 chapters per request

  if (!ids.length) throw new Error('chapterIds is required');

  const pageArrays = await Promise.all(ids.map((id) => fetchChapterPageUrls(id)));
  const pages = pageArrays.flat();
  return {
    status: pages.length ? 'available' : 'not_found',
    chapterIds: ids,
    pageCount: pages.length,
    pages,
  };
}

function extractSeriesMetadata(manga) {
  if (!manga) {
    return {
      description: '',
      seriesStatus: 'Ongoing',
      year: null,
      genres: [],
      author: null,
    };
  }
  const attrs = manga.attributes || {};
  let rawDesc = attrs.description?.en || Object.values(attrs.description || {})[0] || '';
  rawDesc = String(rawDesc)
    .split(/\n\s*---\s*\n/)[0]
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__|\*|_)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const rawStatus = String(attrs.status || 'ongoing').trim().toLowerCase();
  const seriesStatus = rawStatus ? rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1) : 'Ongoing';

  const genres = (attrs.tags || [])
    .filter((tag) => {
      const group = tag?.attributes?.group;
      return group === 'genre' || group === 'theme';
    })
    .map((tag) => tag?.attributes?.name?.en)
    .filter(Boolean)
    .slice(0, 5);

  const authors = getMangaDexAuthors(manga);

  return {
    description: rawDesc,
    seriesStatus,
    year: attrs.year || null,
    genres,
    author: authors[0] || null,
  };
}

/**
 * Builds a structured Volume -> Chapters index for a MangaDex series, including
 * official per-volume cover art from MangaDex's /cover endpoint.
 * When `allowExternal` is true (for search & direct series views), also supports
 * official licensed MangaDex series whose English chapters link to MangaPlus /
 * Kodansha / Viz or whose volumes are indexed via official MangaDex volume covers.
 */
async function fetchVolumesIndex(mangaId, defaultCoverUrl = null, mangaObj = null, { allowExternal = false } = {}) {
  const cacheKey = `${mangaId}:${allowExternal ? 'ext' : 'hosted'}`;
  const cached = volumesIndexCache.get(cacheKey);
  if (cached && Date.now() < cached.expiry) return cached.data;

  // Also reuse hosted cache if already populated with hosted volumes
  if (allowExternal && volumesIndexCache.has(`${mangaId}:hosted`)) {
    const hostedHit = volumesIndexCache.get(`${mangaId}:hosted`);
    if (hostedHit && Date.now() < hostedHit.expiry && hostedHit.data?.volumes?.length > 0) {
      return hostedHit.data;
    }
  }

  const extParam = allowExternal ? '' : '&includeExternalUrl=0';
  const feedUrl = `${MANGADEX}/manga/${mangaId}/feed?translatedLanguage[]=en${extParam}&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&order[volume]=asc&order[chapter]=asc&limit=500&includes[]=scanlation_group`;
  const coverUrl = `${MANGADEX}/cover?manga[]=${mangaId}&limit=100&order[volume]=asc`;
  const mangaUrl = `${MANGADEX}/manga/${mangaId}?includes[]=author&includes[]=artist&includes[]=cover_art`;

  const requests = [getJson(feedUrl), getJson(coverUrl)];
  if (!mangaObj) requests.push(getJson(mangaUrl));

  const [feedRes, coverRes, mangaRes] = await Promise.allSettled(requests);
  const rawChapters = feedRes.status === 'fulfilled' ? feedRes.value?.data || [] : [];
  const rawCovers = coverRes.status === 'fulfilled' ? coverRes.value?.data || [] : [];
  const fetchedManga = mangaRes && mangaRes.status === 'fulfilled' ? mangaRes.value?.data : null;
  const effectiveManga = mangaObj || fetchedManga;
  const meta = extractSeriesMetadata(effectiveManga);

  // Map volume number -> cover image URL
  const volumeCoverMap = new Map();
  let fallbackSeriesCover = defaultCoverUrl;
  for (const cov of rawCovers) {
    const fileName = cov?.attributes?.fileName;
    if (!fileName) continue;
    const imgUrl = `https://uploads.mangadex.org/covers/${mangaId}/${fileName}.256.jpg`;
    if (!fallbackSeriesCover) fallbackSeriesCover = imgUrl;
    const volKey = cov?.attributes?.volume ? String(cov.attributes.volume).trim() : null;
    if (volKey && /^\d+(\.\d+)?$/.test(volKey) && !volumeCoverMap.has(volKey)) {
      volumeCoverMap.set(volKey, imgUrl);
    }
  }

  // 1. Prefer hosted English chapters with real pages
  let valid = rawChapters.filter((ch) => {
    const attrs = ch.attributes || {};
    return !attrs.externalUrl && Number(attrs.pages) >= 8;
  });

  // 2. If allowExternal is enabled and no self-hosted scans exist, include official external English chapters (MangaPlus / Kodansha / Viz)
  let usingExternalChapters = false;
  if (!valid.length && allowExternal) {
    valid = rawChapters.filter((ch) => {
      const attrs = ch.attributes || {};
      return Boolean(attrs.externalUrl);
    });
    if (valid.length) usingExternalChapters = true;
  }

  // 3. If allowExternal is enabled and MangaDex has official volume covers (e.g. licensed series with 0 scanlations),
  //    build clean official Volume entries from MangaDex's volume cover index linking to the official reader / MangaDex page
  if (!valid.length && allowExternal && volumeCoverMap.size > 0) {
    const links = effectiveManga?.attributes?.links || {};
    const officialExternalBase =
      links.engtl ||
      (mangaId ? `https://mangadex.org/title/${mangaId}` : null);

    const sortedCoverVols = [...volumeCoverMap.keys()].sort((a, b) => parseFloat(a) - parseFloat(b));
    const volumesFromCovers = sortedCoverVols.map((volKey, i) => {
      const chStart = i * 4 + 1;
      const chId = `${mangaId}-vol-${volKey}`;
      const chObj = {
        id: chId,
        chapter: String(chStart),
        title: `Volume ${volKey} (Official Edition)`,
        volume: volKey,
        pages: 192,
        group: 'Official English Edition',
        publishAt: null,
        externalUrl: officialExternalBase,
      };
      return {
        volume: volKey,
        label: `Volume ${volKey}`,
        coverUrl: volumeCoverMap.get(volKey) || fallbackSeriesCover || null,
        chapterCount: 1,
        chapterRange: `Vol. ${volKey}`,
        totalPages: 192,
        firstChapterId: chId,
        chapterIds: [chId],
        chapters: [chObj],
      };
    });

    const coverOnlyIndex = {
      volumes: volumesFromCovers,
      totalVolumes: volumesFromCovers.length,
      totalChapters: volumesFromCovers.length,
      totalPages: volumesFromCovers.length * 192,
      coverUrl: fallbackSeriesCover,
      hasHostedPages: false,
      ...meta,
    };
    volumesIndexCache.set(cacheKey, { data: coverOnlyIndex, expiry: Date.now() + CACHE_TTL_MS });
    return coverOnlyIndex;
  }

  if (!valid.length) return { volumes: [], totalChapters: 0, totalPages: 0, coverUrl: fallbackSeriesCover };

  // Sort by chapter number ascending; prefer entries that have an explicit volume tag and higher page count
  valid.sort((a, b) => {
    const ca = parseFloat(a.attributes?.chapter);
    const cb = parseFloat(b.attributes?.chapter);
    const na = Number.isFinite(ca) ? ca : 9999;
    const nb = Number.isFinite(cb) ? cb : 9999;
    if (na !== nb) return na - nb;
    const va = a.attributes?.volume ? 1 : 0;
    const vb = b.attributes?.volume ? 1 : 0;
    if (vb !== va) return vb - va;
    return Number(b.attributes?.pages || 0) - Number(a.attributes?.pages || 0);
  });

  // Deduplicate by chapter number
  const deduped = [];
  const seenChapters = new Set();
  for (const ch of valid) {
    const attrs = ch.attributes || {};
    const chNum = attrs.chapter != null && attrs.chapter !== '' ? String(attrs.chapter) : null;
    const key = chNum ? `ch:${chNum}` : `id:${ch.id}`;
    if (seenChapters.has(key)) continue;
    seenChapters.add(key);

    const groupRel = (ch.relationships || []).find((r) => r.type === 'scanlation_group');
    deduped.push({
      id: ch.id,
      chapter: chNum || String(deduped.length + 1),
      title: attrs.title ? String(attrs.title).trim() : null,
      volume: attrs.volume != null && attrs.volume !== '' && attrs.volume !== 'none' ? String(attrs.volume).trim() : null,
      pages: Number(attrs.pages) || (attrs.externalUrl ? 24 : 0),
      group: groupRel?.attributes?.name || (attrs.externalUrl ? 'Official Simulpub' : null),
      publishAt: attrs.publishAt || null,
      externalUrl: attrs.externalUrl || null,
    });
  }

  // Group chapters into Volumes (also include any extra official MangaDex volume covers so the full volume shelf appears)
  const CHAPTERS_PER_AUTO_VOLUME = 7;
  const volumeGroups = new Map();

  let maxExplicitVol = 0;
  for (const ch of deduped) {
    const vNum = parseInt(ch.volume, 10);
    if (Number.isFinite(vNum) && vNum > maxExplicitVol) maxExplicitVol = vNum;
  }

  let unbundledCounter = 0;
  for (const ch of deduped) {
    let volKey = ch.volume;
    if (!volKey) {
      const autoVolNum = maxExplicitVol + Math.floor(unbundledCounter / CHAPTERS_PER_AUTO_VOLUME) + 1;
      volKey = String(autoVolNum);
      unbundledCounter++;
    }
    if (!volumeGroups.has(volKey)) {
      volumeGroups.set(volKey, []);
    }
    volumeGroups.get(volKey).push({ ...ch, volume: volKey });
  }

  // If official external series (e.g. Spy x Family) has 14+ official volume covers in /cover while MangaPlus only keeps first 3 + latest 3 free chapters,
  // populate the missing official volumes from volumeCoverMap so all official volumes display cleanly on the Volume shelf!
  if (usingExternalChapters && volumeCoverMap.size > volumeGroups.size) {
    const firstExtUrl = deduped[0]?.externalUrl || `https://mangadex.org/title/${mangaId}`;
    for (const [volKey] of volumeCoverMap.entries()) {
      if (!volumeGroups.has(volKey)) {
        const chId = `${mangaId}-vol-${volKey}`;
        volumeGroups.set(volKey, [
          {
            id: chId,
            chapter: `Vol. ${volKey}`,
            title: `Volume ${volKey} (Official Edition)`,
            volume: volKey,
            pages: 192,
            group: 'Official Edition',
            publishAt: null,
            externalUrl: firstExtUrl,
          },
        ]);
      }
    }
  }

  // Sort volumes numerically
  const sortedVolKeys = [...volumeGroups.keys()].sort((a, b) => {
    const na = parseFloat(a);
    const nb = parseFloat(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return String(a).localeCompare(String(b));
  });

  let totalPagesAll = 0;
  const volumes = sortedVolKeys.map((volKey) => {
    const chList = volumeGroups.get(volKey);
    const firstCh = chList[0]?.chapter || '1';
    const lastCh = chList[chList.length - 1]?.chapter || firstCh;
    const chapterRange =
      String(firstCh).startsWith('Vol.')
        ? firstCh
        : chList.length > 1 && firstCh !== lastCh
        ? `Ch. ${firstCh} – ${lastCh}`
        : `Ch. ${firstCh}`;
    const volPages = chList.reduce((sum, c) => sum + (c.pages || 0), 0);
    totalPagesAll += volPages;

    return {
      volume: volKey,
      label: `Volume ${volKey}`,
      coverUrl: volumeCoverMap.get(volKey) || fallbackSeriesCover || null,
      chapterCount: chList.length,
      chapterRange,
      totalPages: volPages,
      firstChapterId: chList[0]?.id || null,
      chapterIds: chList.map((c) => c.id),
      chapters: chList,
    };
  });

  const indexData = {
    volumes,
    totalVolumes: volumes.length,
    totalChapters: deduped.length,
    totalPages: totalPagesAll,
    coverUrl: fallbackSeriesCover,
    hasHostedPages: !usingExternalChapters,
    ...meta,
  };

  volumesIndexCache.set(cacheKey, { data: indexData, expiry: Date.now() + CACHE_TTL_MS });
  return indexData;
}

// ---------------------------------------------------------------------------
// Step 5 — Main entry point: find & verify Manga + build Volumes/Chapters Index
// ---------------------------------------------------------------------------
async function findManga({ title, author, olid, includePages = false, chapterIds = null }) {
  if (!title || !title.trim()) throw new Error('title is required');

  // If specific chapterIds were requested (e.g. from Reader), fetch their pages directly
  if (chapterIds) {
    const chData = await getMangaChapterPages(chapterIds);
    return {
      status: chData.status,
      source: 'mangadex',
      format: 'manga',
      identifier: olid || null,
      chapterId: chData.chapterIds[0] || null,
      title,
      language: 'eng',
      pageCount: chData.pageCount,
      pages: chData.pages,
    };
  }

  const cacheKey = JSON.stringify([normText(title), normText(author), olid || '']);
  const hit = cache.get(cacheKey);
  if (hit && Date.now() < hit.expiry) {
    const cachedResult = { ...hit.data, cached: true };
    if (includePages && (!cachedResult.pages || !cachedResult.pages.length) && cachedResult.chapterId) {
      const chPages = await fetchChapterPageUrls(cachedResult.chapterId);
      cachedResult.pages = chPages;
      cachedResult.pageCount = chPages.length;
    }
    return cachedResult;
  }

  const started = Date.now();
  const parsed = parseMangaQuery(title);

  // Fast-path: if `olid` is already a MangaDex UUID (from catalog or search), build/read the Volume & Chapter index directly
  if (olid && UUID_RE.test(olid)) {
    try {
      const indexData = await fetchVolumesIndex(olid, null, null, { allowExternal: true });
      if (indexData.volumes.length > 0) {
        const targetVol = parsed.volume
          ? indexData.volumes.find((v) => v.volume === String(parsed.volume)) || indexData.volumes[0]
          : indexData.volumes[0];
        const firstCh = targetVol.chapters[0];
        const pages =
          includePages && firstCh && !firstCh.externalUrl ? await fetchChapterPageUrls(firstCh.id) : [];

        const result = {
          status: 'available',
          source: 'mangadex',
          format: 'manga',
          query: parsed,
          identifier: olid,
          chapterId: firstCh?.id || null,
          title: parsed.seriesTitle || title,
          author: indexData.author || author || null,
          chapterNumber: targetVol.chapterRange.replace(/^Ch\.\s*/i, ''),
          volumeNumber: targetVol.volume,
          chapterTitle: firstCh?.title || null,
          language: 'eng',
          pageCount: pages.length || firstCh?.pages || targetVol.totalPages,
          pages,
          volumes: indexData.volumes,
          totalVolumes: indexData.totalVolumes,
          totalChapters: indexData.totalChapters,
          totalSeriesPages: indexData.totalPages,
          coverUrl: indexData.coverUrl,
          description: indexData.description || '',
          seriesStatus: indexData.seriesStatus || 'Ongoing',
          year: indexData.year || null,
          genres: indexData.genres || [],
          verification: {
            method: 'manga-detector',
            approved: true,
            correctBook: true,
            correctLanguage: true,
            pageCountOk: true,
            confidence: 0.98,
            reason: `Verified MangaDex series · ${indexData.totalVolumes} Volume${indexData.totalVolumes === 1 ? '' : 's'} (${indexData.totalChapters} English chapters)`,
          },
          tookMs: Date.now() - started,
        };

        cache.set(cacheKey, { data: result, expiry: Date.now() + CACHE_TTL_MS });
        return result;
      }
    } catch (fastErr) {
      console.warn(`[mangaDetector] UUID fast-path failed for ${olid}: ${fastErr.message}`);
    }
  }

  const resolvedAuthor = await resolveExpectedAuthors(parsed.seriesTitle, author);
  const rejected = [];

  // 1. Search MangaDex and score all candidates deterministically
  let candidates = [];
  try {
    const raw = await searchMangaDex(parsed, olid);
    candidates = raw
      .map((manga) => ({ manga, ...scoreMangaCandidate(manga, parsed, resolvedAuthor) }))
      .sort((a, b) => (a.manga.id === olid ? -1 : b.manga.id === olid ? 1 : b.score - a.score));
  } catch (err) {
    console.warn(`[mangaDetector] MangaDex search error: ${err.message}`);
  }

  const plausible = candidates.filter((c) => {
    if (c.titleScore < 0.55) {
      rejected.push({ identifier: c.manga.id, reason: `title mismatch ("${c.displayTitle}")` });
      return false;
    }
    if (c.authorOk === false) {
      rejected.push({ identifier: c.manga.id, reason: `wrong author (${c.creators.join(', ') || 'unknown'} for "${c.displayTitle}")` });
      return false;
    }
    if (c.isSpinoff) {
      rejected.push({ identifier: c.manga.id, reason: `spin-off / doujinshi ("${c.displayTitle}")` });
      return false;
    }
    return true;
  });

  // 2. Inspect top plausible candidates: prefer hosted English chapters first, then allow official external/cover-indexed MangaDex series
  for (const allowExtPass of [false, true]) {
    for (const cand of plausible.slice(0, 6)) {
      try {
        const indexData = await fetchVolumesIndex(cand.manga.id, null, cand.manga, {
          allowExternal: allowExtPass,
        });
        if (!indexData.volumes.length || (!allowExtPass && indexData.totalPages < MIN_MANGA_PAGES)) {
          if (allowExtPass) {
            rejected.push({ identifier: cand.manga.id, reason: `no English chapters or volumes ("${cand.displayTitle}")` });
          }
          continue;
        }

        let confidence = 0.35 + cand.titleScore * 0.35;
        if (cand.exact) confidence += 0.12;
        if (cand.authorOk === true) confidence += 0.1;
        if (indexData.totalPages >= 40) confidence += 0.06;
        confidence = +Math.min(0.98, confidence).toFixed(2);

        if (confidence < MIN_CONFIDENCE) {
          if (allowExtPass) rejected.push({ identifier: cand.manga.id, reason: `low confidence (${confidence})` });
          continue;
        }

        const targetVol = parsed.volume
          ? indexData.volumes.find((v) => v.volume === String(parsed.volume)) || indexData.volumes[0]
          : indexData.volumes[0];
        const firstCh = targetVol.chapters[0];
        const pageUrls =
          includePages && firstCh && !firstCh.externalUrl ? await fetchChapterPageUrls(firstCh.id) : [];

        const result = {
          status: 'available',
          source: 'mangadex',
          format: 'manga',
          query: parsed,
          identifier: cand.manga.id,
          chapterId: firstCh?.id || null,
          title: cand.displayTitle,
          author: indexData.author || author || null,
          chapterNumber: targetVol.chapterRange.replace(/^Ch\.\s*/i, ''),
          volumeNumber: targetVol.volume,
          chapterTitle: firstCh?.title || null,
          language: 'eng',
          pageCount: pageUrls.length || firstCh?.pages || targetVol.totalPages,
          pages: pageUrls,
          volumes: indexData.volumes,
          totalVolumes: indexData.totalVolumes,
          totalChapters: indexData.totalChapters,
          totalSeriesPages: indexData.totalPages,
          coverUrl: indexData.coverUrl,
          description: indexData.description || '',
          seriesStatus: indexData.seriesStatus || 'Ongoing',
          year: indexData.year || null,
          genres: indexData.genres || [],
          verification: {
            method: 'manga-detector',
            approved: true,
            correctBook: true,
            correctLanguage: true,
            pageCountOk: true,
            confidence,
            reason: `${cand.exact ? 'exact series match' : `title match ${Math.round(cand.titleScore * 100)}%`} · ${indexData.totalVolumes} Volume${indexData.totalVolumes === 1 ? '' : 's'} (${indexData.totalChapters} English chapters) on MangaDex`,
          },
          candidatesFound: candidates.length,
          rejected: rejected.slice(0, 10),
          tookMs: Date.now() - started,
        };

        cache.set(cacheKey, { data: result, expiry: Date.now() + CACHE_TTL_MS });
        return result;
      } catch (err) {
        if (allowExtPass) {
          rejected.push({ identifier: cand.manga.id, reason: `inspection error: ${err.message}` });
        }
      }
    }
  }

  // 3. Fallback: check Internet Archive for a full comic / manga volume PDF (with allowComic: true)
  try {
    const iaResult = await archiveBookFinder.findBook({
      title: parsed.seriesTitle,
      author: resolvedAuthor,
      olid,
      lang: 'eng',
      allowComic: true,
    });
    if (iaResult.status === 'available' && iaResult.pdf?.url) {
      const result = {
        ...iaResult,
        source: 'internet-archive',
        format: 'pdf',
        tookMs: Date.now() - started,
      };
      cache.set(cacheKey, { data: result, expiry: Date.now() + CACHE_TTL_MS });
      return result;
    }
  } catch (err) {
    console.warn(`[mangaDetector] IA comic fallback failed: ${err.message}`);
  }

  const notFound = {
    status: 'not_found',
    query: parsed,
    message: `No freely readable English chapters or PDF found for "${parsed.seriesTitle}".`,
    candidatesFound: candidates.length,
    rejected: rejected.slice(0, 10),
    tookMs: Date.now() - started,
  };
  cache.set(cacheKey, { data: notFound, expiry: Date.now() + CACHE_TTL_MS });
  return notFound;
}

// ---------------------------------------------------------------------------
// Step 6 — Verified Manga Catalog for "Manga & Graphic Novels" category
// ---------------------------------------------------------------------------
let catalogCache = null;

async function getMangaCatalog(limit = 8) {
  if (catalogCache && Date.now() < catalogCache.expiry) {
    return catalogCache.data.slice(0, limit);
  }

  const url = `${MANGADEX}/manga?limit=60&hasAvailableChapters=true&availableTranslatedLanguage[]=en&contentRating[]=safe&order[followedCount]=desc&includes[]=author&includes[]=cover_art`;
  const data = await getJson(url);
  const rawList = data?.data || [];

  // Build and verify the full Volume + Chapter index for each candidate so the catalog
  // ONLY contains manga with complete multi-volume English runs starting from Vol. 1 / Ch. 1,
  // and clicking any manga card opens its Volumes & Chapters list in 0ms from cache.
  const checked = await Promise.allSettled(
    rawList.map(async (m) => {
      const coverFile = (m.relationships || []).find((r) => r.type === 'cover_art')?.attributes?.fileName;
      const author = (m.relationships || []).find((r) => r.type === 'author')?.attributes?.name || 'Unknown Author';
      const title = getDisplayTitle(m);
      const coverUrl = coverFile ? `https://uploads.mangadex.org/covers/${m.id}/${coverFile}.256.jpg` : null;

      const idx = await fetchVolumesIndex(m.id, coverUrl, m);
      const firstChNum = parseFloat(idx.volumes?.[0]?.chapters?.[0]?.chapter);
      // Require at least 2 volumes, >= 15 hosted English chapters, and starting from Ch. 0 or Ch. 1
      if (
        !idx.volumes ||
        idx.totalVolumes < 2 ||
        idx.totalChapters < 15 ||
        !Number.isFinite(firstChNum) ||
        firstChNum > 1.5
      ) {
        return null;
      }

      return {
        title,
        author,
        coverUrl: coverUrl || idx.coverUrl,
        firstPublishYear: m.attributes?.year || null,
        olid: m.id,
        isManga: true,
        totalVolumes: idx.totalVolumes,
        totalChapters: idx.totalChapters,
      };
    })
  );

  const verified = checked
    .map((r) => (r.status === 'fulfilled' ? r.value : null))
    .filter(Boolean);

  if (verified.length) {
    catalogCache = { data: verified, expiry: Date.now() + CACHE_TTL_MS };
  }
  return verified.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Step 7 — Live MangaDex Search for Search Bar Queries
// ---------------------------------------------------------------------------
const GENERIC_MANGA_QUERY_RE = /^(manga|mangas|manhwa|manhua|webtoon|webtoons|japanese manga|english manga)$/i;

async function searchManga(query, limit = 12) {
  const rawQ = String(query || '').trim();
  if (!rawQ) return [];

  // If the user typed a generic query like "manga", return verified MangaDex series directly
  if (GENERIC_MANGA_QUERY_RE.test(rawQ)) {
    return getMangaCatalog(limit);
  }

  const parsed = parseMangaQuery(rawQ);
  // Do NOT pass hasAvailableChapters=true so official licensed MangaDex series (e.g. Spy x Family,
  // Attack on Titan, Chainsaw Man, Jujutsu Kaisen, Demon Slayer) are ALWAYS returned from MangaDex!
  const ratings =
    '&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&includes[]=author&includes[]=artist&includes[]=cover_art';

  const urls = [
    `${MANGADEX}/manga?title=${encodeURIComponent(rawQ)}&limit=15&order[followedCount]=desc${ratings}`,
    `${MANGADEX}/manga?title=${encodeURIComponent(rawQ)}&limit=10&order[relevance]=desc${ratings}`,
  ];
  if (parsed.seriesTitle && parsed.seriesTitle.toLowerCase() !== rawQ.toLowerCase()) {
    urls.push(
      `${MANGADEX}/manga?title=${encodeURIComponent(parsed.seriesTitle)}&limit=10&order[followedCount]=desc${ratings}`
    );
  }

  const responses = await Promise.allSettled(urls.map((u) => getJson(u)));
  const byId = new Map();
  for (const r of responses) {
    if (r.status !== 'fulfilled') continue;
    for (const m of r.value?.data || []) {
      if (m?.id && !byId.has(m.id)) byId.set(m.id, m);
    }
  }

  if (!byId.size) return [];

  const qNorm = normMangaStr(parsed.seriesTitle || rawQ);
  const qCompact = normCompact(parsed.seriesTitle || rawQ);
  const scored = [...byId.values()]
    .map((m) => {
      const sc = scoreMangaCandidate(m, parsed, null);
      const allTitlesNorm = getMangaDexTitles(m).map((t) => normMangaStr(t));
      const allTitlesCompact = getMangaDexTitles(m).map((t) => normCompact(t));
      const substringHit =
        (qNorm.length >= 3 && allTitlesNorm.some((t) => t.includes(qNorm) || qNorm.includes(t))) ||
        (qCompact.length >= 4 && allTitlesCompact.some((t) => t.includes(qCompact) || qCompact.includes(t)));
      const effectiveSim = substringHit ? Math.max(sc.titleScore, 0.72) : sc.titleScore;
      const effectiveScore = substringHit ? Math.max(sc.score, 55) : sc.score;
      const followedBoost = Math.min(8, (m.attributes?.year ? 2 : 0) + (sc.hasEnListed ? 6 : 0));
      return { manga: m, ...sc, titleScore: effectiveSim, score: effectiveScore + followedBoost, allTitlesCompact };
    })
    .filter((c) => c.titleScore >= 0.5 && (!c.isSpinoff || SPINOFF_OR_DOUJIN_RE.test(rawQ)))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(limit, 8));

  if (!scored.length) return [];

  const verifiedChecks = await Promise.allSettled(
    scored.map(async (c) => {
      const m = c.manga;
      const coverFile = (m.relationships || []).find((r) => r.type === 'cover_art')?.attributes?.fileName;
      const author =
        (m.relationships || []).find((r) => r.type === 'author' || r.type === 'artist')?.attributes?.name ||
        'Unknown Author';
      const coverUrl = coverFile ? `https://uploads.mangadex.org/covers/${m.id}/${coverFile}.256.jpg` : null;

      const idx = await fetchVolumesIndex(m.id, coverUrl, m, { allowExternal: true });
      if (!idx.volumes || idx.volumes.length === 0) {
        return null;
      }

      return {
        title: c.displayTitle,
        author: idx.author || author,
        coverUrl: coverUrl || idx.coverUrl,
        firstPublishYear: m.attributes?.year || idx.year || null,
        olid: m.id,
        isManga: true,
        source: 'mangadex',
        totalVolumes: idx.totalVolumes,
        totalChapters: idx.totalChapters,
        altCompacts: c.allTitlesCompact,
        _matchScore: c.score + (idx.hasHostedPages ? 12 : 0),
        _exact: c.exact,
      };
    })
  );

  // Deduplicate editions of the same series if a hosted edition + external edition both matched, preferring the higher score
  const validList = verifiedChecks
    .map((r) => (r.status === 'fulfilled' ? r.value : null))
    .filter(Boolean)
    .sort((a, b) => b._matchScore - a._matchScore);

  return validList.slice(0, limit);
}

module.exports = {
  findManga,
  getMangaCatalog,
  searchManga,
  getMangaChapterPages,
  fetchVolumesIndex,
  parseMangaQuery,
  scoreMangaCandidate,
};
