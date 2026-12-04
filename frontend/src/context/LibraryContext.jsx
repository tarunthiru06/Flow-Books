import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  evictCachedAvailability,
  getCachedAvailability,
  warmBookPdf,
} from '../services/api';

const STORAGE_KEY = 'folio_guest_library_v1';

const LibraryContext = createContext();

export function useLibrary() {
  return useContext(LibraryContext);
}

function makeBookKey(olid, title) {
  if (olid && olid !== 'unknown') return `id:${String(olid).toLowerCase()}`;
  return `title:${String(title || '').trim().toLowerCase()}`;
}

export function getLocalDateKey(ts = Date.now()) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Removes all temporary direct reading URLs when a book is completed
 * or moved out of "Currently Reading".
 */
function stripTemporaryUrls(book) {
  if (!book || typeof book !== 'object') return book;
  const {
    directPdfUrl,
    directTextUrl,
    directReadUrl,
    directChapterId,
    directVolume,
    directChapterNum,
    pdfUrl,
    textUrl,
    iaId,
    readFormat,
    tempUrlStoredAt,
    ...cleanBook
  } = book;
  return cleanBook;
}

function emptyState() {
  return {
    dirty: false,
    savedBooks: [],
    readingBooks: [],
    completedBooks: [],
    bookPositions: {},
    tempReadingUrls: {},
    readingActivity: {},
    chapterProgress: {},
    bookmarkedChapters: [],
  };
}

function readLocalSnapshot() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw);
    return {
      dirty: false,
      savedBooks: Array.isArray(parsed.savedBooks)
        ? parsed.savedBooks.map(stripTemporaryUrls)
        : [],
      readingBooks: Array.isArray(parsed.readingBooks) ? parsed.readingBooks : [],
      completedBooks: Array.isArray(parsed.completedBooks)
        ? parsed.completedBooks.map(stripTemporaryUrls)
        : [],
      bookPositions:
        parsed.bookPositions && typeof parsed.bookPositions === 'object'
          ? parsed.bookPositions
          : {},
      tempReadingUrls:
        parsed.tempReadingUrls && typeof parsed.tempReadingUrls === 'object'
          ? parsed.tempReadingUrls
          : {},
      readingActivity:
        parsed.readingActivity && typeof parsed.readingActivity === 'object'
          ? parsed.readingActivity
          : {},
      chapterProgress:
        parsed.chapterProgress && typeof parsed.chapterProgress === 'object'
          ? parsed.chapterProgress
          : {},
      bookmarkedChapters: Array.isArray(parsed.bookmarkedChapters)
        ? parsed.bookmarkedChapters
        : [],
    };
  } catch {
    return emptyState();
  }
}

export function LibraryProvider({ children }) {
  const [libState, setLibState] = useState(() => readLocalSnapshot());

  // Persist changes locally whenever dirty === true
  useEffect(() => {
    if (!libState.dirty) return;

    const payload = {
      savedBooks: libState.savedBooks,
      readingBooks: libState.readingBooks,
      completedBooks: libState.completedBooks,
      bookPositions: libState.bookPositions,
      tempReadingUrls: libState.tempReadingUrls,
      readingActivity: libState.readingActivity,
      chapterProgress: libState.chapterProgress,
      bookmarkedChapters: libState.bookmarkedChapters,
    };

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.error('Error writing local library cache:', err);
    }
  }, [libState]);

  // Pre-warm the top Currently Reading book's temporary direct PDF URL for instant resume
  useEffect(() => {
    const topActive = libState.readingBooks?.[0];
    const directPdf = topActive?.directPdfUrl;
    if (directPdf) {
      warmBookPdf(directPdf);
    }
  }, [libState.readingBooks?.[0]?.directPdfUrl]);

  const {
    savedBooks,
    readingBooks,
    completedBooks,
    bookPositions,
    tempReadingUrls,
    readingActivity,
    chapterProgress,
    bookmarkedChapters,
  } = libState;

  const getTemporaryReadingUrl = (bookId, bookTitle) => {
    const posKey = makeBookKey(bookId, bookTitle);
    const titleKey = makeBookKey(null, bookTitle);
    const fromMap = tempReadingUrls[posKey] || tempReadingUrls[titleKey];
    if (fromMap && (fromMap.directPdfUrl || fromMap.directTextUrl || fromMap.directChapterId)) {
      return fromMap;
    }
    const readingMatch = readingBooks.find(
      (b) =>
        (b.olid && bookId && b.olid === bookId) ||
        (b.title && bookTitle && b.title.toLowerCase() === bookTitle.toLowerCase())
    );
    if (
      readingMatch &&
      (readingMatch.directPdfUrl || readingMatch.directTextUrl || readingMatch.directChapterId)
    ) {
      return {
        directPdfUrl: readingMatch.directPdfUrl || null,
        directTextUrl: readingMatch.directTextUrl || null,
        iaId: readingMatch.iaId || null,
        readFormat: readingMatch.readFormat || (readingMatch.directTextUrl ? 'text' : 'pdf'),
        pageCount: readingMatch.totalPages || readingMatch.pages || null,
        directChapterId: readingMatch.directChapterId || null,
        directVolume: readingMatch.directVolume || null,
        directChapterNum: readingMatch.directChapterNum || null,
      };
    }
    return null;
  };

  const saveTemporaryReadingUrl = (book, urlData = {}) => {
    if (!book) return;
    const directPdfUrl = urlData.directPdfUrl || urlData.pdfUrl || book.directPdfUrl || null;
    const directTextUrl = urlData.directTextUrl || urlData.textUrl || book.directTextUrl || null;
    if (!directPdfUrl && !directTextUrl) return;

    setLibState((prev) => {
      const matchFn = (b) =>
        (b.olid && book.olid && b.olid === book.olid) ||
        (b.title && book.title && b.title.toLowerCase() === book.title.toLowerCase());

      // Only store temporary URLs if the book is NOT completed
      const isCompleted = prev.completedBooks.some(matchFn);
      if (isCompleted) return prev;

      const posKey = makeBookKey(book.olid, book.title);
      const titleKey = makeBookKey(null, book.title);
      const entry = {
        directPdfUrl,
        directTextUrl,
        iaId: urlData.iaId || book.iaId || null,
        readFormat: urlData.readFormat || (directTextUrl ? 'text' : 'pdf'),
        pageCount: urlData.pageCount || book.totalPages || book.pages || null,
        tempUrlStoredAt: Date.now(),
      };

      const nextReading = prev.readingBooks.map((b) =>
        matchFn(b) ? { ...b, ...entry } : b
      );

      return {
        ...prev,
        dirty: true,
        readingBooks: nextReading,
        tempReadingUrls: {
          ...prev.tempReadingUrls,
          [posKey]: entry,
          [titleKey]: entry,
        },
      };
    });
  };

  const saveBook = (book) => {
    const clean = stripTemporaryUrls(book);
    setLibState((prev) => {
      const exists = prev.savedBooks.find(
        (b) => (b.olid && clean.olid && b.olid === clean.olid) || b.title === clean.title
      );
      if (exists) return prev;
      return {
        ...prev,
        dirty: true,
        savedBooks: [{ ...clean, addedAt: Date.now() }, ...prev.savedBooks],
      };
    });
  };

  const removeBook = (bookId, bookTitle) => {
    setLibState((prev) => ({
      ...prev,
      dirty: true,
      savedBooks: prev.savedBooks.filter((b) => {
        if (b.olid && bookId) return b.olid !== bookId;
        return b.title !== bookTitle;
      }),
    }));
  };

  const isSaved = (bookId, bookTitle) => {
    return savedBooks.some((b) => {
      if (b.olid && bookId) return b.olid === bookId;
      return b.title === bookTitle;
    });
  };

  const toggleSaveBook = (book) => {
    if (isSaved(book.olid, book.title)) {
      removeBook(book.olid, book.title);
    } else {
      saveBook(book);
    }
  };

  const getBookSavedPage = (bookId, bookTitle) => {
    const posKey = makeBookKey(bookId, bookTitle);
    const titleKey = makeBookKey(null, bookTitle);
    const pos = bookPositions[posKey] || bookPositions[titleKey];
    if (pos?.currentPage > 1) return Number(pos.currentPage);
    const match = readingBooks.find(
      (b) =>
        (b.olid && bookId && b.olid === bookId) ||
        (b.title && bookTitle && b.title.toLowerCase() === bookTitle.toLowerCase())
    );
    return Number(match?.currentPage) > 1 ? Number(match.currentPage) : null;
  };

  const updateProgress = (book, current, total) => {
    if (!total || total <= 0) return;
    const currentNum = Number(current) || 1;
    const totalNum = Number(total) || 1;
    const percentage = Math.min(100, Math.round((currentNum / totalNum) * 100));

    setLibState((prev) => {
      const matchFn = (b) =>
        (b.olid && book.olid && b.olid === book.olid) ||
        (b.title && book.title && b.title.toLowerCase() === book.title.toLowerCase());

      const readingMatch = prev.readingBooks.find(matchFn);
      const savedMatch =
        readingMatch || prev.savedBooks.find(matchFn) || prev.completedBooks.find(matchFn);

      const prevPagesRead =
        Number(readingMatch?.pagesRead) || Number(readingMatch?.currentPage) || 0;
      const pagesRead = Math.max(prevPagesRead, currentNum);

      const posKey = makeBookKey(book.olid, book.title);
      const titleKey = makeBookKey(null, book.title);
      const prevPos = prev.bookPositions[posKey];
      const nextPositions = {
        ...prev.bookPositions,
        [posKey]: {
          currentPage: currentNum,
          totalPages: totalNum,
          updatedAt: Date.now(),
        },
      };

      const prevTemp = prev.tempReadingUrls[posKey] || prev.tempReadingUrls[titleKey] || {};
      const tempDirectPdf =
        book.directPdfUrl || book.pdfUrl || readingMatch?.directPdfUrl || prevTemp.directPdfUrl || null;
      const tempDirectText =
        book.directTextUrl || book.textUrl || readingMatch?.directTextUrl || prevTemp.directTextUrl || null;
      const tempDirectCh = book.directChapterId || readingMatch?.directChapterId || prevTemp.directChapterId || null;
      const tempIaId = book.iaId || readingMatch?.iaId || prevTemp.iaId || null;
      const tempReadFormat =
        book.readFormat ||
        readingMatch?.readFormat ||
        prevTemp.readFormat ||
        (tempDirectCh ? 'manga' : tempDirectText ? 'text' : 'pdf');

      // Record daily reading activity (pages read today in local calendar time)
      const todayKey = getLocalDateKey();
      const prevRecordedPage = Number(prevPos?.currentPage) || 1;
      let newlyReadToday = 0;
      if (currentNum > prevRecordedPage) {
        newlyReadToday = Math.min(currentNum - prevRecordedPage, 20);
      } else if (!prevPos && currentNum >= 2) {
        newlyReadToday = Math.min(currentNum, 20);
      }
      const nextActivity =
        newlyReadToday > 0 && todayKey
          ? {
              ...prev.readingActivity,
              [todayKey]: (Number(prev.readingActivity?.[todayKey]) || 0) + newlyReadToday,
            }
          : prev.readingActivity;

      const olCover =
        book.olid && /^OL\d+M$/i.test(book.olid)
          ? `https://covers.openlibrary.org/b/olid/${book.olid}-L.jpg`
          : null;

      const existingCompleted = prev.completedBooks.find(matchFn);
      const now = Date.now();

      // If COMPLETED (100%), remove the temporary direct URL immediately!
      if (percentage >= 100) {
        const nextTempUrls = { ...prev.tempReadingUrls };
        delete nextTempUrls[posKey];
        delete nextTempUrls[titleKey];
        evictCachedAvailability(book.olid, book.title);

        const completedEntry = stripTemporaryUrls({
          ...(savedMatch || {}),
          ...book,
          author:
            book.author && book.author !== 'Unknown Author'
              ? book.author
              : savedMatch?.author || book.author || 'Unknown Author',
          coverUrl:
            book.coverUrl ||
            book.cover ||
            savedMatch?.coverUrl ||
            savedMatch?.cover ||
            olCover ||
            null,
          currentPage: currentNum,
          totalPages: totalNum,
          pages: totalNum,
          pagesRead,
          progress: 100,
          lastReadAt: now,
          finishedAt: existingCompleted?.finishedAt || now,
        });

        const existingIdx = prev.completedBooks.findIndex(matchFn);
        const nextCompleted =
          existingIdx >= 0
            ? prev.completedBooks.map((item, i) =>
                i === existingIdx ? stripTemporaryUrls({ ...item, ...completedEntry }) : item
              )
            : [completedEntry, ...prev.completedBooks];

        return {
          ...prev,
          dirty: true,
          bookPositions: nextPositions,
          tempReadingUrls: nextTempUrls,
          readingActivity: nextActivity,
          completedBooks: nextCompleted,
          readingBooks: prev.readingBooks.filter((b) => !matchFn(b)),
        };
      }

      // Otherwise book is IN PROGRESS: store temporary direct URL for fast access!
      const tempEntry =
        tempDirectPdf || tempDirectText || tempDirectCh
          ? {
              directPdfUrl: tempDirectPdf,
              directTextUrl: tempDirectText,
              directChapterId: tempDirectCh,
              directVolume: book.directVolume || readingMatch?.directVolume || null,
              directChapterNum: book.directChapterNum || readingMatch?.directChapterNum || null,
              iaId: tempIaId,
              readFormat: tempReadFormat,
              pageCount: totalNum,
              tempUrlStoredAt: now,
            }
          : null;

      const nextTempUrls = tempEntry
        ? {
            ...prev.tempReadingUrls,
            [posKey]: tempEntry,
            [titleKey]: tempEntry,
          }
        : prev.tempReadingUrls;

      // On initial page 1 open, save temporary URL & position without cluttering shelf until page 2+
      if (pagesRead <= 1 && !readingMatch) {
        if (!prevPos && !tempEntry) return prev;
        return {
          ...prev,
          dirty: true,
          bookPositions: nextPositions,
          tempReadingUrls: nextTempUrls,
          readingActivity: nextActivity,
        };
      }

      const updatedBook = {
        ...stripTemporaryUrls(savedMatch || {}),
        ...stripTemporaryUrls(book),
        ...(tempEntry || {}),
        author:
          book.author && book.author !== 'Unknown Author'
            ? book.author
            : savedMatch?.author || book.author || 'Unknown Author',
        coverUrl:
          book.coverUrl ||
          book.cover ||
          savedMatch?.coverUrl ||
          savedMatch?.cover ||
          olCover ||
          null,
        currentPage: currentNum,
        totalPages: totalNum,
        pages: totalNum,
        pagesRead,
        progress: percentage,
        lastReadAt: now,
      };

      const existing = prev.readingBooks.find(matchFn);
      const merged = existing ? { ...existing, ...updatedBook } : updatedBook;
      const others = prev.readingBooks.filter((b) => !matchFn(b));

      return {
        ...prev,
        dirty: true,
        bookPositions: nextPositions,
        tempReadingUrls: nextTempUrls,
        readingActivity: nextActivity,
        readingBooks: [merged, ...others].slice(0, 24),
        completedBooks: prev.completedBooks.filter((b) => !matchFn(b)),
      };
    });
  };

  const moveBookToShelf = (book, targetShelf) => {
    if (!book) return;
    setLibState((prev) => {
      const matchFn = (b) =>
        (b.olid && book.olid && b.olid === book.olid) ||
        (b.title && book.title && b.title.toLowerCase() === book.title.toLowerCase());

      const posKey = makeBookKey(book.olid, book.title);
      const titleKey = makeBookKey(null, book.title);
      const nextSaved = prev.savedBooks.filter((b) => !matchFn(b));
      const nextReading = prev.readingBooks.filter((b) => !matchFn(b));
      const nextCompleted = prev.completedBooks.filter((b) => !matchFn(b));
      const now = Date.now();

      if (targetShelf === 'reading') {
        const cachedAvail = getCachedAvailability(book.title, book.author, book.olid, 'pdf');
        const directPdfUrl =
          book.directPdfUrl || book.pdfUrl || cachedAvail?.pdfUrl || prev.tempReadingUrls[posKey]?.directPdfUrl || null;
        const directTextUrl =
          book.directTextUrl || book.textUrl || cachedAvail?.textUrl || prev.tempReadingUrls[posKey]?.directTextUrl || null;
        const iaId = book.iaId || cachedAvail?.identifier || prev.tempReadingUrls[posKey]?.iaId || null;
        const total = Number(book.totalPages) || Number(book.pages) || Number(cachedAvail?.pageCount) || 280;
        const curr = Math.max(6, Number(book.currentPage) || Math.round(total * 0.1));

        const tempFields =
          directPdfUrl || directTextUrl
            ? {
                directPdfUrl,
                directTextUrl,
                iaId,
                readFormat: directTextUrl ? 'text' : 'pdf',
                pageCount: total,
                tempUrlStoredAt: now,
              }
            : {};

        const nextTempUrls =
          directPdfUrl || directTextUrl
            ? { ...prev.tempReadingUrls, [posKey]: tempFields, [titleKey]: tempFields }
            : prev.tempReadingUrls;

        return {
          ...prev,
          dirty: true,
          tempReadingUrls: nextTempUrls,
          savedBooks: nextSaved,
          readingBooks: [
            {
              ...stripTemporaryUrls(book),
              ...tempFields,
              currentPage: curr,
              pagesRead: curr,
              totalPages: total,
              pages: total,
              progress: Math.min(99, Math.round((curr / total) * 100)),
              lastReadAt: now,
              addedLabel: 'Started today',
            },
            ...nextReading,
          ],
          completedBooks: nextCompleted,
        };
      }

      // For 'completed', 'want', or 'remove': always purge temporary direct URLs!
      const nextTempUrls = { ...prev.tempReadingUrls };
      delete nextTempUrls[posKey];
      delete nextTempUrls[titleKey];
      if (targetShelf === 'completed' || targetShelf === 'remove') {
        evictCachedAvailability(book.olid, book.title);
      }

      if (targetShelf === 'remove') {
        return {
          ...prev,
          dirty: true,
          tempReadingUrls: nextTempUrls,
          savedBooks: nextSaved,
          readingBooks: nextReading,
          completedBooks: nextCompleted,
        };
      }

      if (targetShelf === 'want') {
        return {
          ...prev,
          dirty: true,
          tempReadingUrls: nextTempUrls,
          savedBooks: [
            { ...stripTemporaryUrls(book), addedAt: now, addedLabel: 'Added just now' },
            ...nextSaved,
          ],
          readingBooks: nextReading,
          completedBooks: nextCompleted,
        };
      }

      if (targetShelf === 'completed') {
        const total = Number(book.totalPages) || Number(book.pages) || 280;
        return {
          ...prev,
          dirty: true,
          tempReadingUrls: nextTempUrls,
          savedBooks: nextSaved,
          readingBooks: nextReading,
          completedBooks: [
            {
              ...stripTemporaryUrls(book),
              currentPage: total,
              pagesRead: total,
              totalPages: total,
              pages: total,
              progress: 100,
              finishedAt: now,
              lastReadAt: now,
              addedLabel: 'Finished today',
            },
            ...nextCompleted,
          ],
        };
      }

      return prev;
    });
  };

  const updateChapterProgress = (chapterId, currentPage, totalPages, meta = {}) => {
    if (!chapterId || !totalPages) return;
    const percentage = Math.min(100, Math.max(0, Math.round((currentPage / totalPages) * 100)));
    const status = percentage >= 95 ? 'read' : 'reading';
    setLibState((prev) => {
      const prevCh = prev.chapterProgress[chapterId];
      const prevPage = Number(prevCh?.currentPage) || 0;
      const delta = Math.max(0, (Number(currentPage) || 0) - prevPage);
      const todayKey = getLocalDateKey();
      const nextActivity =
        delta > 0 && todayKey
          ? {
              ...prev.readingActivity,
              [todayKey]: (Number(prev.readingActivity?.[todayKey]) || 0) + Math.min(delta, 30),
            }
          : prev.readingActivity;

      return {
        ...prev,
        dirty: true,
        readingActivity: nextActivity,
        chapterProgress: {
          ...prev.chapterProgress,
          [chapterId]: {
            ...(prevCh || {}),
            ...meta,
            currentPage,
            totalPages,
            percentage: status === 'read' ? 100 : percentage,
            status,
            updatedAt: Date.now(),
          },
        },
      };
    });
  };

  const markChapterRead = (chapterId, totalPages = 24, meta = {}) => {
    if (!chapterId) return;
    setLibState((prev) => {
      const prevPage = Number(prev.chapterProgress[chapterId]?.currentPage) || 0;
      const delta = Math.max(0, totalPages - prevPage);
      const todayKey = getLocalDateKey();
      const nextActivity =
        delta > 0 && todayKey
          ? {
              ...prev.readingActivity,
              [todayKey]: (Number(prev.readingActivity?.[todayKey]) || 0) + Math.min(delta, 40),
            }
          : prev.readingActivity;

      return {
        ...prev,
        dirty: true,
        readingActivity: nextActivity,
        chapterProgress: {
          ...prev.chapterProgress,
          [chapterId]: {
            ...(prev.chapterProgress[chapterId] || {}),
            ...meta,
            currentPage: totalPages,
            totalPages,
            percentage: 100,
            status: 'read',
            updatedAt: Date.now(),
          },
        },
      };
    });
  };

  const markVolumeRead = (chapters = [], bookId = '') => {
    if (!Array.isArray(chapters) || !chapters.length) return;
    setLibState((prev) => {
      const allAlreadyRead = chapters.every((ch) => prev.chapterProgress[ch.id]?.status === 'read');
      const next = { ...prev.chapterProgress };
      for (const ch of chapters) {
        if (!ch?.id) continue;
        if (allAlreadyRead) {
          delete next[ch.id];
        } else {
          const totalPages = ch.pages || 24;
          next[ch.id] = {
            ...(prev.chapterProgress[ch.id] || {}),
            bookId,
            volume: ch.volume,
            chapter: ch.chapter,
            title: ch.title || '',
            currentPage: totalPages,
            totalPages,
            percentage: 100,
            status: 'read',
            updatedAt: Date.now(),
          };
        }
      }
      return {
        ...prev,
        dirty: true,
        chapterProgress: next,
      };
    });
  };

  const getChapterState = (chapterId) => {
    return (
      chapterProgress[chapterId] || {
        status: 'unread',
        currentPage: 0,
        totalPages: 0,
        percentage: 0,
      }
    );
  };

  const toggleChapterBookmark = (chapterId) => {
    if (!chapterId) return;
    setLibState((prev) => ({
      ...prev,
      dirty: true,
      bookmarkedChapters: prev.bookmarkedChapters.includes(chapterId)
        ? prev.bookmarkedChapters.filter((id) => id !== chapterId)
        : [...prev.bookmarkedChapters, chapterId],
    }));
  };

  const isChapterBookmarked = (chapterId) => {
    return bookmarkedChapters.includes(chapterId);
  };

  return (
    <LibraryContext.Provider
      value={{
        savedBooks,
        saveBook,
        removeBook,
        toggleSaveBook,
        isSaved,
        readingBooks,
        completedBooks,
        bookPositions,
        tempReadingUrls,
        getTemporaryReadingUrl,
        saveTemporaryReadingUrl,
        readingActivity,
        getBookSavedPage,
        updateProgress,
        moveBookToShelf,
        chapterProgress,
        bookmarkedChapters,
        updateChapterProgress,
        markChapterRead,
        markVolumeRead,
        getChapterState,
        toggleChapterBookmark,
        isChapterBookmarked,
      }}
    >
      {children}
    </LibraryContext.Provider>
  );
}
