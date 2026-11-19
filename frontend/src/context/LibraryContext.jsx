import React, { createContext, useContext, useState, useEffect } from 'react';

const LibraryContext = createContext();

export function useLibrary() {
  return useContext(LibraryContext);
}

export function LibraryProvider({ children }) {
  const [savedBooks, setSavedBooks] = useState(() => {
    try {
      const item = window.localStorage.getItem('folio_saved_books');
      return item ? JSON.parse(item) : [];
    } catch (error) {
      return [];
    }
  });

  const [readingBooks, setReadingBooks] = useState(() => {
    try {
      const item = window.localStorage.getItem('folio_reading_books');
      return item ? JSON.parse(item) : [];
    } catch (error) {
      return [];
    }
  });

  const [completedBooks, setCompletedBooks] = useState(() => {
    try {
      const item = window.localStorage.getItem('folio_completed_books');
      return item ? JSON.parse(item) : [];
    } catch (error) {
      return [];
    }
  });

  const [chapterProgress, setChapterProgress] = useState(() => {
    try {
      const item = window.localStorage.getItem('folio_chapter_progress');
      return item ? JSON.parse(item) : {};
    } catch (error) {
      return {};
    }
  });

  const [bookmarkedChapters, setBookmarkedChapters] = useState(() => {
    try {
      const item = window.localStorage.getItem('folio_bookmarked_chapters');
      return item ? JSON.parse(item) : [];
    } catch (error) {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('folio_saved_books', JSON.stringify(savedBooks));
      window.localStorage.setItem('folio_reading_books', JSON.stringify(readingBooks));
      window.localStorage.setItem('folio_completed_books', JSON.stringify(completedBooks));
      window.localStorage.setItem('folio_chapter_progress', JSON.stringify(chapterProgress));
      window.localStorage.setItem('folio_bookmarked_chapters', JSON.stringify(bookmarkedChapters));
    } catch (error) {
      console.error("Error setting localStorage", error);
    }
  }, [savedBooks, readingBooks, completedBooks, chapterProgress, bookmarkedChapters]);

  const saveBook = (book) => {
    setSavedBooks((prev) => {
      // Avoid duplicates based on olid or title
      const exists = prev.find(b => (b.olid && b.olid === book.olid) || b.title === book.title);
      if (exists) return prev;
      return [...prev, book];
    });
  };

  const removeBook = (bookId, bookTitle) => {
    setSavedBooks((prev) => prev.filter(b => {
      if (b.olid && bookId) return b.olid !== bookId;
      return b.title !== bookTitle;
    }));
  };
  
  const toggleSaveBook = (book) => {
    if (isSaved(book.olid, book.title)) {
      removeBook(book.olid, book.title);
    } else {
      saveBook(book);
    }
  };

  const isSaved = (bookId, bookTitle) => {
    return savedBooks.some(b => {
      if (b.olid && bookId) return b.olid === bookId;
      return b.title === bookTitle;
    });
  };

  const updateProgress = (book, current, total) => {
    const percentage = Math.round((current / total) * 100);
    const matchFn = (b) => (b.olid && book.olid && b.olid === book.olid) || b.title === book.title;
    const savedMatch = savedBooks.find(matchFn) || readingBooks.find(matchFn) || completedBooks.find(matchFn);
    const olCover =
      book.olid && /^OL\d+M$/i.test(book.olid)
        ? `https://covers.openlibrary.org/b/olid/${book.olid}-L.jpg`
        : null;

    // Create an updated book object with the new progress, preserving real coverUrl & author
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
      progress: percentage,
    };

    if (percentage === 100) {
      // Move to completed, remove from reading
      setCompletedBooks(prev => {
        const existingIdx = prev.findIndex(matchFn);
        if (existingIdx >= 0) {
          const newList = [...prev];
          newList[existingIdx] = { ...prev[existingIdx], ...updatedBook };
          return newList;
        }
        return [...prev, updatedBook];
      });
      setReadingBooks(prev => prev.filter(b => !matchFn(b)));
    } else {
      // Update or add in reading list
      setReadingBooks(prev => {
        const existingIdx = prev.findIndex(matchFn);
        if (existingIdx >= 0) {
          const newList = [...prev];
          newList[existingIdx] = { ...prev[existingIdx], ...updatedBook };
          return newList;
        }
        return [...prev, updatedBook];
      });
      // Also ensure it's not in completed list if they went backwards
      setCompletedBooks(prev => prev.filter(b => !matchFn(b)));
    }
  };

  const updateChapterProgress = (chapterId, currentPage, totalPages, meta = {}) => {
    if (!chapterId || !totalPages) return;
    const percentage = Math.min(100, Math.max(0, Math.round((currentPage / totalPages) * 100)));
    const status = percentage >= 95 ? 'read' : 'reading';
    setChapterProgress((prev) => ({
      ...prev,
      [chapterId]: {
        ...(prev[chapterId] || {}),
        ...meta,
        currentPage,
        totalPages,
        percentage: status === 'read' ? 100 : percentage,
        status,
        updatedAt: Date.now(),
      },
    }));
  };

  const markChapterRead = (chapterId, totalPages = 24, meta = {}) => {
    if (!chapterId) return;
    setChapterProgress((prev) => ({
      ...prev,
      [chapterId]: {
        ...(prev[chapterId] || {}),
        ...meta,
        currentPage: totalPages,
        totalPages,
        percentage: 100,
        status: 'read',
        updatedAt: Date.now(),
      },
    }));
  };

  const markVolumeRead = (chapters = [], bookId = '') => {
    if (!Array.isArray(chapters) || !chapters.length) return;
    setChapterProgress((prev) => {
      const allAlreadyRead = chapters.every((ch) => prev[ch.id]?.status === 'read');
      const next = { ...prev };
      for (const ch of chapters) {
        if (!ch?.id) continue;
        if (allAlreadyRead) {
          delete next[ch.id];
        } else {
          const totalPages = ch.pages || 24;
          next[ch.id] = {
            ...(prev[ch.id] || {}),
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
      return next;
    });
  };

  const getChapterState = (chapterId) => {
    return chapterProgress[chapterId] || {
      status: 'unread',
      currentPage: 0,
      totalPages: 0,
      percentage: 0,
    };
  };

  const toggleChapterBookmark = (chapterId) => {
    if (!chapterId) return;
    setBookmarkedChapters((prev) =>
      prev.includes(chapterId) ? prev.filter((id) => id !== chapterId) : [...prev, chapterId]
    );
  };

  const isChapterBookmarked = (chapterId) => {
    return bookmarkedChapters.includes(chapterId);
  };

  return (
    <LibraryContext.Provider value={{ 
      savedBooks, saveBook, removeBook, toggleSaveBook, isSaved,
      readingBooks, completedBooks, updateProgress,
      chapterProgress, bookmarkedChapters,
      updateChapterProgress, markChapterRead, markVolumeRead, getChapterState,
      toggleChapterBookmark, isChapterBookmarked,
    }}>
      {children}
    </LibraryContext.Provider>
  );
}
