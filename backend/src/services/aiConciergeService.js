const fs = require('fs');
const path = require('path');
const openLibraryService = require('./openLibraryService');
const archiveBookFinder = require('./archiveBookFinder');
const mangaDetector = require('./mangaDetector');
const IA_CATALOG_POOLS = require('../catalog/iaCatalogPools.json');

const DEFAULT_INSTRUCTIONS_FILE = path.join(__dirname, '../prompts/flow-concierge.md');
const PLACEHOLDER_KEY = 'PASTE_YOUR_OWN_API_KEY';

function getInstructionsPath() {
  const envPath = process.env.AI_INSTRUCTIONS_PATH;
  if (envPath) {
    const fromDirname = path.resolve(path.join(__dirname, '../..'), envPath);
    if (fs.existsSync(fromDirname)) return fromDirname;
    const fromCwd = path.resolve(process.cwd(), 'backend', envPath);
    if (fs.existsSync(fromCwd)) return fromCwd;
  }
  const candidates = [
    DEFAULT_INSTRUCTIONS_FILE,
    path.resolve(process.cwd(), 'backend/src/prompts/flow-concierge.md'),
    path.resolve(process.cwd(), 'flow-concierge.md'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return DEFAULT_INSTRUCTIONS_FILE;
}

function loadSystemInstructions() {
  const filePath = getInstructionsPath();
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    console.error('[aiConcierge] Failed to read instructions file:', err.message);
    return 'You are Flow Concierge, the reading guide for Flow Books.';
  }
}

function getEffectiveApiKey(clientKey) {
  const candidate = String(clientKey || process.env.AI_API_KEY || '').trim();
  if (!candidate || candidate === PLACEHOLDER_KEY || /paste[_\s-]*your[_\s-]*own/i.test(candidate)) {
    return null;
  }
  return candidate;
}

function detectProvider(apiKey) {
  if (!apiKey) return null;
  if (apiKey.startsWith('gsk_')) return 'groq';
  if (apiKey.startsWith('sk-or-')) return 'openrouter';
  if (apiKey.startsWith('AIza')) return 'gemini';
  if (apiKey.startsWith('sk-')) return 'openai';
  return 'gemini';
}

function cleanModelReply(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

// ---------------------------------------------------------------------------
// Catalog tool execution (100% live-verified Internet Archive & MangaDex books)
// ---------------------------------------------------------------------------
const INTENT_GENRE_RULES = [
  {
    re: /\b(motivat\w*|habit\w*|success\w*|focus\w*|productiv\w*|career\w*|money|wealth|business|startup\w*|mindset|disciplin\w*|goal\w*|stuck|ambiti\w*|leader\w*|atomic|work|rich|inspir\w*)\b/i,
    genres: ['Memoir & Business', 'Mindset & Psychology', 'Philosophy', 'Non-Fiction'],
  },
  {
    re: /\b(romanc\w*|romantic\w*|love|sweet|breakup|heart\w*|cute|relationship\w*|dating|enemies|kiss\w*|wedding|warm)\b/i,
    genres: ['Romance', 'Romantasy', 'Literary Fiction'],
  },
  {
    re: /\b(fantas\w*|magic\w*|dragon\w*|fae|court|kingdom\w*|epic|sword\w*|witch\w*|wizard\w*|myth\w*)\b/i,
    genres: ['Fantasy', 'Romantasy'],
  },
  {
    re: /\b(horror|scary|ghost\w*|haunt\w*|vampir\w*|monster\w*|creepy|terrify\w*|spooky|gothic|macabre|nightmar\w*|supernatural)\b/i,
    genres: ['Horror'],
  },
  {
    re: /\b(thriller\w*|myster\w*|suspens\w*|dark|crime|twist\w*|murder\w*|psycholog\w*|chilling|detective)\b/i,
    genres: ['Thriller', 'Horror'],
  },
  {
    re: /\b(sci-fi|scifi|science fiction|space|mars|planet\w*|futur\w*|time|dystopi\w*|alien\w*|cyber\w*|robot\w*|dune)\b/i,
    genres: ['Sci-Fi', 'Fantasy'],
  },
  {
    re: /\b(classic\w*|timeless|literat\w*|dickens|austen|dostoevsky|fitzgerald|orwell|kafka|tolstoy|short classic)\b/i,
    genres: ['Classics', 'Literary Fiction', 'Philosophy'],
  },
  {
    re: /\b(philosoph\w*|stoic\w*|meaning|wisdom|life|calm|peace|meditat\w*|think\w*|soul)\b/i,
    genres: ['Philosophy', 'Mindset & Psychology', 'Classics'],
  },
  {
    re: /\b(histor\w*|civiliz\w*|war\w*|world|human\w*|societ\w*|true stor\w*|biograph\w*|memoir\w*)\b/i,
    genres: ['History & Ideas', 'Memoir & Business', 'Non-Fiction'],
  },
  {
    re: /\b(art|artist\w*|draw\w*|paint\w*|color\w*|design\w*|creativ\w*|craft\w*)\b/i,
    genres: ['Art & Craft', 'Non-Fiction'],
  },
  {
    re: /\b(wind down|cozy|comfort\w*|gentl\w*|uplift\w*|feel good|light|weekend|commut\w*)\b/i,
    genres: ['Literary Fiction', 'Romance', 'Classics'],
  },
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'books', 'book', 'novel', 'novels',
  'read', 'reading', 'give', 'recommend', 'something', 'good', 'best', 'great', 'like',
  'about', 'under', 'pages', 'short', 'long', 'want', 'need', 'please', 'more', 'very',
]);

function withTimeout(promise, ms, fallback = null) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

function getUniqueCuratedPool() {
  const all = Object.values(IA_CATALOG_POOLS || {}).flat();
  const seen = new Set();
  const out = [];
  for (const item of all) {
    const key = String(item?.title || '').trim().toLowerCase();
    if (!key || !item?.iaId || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

// Memoize live Internet Archive checks (45 min) so repeat/overlapping searches skip the network
const liveCheckCache = new Map();
function resolveLiveCached(iaId) {
  const hit = liveCheckCache.get(iaId);
  if (hit && Date.now() < hit.expiry) return Promise.resolve(hit.value);
  return archiveBookFinder.resolveIaItemLive(iaId).then((value) => {
    if (value && value.pdfUrl) {
      liveCheckCache.set(iaId, { value, expiry: Date.now() + 45 * 60 * 1000 });
    }
    return value;
  });
}

// Cache whole search-tool results (10 min) so repeated asks answer instantly
const searchToolCache = new Map();
async function executeSearchBooks(args, catalogMap) {
  const a = args || {};
  const key = JSON.stringify(
    [a.query, a.mood, a.genre, Number(a.maxPages) || 0].map((s) => String(s || '').trim().toLowerCase())
  );
  const hit = searchToolCache.get(key);
  if (hit && Date.now() < hit.expiry) {
    for (const [k, v] of hit.entries) catalogMap.set(k, v);
    return hit.result;
  }
  const temp = new Map();
  const result = await executeSearchBooksUncached(a, temp);
  for (const [k, v] of temp) catalogMap.set(k, v);
  if (result.length > 0) {
    searchToolCache.set(key, {
      result,
      entries: [...temp.entries()],
      expiry: Date.now() + 10 * 60 * 1000,
    });
  }
  return result;
}

async function executeSearchBooksUncached({ query, mood, genre, maxPages }, catalogMap) {
  const combinedText = [query, genre, mood]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(' ');
  const q = String(query || genre || mood || 'classic literature').trim();
  const maxPagesNum = Number(maxPages) > 0 ? Number(maxPages) : null;

  // 1. Manga requests -> verified MangaDex series with hosted English chapters
  if (/\b(manga|anime|comic|graphic novel|shonen|seinen|shojo|manhwa|webtoon)\b/i.test(combinedText)) {
    let mangaResults = [];
    try {
      const cleanMangaQ = q.replace(/\b(english|series|great|good|best|recommend|manga)\b/gi, ' ').trim();
      if (cleanMangaQ.length >= 3) {
        mangaResults = await mangaDetector.searchManga(cleanMangaQ, 8);
      }
      if (!mangaResults || mangaResults.length < 4) {
        const cat = await mangaDetector.getMangaCatalog(8);
        mangaResults = [...(mangaResults || []), ...(cat || [])];
      }
    } catch (err) {
      console.warn('[aiConcierge] manga search error:', err.message);
    }

    const dedupedManga = [];
    const seenManga = new Set();
    for (const m of mangaResults || []) {
      const id = String(m.olid || m.title || '');
      if (!id || seenManga.has(id.toLowerCase())) continue;
      if (typeof m.totalChapters === 'number' && m.totalChapters < 1) continue;
      seenManga.add(id.toLowerCase());
      const entry = {
        id,
        olid: id,
        title: m.title,
        author: m.author || 'Unknown Author',
        coverUrl: m.coverUrl || null,
        firstPublishYear: m.firstPublishYear || null,
        rating: m.rating || 4.4,
        isManga: true,
        source: 'mangadex',
        totalVolumes: m.totalVolumes || null,
        totalChapters: m.totalChapters || null,
      };
      catalogMap.set(entry.id.toLowerCase(), entry);
      catalogMap.set(entry.title.toLowerCase(), entry);
      dedupedManga.push(entry);
      if (dedupedManga.length >= 6) break;
    }

    return dedupedManga.map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      firstPublishYear: b.firstPublishYear,
      isManga: true,
      chapters: b.totalChapters ? `${b.totalChapters} chapters` : undefined,
    }));
  }

  // 2. Book requests -> 100% live-verified on Internet Archive!
  const matchedGenres = new Set();
  for (const rule of INTENT_GENRE_RULES) {
    if (rule.re.test(combinedText)) {
      rule.genres.forEach((g) => matchedGenres.add(g));
    }
  }

  const tokens = combinedText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  const pool = getUniqueCuratedPool();
  const scoredPool = pool
    .map((b) => {
      let score = (Number(b.rating) || 4.0) * 2;
      const tLower = String(b.title || '').toLowerCase();
      const aLower = String(b.author || '').toLowerCase();
      const gLower = String(b.genre || '').toLowerCase();

      if (matchedGenres.has(b.genre)) {
        score += 35;
      }
      let tokenHits = 0;
      for (const tok of tokens) {
        if (tLower.includes(tok)) {
          score += 32;
          tokenHits++;
        } else if (aLower.includes(tok)) {
          score += 30;
          tokenHits++;
        } else if (gLower.includes(tok)) {
          score += 18;
          tokenHits++;
        }
      }
      // Prefer older / concise classics & philosophy when reader asks for short books (< 220 pages)
      if (maxPagesNum && maxPagesNum <= 250) {
        if (b.genre === 'Classics' || b.genre === 'Philosophy' || b.genre === 'Mindset & Psychology') {
          score += 14;
        }
      }
      // Slight deterministic shuffle per query so varied prompts get varied top picks
      let hash = 0;
      const salt = `${combinedText.toLowerCase()}::${tLower}`;
      for (let i = 0; i < salt.length; i++) hash = (hash * 31 + salt.charCodeAt(i)) >>> 0;
      score += (hash % 100) / 25;

      return { b, score, tokenHits };
    })
    .sort((x, y) => y.score - x.score);

  // Only keep curated pool candidates that actually match the user's intent (genre OR title/author/genre token)
  // so we NEVER pad an unmatched topic (like "cooking", "chess", or "Indian mythology") with random novels!
  const relevantPool = scoredPool.filter(
    (x) => x.tokenHits > 0 || (matchedGenres.size > 0 && matchedGenres.has(x.b.genre))
  );
  const topPoolCandidates = relevantPool.slice(0, 10).map((x) => x.b);
  const needsLiveSearch = relevantPool.length < 4;

  // Whenever the curated pool has < 4 true matches for the user's topic/author/genre,
  // run live OpenLibrary + Internet Archive verification in parallel!
  const liveSearchPromise =
    needsLiveSearch && tokens.length > 0
      ? withTimeout(
          (async () => {
            const olDocs = await openLibraryService.searchBooks(q, 6);
            const verifiedOl = await Promise.all(
              (olDocs || []).slice(0, 5).map(async (doc) => {
                if (doc.pdfUrl || doc.textUrl) {
                  return {
                    id: String(doc.olid || doc.title),
                    olid: String(doc.olid || doc.title),
                    title: doc.title,
                    author: doc.author || 'Unknown Author',
                    coverUrl: doc.coverUrl || null,
                    firstPublishYear: doc.firstPublishYear || null,
                    rating: doc.rating || null,
                    isManga: false,
                    iaId: doc.iaId || null,
                    pdfUrl: doc.pdfUrl || null,
                    textUrl: doc.textUrl || null,
                    pageCount: doc.pageCount || null,
                  };
                }
                const found = await withTimeout(
                  archiveBookFinder.findBook({
                    title: doc.title,
                    author: doc.author,
                    olid: doc.olid,
                    type: 'pdf',
                  }),
                  5800,
                  null
                );
                if (!found || found.status !== 'available' || (!found.pdf?.url && !found.textUrl)) {
                  return null;
                }
                return {
                  id: String(doc.olid || doc.title),
                  olid: String(doc.olid || doc.title),
                  title: doc.title,
                  author: doc.author || 'Unknown Author',
                  coverUrl: doc.coverUrl || null,
                  firstPublishYear: doc.firstPublishYear || null,
                  rating: doc.rating || null,
                  isManga: false,
                  iaId: found.identifier || null,
                  pdfUrl: found.pdf?.url || null,
                  textUrl: found.textUrl || null,
                  pageCount: found.pageCount || null,
                };
              })
            );
            return verifiedOl.filter(Boolean);
          })(),
          7500,
          []
        )
      : Promise.resolve([]);

  const poolChecksPromise = Promise.all(
    topPoolCandidates.map(async (cand) => {
      const live = await withTimeout(resolveLiveCached(cand.iaId), 3000, null);
      if (!live || !live.pdfUrl) return null;
      if (live.pageCount && live.pageCount < 30) return null; // skip short previews/excerpts
      return {
        id: String(cand.olid || cand.title),
        olid: String(cand.olid || cand.title),
        title: cand.title,
        author: cand.author || 'Unknown Author',
        coverUrl: cand.coverUrl || null,
        firstPublishYear: cand.firstPublishYear || null,
        rating: cand.rating || 4.2,
        genre: cand.genre || null,
        isManga: false,
        iaId: live.iaId,
        pdfUrl: live.pdfUrl,
        textUrl: null,
        pageCount: live.pageCount || null,
      };
    })
  );

  const [liveVerifiedSearch, poolVerifiedRaw] = await Promise.all([
    liveSearchPromise,
    poolChecksPromise,
  ]);

  let combinedVerified = [...(liveVerifiedSearch || []), ...(poolVerifiedRaw || []).filter(Boolean)];

  // If maxPages constraint was requested, favor known concise works & books within that page count
  if (maxPagesNum) {
    const KNOWN_SHORT_RE =
      /\b(metamorphosis|animal farm|great gatsby|stranger|old man and the sea|mice and men|siddhartha|alchemist|meditations|prince|art of war|flatland|jekyll|christmas carol|dorian gray|fahrenheit 451|giver)\b/i;
    combinedVerified.sort((a, b) => {
      const aEst = a.pageCount || (KNOWN_SHORT_RE.test(a.title) ? 140 : 320);
      const bEst = b.pageCount || (KNOWN_SHORT_RE.test(b.title) ? 140 : 320);
      const aFits = aEst <= maxPagesNum + 35 ? 0 : 1;
      const bFits = bEst <= maxPagesNum + 35 ? 0 : 1;
      if (aFits !== bFits) return aFits - bFits;
      return aEst - bEst;
    });
  }

  const deduped = [];
  const seen = new Set();
  for (const b of combinedVerified) {
    const key = String(b.title || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    catalogMap.set(b.id.toLowerCase(), b);
    catalogMap.set(key, b);
    deduped.push(b);
    if (deduped.length >= 6) break;
  }

  return deduped.map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    firstPublishYear: b.firstPublishYear,
    genre: b.genre || undefined,
    pages: b.pageCount || undefined,
    isManga: false,
  }));
}

function resolveBookFromMap(idOrTitle, catalogMap, userLibrary) {
  if (!idOrTitle) return null;
  const key = String(idOrTitle).trim().toLowerCase();
  if (catalogMap.has(key)) return catalogMap.get(key);

  const allLib = [
    ...(userLibrary?.savedBooks || []),
    ...(userLibrary?.readingBooks || []),
    ...(userLibrary?.completedBooks || []),
  ];
  const fromLib = allLib.find(
    (b) =>
      String(b.olid || '').toLowerCase() === key ||
      String(b.title || '').toLowerCase() === key
  );
  if (fromLib) {
    return {
      id: fromLib.olid || fromLib.title,
      olid: fromLib.olid || fromLib.title,
      title: fromLib.title,
      author: fromLib.author || 'Unknown Author',
      coverUrl: fromLib.coverUrl || fromLib.cover || null,
      firstPublishYear: fromLib.firstPublishYear || null,
      isManga: Boolean(fromLib.isManga),
    };
  }

  // Fuzzy match by partial title in catalogMap
  for (const [, val] of catalogMap.entries()) {
    if (
      val.id.toLowerCase() === key ||
      val.title.toLowerCase().includes(key) ||
      key.includes(val.title.toLowerCase())
    ) {
      return val;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Tool declarations for Gemini & OpenAI/Groq
// ---------------------------------------------------------------------------
const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'searchBooks',
        description:
          'Find real books in Flow Books catalog. Always call this before recommending any book.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: { type: 'STRING', description: 'Search query keywords, title, author, or topic' },
            mood: { type: 'STRING', description: 'Optional reader mood or feeling' },
            genre: { type: 'STRING', description: 'Optional genre or subject' },
            maxPages: { type: 'NUMBER', description: 'Optional maximum page count constraint' },
          },
          required: ['query'],
        },
      },
      {
        name: 'getUserLibrary',
        description:
          'Get what the reader has saved (Want to read), is currently reading, or has finished.',
        parameters: {
          type: 'OBJECT',
          properties: {},
        },
      },
      {
        name: 'openBook',
        description: "Navigate the reader directly to a catalog book's detail page by its catalog id.",
        parameters: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING', description: 'Catalog id (olid) of the book' },
          },
          required: ['id'],
        },
      },
      {
        name: 'startReading',
        description: 'Open the Flow book reader directly on a catalog book by its catalog id.',
        parameters: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING', description: 'Catalog id (olid) of the book' },
          },
          required: ['id'],
        },
      },
      {
        name: 'addToLibrary',
        description: 'Save a catalog book to the reader\'s "Want to read" library shelf by its catalog id.',
        parameters: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING', description: 'Catalog id (olid) of the book' },
          },
          required: ['id'],
        },
      },
    ],
  },
];

const OPENAI_TOOLS = GEMINI_TOOLS[0].functionDeclarations.map((fn) => ({
  type: 'function',
  function: {
    name: fn.name,
    description: fn.description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(fn.parameters.properties || {}).map(([k, v]) => [
          k,
          { type: v.type.toLowerCase(), description: v.description },
        ])
      ),
      required: fn.parameters.required || [],
    },
  },
}));

async function handleToolCall(name, args, { catalogMap, userLibrary, actions, touchedBooks }) {
  if (name === 'searchBooks') {
    const found = await executeSearchBooks(args || {}, catalogMap);
    for (const f of found) {
      const full = catalogMap.get(String(f.id).toLowerCase());
      if (full) touchedBooks.set(full.id, full);
    }
    return { books: found };
  }
  if (name === 'getUserLibrary') {
    return {
      currentlyReading: (userLibrary?.readingBooks || []).map((b) => ({
        id: b.olid || b.title,
        title: b.title,
        author: b.author,
        progress: b.progress,
      })),
      wantToRead: (userLibrary?.savedBooks || []).map((b) => ({
        id: b.olid || b.title,
        title: b.title,
        author: b.author,
      })),
      completed: (userLibrary?.completedBooks || []).map((b) => ({
        id: b.olid || b.title,
        title: b.title,
        author: b.author,
      })),
    };
  }
  if (name === 'openBook' || name === 'startReading' || name === 'addToLibrary') {
    const book = resolveBookFromMap(args?.id, catalogMap, userLibrary);
    if (book) {
      touchedBooks.set(book.id, book);
      actions.push({ type: name, id: book.id, book });
      return { success: true, action: name, book: { id: book.id, title: book.title, author: book.author } };
    }
    return { success: false, error: `Book with id "${args?.id}" was not found in the active catalog search.` };
  }
  return { error: `Unknown tool: ${name}` };
}

// ---------------------------------------------------------------------------
// Gemini API runner with multi-step function calling
// ---------------------------------------------------------------------------
async function runGeminiChat({ apiKey, systemInstruction, messages, userLibrary, catalogMap }) {
  const modelsToTry = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
  let lastErr = null;

  for (const model of modelsToTry) {
    try {
      const contents = messages.map((m) => ({
        role: m.role === 'ai' || m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.text || m.content || '') }],
      }));

      const actions = [];
      const touchedBooks = new Map();

      for (let step = 0; step < 4; step++) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            tools: GEMINI_TOOLS,
            generationConfig: {
              temperature: 0.35,
              // Gemini 2.5 "thinking" adds many seconds per call; tool-calling here doesn't need it
              ...(model.startsWith('gemini-2.5-flash') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          }),
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Gemini (${model}) HTTP ${res.status}: ${errText.slice(0, 200)}`);
        }

        const data = await res.json();
        const candidate = data?.candidates?.[0];
        const parts = candidate?.content?.parts || [];
        const fnCalls = parts.filter((p) => p.functionCall);

        if (!fnCalls.length) {
          const textReply = parts
            .map((p) => p.text)
            .filter(Boolean)
            .join('\n')
            .trim();
          return {
            reply: textReply || 'Here are the best matches from the Flow catalog.',
            touchedBooks,
            actions,
          };
        }

        contents.push({ role: 'model', parts });

        const responseParts = [];
        for (const part of fnCalls) {
          const { name, args } = part.functionCall;
          const toolResult = await handleToolCall(name, args, {
            catalogMap,
            userLibrary,
            actions,
            touchedBooks,
          });
          responseParts.push({
            functionResponse: {
              name,
              response: { result: toolResult },
            },
          });
        }
        contents.push({ role: 'user', parts: responseParts });
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Gemini API request failed');
}

// ---------------------------------------------------------------------------
// Dynamic Model Discovery & OpenAI / Groq / OpenRouter compatible chat runner
// ---------------------------------------------------------------------------
const modelListCache = new Map();

const PREFERRED_MODELS = {
  groq: [
    'llama-3.3-70b-versatile',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'moonshotai/kimi-k2-instruct',
    'qwen/qwen3-32b',
    'llama-3.1-8b-instant',
    'gemma2-9b-it',
    'llama3-70b-8192',
    'llama3-8b-8192',
    'mixtral-8x7b-32768',
  ],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-3.5-turbo'],
  openrouter: ['openai/gpt-4o-mini', 'meta-llama/llama-3.3-70b-instruct', 'google/gemini-2.0-flash-001'],
};

const NON_CHAT_MODEL_PATTERN =
  /whisper|tts|guard|playai|embed|moderation|dall-e|audio|realtime|transcribe|rerank|vision-preview/i;

async function resolveCandidateModels(provider, baseUrl, apiKey) {
  const cacheKey = `${provider}:${apiKey.slice(0, 12)}`;
  const cached = modelListCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    return cached.models;
  }

  const preferred = PREFERRED_MODELS[provider] || [];
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.ok) {
      const data = await res.json();
      const rawIds = (data?.data || [])
        .map((m) => m?.id)
        .filter((id) => id && !NON_CHAT_MODEL_PATTERN.test(id));

      if (rawIds.length > 0) {
        const availableSet = new Set(rawIds);
        const ordered = [
          ...preferred.filter((id) => availableSet.has(id)),
          ...rawIds.filter((id) => !preferred.includes(id)),
        ];
        modelListCache.set(cacheKey, { ts: Date.now(), models: ordered });
        return ordered;
      }
    }
  } catch (err) {
    console.warn(`[aiConcierge] Could not fetch /models for ${provider}:`, err.message);
  }

  return preferred;
}

function isSimpleGreeting(text) {
  const t = String(text || '').trim().toLowerCase();
  return /^(hi+|hey+|hello+|yo+|sup|good\s+(morning|afternoon|evening)|howdy|hola)[!.?\s]*$/i.test(t);
}

async function runPromptFallbackWithoutTools({
  endpoint,
  apiKey,
  model,
  systemInstruction,
  messages,
  userLibrary,
  catalogMap,
  touchedBooks,
}) {
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.text || '';
  let catalogContext = '';

  if (lastUserMsg && !isSimpleGreeting(lastUserMsg)) {
    const cleanQuery = lastUserMsg
      .replace(/recommend|give me|show me|books?|that|about|something|similar to|please|can you/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const found = await executeSearchBooks(
      { query: cleanQuery || lastUserMsg },
      catalogMap
    );
    for (const f of found) {
      const full = catalogMap.get(String(f.id).toLowerCase());
      if (full) touchedBooks.set(full.id, full);
    }
    catalogContext = `\n\n[LIVE FLOW CATALOG RESULTS FOR THIS QUERY]\n${JSON.stringify(found, null, 2)}`;
  }

  const libSummary = {
    currentlyReading: (userLibrary?.readingBooks || []).map((b) => ({
      id: b.olid || b.title,
      title: b.title,
      author: b.author,
    })),
    wantToRead: (userLibrary?.savedBooks || []).map((b) => ({
      id: b.olid || b.title,
      title: b.title,
      author: b.author,
    })),
  };

  const augmentedSystem = `${systemInstruction}\n\n[READER LIBRARY]\n${JSON.stringify(libSummary)}${catalogContext}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: augmentedSystem },
        ...messages.map((m) => ({
          role: m.role === 'ai' || m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.text || m.content || ''),
        })),
      ],
      temperature: 0.35,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const reply = cleanModelReply(data?.choices?.[0]?.message?.content);
  return {
    reply: reply || 'Hello! Tell me what kind of book or mood you are looking for.',
    touchedBooks,
    actions: [],
  };
}

async function runOpenAiCompatibleChat({
  apiKey,
  provider,
  systemInstruction,
  messages,
  userLibrary,
  catalogMap,
}) {
  const baseUrl =
    provider === 'groq'
      ? 'https://api.groq.com/openai/v1'
      : provider === 'openrouter'
      ? 'https://openrouter.ai/api/v1'
      : 'https://api.openai.com/v1';
  const endpoint = `${baseUrl}/chat/completions`;

  const candidateModels = await resolveCandidateModels(provider, baseUrl, apiKey);
  let lastError = null;

  for (const model of candidateModels.slice(0, 8)) {
    const chatMessages = [
      { role: 'system', content: systemInstruction },
      ...messages.map((m) => ({
        role: m.role === 'ai' || m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.text || m.content || ''),
      })),
    ];

    const actions = [];
    const touchedBooks = new Map();

    try {
      for (let step = 0; step < 4; step++) {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: chatMessages,
            tools: OPENAI_TOOLS,
            tool_choice: 'auto',
            temperature: 0.35,
          }),
        });

        if (!res.ok) {
          const errText = await res.text();
          // If this model doesn't exist or isn't accessible (404 / model_not_found / decommissioned), try next model
          if (
            res.status === 404 ||
            /model_not_found|does not exist|decommissioned|not supported/i.test(errText)
          ) {
            throw new Error(`MODEL_SKIP:${model}:${errText.slice(0, 160)}`);
          }
          // If tool calling failed or isn't supported on this model (HTTP 400/422), fall back to prompt-injected catalog search on the same model
          if (res.status === 400 || res.status === 422) {
            return await runPromptFallbackWithoutTools({
              endpoint,
              apiKey,
              model,
              systemInstruction,
              messages,
              userLibrary,
              catalogMap,
              touchedBooks,
            });
          }
          throw new Error(`${provider.toUpperCase()} (${model}) HTTP ${res.status}: ${errText.slice(0, 200)}`);
        }

        const data = await res.json();
        const msg = data?.choices?.[0]?.message;
        if (!msg) throw new Error('Empty response from AI provider');

        chatMessages.push(msg);

        if (!msg.tool_calls || !msg.tool_calls.length) {
          return {
            reply:
              cleanModelReply(msg.content) ||
              'Here are the best matches from the Flow catalog.',
            touchedBooks,
            actions,
          };
        }

        for (const tc of msg.tool_calls) {
          const name = tc.function?.name;
          let args = {};
          try {
            args = JSON.parse(tc.function?.arguments || '{}');
          } catch {
            args = {};
          }
          const toolResult = await handleToolCall(name, args, {
            catalogMap,
            userLibrary,
            actions,
            touchedBooks,
          });
          chatMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(toolResult),
          });
        }
      }

      return {
        reply: 'Here are the books I found in the Flow catalog.',
        touchedBooks,
        actions,
      };
    } catch (err) {
      lastError = err;
      // Try next available model if this model was skipped or failed
      continue;
    }
  }

  throw lastError || new Error(`No accessible chat models found for your ${provider.toUpperCase()} API key.`);
}

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------
function getConciergeConfig() {
  const serverKey = getEffectiveApiKey(null);
  return {
    ready: Boolean(serverKey),
    provider: detectProvider(serverKey),
  };
}

async function chatWithConcierge({ messages = [], userLibrary = {}, clientApiKey = null }) {
  const systemInstruction = loadSystemInstructions();
  const apiKey = getEffectiveApiKey(clientApiKey);
  const catalogMap = new Map();

  // Seed catalogMap with any books already passed in conversation history
  for (const m of messages) {
    if (Array.isArray(m.books)) {
      for (const b of m.books) {
        if (b?.id || b?.olid) {
          const entry = { ...b, id: b.id || b.olid, olid: b.olid || b.id };
          catalogMap.set(String(entry.id).toLowerCase(), entry);
          if (entry.title) catalogMap.set(String(entry.title).toLowerCase(), entry);
        }
      }
    }
  }

  if (!apiKey) {
    return {
      needsApiKey: true,
      reply: 'Please paste your AI API key to continue.',
      recommendedBooks: [],
      actions: [],
    };
  }

  const provider = detectProvider(apiKey);
  const outcome =
    provider === 'gemini'
      ? await runGeminiChat({ apiKey, systemInstruction, messages, userLibrary, catalogMap })
      : await runOpenAiCompatibleChat({
          apiKey,
          provider,
          systemInstruction,
          messages,
          userLibrary,
          catalogMap,
        });

  // Match books mentioned by ID or Title in the reply so we render their real covers & action buttons
  const replyLower = String(outcome.reply || '').toLowerCase();
  const matchedBooks = [];
  for (const [, book] of outcome.touchedBooks.entries()) {
    if (
      replyLower.includes(String(book.id).toLowerCase()) ||
      replyLower.includes(String(book.title).toLowerCase())
    ) {
      matchedBooks.push(book);
    }
  }
  const recommendedBooks = (matchedBooks.length ? matchedBooks : [...outcome.touchedBooks.values()]).slice(
    0,
    5
  );

  // Strip internal catalog IDs like "(OL62084534M)" or UUIDs from the visible chat bubble
  const cleanedDisplayReply = String(outcome.reply || '')
    .replace(/\s*\((?:id\s*:\s*)?(?:OL\d+[MW]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi, '')
    .replace(/\s*\[(?:id\s*:\s*)?(?:OL\d+[MW]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi, '')
    .trim();

  return {
    needsApiKey: false,
    provider,
    reply: cleanedDisplayReply || outcome.reply,
    recommendedBooks,
    actions: outcome.actions,
  };
}

module.exports = {
  getConciergeConfig,
  chatWithConcierge,
  executeSearchBooks,
  PLACEHOLDER_KEY,
};
