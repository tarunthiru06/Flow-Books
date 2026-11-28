import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';

const AUTH_LIBRARY_URL = 'http://localhost:5000/api/auth/library';
const GUEST_STORAGE_KEY = 'folio_guest_library_v1';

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

function emptyState(ownerId) {
  return {
    ownerId,
    dirty: false,
    savedBooks: [],
    readingBooks: [],
    completedBooks: [],
    bookPositions: {},
    readingActivity: {},
    chapterProgress: {},
    bookmarkedChapters: [],
  };
}

function readLocalSnapshot(storageKey, ownerId) {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return emptyState(ownerId);
    const parsed = JSON.parse(raw);
    return {
      ownerId,
      dirty: false,
      savedBooks: Array.isArray(parsed.savedBooks) ? parsed.savedBooks : [],
      readingBooks: Array.isArray(parsed.readingBooks) ? parsed.readingBooks : [],
      completedBooks: Array.isArray(parsed.completedBooks) ? parsed.completedBooks : [],
      bookPositions:
        parsed.bookPositions && typeof parsed.bookPositions === 'object' ? parsed.bookPositions : {},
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
    return emptyState(ownerId);
  }
}

export function LibraryProvider({ children }) {
  const auth = useAuth();
  const user = auth?.user || null;
  const token = auth?.token || null;
  const serverLibraryBundle = auth?.serverLibraryBundle || null;

  const currentOwnerId = user?.id ? `google:${user.id}` : 'guest';

  const [libState, setLibState] = useState(() => {
    if (user?.id) {
      return readLocalSnapshot(`folio_user_lib_${user.id}`, `google:${user.id}`);
    }
    return readLocalSnapshot(GUEST_STORAGE_KEY, 'guest');
  });

  const syncTimerRef = useRef(null);

  // Switch active library cleanly when signing in, switching Gmail accounts, or signing out
  useEffect(() => {
    if (!user?.id) {
      setLibState((prev) =>
        prev.ownerId === 'guest' ? prev : readLocalSnapshot(GUEST_STORAGE_KEY, 'guest')
      );
      return;
    }

    const expectedOwner = `google:${user.id}`;
    // Hydrate from verified backend Gmail bundle whenever it arrives for this user
    if (serverLibraryBundle && serverLibraryBundle.userId === user.id && serverLibraryBundle.library) {
      const srv = serverLibraryBundle.library;
      const hydrated = {
        ownerId: expectedOwner,
        dirty: false,
        savedBooks: Array.isArray(srv.savedBooks) ? srv.savedBooks : [],
        readingBooks: Array.isArray(srv.readingBooks) ? srv.readingBooks : [],
        completedBooks: Array.isArray(srv.completedBooks) ? srv.completedBooks : [],
        bookPositions:
          srv.bookPositions && typeof srv.bookPositions === 'object' ? srv.bookPositions : {},
        readingActivity:
          srv.readingActivity && typeof srv.readingActivity === 'object' ? srv.readingActivity : {},
        chapterProgress:
          srv.chapterProgress && typeof srv.chapterProgress === 'object' ? srv.chapterProgress : {},
        bookmarkedChapters: Array.isArray(srv.bookmarkedChapters) ? srv.bookmarkedChapters : [],
      };
      setLibState(hydrated);
      try {
        window.localStorage.setItem(`folio_user_lib_${user.id}`, JSON.stringify(hydrated));
      } catch {}
    } else if (libState.ownerId !== expectedOwner) {
      setLibState(readLocalSnapshot(`folio_user_lib_${user.id}`, expectedOwner));
    }
  }, [user?.id, serverLibraryBundle]);

  // Persist changes locally + sync to backend for the active Gmail user ONLY when dirty === true
  useEffect(() => {
    if (!libState.dirty) return;
    if (libState.ownerId !== currentOwnerId) return;

    const payload = {
      savedBooks: libState.savedBooks,
      readingBooks: libState.readingBooks,
      completedBooks: libState.completedBooks,
      bookPositions: libState.bookPositions,
      readingActivity: libState.readingActivity,
      chapterProgress: libState.chapterProgress,
      bookmarkedChapters: libState.bookmarkedChapters,
    };

    try {
      const localKey = user?.id ? `folio_user_lib_${user.id}` : GUEST_STORAGE_KEY;
      window.localStorage.setItem(localKey, JSON.stringify(payload));
    } catch (err) {
      console.error('Error writing local library cache:', err);
    }

    if (user?.id && token) {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      const activeToken = token;
      syncTimerRef.current = setTimeout(() => {
        fetch(AUTH_LIBRARY_URL, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({ library: payload }),
        }).catch((err) => {
          console.error('[LibrarySync] Failed syncing to Gmail account:', err);
        });
      }, 250);
    }

    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [libState, currentOwnerId, user?.id, token]);

  const {
    savedBooks,
    readingBooks,
    completedBooks,
    bookPositions,
    readingActivity,
    chapterProgress,
    bookmarkedChapters,
  } = libState;

  const saveBook = (book) => {
    setLibState((prev) => {
      const exists = prev.savedBooks.find(
        (b) => (b.olid && book.olid && b.olid === book.olid) || b.title === book.title
      );
      if (exists) return prev;
      return {
        ...prev,
        dirty: true,
        savedBooks: [{ ...book, addedAt: Date.now() }, ...prev.savedBooks],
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

      // Always store exact page position so resuming works even on pages 2–5
      const posKey = makeBookKey(book.olid, book.title);
      const prevPos = prev.bookPositions[posKey];
      const nextPositions = {
        ...prev.bookPositions,
        [posKey]: {
          currentPage: currentNum,
          totalPages: totalNum,
          updatedAt: Date.now(),
        },
      };

      // Avoid noisy state churn if nothing changed on page 1 initial open
      if (currentNum <= 1 && !readingMatch && !prevPos && percentage < 100) {
        return prev;
      }

      // Record daily reading activity (pages read today in local calendar time)
      const todayKey = getLocalDateKey();
      const prevRecordedPage = Number(prevPos?.currentPage) || 1;
      let newlyReadToday = 0;
      if (currentNum > prevRecordedPage) {
        // Cap single jump delta at 20 pages so jumping to p.200 counts sensibly without inflating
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

      // Only add to readingBooks shelf once user moves past page 1 (Sidebar filters > 5 pages)
      if (pagesRead <= 1 && percentage < 100 && !readingMatch) {
        return {
          ...prev,
          dirty: true,
          bookPositions: nextPositions,
          readingActivity: nextActivity,
        };
      }

      const olCover =
        book.olid && /^OL\d+M$/i.test(book.olid)
          ? `https://covers.openlibrary.org/b/olid/${book.olid}-L.jpg`
          : null;

      const existingCompleted = prev.completedBooks.find(matchFn);
      const now = Date.now();

      const updatedBook = {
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
        progress: percentage,
        lastReadAt: now,
      };

      if (percentage >= 100) {
        const completedEntry = {
          ...updatedBook,
          finishedAt: existingCompleted?.finishedAt || now,
        };
        const existingIdx = prev.completedBooks.findIndex(matchFn);
        const nextCompleted =
          existingIdx >= 0
            ? prev.completedBooks.map((item, i) =>
                i === existingIdx ? { ...item, ...completedEntry } : item
              )
            : [completedEntry, ...prev.completedBooks];

        return {
          ...prev,
          dirty: true,
          bookPositions: nextPositions,
          readingActivity: nextActivity,
          completedBooks: nextCompleted,
          readingBooks: prev.readingBooks.filter((b) => !matchFn(b)),
        };
      }

      const existing = prev.readingBooks.find(matchFn);
      const merged = existing ? { ...existing, ...updatedBook } : updatedBook;
      const others = prev.readingBooks.filter((b) => !matchFn(b));

      return {
        ...prev,
        dirty: true,
        bookPositions: nextPositions,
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

      const nextSaved = prev.savedBooks.filter((b) => !matchFn(b));
      const nextReading = prev.readingBooks.filter((b) => !matchFn(b));
      const nextCompleted = prev.completedBooks.filter((b) => !matchFn(b));
      const now = Date.now();

      if (targetShelf === 'remove') {
        return {
          ...prev,
          dirty: true,
          savedBooks: nextSaved,
          readingBooks: nextReading,
          completedBooks: nextCompleted,
        };
      }

      if (targetShelf === 'want') {
        return {
          ...prev,
          dirty: true,
          savedBooks: [{ ...book, addedAt: now, addedLabel: 'Added just now' }, ...nextSaved],
          readingBooks: nextReading,
          completedBooks: nextCompleted,
        };
      }

      if (targetShelf === 'reading') {
        const total = Number(book.totalPages) || Number(book.pages) || 280;
        const curr = Math.max(6, Number(book.currentPage) || Math.round(total * 0.1));
        return {
          ...prev,
          dirty: true,
          savedBooks: nextSaved,
          readingBooks: [
            {
              ...book,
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

      if (targetShelf === 'completed') {
        const total = Number(book.totalPages) || Number(book.pages) || 280;
        return {
          ...prev,
          dirty: true,
          savedBooks: nextSaved,
          readingBooks: nextReading,
          completedBooks: [
            {
              ...book,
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
