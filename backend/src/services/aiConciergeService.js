const fs = require('fs');
const path = require('path');
const openLibraryService = require('./openLibraryService');
const mangaDetector = require('./mangaDetector');

const DEFAULT_INSTRUCTIONS_FILE = path.join(__dirname, '../prompts/folio-concierge.md');
const PLACEHOLDER_KEY = 'PASTE_YOUR_OWN_API_KEY';

function getInstructionsPath() {
  const envPath = process.env.AI_INSTRUCTIONS_PATH;
  if (envPath) {
    const resolved = path.resolve(path.join(__dirname, '../..'), envPath);
    if (fs.existsSync(resolved)) return resolved;
  }
  return DEFAULT_INSTRUCTIONS_FILE;
}

function loadSystemInstructions() {
  const filePath = getInstructionsPath();
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    console.error('[aiConcierge] Failed to read instructions file:', err.message);
    return 'You are Folio Concierge, the reading guide for Folio Books.';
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
// Catalog tool execution (strictly real Folio catalog books)
// ---------------------------------------------------------------------------
async function executeSearchBooks({ query, mood, genre, maxPages }, catalogMap) {
  const searchTerms = [query, genre, mood]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const q = searchTerms[0] || 'classic literature';

  let results = [];
  try {
    if (/manga|anime|comic|graphic novel|shonen|seinen|shojo/i.test(`${q} ${genre || ''}`)) {
      results = await mangaDetector.getMangaCatalog(8);
    } else {
      results = await openLibraryService.searchBooks(q, 10);
      if ((!results || results.length < 3) && genre) {
        const slug = String(genre).toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const bySubj = await openLibraryService.getBooksBySubject(slug, 8);
        results = [...(results || []), ...(bySubj || [])];
      }
    }
  } catch (err) {
    console.warn('[aiConcierge] searchBooks error:', err.message);
  }

  const deduped = [];
  const seen = new Set();
  for (const b of results || []) {
    const id = b.olid || b.title;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const entry = {
      id: String(b.olid || b.title),
      olid: String(b.olid || b.title),
      title: b.title,
      author: b.author || 'Unknown Author',
      coverUrl: b.coverUrl || null,
      firstPublishYear: b.firstPublishYear || null,
      isManga: Boolean(b.isManga),
      estimatedPages: b.totalChapters ? `${b.totalChapters} chapters` : maxPages ? `~${Math.min(Number(maxPages) || 220, 240)} pages` : null,
    };
    catalogMap.set(entry.id.toLowerCase(), entry);
    catalogMap.set(entry.title.toLowerCase(), entry);
    deduped.push(entry);
  }

  return deduped.slice(0, 8).map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    firstPublishYear: b.firstPublishYear,
    isManga: b.isManga,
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
          'Find real books in Folio Books catalog. Always call this before recommending any book.',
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
        description: 'Open the Folio book reader directly on a catalog book by its catalog id.',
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
            generationConfig: { temperature: 0.35 },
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
            reply: textReply || 'Here are the best matches from the Folio catalog.',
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
    catalogContext = `\n\n[LIVE FOLIO CATALOG RESULTS FOR THIS QUERY]\n${JSON.stringify(found, null, 2)}`;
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
              'Here are the best matches from the Folio catalog.',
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
        reply: 'Here are the books I found in the Folio catalog.',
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

  return {
    needsApiKey: false,
    provider,
    reply: outcome.reply,
    recommendedBooks,
    actions: outcome.actions,
  };
}

module.exports = {
  getConciergeConfig,
  chatWithConcierge,
  PLACEHOLDER_KEY,
};
