const openLibraryService = require('../services/openLibraryService');
const gutenbergService = require('../services/gutenbergService');
const progressService = require('../services/progressService');
const archiveBookFinder = require('../services/archiveBookFinder');
const mangaDetector = require('../services/mangaDetector');
const pdfStreamCache = require('../services/pdfStreamCache');

const getTrendingBooks = async (req, res) => {
  try {
    const books = await openLibraryService.getBooksBySubject('featured_this_month', 5);
    res.json(books);
  } catch (error) {
    console.error('Error fetching trending books:', error);
    res.status(500).json({ error: 'Failed to fetch trending books', message: error.message });
  }
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const getRecommendations = async (req, res) => {
  try {
    const seedTitle = String(req.query.seedTitle || '').trim();
    const seedAuthor = String(req.query.seedAuthor || '').trim();
    const seedOlid = String(req.query.seedOlid || '').trim();
    const isManga =
      req.query.isManga === '1' ||
      req.query.isManga === 'true' ||
      UUID_RE.test(seedOlid);
    const limit = Math.min(8, Math.max(1, parseInt(req.query.limit, 10) || 4));
    const excludeTitles = String(req.query.exclude || '')
      .split('||')
      .map((s) => s.trim())
      .filter(Boolean);

    if (isManga) {
      const mangaData = await mangaDetector.getMangaRecommendations({
        seedTitle,
        seedOlid,
        excludeTitles,
        limit,
      });
      return res.json(mangaData);
    }

    const data = await openLibraryService.getRecommendations({
      seedTitle,
      seedAuthor,
      excludeTitles,
      limit,
    });
    res.json(data);
  } catch (error) {
    console.error('Error fetching recommendations:', error);
    res.status(500).json({ error: 'Failed to fetch recommendations', message: error.message });
  }
};

const getBooksByCategory = async (req, res) => {
  try {
    const { categoryName } = req.params;
    const limit = parseInt(req.query.limit) || 18;
    
    // Map categories to Open Library subject slugs
    const categoryMapping = {
      'fiction': 'fiction',
      'science': 'science',
      'history': 'history',
      'philosophy': 'philosophy',
      'art': 'art',
      'non-fiction': 'nonfiction',
      'bestsellers': 'new_york_times_bestseller',
      'international-bestsellers': 'new_york_times_bestseller',
      'new-arrivals': 'new_arrivals',
      'staff-picks': 'classic_literature',
      'award-winning': 'literary_prizes',
      'manga-graphic-novels': 'manga'
    };

    if (categoryName.toLowerCase() === 'manga-graphic-novels' || categoryName.toLowerCase() === 'manga') {
      try {
        const mangaList = await mangaDetector.getMangaCatalog(limit);
        if (mangaList.length) return res.json(mangaList);
      } catch (mangaErr) {
        console.warn('MangaDex catalog fallback to OpenLibrary:', mangaErr.message);
      }
    }

    const slug = categoryMapping[categoryName.toLowerCase()] || categoryName.toLowerCase().replace(/[^a-z0-9]+/g, '_');

    const books = await openLibraryService.getBooksBySubject(slug, limit);
    res.json(books);
  } catch (error) {
    console.error(`Error fetching books for category ${req.params.categoryName}:`, error);
    res.status(500).json({ error: 'Failed to fetch category books', message: error.message });
  }
};

const searchBooks = async (req, res) => {
  try {
    const { q } = req.query;
    if (!q) {
      return res.status(400).json({ error: 'Search query "q" is required' });
    }

    const rawQ = String(q).trim();
    const isGenericMangaQuery = /^(manga|mangas|manhwa|manhua|webtoon|webtoons|japanese manga|english manga)$/i.test(rawQ);

    // If the user explicitly searched "manga" / "manhwa", serve verified MangaDex series directly
    if (isGenericMangaQuery) {
      const mangaOnly = await mangaDetector.searchManga(rawQ, 16);
      return res.json(mangaOnly.map(({ _matchScore, _exact, ...rest }) => rest));
    }

    // Search MangaDex (for manga series) and Internet Archive (for books) in parallel with hard 3.4s cap
    const withCap = (p, ms, fb) =>
      Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(fb), ms))]);

    const [mangaSettled, booksSettled] = await Promise.allSettled([
      withCap(mangaDetector.searchManga(rawQ, 8), 3500, []),
      withCap(openLibraryService.searchBooks(rawQ, 16), 6500, []),
    ]);

    const rawMangaResults = mangaSettled.status === 'fulfilled' ? mangaSettled.value || [] : [];
    const bookResults = booksSettled.status === 'fulfilled' ? booksSettled.value || [] : [];

    // Filter out incidental MangaDex anthology/biography hits whose visible title doesn't match the query
    // (e.g. "Comic Edition: World..." showing up when searching "anne frank")
    const qTokensForManga = rawQ
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const mangaResults = rawMangaResults.filter((m) => {
      const mTitleLow = String(m.title || '').toLowerCase();
      const mAuthorLow = String(m.author || '').toLowerCase();
      if (!qTokensForManga.length) return true;
      return qTokensForManga.some((tok) => mTitleLow.includes(tok) || mAuthorLow.includes(tok));
    });

    // Compact alphanumeric helper (normalizes × -> x, strips punctuation/spaces) to strip ALL OpenLibrary
    // tankobon/volume duplicates ("Spy x Family, Vol. 1", "Attack on Titan, Vol. 1") when MangaDex matched the series
    const toCompact = (s) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[×✕✖]/g, 'x')
        .replace(/[^a-z0-9]/g, '');

    const mangaCompactStems = [
      ...new Set(
        mangaResults
          .flatMap((m) => [toCompact(m.title), ...(m.altCompacts || [])])
          .filter((s) => s && s.length >= 4)
      ),
    ];

    const filteredBooks = bookResults.filter((b) => {
      if (b.isManga) return false;
      // Strip trailing ", Vol. 1" / "Volume 2" before comparing against MangaDex series stems
      const baseBookTitle = String(b.title || '').replace(/(?:[,\s(–—-]+)(?:vol(?:ume)?|tome|book|ch(?:apter)?)\.?\s*#?\d+.*$/i, '');
      const bCompact = toCompact(baseBookTitle);
      if (!bCompact) return false;
      const isDuplicateOfManga = mangaCompactStems.some(
        (stem) => bCompact === stem || bCompact.startsWith(stem) || bCompact.replace(/x/g, '') === stem.replace(/x/g, '')
      );
      return !isDuplicateOfManga;
    });

    const cleanManga = mangaResults.map(({ _matchScore, _exact, altCompacts, ...rest }) => rest);

    // Put exact/high-confidence MangaDex matches first ONLY when the visible manga title strongly matches
    const hasStrongMangaHit = mangaResults.some((m) => {
      const mLow = String(m.title || '').toLowerCase();
      return (
        (m._exact || (m._matchScore || 0) >= 60) &&
        (mLow.includes(rawQ.toLowerCase()) ||
          (qTokensForManga.length > 0 && qTokensForManga.every((t) => mLow.includes(t))))
      );
    });
    const combined = hasStrongMangaHit
      ? [...cleanManga, ...filteredBooks]
      : [...filteredBooks.slice(0, 6), ...cleanManga, ...filteredBooks.slice(6)];

    res.json(combined);
  } catch (error) {
    console.error('Error searching books:', error);
    res.status(500).json({ error: 'Failed to search books', message: error.message });
  }
};

const getReadingUrls = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, author } = req.query;

    if (!title) {
      return res.status(400).json({ error: 'Book title is required in query params' });
    }

    const urls = await gutenbergService.getGutenbergUrls(title, author);
    if (!urls) {
      return res.status(404).json({ error: 'Book reading formats not found on Gutenberg' });
    }

    res.json(urls);
  } catch (error) {
    console.error('Error fetching reading URLs:', error);
    res.status(500).json({ error: 'Failed to fetch reading URLs', message: error.message });
  }
};

const getTextContent = async (req, res) => {
  try {
    const { textUrl } = req.query;
    if (!textUrl) {
        return res.status(400).json({ error: 'textUrl query param is required' });
    }
    const text = await gutenbergService.getGutenbergText(textUrl);
    res.send(text);
  } catch (error) {
      console.error('Error fetching text content:', error);
      res.status(500).json({ error: 'Failed to fetch text content', message: error.message });
  }
}

// Lightweight single-item Internet Archive PDF verifier for Phase 2 Search background URL locking
const verifyIaItem = async (req, res) => {
  try {
    const iaId = String(req.query.iaId || '').trim();
    if (!iaId) {
      return res.status(400).json({ available: false, error: 'iaId is required' });
    }
    const live = await archiveBookFinder.resolveIaItemLive(iaId);
    if (!live || !live.pdfUrl || (live.pageCount && live.pageCount < 25)) {
      return res.json({ available: false, iaId });
    }
    return res.json({
      available: true,
      iaId: live.iaId,
      pdfUrl: live.pdfUrl,
      pageCount: live.pageCount || null,
    });
  } catch (error) {
    return res.json({ available: false });
  }
};

// Detect + verify (deterministic bookDetector / mangaDetector, no LLM) the correct edition for a book or manga
const resolveArchiveBook = async (req, res) => {
  try {
    const { title, author, olid, iaId, lang, type, includePages, chapterIds } = req.query;
    if (!title && !chapterIds && !iaId) {
      return res.status(400).json({ error: 'title or chapterIds query param is required' });
    }
    if (type === 'manga') {
      const mangaResult = await mangaDetector.findManga({
        title: title || 'Manga',
        author,
        olid,
        includePages: includePages === 'true' || includePages === '1',
        chapterIds: chapterIds || null,
      });
      // Always return MangaDex result directly for actual MangaDex series / chapter requests (never fall through to non-MangaDex sources).
      // Only fall through to regular book resolution if an OpenLibrary book (OL...M/W) was mis-routed with ?type=manga and didn't match MangaDex.
      const isOpenLibraryBookId = Boolean(olid && /^OL\d+[MW]$/i.test(olid));
      if (mangaResult.status === 'available' || chapterIds || mangaResult.matchedMangaDexSeries || !isOpenLibraryBookId) {
        return res.json(mangaResult);
      }
    }

    // Fast-path: if an Internet Archive identifier (`iaId` or non-OpenLibrary `olid`) was supplied directly, resolve its PDF in ~300ms
    const candidateIaId =
      iaId ||
      (olid && olid !== 'unknown' && !/^OL\d+[MW]$/i.test(olid) && !UUID_RE.test(olid) ? olid : null);
    if (candidateIaId) {
      const directLive = await archiveBookFinder.resolveIaItemLive(candidateIaId);
      if (directLive && directLive.pdfUrl) {
        return res.json({
          status: 'available',
          format: 'pdf',
          source: 'archive',
          identifier: directLive.iaId,
          title: title || candidateIaId,
          creator: author || '',
          language: 'eng',
          pageCount: directLive.pageCount || null,
          pdf: { url: directLive.pdfUrl },
          verification: {
            approved: true,
            confidence: 0.96,
            reason: 'Verified Internet Archive edition',
          },
        });
      }
    }
    const result = await archiveBookFinder.findBook({
      title,
      author,
      olid,
      lang: 'eng', // English only — ignore any other requested language
    });

    // If no freely downloadable Internet Archive PDF was verified, fall back to Gutendex (Project Gutenberg)
    if (result.status !== 'available') {
      const gutenberg = await gutenbergService.getGutenbergUrls(title, author);
      if (gutenberg && gutenberg.textUrl) {
        return res.json({
          status: 'available',
          format: 'text',
          source: 'gutenberg',
          identifier: `gutenberg-${gutenberg.gutenbergId}`,
          title: gutenberg.title,
          creator: gutenberg.author,
          language: 'eng',
          textUrl: gutenberg.textUrl,
          epubUrl: gutenberg.epubUrl,
          verification: {
            approved: true,
            confidence: gutenberg.confidence,
            reason: `Verified English public-domain edition on Project Gutenberg (#${gutenberg.gutenbergId})`,
          },
        });
      }
    }

    // Pre-warm the verified PDF into localhost RAM immediately while user views BookDetail
    if (result.status === 'available' && result.pdf?.url) {
      pdfStreamCache.warmPdf(result.pdf.url);
    }

    res.json(result);
  } catch (error) {
    console.error('Error resolving archive book:', error);
    res.status(500).json({ status: 'error', error: 'Failed to resolve book', message: error.message });
  }
};

const saveProgress = async (req, res) => {
  try {
    const { bookId, progress } = req.body;
    if (!bookId || progress === undefined) {
      return res.status(400).json({ error: 'bookId and progress are required' });
    }

    progressService.saveProgress(bookId, progress);
    res.json({ success: true });
  } catch (error) {
    console.error('Error saving progress:', error);
    res.status(500).json({ error: 'Failed to save progress', message: error.message });
  }
};

const getProgress = async (req, res) => {
  try {
    const { bookId } = req.params;
    const progress = progressService.getProgress(bookId);
    res.json({ progress });
  } catch (error) {
    console.error('Error getting progress:', error);
    res.status(500).json({ error: 'Failed to get progress', message: error.message });
  }
};

module.exports = {
  getTrendingBooks,
  getRecommendations,
  getBooksByCategory,
  searchBooks,
  verifyIaItem,
  getReadingUrls,
  getTextContent,
  resolveArchiveBook,
  saveProgress,
  getProgress
};
