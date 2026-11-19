/**
 * bookDetector.js
 * ---------------------------------------------------------------------------
 * Deterministic (NO LLM) detection logic that decides whether an Internet
 * Archive candidate is the CORRECT book before it is served to the reader.
 *
 * It replaces the old Gemini-based verifier agent. Every decision is made
 * from hard evidence:
 *
 *   1. Title      - token similarity, exact main-title match, title present
 *                   on the scanned title page (OCR text)
 *   2. Author     - author surname in IA `creator` metadata or in the OCR text
 *   3. Not-the-work filters - study guides, summaries, criticism, abridged /
 *                   retold / graded readers, anthologies / omnibus / complete
 *                   works, plays / comics / audiobooks, sequels & part volumes
 *   4. Language   - detected from the real OCR body text (stop-word model and
 *                   script detection), metadata only as a fallback
 *   5. Pages      - scanned image count vs OpenLibrary's expected page count
 *
 * Output is a verdict per candidate with a confidence score and a readable
 * reason, plus the list of approved candidates sorted best-first.
 *
 * This file is pure logic (no network calls) so it is easy to unit-test.
 * ---------------------------------------------------------------------------
 */

const MIN_CONFIDENCE = 0.6;

// ===========================================================================
// Text normalisation
// ===========================================================================
const TITLE_STOPWORDS = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'by', 'with', 'at']);

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleTokens(s) {
  return normText(s).split(' ').filter((w) => w && !TITLE_STOPWORDS.has(w));
}

function firstOf(v) {
  return Array.isArray(v) ? v[0] : v;
}

function mainTitleOf(title) {
  // Strip subtitles: "Title: Subtitle", "Title (Series #2)", "Title - Subtitle", "Title / Author"
  const t = String(firstOf(title) || '');
  return t.split(/\s[-–—]\s|[:(;/]/)[0].trim() || t.trim();
}

// ===========================================================================
// Language
// ===========================================================================
const LANG_ALIASES = {
  eng: ['eng', 'en', 'english'],
  spa: ['spa', 'es', 'spanish', 'español', 'espanol', 'castellano'],
  fre: ['fre', 'fra', 'fr', 'french', 'français', 'francais'],
  ger: ['ger', 'deu', 'de', 'german', 'deutsch'],
  ita: ['ita', 'it', 'italian', 'italiano'],
  por: ['por', 'pt', 'portuguese', 'português', 'portugues'],
  dut: ['dut', 'nld', 'nl', 'dutch'],
  rus: ['rus', 'ru', 'russian'],
  hin: ['hin', 'hi', 'hindi'],
  ara: ['ara', 'ar', 'arabic'],
  jpn: ['jpn', 'ja', 'japanese'],
  chi: ['chi', 'zho', 'zh', 'chinese'],
  tur: ['tur', 'tr', 'turkish', 'türkçe', 'turkce'],
};

const LANG_NAMES = {
  eng: 'English', spa: 'Spanish', fre: 'French', ger: 'German', ita: 'Italian', por: 'Portuguese',
  dut: 'Dutch', rus: 'Russian', hin: 'Hindi', ara: 'Arabic', jpn: 'Japanese', chi: 'Chinese', tur: 'Turkish',
};
const langName = (code) => LANG_NAMES[code] || code || 'unknown';

function normalizeLang(value) {
  if (!value) return null;
  const s = String(value).trim().toLowerCase();
  for (const [code, aliases] of Object.entries(LANG_ALIASES)) {
    if (aliases.includes(s)) return code;
  }
  return s.slice(0, 3);
}

function langList(value) {
  const arr = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(arr.flatMap((v) => String(v).split(/[;,/]/)).map(normalizeLang).filter(Boolean))];
}

// Very common function words per language — used to detect the language of OCR text.
const STOPWORDS = {
  eng: ['the', 'and', 'of', 'to', 'in', 'was', 'he', 'she', 'it', 'that', 'you', 'is', 'for', 'with', 'his', 'her', 'had', 'on', 'as', 'said', 'they', 'but', 'not', 'at'],
  spa: ['el', 'la', 'de', 'que', 'y', 'en', 'los', 'se', 'del', 'las', 'un', 'por', 'con', 'una', 'su', 'para', 'es', 'al', 'lo', 'como', 'pero', 'muy'],
  fre: ['le', 'la', 'de', 'et', 'les', 'des', 'est', 'un', 'une', 'du', 'que', 'il', 'elle', 'dans', 'pas', 'pour', 'qui', 'sur', 'au', 'avec', 'mais', 'nous'],
  ger: ['der', 'die', 'und', 'das', 'ist', 'nicht', 'ein', 'eine', 'zu', 'den', 'sie', 'es', 'mit', 'sich', 'auf', 'dem', 'ich', 'des', 'auch', 'war', 'aber'],
  ita: ['il', 'di', 'che', 'e', 'la', 'per', 'un', 'non', 'una', 'del', 'sono', 'della', 'con', 'gli', 'le', 'si', 'da', 'lo', 'nel', 'ma', 'anche'],
  por: ['o', 'de', 'que', 'e', 'do', 'da', 'em', 'um', 'para', 'com', 'não', 'uma', 'os', 'no', 'se', 'na', 'por', 'mais', 'as', 'dos', 'ele', 'ela'],
  dut: ['de', 'het', 'een', 'en', 'van', 'ik', 'te', 'dat', 'die', 'in', 'is', 'niet', 'zijn', 'op', 'aan', 'met', 'als', 'voor', 'hij', 'maar'],
  tur: ['ve', 'bir', 'bu', 'da', 'de', 'ne', 'için', 'ile', 'o', 'çok', 'ben', 'sen', 'gibi', 'daha', 'kadar', 'diye', 'ama', 'onu', 'şey', 'değil'],
};

function detectLanguage(text) {
  const words = (text || '').toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 25) return { lang: null, confidence: 0 };

  const letters = (text.match(/\p{L}/gu) || []).length || 1;
  const latin = (text.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  if (latin / letters < 0.5) {
    // Mostly non-Latin script (Cyrillic, Devanagari, CJK, Arabic...)
    if (/\p{Script=Cyrillic}/u.test(text)) return { lang: 'rus', confidence: 0.6 };
    if (/\p{Script=Devanagari}/u.test(text)) return { lang: 'hin', confidence: 0.6 };
    if (/\p{Script=Arabic}/u.test(text)) return { lang: 'ara', confidence: 0.6 };
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return { lang: 'jpn', confidence: 0.6 };
    if (/\p{Script=Han}/u.test(text)) return { lang: 'chi', confidence: 0.5 };
    return { lang: null, confidence: 0 };
  }

  const scores = Object.entries(STOPWORDS).map(([lang, list]) => {
    const set = new Set(list);
    return [lang, words.filter((w) => set.has(w)).length / words.length];
  }).sort((a, b) => b[1] - a[1]);

  const [best, bestScore] = scores[0];
  const secondScore = scores[1][1];
  if (bestScore < 0.04) return { lang: null, confidence: 0 }; // OCR garbage
  return { lang: best, confidence: +Math.min(1, (bestScore - secondScore) / bestScore + 0.2).toFixed(2) };
}

/**
 * Detect language from the BODY of the book, not the front matter — a
 * translation often has an English title page / copyright notice.
 */
function detectBodyLanguage(textSample) {
  const text = textSample || '';
  const body = text.length > 5000 ? text.slice(3000) : text;
  const fromBody = detectLanguage(body);
  if (fromBody.lang) return fromBody;
  return detectLanguage(text);
}

// ===========================================================================
// Title / author / pages
// ===========================================================================

/** 0..1 — how well the IA title matches the wanted title. */
function titleSimilarity(expected, actual) {
  const e = titleTokens(expected);
  const a = new Set(titleTokens(firstOf(actual)));
  if (!e.length || !a.size) return 0;
  const hits = e.filter((w) => a.has(w)).length;
  const recall = hits / e.length; // how much of the wanted title is present
  const precision = hits / a.size; // penalise anthologies / different books
  return +(0.7 * recall + 0.3 * precision).toFixed(3);
}

/** Best similarity between wanted (full / main) title and IA (full / main) title. */
function bestTitleScore(ctx, iaTitle) {
  const wanted = [ctx.title, ctx.mainTitle || mainTitleOf(ctx.title)];
  const actual = [firstOf(iaTitle), mainTitleOf(iaTitle)];
  let best = 0;
  for (const w of wanted) for (const a of actual) best = Math.max(best, titleSimilarity(w, a));
  return best;
}

function exactMainTitle(ctx, iaTitle) {
  const strip = (s) => normText(s).replace(/^(the|a|an)\s+/, '');
  return !!strip(mainTitleOf(iaTitle)) && strip(mainTitleOf(iaTitle)) === strip(ctx.mainTitle || mainTitleOf(ctx.title));
}

const PLACEHOLDER_CREATORS = new Set([
  'me', 'unknown', 'anon', 'anonymous', 'none', 'na', 'n a', 'various', 'uploader', 'user', 'admin', 'staff',
]);

function authorLastName(author) {
  if (!author || /unknown/i.test(author)) return null;
  const firstAuthor = String(author).split(/[;|]/)[0];
  const parts = normText(firstAuthor).split(' ').filter((p) => p.length > 1);
  return parts.length ? parts[parts.length - 1] : null;
}

function authorSurnames(author) {
  if (!author || /unknown/i.test(author)) return [];
  return String(author)
    .split(/[;|]/)
    .map((a) => {
      const parts = normText(a).split(' ').filter((p) => p.length > 1);
      return parts.length ? parts[parts.length - 1] : null;
    })
    .filter(Boolean);
}

/** true / false / null (unknown) */
function authorMatches(author, creator) {
  const surnames = authorSurnames(author);
  const creators = normText([].concat(creator || []).join(' '));
  if (!surnames.length || !creators || PLACEHOLDER_CREATORS.has(creators)) return null;
  const creatorWords = new Set(creators.split(' '));
  return surnames.some((last) => creatorWords.has(last));
}

const MIN_BOOK_PAGES = 25;

/** Scanned books have covers/blank pages, so allow a generous window — but never accept short clips (<25 pages). */
function pageCheck(expectedPages, imagecount) {
  const exp = Number(expectedPages) || 0;
  const got = Number(imagecount) || 0;
  if (!got) return { ok: null, expected: exp || null, actual: null, ratio: null };
  // Reject short clips / samples / excerpts (< 25 pages) unless the work itself is known to be very short
  if (got < MIN_BOOK_PAGES && (!exp || exp >= 35)) {
    return { ok: false, clip: true, expected: exp || null, actual: got, ratio: exp ? +(got / exp).toFixed(2) : null };
  }
  if (!exp) return { ok: true, expected: null, actual: got, ratio: null };
  const ratio = +(got / exp).toFixed(2);
  const ok = got >= Math.max(MIN_BOOK_PAGES, exp * 0.65) && got <= exp * 1.8 + 30;
  return { ok, expected: exp, actual: got, ratio };
}

// ===========================================================================
// "Not the work itself" detection
// ===========================================================================
// Each rule is tested against the normalised IA title. A rule is skipped when
// the wanted title itself matches it (e.g. the user really wants "The Complete
// Works of Shakespeare" or "Dubliners: Stories").
const NOT_THE_WORK_RULES = [
  { kind: 'study guide', hard: true, re: /\b(study guide|study guides|sparknotes|spark notes|cliffs ?notes|cliff s notes|york notes|monarch notes|coles notes|maxnotes|max notes|barron s book notes|book notes|notes on|reader s guide|readers guide|teacher s guide|teachers guide|teaching guide|lesson plans?|workbook|study questions|literature guide|novel units|quick ?study|exam notes)\b/ },
  { kind: 'summary / criticism', hard: true, re: /\b(summary|summaries|synopsis|digest|criticism|critical essays|critical companion|critical insights|critical interpretations|casebook|twentieth century (views|interpretations)|modern critical (views|interpretations)|bloom s|companion to|a study of|an analysis of|analysis of|commentary on|introduction to|the making of|reading guide|essays on|a guide to|guide to)\b/ },
  { kind: 'abridged / adapted edition', hard: true, re: /\b(abridged|condensed|retold|retelling|adapted|adaptation|simplified|graded reader|easy reader|penguin readers|oxford bookworms|macmillan readers|cambridge readers|longman (classics|readers)|for (young )?(children|kids|young readers)|junior (classics|library)|illustrated classics|classics illustrated|step into classics)\b/ },
  { kind: 'collection / omnibus', hard: true, re: /\b(complete works|collected works|selected works|works of|omnibus|anthology|boxed set|box set|trilogy|tetralogy|quartet|complete novels|collected novels|three novels|four novels|two novels|novels of|and other (stories|tales|novels|writings|works|poems)|selected (stories|tales|writings))\b/ },
  { kind: 'play / audio format', hard: true, re: /\b(a play|play in (one|two|three|four|five) acts|dramati[sz]ed|dramati[sz]ation|screenplay|stage adaptation|musical|libretto|audiobook|audio book|sound recording)\b/ },
  { kind: 'comic / manga format', hard: true, comicRule: true, re: /\b(graphic novel|comic|comics|manga|manhwa|manhua)\b/ },
  { kind: 'language-learning edition', hard: true, re: /\b(bilingual|parallel text|dual language|side by side|vocabulary|with (english )?translation)\b/ },
  { kind: 'sequel / part volume', hard: false, re: /\b(vol|volume|tome|band|part|book|livre|tomo)\s+([0-9]+|[ivx]+|one|two|three|four|five|second|third)\b|\b(sequel|continuation|further adventures|returns)\b/ },
];

function notTheWorkFlags(ctx, iaTitle, titlePageText, fromOL = false) {
  const ia = normText(firstOf(iaTitle));
  const wanted = normText(ctx.title);
  const page = normText(titlePageText || '').slice(0, 1500);
  const flags = [];

  for (const rule of NOT_THE_WORK_RULES) {
    if (rule.comicRule && ctx.allowComic) continue;
    if (rule.re.test(wanted)) continue; // the reader asked for exactly this kind of book
    if (rule.re.test(ia)) {
      flags.push({ kind: rule.kind, hard: rule.hard, where: 'title', match: ia.match(rule.re)[0] });
    } else if (rule.kind === 'study guide' && rule.re.test(page)) {
      // Study-aid publishers print their brand on the title page even when IA metadata is generic.
      flags.push({ kind: rule.kind, hard: true, where: 'title page', match: page.match(rule.re)[0] });
    }
  }

  // Extra numbers in the IA main title the user didn't ask for (e.g. "Dune 2", "Rocky III")
  const wantedTok = new Set(titleTokens(ctx.title));
  const extraNumbers = titleTokens(mainTitleOf(iaTitle)).filter((t) => /^([0-9]{1,2}|ii|iii|iv|vi|vii|viii|ix)$/.test(t) && !wantedTok.has(t));
  if (extraNumbers.length) flags.push({ kind: 'sequel / part volume', hard: false, where: 'title', match: extraNumbers.join(' ') });

  // Extra meaningful words in the IA main title => probably a different book
  // ("Dune Messiah" vs "Dune", "Pride and Prejudice and Zombies" vs "Pride and Prejudice").
  // OpenLibrary-linked scans are known editions of the work, so only a soft flag for them.
  const authorTok = new Set(titleTokens(ctx.author || ''));
  const wantedMain = titleTokens(ctx.mainTitle || mainTitleOf(ctx.title));
  const extraWords = titleTokens(mainTitleOf(iaTitle)).filter((t) => !wantedTok.has(t) && !authorTok.has(t)
    && !BENIGN_TITLE_WORDS.has(t) && !/^[0-9]+$/.test(t) && !/^([ivx]+)$/.test(t) && t.length > 1);
  if (extraWords.length && wantedMain.length) {
    const hard = !fromOL && (extraWords.length >= 2 || extraWords.length / wantedMain.length >= 0.5);
    flags.push({ kind: 'different title', hard, where: 'title', match: extraWords.join(' ') });
  }

  return flags;
}

// Words that may appear in an edition's title without making it a different book.
const BENIGN_TITLE_WORDS = new Set([
  'novel', 'roman', 'novela', 'romanzo', 'edition', 'ed', 'illustrated', 'annotated', 'unabridged', 'complete',
  'classic', 'classics', 'library', 'edited', 'introduction', 'notes', 'text', 'new', 'revised', 'original',
  'penguin', 'signet', 'bantam', 'everyman', 'modern', 'oxford', 'world', 'wordsworth', 'dover',
  'vintage', 'collins', 'harper', 'perennial', 'books', 'book', 'edicion', 'edition', 'ausgabe', 'version',
  // volume words are judged by the "sequel / part volume" rule + page count instead
  'vol', 'volume', 'volumes', 'part', 'tome', 'tomo', 'band', 'livre',
]);

// ===========================================================================
// Evidence from the scanned text
// ===========================================================================
function textEvidence(ctx, textSample) {
  const titlePage = normText((textSample || '').slice(0, 4000));
  const words = new Set(titlePage.split(' '));
  const mainTok = titleTokens(ctx.mainTitle || mainTitleOf(ctx.title));
  const phrase = normText(ctx.mainTitle || mainTitleOf(ctx.title));
  const tokenHits = mainTok.length ? mainTok.filter((t) => words.has(t)).length / mainTok.length : 0;
  const surnames = authorSurnames(ctx.author);

  return {
    hasText: titlePage.length > 200,
    titleInText: !!phrase && (titlePage.includes(phrase) || tokenHits >= 0.8),
    authorInText: surnames.length > 0 && surnames.some((last) => words.has(last)),
  };
}

// ===========================================================================
// Pre-filter + pre-score (used on raw search results, before deep inspection)
// ===========================================================================
function preScore(doc, ctx) {
  const titleScore = bestTitleScore(ctx, doc.title);
  const authorOk = authorMatches(ctx.author, doc.creator);
  const metaLanguages = langList(doc.language);
  const langOk = metaLanguages.length ? metaLanguages.includes(ctx.lang) : null;
  const pages = pageCheck(ctx.expectedPages, doc.imagecount);
  const flags = notTheWorkFlags(ctx, doc.title, '', !!doc._fromOL);

  let score = titleScore * 50;
  if (exactMainTitle(ctx, doc.title)) score += 10;
  if (authorOk === true) score += 20;
  else if (authorOk === false) score -= 25;
  if (langOk === true) score += 15;
  else if (langOk === false) score -= 40;
  if (pages.ok === true) score += 10;
  else if (pages.ok === false) score -= 10;
  if (doc._fromOL) score += 15;
  score -= flags.filter((f) => f.hard).length * 30 + flags.filter((f) => !f.hard).length * 10;
  score += Math.min(5, Math.log10((Number(doc.downloads) || 0) + 1));

  return { score: +score.toFixed(2), titleScore, authorOk, metaLanguages, langOk, pages, flags };
}

/** Cheap rejection before any network inspection. Returns a reason or null. */
function prefilterReason(c) {
  const title = firstOf(c.doc.title);
  if (c.titleScore < 0.5) return `title mismatch ("${title}")`;
  if (c.langOk === false) return `wrong language (${c.metaLanguages.join(', ')})`;
  if (c.authorOk === false && !c.doc._fromOL) return `wrong author (${[].concat(c.doc.creator || []).join(', ')})`;
  const hard = c.flags?.find((f) => f.hard);
  if (hard) return `${hard.kind}, not the book itself ("${title}")`;
  return null;
}

// ===========================================================================
// Final verdict for a deeply-inspected candidate
// ===========================================================================
/**
 * @param ctx  {title, mainTitle, author, lang, expectedPages}
 * @param c    inspected candidate {identifier, iaTitle, creator, metaLanguages, imagecount, textSample, _fromOL|doc._fromOL}
 */
function evaluateCandidate(ctx, c) {
  const fromOL = !!(c._fromOL || c.doc?._fromOL);
  const titleScore = bestTitleScore(ctx, c.iaTitle);
  const exact = exactMainTitle(ctx, c.iaTitle);
  const ev = textEvidence(ctx, c.textSample);
  const flags = notTheWorkFlags(ctx, c.iaTitle, c.textSample, fromOL);
  const pages = pageCheck(ctx.expectedPages, c.imagecount);
  const detected = detectBodyLanguage(c.textSample);
  const metaLanguages = c.metaLanguages || [];

  // --- 1. Correct book --------------------------------------------------
  const authorMeta = authorMatches(ctx.author, c.creator);
  // creator may list only an editor/translator/illustrator: accept if the OCR title page names the author
  const authorOk = authorMeta === true || (authorMeta !== true && ev.authorInText) ? true : authorMeta;
  const titleOk = titleScore >= 0.6 || (titleScore >= 0.5 && ev.titleInText);
  const hardFlag = flags.find((f) => f.hard);
  const softFlags = flags.filter((f) => !f.hard);

  const reasons = [];
  if (!titleOk) reasons.push(`title "${firstOf(c.iaTitle)}" does not match`);
  if (authorOk === false) reasons.push(`author not found (creator: ${[].concat(c.creator || []).join('; ') || 'none'})`);
  if (hardFlag) reasons.push(`${hardFlag.kind} ("${hardFlag.match}" in ${hardFlag.where})`);
  if (ev.hasText && !ev.titleInText && titleScore < 0.8) reasons.push('title not found on the scanned title page');

  const correctBook = titleOk && authorOk !== false && !hardFlag && !(ev.hasText && !ev.titleInText && titleScore < 0.8);

  // --- 2. Correct language ---------------------------------------------
  let correctLanguage;
  let languageSource;
  if (detected.lang && detected.confidence >= 0.5) {
    correctLanguage = detected.lang === ctx.lang;
    languageSource = 'text';
    if (!correctLanguage) reasons.push(`text is ${langName(detected.lang)}, expected ${langName(ctx.lang)}`);
  } else if (metaLanguages.length) {
    correctLanguage = metaLanguages.includes(ctx.lang);
    languageSource = 'metadata';
    if (!correctLanguage) reasons.push(`metadata language is ${metaLanguages.map(langName).join(', ')}`);
  } else {
    correctLanguage = false; // strict language check: require text or metadata confirmation
    languageSource = 'unknown';
    reasons.push(`language could not be confirmed as ${langName(ctx.lang)}`);
  }

  // --- 3. Page count (reject clips, excerpts, and tiny sample PDFs) ------
  const tinyPdf = c.pdf?.size && c.pdf.size > 0 && c.pdf.size < 120_000;
  const extremePages = pages.clip || (pages.ratio !== null && (pages.ratio < 0.5 || pages.ratio > 3));
  // OpenLibrary-linked scans are editions of this exact work; their page counts legitimately vary,
  // but never approve a short clip (<25 pages) or tiny sample PDF.
  const pageCountOk = !tinyPdf && !pages.clip && (pages.ok !== false || (fromOL && !extremePages));
  if (!pageCountOk) {
    if (pages.clip) reasons.push(`clip / excerpt (only ${pages.actual} pages, not a full book)`);
    else if (tinyPdf) reasons.push(`sample / clip PDF (only ${Math.round(c.pdf.size / 1024)} KB)`);
    else reasons.push(`page count ${pages.actual} vs expected ${pages.expected}${pages.ratio > 1 ? ' (omnibus?)' : ' (abridged / partial?)'}`);
  }

  // Soft "sequel / volume" flag is fatal if page count explicitly failed,
  // or if we have no text confirmation from the scanned pages.
  const confirmedByText = ev.titleInText && (ev.authorInText || authorMeta === true);
  const softFatal = softFlags.length > 0 && !fromOL && (pages.ok === false || (!confirmedByText && pages.ok !== true));
  if (softFatal) {
    reasons.push(`${softFlags[0].kind} ("${softFlags[0].match}")`);
  }

  // --- Confidence --------------------------------------------------------
  let confidence = 0.2 + titleScore * 0.3;
  if (exact) confidence += 0.1;
  if (authorMeta === true) confidence += 0.12;
  else if (ev.authorInText) confidence += 0.08;
  if (ev.titleInText) confidence += 0.1;
  if (languageSource === 'text' && correctLanguage) confidence += 0.1;
  else if (languageSource === 'metadata' && correctLanguage) confidence += 0.05;
  if (pages.ok === true) confidence += 0.05;
  else if (pages.ok === false) confidence -= 0.1;
  if (fromOL) confidence += 0.08;
  if (softFlags.length && !confirmedByText) confidence -= softFlags.length * 0.1;
  else if (softFlags.length && confirmedByText) confidence -= softFlags.length * 0.03;
  confidence = +Math.max(0, Math.min(0.98, confidence)).toFixed(2);

  const approved = correctBook && correctLanguage !== false && pageCountOk && !softFatal && confidence >= MIN_CONFIDENCE;
  if (!approved && !reasons.length) reasons.push(`low confidence (${confidence})`);
  // A rejected candidate must never look more trustworthy than the approval threshold.
  if (!approved) confidence = Math.min(confidence, +(MIN_CONFIDENCE - 0.01).toFixed(2));

  const okParts = [
    exact ? 'exact title' : `title match ${Math.round(titleScore * 100)}%`,
    authorMeta === true ? 'author in metadata' : ev.authorInText ? 'author on title page' : null,
    ev.titleInText ? 'title on title page' : null,
    correctLanguage ? `${langName(ctx.lang)} (${languageSource})` : null,
    pages.ok === true && pages.expected ? `${pages.actual} pages ≈ ${pages.expected}` : pages.actual ? `${pages.actual} pages` : null,
    fromOL ? 'linked from OpenLibrary' : null,
  ].filter(Boolean);

  return {
    identifier: c.identifier,
    approved,
    correctBook,
    correctLanguage: correctLanguage !== false,
    pageCountOk,
    confidence,
    reason: approved ? okParts.join(', ') : reasons.join('; '),
    detectedLanguage: detected,
    signals: {
      titleScore, exactTitle: exact, titleInText: ev.titleInText,
      authorInMetadata: authorMeta, authorInText: ev.authorInText,
      language: detected.lang || metaLanguages[0] || null, languageSource,
      pages, fromOpenLibrary: fromOL, flags,
    },
  };
}

/**
 * Evaluate all inspected candidates.
 * @returns {{method: 'detector'|'none', verdicts: object[], approved: object[]}} `approved` sorted best-first.
 */
function verifyCandidates(ctx, candidates) {
  if (!candidates.length) return { method: 'none', verdicts: [], approved: [] };

  const verdicts = candidates.map((c) => evaluateCandidate(ctx, c));
  const scoreOf = (id) => candidates.find((c) => c.identifier === id)?.score || 0;
  const approved = verdicts
    .filter((v) => v.approved)
    .sort((a, b) => b.confidence - a.confidence || scoreOf(b.identifier) - scoreOf(a.identifier));

  console.log(`[bookDetector] approved=${approved.length}/${verdicts.length} for "${ctx.title}"`);
  return { method: 'detector', verdicts, approved };
}

module.exports = {
  MIN_CONFIDENCE,
  // main entry points
  verifyCandidates,
  evaluateCandidate,
  preScore,
  prefilterReason,
  // helpers (reused by archiveBookFinder + tests)
  normText,
  titleTokens,
  mainTitleOf,
  normalizeLang,
  langList,
  langName,
  detectLanguage,
  detectBodyLanguage,
  titleSimilarity,
  bestTitleScore,
  exactMainTitle,
  authorLastName,
  authorMatches,
  pageCheck,
  notTheWorkFlags,
  textEvidence,
};
