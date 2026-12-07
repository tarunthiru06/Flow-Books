import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { checkArchiveAvailability, getCachedAvailability, warmBookPdf } from '../services/api';
import { prewarmMangaChapter } from '../services/mangaPreloadService';
import { getBookDescription, getCachedBookDescription } from '../services/bookDescriptionService';
import { useLibrary } from '../context/LibraryContext';
import BookCover, { resolveImageUrl } from '../components/BookCover';
import { useCoverPalette } from '../utils/coverPalette';
import { scrollPageToTopInstant } from '../components/ScrollToTop';

function formatRelativeDate(dateStr) {
  if (!dateStr) return null;
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return null;
  const diffMs = Date.now() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays < 30) return `${diffDays} days ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths} ${diffMonths === 1 ? 'month' : 'months'} ago`;
  const diffYears = Math.floor(diffDays / 365);
  return `${diffYears} ${diffYears === 1 ? 'year' : 'years'} ago`;
}

function isRecentOrNewChapter(ch, latestChapterIds) {
  if (ch?.publishAt) {
    const published = new Date(ch.publishAt).getTime();
    if (!Number.isNaN(published) && Date.now() - published <= 14 * 24 * 60 * 60 * 1000) {
      return true;
    }
  }
  return latestChapterIds.has(ch?.id);
}

const THUMB_POSITIONS = [
  'object-[50%_15%]',
  'object-[50%_40%]',
  'object-[50%_65%]',
  'object-[35%_25%]',
  'object-[65%_35%]',
  'object-[50%_80%]',
];

export default function BookDetail() {
  const { bookId } = useParams();
  const navigate = useNavigate();

  const searchParams = new URLSearchParams(window.location.search);
  const title = searchParams.get('title') || 'Unknown Title';
  const author = searchParams.get('author') || '';
  const type = searchParams.get('type') || 'pdf';
  const passedCover = searchParams.get('cover') || null;
  const passedPdf = searchParams.get('pdf') || null;
  const passedTextUrl = searchParams.get('textUrl') || null;
  const passedIaId = searchParams.get('iaId') || null;
  const passedPages = Number(searchParams.get('pages')) || null;

  const {
    readingBooks,
    getBookSavedPage,
    getTemporaryReadingUrl,
    saveTemporaryReadingUrl,
    toggleSaveBook,
    isSaved,
    chapterProgress,
    markVolumeRead,
    getChapterState,
    toggleChapterBookmark,
    isChapterBookmarked,
  } = useLibrary();

  // Use passed cover URL (e.g. MangaDex or OpenLibrary), or build from OLID
  const isOlid = bookId && bookId.startsWith('OL');
  const tempStoredUrl = type !== 'manga' ? getTemporaryReadingUrl(bookId, title) : null;
  const directKnownAvail =
    type !== 'manga' && (tempStoredUrl?.directPdfUrl || tempStoredUrl?.directTextUrl || passedPdf || passedTextUrl)
      ? {
        isAvailable: true,
        format: (tempStoredUrl?.directTextUrl || passedTextUrl) ? 'text' : 'pdf',
        identifier: tempStoredUrl?.iaId || passedIaId || bookId,
        pdfUrl: tempStoredUrl?.directPdfUrl || passedPdf || null,
        textUrl: tempStoredUrl?.directTextUrl || passedTextUrl || null,
        source: (tempStoredUrl?.directTextUrl || passedTextUrl) ? 'gutenberg' : 'archive',
        pageCount: tempStoredUrl?.pageCount || passedPages || null,
        volumes: [],
        author,
        coverUrl: passedCover,
        verification: {
          approved: true,
          confidence: 0.96,
          reason: tempStoredUrl
            ? 'Instant access via temporarily stored Currently Reading URL'
            : 'Verified Internet Archive edition',
        },
      }
      : null;

  const initialCached = directKnownAvail || getCachedAvailability(title, author, bookId, type);

  const [availability, setAvailability] = useState(
    initialCached || { isAvailable: false, identifier: null, volumes: [] }
  );
  const [isLoading, setIsLoading] = useState(!initialCached);
  const [sortAsc, setSortAsc] = useState(true);
  const [chapterFilter, setChapterFilter] = useState('');
  const [selectedVolKey, setSelectedVolKey] = useState(null);
  const [viewMode, setViewMode] = useState('volumes');
  const [showAllChaptersInVol, setShowAllChaptersInVol] = useState(false);
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);

  const initialBookDesc = type !== 'manga' ? getCachedBookDescription(title, author) : '';
  const [bookDescription, setBookDescription] = useState(initialBookDesc);
  const [isDescLoading, setIsDescLoading] = useState(type !== 'manga' && !initialBookDesc);
  const [bookDescExpanded, setBookDescExpanded] = useState(false);

  const volumeHeaderRef = useRef(null);
  const shelfRef = useRef(null);

  const coverUrl =
    passedCover ||
    availability.coverUrl ||
    (isOlid ? `https://covers.openlibrary.org/b/olid/${bookId}-L.jpg` : null);

  const displayAuthor = author || availability.author || '';
  const volumes = availability.volumes || [];

  // Only render the Manga Series UI if the book actually resolved from MangaDex with volumes
  // (or while initially loading a genuine MangaDex UUID / manga request before resolution finishes).
  // If a regular book (like "The Time Machine") was opened with ?type=manga and resolved via Internet Archive / Gutenberg,
  // render the standard Book Detail UI instead of "MANGA SERIES · 0 Volumes · 0 Chapters".
  const isManga =
    type === 'manga' &&
    (isLoading
      ? !isOlid
      : availability.source === 'mangadex' || (!isOlid && availability.source !== 'archive' && availability.source !== 'gutenberg'));

  // Cover-derived colour theme for the manga hero banner (instantFallback ensures 0ms dark hero UI with zero plain flash)
  const tint = useCoverPalette(isManga ? coverUrl : null, { instantFallback: true });
  const onTint = Boolean(tint);
  const glassPill = onTint
    ? 'border-white/25 bg-white/10 text-white/90 backdrop-blur-sm'
    : 'border-outline-variant/50 bg-surface/85 text-on-surface-variant';

  // Separate simultaneous metadata fetch for book synopsis (completely independent of Internet Archive detection)
  useEffect(() => {
    if (isManga) return;
    let cancelled = false;
    setBookDescExpanded(false);

    const cachedDesc = getCachedBookDescription(title, displayAuthor);
    if (cachedDesc) {
      setBookDescription(cachedDesc);
      setIsDescLoading(false);
      return;
    }

    setIsDescLoading(true);
    setBookDescription('');
    getBookDescription(title, displayAuthor, bookId)
      .then((desc) => {
        if (!cancelled) {
          setBookDescription(desc || '');
          setIsDescLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setIsDescLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [title, displayAuthor, bookId, isManga]);

  useEffect(() => {
    scrollPageToTopInstant();
    let cancelled = false;
    const tempHit = type !== 'manga' ? getTemporaryReadingUrl(bookId, title) : null;
    const fastAvail =
      type !== 'manga' && (tempHit?.directPdfUrl || tempHit?.directTextUrl || passedPdf || passedTextUrl)
        ? {
          isAvailable: true,
          format: (tempHit?.directTextUrl || passedTextUrl) ? 'text' : 'pdf',
          identifier: tempHit?.iaId || passedIaId || bookId,
          pdfUrl: tempHit?.directPdfUrl || passedPdf || null,
          textUrl: tempHit?.directTextUrl || passedTextUrl || null,
          source: (tempHit?.directTextUrl || passedTextUrl) ? 'gutenberg' : 'archive',
          pageCount: tempHit?.pageCount || passedPages || null,
          volumes: [],
          author,
          coverUrl: passedCover,
          verification: {
            approved: true,
            confidence: 0.96,
            reason: tempHit
              ? 'Instant access via temporarily stored Currently Reading URL'
              : 'Verified Internet Archive edition',
          },
        }
        : getCachedAvailability(title, author, bookId, type);

    if (fastAvail) {
      setAvailability(fastAvail);
      setIsLoading(false);
      if (fastAvail.pdfUrl) warmBookPdf(fastAvail.pdfUrl);
      scrollPageToTopInstant();
      return;
    }

    const checkAvailability = async () => {
      setIsLoading(true);
      const result = await checkArchiveAvailability(title, author, bookId, type);
      if (!cancelled) {
        setAvailability(result);
        setIsLoading(false);
        if (result?.pdfUrl) warmBookPdf(result.pdfUrl);
        // If this book is already in Currently Reading, store its resolved direct URL temporarily
        const isCurrentlyReading = (readingBooks || []).some(
          (b) =>
            (b.olid && bookId && b.olid === bookId) ||
            (b.title && title && b.title.toLowerCase() === title.toLowerCase())
        );
        if (isCurrentlyReading && (result?.pdfUrl || result?.textUrl)) {
          saveTemporaryReadingUrl(
            { olid: bookId, title },
            {
              directPdfUrl: result.pdfUrl || null,
              directTextUrl: result.textUrl || null,
              iaId: result.identifier || null,
              pageCount: result.pageCount || null,
            }
          );
        }
        scrollPageToTopInstant();
      }
    };
    checkAvailability();
    return () => {
      cancelled = true;
    };
  }, [title, type, author, bookId, passedPdf, passedTextUrl]);

  // Flatten all chapters in order so Reader can navigate Prev/Next chapter seamlessly
  const allChaptersFlat = useMemo(() => {
    return volumes.flatMap((v) =>
      (v.chapters || []).map((ch) => ({
        ...ch,
        volume: v.volume,
        volumeLabel: v.label,
        volumeCoverUrl: v.coverUrl,
      }))
    );
  }, [volumes]);

  // Set default selected volume based on latest reading progress or Volume 1
  useEffect(() => {
    if (!volumes.length) return;
    setSelectedVolKey((prev) => {
      if (prev && volumes.some((v) => v.volume === prev)) return prev;
      let latestEntry = null;
      for (const ch of allChaptersFlat) {
        const st = chapterProgress[ch.id];
        if (st && (!latestEntry || (st.updatedAt || 0) > latestEntry.updatedAt)) {
          latestEntry = { volume: ch.volume, updatedAt: st.updatedAt || 0 };
        }
      }
      return latestEntry?.volume || volumes[0].volume;
    });
  }, [volumes, allChaptersFlat, chapterProgress]);

  const orderedVolumes = useMemo(() => {
    const q = chapterFilter.trim().toLowerCase();
    const list = volumes
      .map((vol) => {
        if (!q) return vol;
        const volMatches =
          vol.label.toLowerCase().includes(q) ||
          `vol ${vol.volume}`.toLowerCase().includes(q) ||
          `vol. ${vol.volume}`.toLowerCase().includes(q);
        if (volMatches) return vol;
        const matchingChapters = (vol.chapters || []).filter(
          (ch) =>
            String(ch.chapter).toLowerCase().includes(q) ||
            `ch ${ch.chapter}`.toLowerCase().includes(q) ||
            `ch. ${ch.chapter}`.toLowerCase().includes(q) ||
            (ch.title && ch.title.toLowerCase().includes(q))
        );
        if (!matchingChapters.length) return null;
        return { ...vol, chapters: matchingChapters };
      })
      .filter(Boolean);

    if (!sortAsc) {
      return [...list].reverse().map((v) => ({
        ...v,
        chapters: [...(v.chapters || [])].reverse(),
      }));
    }
    return list;
  }, [volumes, chapterFilter, sortAsc]);

  // Active volume in Volumes mode
  const activeVolumeIndex = useMemo(() => {
    if (!orderedVolumes.length) return -1;
    const idx = orderedVolumes.findIndex((v) => v.volume === selectedVolKey);
    return idx >= 0 ? idx : 0;
  }, [orderedVolumes, selectedVolKey]);

  const activeVolume = activeVolumeIndex >= 0 ? orderedVolumes[activeVolumeIndex] : null;

  // Chronological prev/next volume regardless of sort order (from canonical volumes list)
  const canonicalVolIdx = useMemo(() => {
    if (!activeVolume) return -1;
    return volumes.findIndex((v) => v.volume === activeVolume.volume);
  }, [volumes, activeVolume]);

  const prevVolume = canonicalVolIdx > 0 ? volumes[canonicalVolIdx - 1] : null;
  const nextVolume =
    canonicalVolIdx >= 0 && canonicalVolIdx < volumes.length - 1 ? volumes[canonicalVolIdx + 1] : null;

  // Latest 2 chapters of the latest volume for NEW badge fallback
  const latestChapterIds = useMemo(() => {
    const lastVol = volumes[volumes.length - 1];
    const chs = lastVol?.chapters || [];
    return new Set(chs.slice(-2).map((c) => c.id));
  }, [volumes]);

  // Series-level reading stats, resume target, last-read timestamp & "Up next" chapter
  const {
    seriesReadCount,
    seriesReadPercent,
    hasStartedSeries,
    resumeChapter,
    upNextChapter,
    lastReadLabel,
  } = useMemo(() => {
    if (!allChaptersFlat.length) {
      return {
        seriesReadCount: 0,
        seriesReadPercent: 0,
        hasStartedSeries: false,
        resumeChapter: null,
        upNextChapter: null,
        lastReadLabel: null,
      };
    }
    let readCount = 0;
    let latestReading = null;
    let lastReadIdx = -1;
    let latestUpdatedAt = 0;

    allChaptersFlat.forEach((ch, idx) => {
      const st = chapterProgress[ch.id];
      if (!st) return;
      if ((st.updatedAt || 0) > latestUpdatedAt) {
        latestUpdatedAt = st.updatedAt || 0;
      }
      if (st.status === 'read') {
        readCount++;
        lastReadIdx = idx;
      } else if (st.status === 'reading') {
        if (!latestReading || (st.updatedAt || 0) > latestReading.updatedAt) {
          latestReading = { ch, idx, updatedAt: st.updatedAt || 0 };
        }
      }
    });

    let resume = allChaptersFlat[0];
    let resumeIdx = 0;
    if (latestReading) {
      resume = latestReading.ch;
      resumeIdx = latestReading.idx;
    } else if (lastReadIdx >= 0) {
      resumeIdx = Math.min(lastReadIdx + 1, allChaptersFlat.length - 1);
      resume = allChaptersFlat[resumeIdx];
    }

    const upNext =
      resumeIdx >= 0 && resumeIdx + 1 < allChaptersFlat.length
        ? allChaptersFlat[resumeIdx + 1]
        : null;

    let formattedLastRead = null;
    if (latestUpdatedAt > 0) {
      const diffMs = Date.now() - latestUpdatedAt;
      if (diffMs < 60 * 60 * 1000) {
        formattedLastRead = 'just now';
      } else {
        const rel = formatRelativeDate(new Date(latestUpdatedAt).toISOString());
        formattedLastRead = rel ? rel.toLowerCase() : null;
      }
    }

    return {
      seriesReadCount: readCount,
      seriesReadPercent: Math.round((readCount / allChaptersFlat.length) * 100),
      hasStartedSeries: Boolean(latestReading || readCount > 0),
      resumeChapter: resume,
      upNextChapter: upNext,
      lastReadLabel: formattedLastRead,
    };
  }, [allChaptersFlat, chapterProgress]);

  // Silently pre-warm the resume (or first) manga chapter + its opening page images
  // while the user is on the detail page so clicking Read/Continue opens in ~0ms.
  useEffect(() => {
    if (!isManga || !allChaptersFlat.length) return;
    const primaryTarget = resumeChapter || allChaptersFlat[0];
    if (primaryTarget?.id && !primaryTarget.externalUrl) {
      const savedPage = Number(chapterProgress?.[primaryTarget.id]?.currentPage) || 1;
      prewarmMangaChapter({
        title,
        author: displayAuthor,
        olid: bookId,
        chapterId: primaryTarget.id,
        startPageIndex: Math.max(0, savedPage - 1),
        imageCount: 3,
      });
    }
    if (upNextChapter?.id && upNextChapter.id !== primaryTarget?.id && !upNextChapter.externalUrl) {
      prewarmMangaChapter({
        title,
        author: displayAuthor,
        olid: bookId,
        chapterId: upNextChapter.id,
        startPageIndex: 0,
        imageCount: 2,
      });
    }
  }, [isManga, allChaptersFlat, resumeChapter, upNextChapter, title, displayAuthor, bookId]);

  const openMangaReader = ({ chapterIds, volNum, chNum, chTitle, externalUrl }) => {
    if (externalUrl) {
      window.open(externalUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (volumes.length) {
      window.verifiedMangaSeries = {
        bookId,
        title,
        volumes,
        allChapters: allChaptersFlat,
      };
    }
    const p = new URLSearchParams({ type: 'manga', title });
    if (displayAuthor) p.set('author', displayAuthor);
    if (coverUrl) p.set('cover', coverUrl);
    if (availability.identifier) p.set('iaId', availability.identifier);
    if (chapterIds && chapterIds.length) {
      p.set('chapterIds', Array.isArray(chapterIds) ? chapterIds.join(',') : String(chapterIds));
    }
    if (volNum) p.set('vol', String(volNum));
    if (chNum) p.set('ch', String(chNum));
    if (chTitle) p.set('chTitle', chTitle);
    navigate(`/read/${bookId}?${p}`);
  };

  const selectVolumeAndScroll = (volKey) => {
    setSelectedVolKey(volKey);
    setShowAllChaptersInVol(false);
    setViewMode('volumes');
    setTimeout(() => {
      volumeHeaderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  };

  const scrollShelf = (dir) => {
    if (!shelfRef.current) return;
    shelfRef.current.scrollBy({ left: dir * 480, behavior: 'smooth' });
  };

  const firstChapter = allChaptersFlat[0] || null;
  const bookMetaForSave = {
    olid: bookId,
    title,
    author: displayAuthor || 'Unknown Author',
    coverUrl,
    isManga: true,
    firstPublishYear: availability.year || null,
  };
  const saved = isSaved(bookId, title);

  // Determine chapters shown in the Rich Chapter List Card
  const allFilteredChapters = useMemo(() => {
    const list = orderedVolumes.flatMap((v) =>
      (v.chapters || []).map((ch) => ({
        ...ch,
        volume: v.volume,
        volumeLabel: v.label,
        volumeCoverUrl: v.coverUrl,
      }))
    );
    return list;
  }, [orderedVolumes]);

  const displayedChapters = useMemo(() => {
    if (viewMode === 'all') {
      return showAllChaptersInVol || chapterFilter.trim()
        ? allFilteredChapters
        : allFilteredChapters.slice(0, 24);
    }
    if (!activeVolume) return [];
    const chs = (activeVolume.chapters || []).map((ch) => ({
      ...ch,
      volume: activeVolume.volume,
      volumeLabel: activeVolume.label,
      volumeCoverUrl: activeVolume.coverUrl,
    }));
    if (showAllChaptersInVol || chapterFilter.trim()) return chs;
    return chs.slice(0, 8);
  }, [viewMode, activeVolume, allFilteredChapters, showAllChaptersInVol, chapterFilter]);

  const activeVolReadCount = useMemo(() => {
    if (!activeVolume) return 0;
    return (activeVolume.chapters || []).filter((c) => getChapterState(c.id).status === 'read').length;
  }, [activeVolume, chapterProgress]);

  const activeVolAllRead =
    Boolean(activeVolume?.chapters?.length) && activeVolReadCount === activeVolume.chapters.length;

  const activeVolResumeCh = useMemo(() => {
    if (!activeVolume?.chapters?.length) return null;
    const reading = activeVolume.chapters.find((c) => getChapterState(c.id).status === 'reading');
    if (reading) return reading;
    const firstUnread = activeVolume.chapters.find((c) => getChapterState(c.id).status !== 'read');
    return firstUnread || activeVolume.chapters[0];
  }, [activeVolume, chapterProgress]);

  const showScatteredNotice =
    !isLoading &&
    isManga &&
    volumes.length > 0 &&
    allChaptersFlat.length <= 5 &&
    parseFloat(allChaptersFlat[0]?.chapter) > 1.5;

  // -------------------------------------------------------------------------
  // Non-Manga Book Detail Layout (preserved cleanly)
  // -------------------------------------------------------------------------
  if (!isManga) {
    const savedResumePage = getBookSavedPage ? getBookSavedPage(bookId, title) : null;
    const nonMangaSaved = isSaved(bookId, title);
    const nonMangaBookObj = {
      olid: bookId,
      title,
      author: displayAuthor,
      coverUrl,
      isManga: false,
    };

    const openNonMangaReader = (startPage = null) => {
      const readerType = availability.format || type;
      const p = new URLSearchParams({ type: readerType, title });
      if (displayAuthor) p.set('author', displayAuthor);
      if (coverUrl) p.set('cover', coverUrl);
      if (availability.identifier) p.set('iaId', availability.identifier);
      if (availability.pdfUrl) p.set('pdf', availability.pdfUrl);
      if (availability.textUrl) p.set('textUrl', availability.textUrl);
      if (availability.pageCount) p.set('pages', String(availability.pageCount));
      if (startPage) p.set('page', String(startPage));
      if (Array.isArray(availability.pages) && availability.pages.length) {
        window.verifiedMangaPages = {
          key: `${bookId}:${title}`,
          pages: availability.pages,
        };
      }
      navigate(`/read/${bookId}?${p}`);
    };

    return (
      <div className="w-full max-w-4xl mx-auto px-4 py-8 flex-1">
        <button
          onClick={() => navigate(-1)}
          className="mb-6 flex items-center gap-2 text-on-surface-variant hover:text-primary transition-colors font-label-md cursor-pointer"
        >
          <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          <span>Back</span>
        </button>

        <div className="bg-surface-container rounded-2xl p-5 sm:p-6 md:p-8 flex flex-col md:flex-row gap-6 md:gap-8 shadow-sm">
          {/* Book Cover */}
          <div className="w-40 sm:w-52 md:w-1/3 mx-auto md:mx-0 md:self-start bg-surface-container-high rounded-xl aspect-[2/3] flex items-center justify-center border border-outline-variant/20 shadow-md overflow-hidden shrink-0">
            {coverUrl ? (
              <BookCover className="w-full h-full object-cover" title={title} coverUrl={coverUrl} />
            ) : (
              <span className="material-symbols-outlined text-[64px] text-on-surface-variant opacity-30">
                auto_stories
              </span>
            )}
          </div>

          {/* Details & Actions */}
          <div className="w-full md:w-2/3 flex flex-col justify-center">
            <div className="mb-4 text-center md:text-left">
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-headline-lg font-bold text-on-surface mb-1.5">
                {title}
              </h1>
              {displayAuthor && (
                <p className="text-base sm:text-xl text-on-surface-variant italic font-body-lg">
                  by {displayAuthor}
                </p>
              )}
            </div>

            <div className="h-px w-full bg-outline-variant/30 mb-5"></div>

            {/* About this Book (Mockup 1 layout — simultaneous metadata fetch) */}
            {(isDescLoading || bookDescription) && (
              <div className="mb-6">
                <h3 className="font-headline-sm text-lg font-semibold text-on-surface mb-2">
                  About this Book
                </h3>
                {isDescLoading && !bookDescription ? (
                  <div className="flex flex-col gap-2 animate-pulse py-0.5">
                    <div className="h-3.5 bg-surface-container-high rounded w-full" />
                    <div className="h-3.5 bg-surface-container-high rounded w-[96%]" />
                    <div className="h-3.5 bg-surface-container-high rounded w-[92%]" />
                    <div className="h-3.5 bg-surface-container-high rounded w-[68%]" />
                  </div>
                ) : (
                  <p className="text-[14.5px] sm:text-[15px] leading-relaxed text-on-surface-variant whitespace-pre-line">
                    {!bookDescExpanded && bookDescription.length > 270 ? (
                      <>
                        {bookDescription
                          .slice(0, 260)
                          .replace(/\s+\S*$/, '')
                          .replace(/[.,;:\s-]+$/, '')}
                        ...
                        <button
                          type="button"
                          onClick={() => setBookDescExpanded(true)}
                          className="text-primary font-medium hover:underline cursor-pointer ml-0.5 inline"
                        >
                          Read more
                        </button>
                      </>
                    ) : (
                      <>
                        {bookDescription}
                        {bookDescription.length > 270 && (
                          <button
                            type="button"
                            onClick={() => setBookDescExpanded(false)}
                            className="text-primary font-medium hover:underline cursor-pointer ml-1.5 inline"
                          >
                            Show less
                          </button>
                        )}
                      </>
                    )}
                  </p>
                )}
              </div>
            )}

            <h3 className="font-headline-sm text-lg font-semibold mb-4">Reading Options</h3>

            <div className="flex flex-col gap-4 items-start">
              {isLoading ? (
                <div className="bg-surface-container-low text-on-surface-variant text-sm px-6 py-4 rounded-xl flex items-center gap-3 animate-pulse border border-outline-variant/30 w-full md:w-auto">
                  <span className="material-symbols-outlined animate-spin text-[20px]">sync</span>
                  <span>Finding & verifying the correct edition...</span>
                </div>
              ) : availability.isAvailable ? (
                <div className="flex flex-col gap-3 w-full">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => openNonMangaReader(savedResumePage)}
                      className="bg-primary text-on-primary px-8 py-3.5 rounded-full font-label-lg font-semibold hover:opacity-90 transition-all flex items-center justify-center gap-2 shadow-sm flex-1 sm:flex-none hover:-translate-y-0.5 hover:shadow-md cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[22px]">menu_book</span>
                      {savedResumePage ? `Continue · Page ${savedResumePage}` : 'Read Book'}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSaveBook(nonMangaBookObj)}
                      className={`px-4 py-3.5 rounded-full border font-label-md font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${nonMangaSaved
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-outline-variant/50 bg-surface-container-low hover:bg-surface text-on-surface'
                        }`}
                    >
                      <span
                        className="material-symbols-outlined text-[20px]"
                        style={{ fontVariationSettings: nonMangaSaved ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        bookmark
                      </span>
                      <span>{nonMangaSaved ? 'Saved' : 'Save'}</span>
                    </button>
                    {savedResumePage && (
                      <button
                        onClick={() => openNonMangaReader(1)}
                        className="border border-outline-variant/50 bg-surface-container-low hover:bg-surface text-on-surface px-5 py-3.5 rounded-full font-label-md font-semibold transition-colors cursor-pointer w-full sm:w-auto"
                      >
                        Start from Page 1
                      </button>
                    )}
                  </div>
                  {availability.verification && (
                    <div
                      className="bg-surface-container-low text-on-surface-variant px-4 py-3 rounded-lg text-sm border border-outline-variant/30 flex gap-2 items-start max-w-md"
                      title={availability.verification.reason}
                    >
                      <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5 text-primary">
                        verified
                      </span>
                      <p>
                        Verified edition (detection check,{' '}
                        {Math.round(availability.verification.confidence * 100)}% confidence)
                        {availability.chapterNumber ? ` · Ch. ${availability.chapterNumber}` : ''}
                        {availability.pageCount ? ` · ${availability.pageCount} pages` : ''}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3 w-full">
                  <button
                    disabled
                    className="bg-surface-dim text-on-surface-variant/50 px-8 py-3.5 rounded-full font-label-lg font-semibold flex items-center justify-center gap-2 w-full md:w-auto cursor-not-allowed border border-outline-variant/20"
                  >
                    <span className="material-symbols-outlined text-[22px]">lock</span>
                    Read Book
                  </button>
                  <div className="bg-error-container/30 text-error px-4 py-3 rounded-lg text-sm border border-error/20 flex gap-2 items-start max-w-md">
                    <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
                      error
                    </span>
                    <p>
                      {availability.message ||
                        'English full text is not freely available for this title.'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Redesigned Manga Series Detail Page
  // -------------------------------------------------------------------------
  const genresToShow = availability.genres?.length
    ? availability.genres
    : ['Manga', 'Slice of Life', 'Drama'];

  const synopsisText =
    availability.description ||
    (volumes.length > 0
      ? `Read ${title}${displayAuthor ? ` by ${displayAuthor}` : ''} in English across ${volumes.length} ${volumes.length === 1 ? 'volume' : 'volumes'
      } and ${allChaptersFlat.length} verified chapters.`
      : '');

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-6 md:py-8 flex-1 flex flex-col gap-7 pb-16">
      <div>
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-on-surface-variant hover:text-primary transition-colors font-label-md cursor-pointer"
        >
          <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          <span>Back</span>
        </button>
      </div>

      {/* 1. HERO BANNER CARD (colours derived from the cover immediately on frame 0) */}
      <div
        className={`relative overflow-hidden rounded-3xl shadow-sm ${onTint ? 'border border-white/10 shadow-lg' : 'border border-outline-variant/30 bg-surface-container'
          }`}
        style={
          onTint
            ? {
              backgroundColor: tint.base,
              backgroundImage: `radial-gradient(70% 90% at 92% 8%, ${tint.glow} 0%, transparent 60%), radial-gradient(55% 70% at 70% 110%, ${tint.glow2} 0%, transparent 65%), linear-gradient(110deg, ${tint.base} 0%, ${tint.base} 35%, ${tint.baseLight} 100%)`,
            }
            : undefined
        }
      >
        {coverUrl && onTint && (
          <img
            src={resolveImageUrl(coverUrl)}
            referrerPolicy="no-referrer"
            alt=""
            aria-hidden="true"
            className="absolute right-0 top-0 h-full w-[60%] object-cover blur-xl opacity-35 pointer-events-none select-none"
            style={{
              WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 45%, black 100%)',
              maskImage: 'linear-gradient(to right, transparent 0%, black 45%, black 100%)',
            }}
          />
        )}
        {coverUrl && !onTint && (
          <img
            src={resolveImageUrl(coverUrl)}
            referrerPolicy="no-referrer"
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-30 pointer-events-none select-none"
          />
        )}
        {onTint ? (
          <>
            <div className="absolute inset-0 bg-gradient-to-r from-black/45 via-black/20 to-black/5 pointer-events-none" />
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ background: 'radial-gradient(120% 120% at 50% 50%, transparent 55%, rgba(0,0,0,0.35) 100%)' }}
            />
            <div
              className="absolute inset-0 pointer-events-none opacity-[0.07] mix-blend-overlay"
              style={{
                backgroundImage:
                  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")",
              }}
            />
          </>
        ) : (
          <div className="absolute inset-0 bg-gradient-to-r from-surface/75 via-surface/85 to-surface/95 pointer-events-none" />
        )}

        {/* Theme-from-cover swatches */}
        {onTint && (
          <div className="absolute top-4 right-5 z-20 hidden sm:flex flex-col items-end gap-1" title="Colours picked from the cover">
            <div className="flex items-center gap-1.5 rounded-[999px] bg-white/10 border border-white/20 backdrop-blur-sm px-2 py-1.5">
              {tint.swatches.map((c, idx) => (
                <span key={`${c}-${idx}`} className="w-3.5 h-3.5 rounded-[999px] border border-white/40" style={{ backgroundColor: c }} />
              ))}
            </div>
            <span className="text-[10px] font-medium text-white/70 tracking-wide">Theme from cover</span>
          </div>
        )}

        <div className="relative z-10 p-6 md:p-9 flex flex-col md:flex-row gap-7 md:gap-9 items-start md:items-center">
          {/* Sharp Cover */}
          <div
            className={`w-44 sm:w-52 md:w-60 mx-auto md:mx-0 aspect-[2/3] rounded-2xl bg-surface-container-high overflow-hidden shrink-0 transition-transform duration-300 hover:-translate-y-1 ${onTint ? 'border-[3px] border-white/70 shadow-2xl' : 'border border-white/50 shadow-xl'
              }`}
            style={onTint ? { boxShadow: `0 24px 48px -12px rgba(0,0,0,0.55), 0 0 40px -6px ${tint.accentSoft}` } : undefined}
          >
            {coverUrl ? (
              <BookCover
                className="w-full h-full object-cover"
                title={title}
                coverUrl={coverUrl}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-on-surface-variant/30">
                <span className="material-symbols-outlined text-[64px]">auto_stories</span>
              </div>
            )}
          </div>

          {/* Series Info & Actions */}
          <div className="flex-1 min-w-0 flex flex-col gap-3.5 w-full">
            {/* Top Status Pills */}
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-[999px] border px-3.5 py-1 text-[11px] font-bold uppercase tracking-wider ${onTint ? 'border-white/25 bg-white/10 text-white backdrop-blur-sm' : 'border-outline-variant/50 bg-surface/85 text-on-surface'}`}>
                Manga Series
              </span>
              <span className={`rounded-[999px] border px-3.5 py-1 text-xs font-medium ${glassPill}`}>
                {availability.seriesStatus || 'Ongoing'}
              </span>
              {availability.year && (
                <span className={`rounded-[999px] border px-3.5 py-1 text-xs font-medium ${glassPill}`}>
                  {availability.year}
                </span>
              )}
              <span className={`rounded-[999px] border px-3.5 py-1 text-xs font-medium ${glassPill}`}>
                English
              </span>
            </div>

            {/* Title & Author */}
            <div>
              <h1 className={`font-headline-lg text-3xl sm:text-4xl md:text-5xl font-bold leading-tight tracking-tight ${onTint ? 'text-white' : 'text-on-surface'}`}>
                {title}
              </h1>
              {displayAuthor && (
                <p className={`text-lg md:text-xl italic font-body-lg mt-1 ${onTint ? 'text-white/80' : 'text-on-surface-variant'}`}>
                  by {displayAuthor}
                </p>
              )}
            </div>

            {/* Genre Chips */}
            <div className="flex flex-wrap items-center gap-2">
              {genresToShow.map((genre) => (
                <span
                  key={genre}
                  className={`rounded-[999px] border px-3.5 py-1 text-xs font-medium ${onTint ? 'border-white/20 bg-white/[0.07] text-white/85' : 'border-outline-variant/40 bg-surface/65 text-on-surface-variant'}`}
                >
                  {genre}
                </span>
              ))}
            </div>

            {/* Series Stats */}
            {volumes.length > 0 && (
              <div className={`flex flex-wrap items-center gap-2 text-sm font-semibold ${onTint ? 'text-white' : 'text-on-surface'}`}>
                <span className={`material-symbols-outlined text-[17px] ${onTint ? 'text-white/75' : 'text-on-surface-variant'}`}>
                  menu_book
                </span>
                <span>
                  {volumes.length} {volumes.length === 1 ? 'Volume' : 'Volumes'}
                </span>
                <span className={onTint ? 'text-white/50' : 'text-on-surface-variant'}>·</span>
                <span>{allChaptersFlat.length} Chapters</span>
                <span className={onTint ? 'text-white/50' : 'text-on-surface-variant'}>·</span>
                <span>{(availability.totalSeriesPages || 0).toLocaleString()} pages</span>
              </div>
            )}

            {/* Synopsis */}
            {synopsisText && (
              <div className={`text-sm md:text-[15px] leading-relaxed max-w-2xl ${onTint ? 'text-white/80' : 'text-on-surface-variant'}`}>
                <p className={synopsisExpanded ? '' : 'line-clamp-2'}>{synopsisText}</p>
                {synopsisText.length > 130 && (
                  <button
                    onClick={() => setSynopsisExpanded((e) => !e)}
                    className={`font-semibold text-xs mt-1 hover:underline cursor-pointer ${onTint ? 'underline underline-offset-2' : 'text-primary'}`}
                    style={onTint ? { color: tint.accent } : undefined}
                  >
                    {synopsisExpanded ? 'Show less' : 'Read more'}
                  </button>
                )}
              </div>
            )}

            {/* Action Buttons */}
            {isLoading && !availability.isAvailable ? (
              <div className="bg-surface/80 text-on-surface-variant text-sm px-5 py-3 rounded-[999px] inline-flex items-center gap-2.5 border border-outline-variant/30 self-start mt-1">
                <span className="material-symbols-outlined animate-spin text-[18px] text-primary">
                  sync
                </span>
                <span>Loading verified English chapters...</span>
              </div>
            ) : availability.isAvailable ? (
              <div className="flex flex-wrap items-end gap-x-6 gap-y-4 mt-1">
                <div className="flex flex-col gap-3 min-w-0">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => {
                        const target = resumeChapter || firstChapter;
                        if (target) {
                          openMangaReader({
                            chapterIds: [target.id],
                            volNum: target.volume,
                            chNum: target.chapter,
                            chTitle: target.title,
                            externalUrl: target.externalUrl,
                          });
                        } else {
                          openMangaReader({});
                        }
                      }}
                      className={`rounded-[999px] pl-4 pr-5 py-2.5 text-[13px] font-semibold hover:-translate-y-0.5 transition-all flex items-center gap-1.5 cursor-pointer ${onTint ? 'hover:brightness-110' : 'bg-primary text-on-primary shadow-sm hover:opacity-95'
                        }`}
                      style={
                        onTint
                          ? { backgroundColor: tint.accent, color: tint.onAccent, boxShadow: `0 8px 24px -6px ${tint.accentSoft}` }
                          : undefined
                      }
                    >
                      <span className="material-symbols-outlined text-[18px]">play_arrow</span>
                      <span>
                        {hasStartedSeries && resumeChapter
                          ? `Continue · Vol. ${resumeChapter.volume} Ch. ${resumeChapter.chapter}`
                          : firstChapter
                            ? `Start Reading · Vol. ${firstChapter.volume} ${String(firstChapter.chapter).startsWith('Vol.') ? '' : `Ch. ${firstChapter.chapter}`}`.trim()
                            : 'Start Reading'}
                      </span>
                    </button>

                    {firstChapter && (
                      <button
                        onClick={() =>
                          openMangaReader({
                            chapterIds: [firstChapter.id],
                            volNum: firstChapter.volume,
                            chNum: firstChapter.chapter,
                            chTitle: firstChapter.title,
                            externalUrl: firstChapter.externalUrl,
                          })
                        }
                        className={`rounded-[999px] border px-5 py-2.5 text-[13px] font-semibold transition-colors cursor-pointer ${onTint
                          ? 'border-white/40 bg-white/10 hover:bg-white/20 text-white backdrop-blur-sm'
                          : 'border-outline-variant/60 bg-surface/85 hover:bg-surface text-on-surface'
                          }`}
                      >
                        Start from Vol. 1
                      </button>
                    )}

                    <button
                      onClick={() => toggleSaveBook(bookMetaForSave)}
                      title={saved ? 'Remove from Library' : 'Save to Library'}
                      className={`w-10 h-10 rounded-[999px] border flex items-center justify-center transition-colors cursor-pointer ${onTint
                        ? saved
                          ? 'border-white/60 bg-white/25 text-white'
                          : 'border-white/40 bg-white/10 hover:bg-white/20 text-white backdrop-blur-sm'
                        : saved
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-outline-variant/60 bg-surface/85 hover:bg-surface text-on-surface-variant hover:text-primary'
                        }`}
                    >
                      <span
                        className="material-symbols-outlined text-[19px]"
                        style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        bookmark
                      </span>
                    </button>
                  </div>

                  {/* Overall Series Progress */}
                  <div className="flex flex-col gap-1.5 w-full max-w-md">
                    <div className={`h-1.5 w-full rounded-[999px] overflow-hidden ${onTint ? 'bg-white/20' : 'bg-outline-variant/30'}`}>
                      <div
                        className={`h-full rounded-[999px] transition-all duration-300 ${onTint ? '' : 'bg-primary'}`}
                        style={{ width: `${seriesReadPercent}%`, ...(onTint ? { backgroundColor: tint.accent } : {}) }}
                      />
                    </div>
                    <div className={`flex items-center justify-between gap-3 text-xs font-medium ${onTint ? 'text-white/80' : 'text-on-surface-variant'}`}>
                      <span>
                        <span style={onTint ? { color: tint.accent } : undefined} className={onTint ? 'font-semibold' : 'font-semibold text-primary'}>
                          {seriesReadPercent}% read
                        </span>
                        {' · '}
                        {seriesReadCount} of {allChaptersFlat.length} chapters
                      </span>
                      {lastReadLabel && <span className="whitespace-nowrap">Last read {lastReadLabel}</span>}
                    </div>
                  </div>
                </div>

                {/* Up Next mini card */}
                {upNextChapter && (
                  <button
                    onClick={() =>
                      openMangaReader({
                        chapterIds: [upNextChapter.id],
                        volNum: upNextChapter.volume,
                        chNum: upNextChapter.chapter,
                        chTitle: upNextChapter.title,
                      })
                    }
                    className={`group flex items-center gap-3 rounded-2xl border p-2.5 pr-3 text-left w-full sm:w-[270px] transition-colors cursor-pointer ${onTint
                      ? 'border-white/20 bg-white/10 hover:bg-white/15 backdrop-blur-md text-white'
                      : 'border-outline-variant/40 bg-surface/85 hover:bg-surface text-on-surface'
                      }`}
                  >
                    <div className="w-12 h-16 rounded-lg overflow-hidden shrink-0 bg-black/20">
                      {(upNextChapter.volumeCoverUrl || coverUrl) && (
                        <BookCover
                          title={upNextChapter.title || `Chapter ${upNextChapter.chapter}`}
                          coverUrl={upNextChapter.volumeCoverUrl || coverUrl}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`text-[11px] font-medium ${onTint ? 'text-white/65' : 'text-on-surface-variant'}`}>Up next</p>
                      <p className="text-sm font-semibold truncate">
                        Ch. {upNextChapter.chapter}
                        {upNextChapter.title ? ` · ${upNextChapter.title}` : ''}
                      </p>
                      <p className={`text-[11px] ${onTint ? 'text-white/65' : 'text-on-surface-variant'}`}>
                        Vol. {upNextChapter.volume} · {upNextChapter.pages} pages
                      </p>
                    </div>
                    <span
                      className={`w-8 h-8 rounded-[999px] flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${onTint ? 'bg-white/20' : 'bg-primary/10 text-primary'}`}
                    >
                      <span className="material-symbols-outlined text-[18px]">play_arrow</span>
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <div
                className={`px-4 py-3 rounded-xl text-sm border flex gap-2.5 items-start max-w-lg ${onTint
                  ? 'bg-black/35 text-white/90 border-white/20 backdrop-blur-md'
                  : 'bg-error-container/30 text-error border-error/20'
                  }`}
              >
                <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">info</span>
                <p>
                  {availability.message ||
                    'No self-hosted English chapters are currently available on MangaDex for this series.'}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Scattered / Extra Chapters Notice */}
      {showScatteredNotice && (
        <div className="bg-surface-container-low border border-outline-variant/40 rounded-2xl px-5 py-3.5 text-sm text-on-surface-variant flex items-center gap-3">
          <span className="material-symbols-outlined text-primary text-[20px] shrink-0">info</span>
          <p>
            MangaDex currently hosts only scattered bonus/extra English chapters for{' '}
            <strong className="text-on-surface">{title}</strong> rather than the full main run.
          </p>
        </div>
      )}

      {/* 2. STICKY FILTER TOOLBAR */}
      {volumes.length > 0 && (
        <div className="sticky top-16 z-20 bg-surface/95 backdrop-blur-md py-3 -mx-1 px-1 flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant/20">
          {/* Segmented View Tabs */}
          <div className="rounded-[999px] bg-surface-container-high p-1 border border-outline-variant/40 inline-flex items-center">
            <button
              onClick={() => {
                setViewMode('volumes');
                setShowAllChaptersInVol(false);
              }}
              className={`px-4 py-1.5 rounded-[999px] text-xs font-semibold transition-all cursor-pointer ${viewMode === 'volumes'
                ? 'bg-surface text-on-surface shadow-xs'
                : 'text-on-surface-variant hover:text-on-surface'
                }`}
            >
              Volumes
            </button>
            <button
              onClick={() => {
                setViewMode('all');
                setShowAllChaptersInVol(true);
              }}
              className={`px-4 py-1.5 rounded-[999px] text-xs font-semibold transition-all cursor-pointer ${viewMode === 'all'
                ? 'bg-surface text-on-surface shadow-xs'
                : 'text-on-surface-variant hover:text-on-surface'
                }`}
            >
              All Chapters
            </button>
          </div>

          {/* Search Input */}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <span className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3.5 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              type="text"
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              placeholder="Jump to Vol or Ch #..."
              className="w-full rounded-[999px] bg-surface-container-low border border-outline-variant/40 pl-10 pr-4 py-2 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/35"
            />
          </div>

          {/* Sort Pill */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-on-surface-variant hidden sm:inline">Sort</span>
            <button
              onClick={() => setSortAsc((s) => !s)}
              className="rounded-[999px] border border-outline-variant/40 bg-surface-container-low hover:bg-surface-container px-4 py-2 text-xs font-semibold text-on-surface flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>{sortAsc ? 'Vol. 1 → Latest' : 'Latest → Vol. 1'}</span>
              <span className="material-symbols-outlined text-[16px]">
                {sortAsc ? 'expand_more' : 'expand_less'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Loading Skeleton for Volumes & Chapters */}
      {isLoading && volumes.length === 0 && (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-4">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="flex flex-col gap-2 animate-pulse">
                <div className="aspect-[2/3] rounded-xl bg-surface-container-high" />
                <div className="h-3.5 w-12 mx-auto rounded bg-surface-container-high" />
              </div>
            ))}
          </div>
          <div className="bg-surface-container-low rounded-2xl p-6 border border-outline-variant/25 animate-pulse h-28" />
          <div className="bg-surface-container-lowest rounded-2xl p-6 border border-outline-variant/25 animate-pulse h-64" />
        </div>
      )}

      {/* 3. VOLUME COVER SHELF */}
      {volumes.length > 0 && viewMode === 'volumes' && orderedVolumes.length > 0 && (
        <div className="relative">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-on-surface-variant">
              Select a Volume ({orderedVolumes.length})
            </h2>
            {orderedVolumes.length > 6 && (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => scrollShelf(-1)}
                  aria-label="Scroll volumes left"
                  className="w-7 h-7 rounded-[999px] border border-outline-variant/50 bg-surface-container-low hover:bg-surface-container flex items-center justify-center text-on-surface cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">chevron_left</span>
                </button>
                <button
                  onClick={() => scrollShelf(1)}
                  aria-label="Scroll volumes right"
                  className="w-7 h-7 rounded-[999px] border border-outline-variant/50 bg-surface-container-low hover:bg-surface-container flex items-center justify-center text-on-surface cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">chevron_right</span>
                </button>
              </div>
            )}
          </div>

          <div
            ref={shelfRef}
            className={
              orderedVolumes.length <= 6
                ? 'grid grid-cols-3 sm:grid-cols-6 gap-4'
                : 'flex gap-4 overflow-x-auto pb-2 pt-1 px-1 snap-x snap-mandatory'
            }
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {orderedVolumes.map((vol) => {
              const isSelected = activeVolume?.volume === vol.volume;
              const isCompleted =
                vol.chapters?.length > 0 &&
                vol.chapters.every((c) => getChapterState(c.id).status === 'read');

              return (
                <div
                  key={vol.volume}
                  onClick={() => selectVolumeAndScroll(vol.volume)}
                  className={`flex flex-col items-center gap-2 cursor-pointer group snap-start ${orderedVolumes.length > 6 ? 'w-[125px] sm:w-[144px] shrink-0' : ''
                    }`}
                >
                  <div
                    className={`relative w-full aspect-[2/3] rounded-xl overflow-hidden bg-surface-container-high transition-all duration-200 ${isSelected
                      ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface shadow-md -translate-y-0.5'
                      : 'border border-outline-variant/30 shadow-xs group-hover:shadow-md group-hover:-translate-y-0.5'
                      }`}
                  >
                    {vol.coverUrl || coverUrl ? (
                      <BookCover
                        className="w-full h-full object-cover"
                        title={`${title} ${vol.label}`}
                        coverUrl={vol.coverUrl || coverUrl}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-on-surface-variant/30">
                        <span className="material-symbols-outlined text-[32px]">book</span>
                      </div>
                    )}

                    {/* Completed Check Badge */}
                    {isCompleted && (
                      <div
                        title="Volume completed"
                        className="absolute top-2 right-2 w-6 h-6 rounded-[999px] bg-[#2e7d32] text-white flex items-center justify-center shadow-sm"
                      >
                        <span className="material-symbols-outlined text-[15px]">check</span>
                      </div>
                    )}

                    {/* Subtle Hover Play Overlay */}
                    <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="rounded-[999px] bg-surface/95 text-on-surface px-3 py-1 text-xs font-semibold shadow-sm flex items-center gap-1">
                        <span className="material-symbols-outlined text-[15px] text-primary">
                          play_arrow
                        </span>
                        Vol. {vol.volume}
                      </span>
                    </div>
                  </div>

                  <div className="text-center">
                    <p
                      className={`text-xs sm:text-sm transition-colors ${isSelected
                        ? 'text-primary font-bold'
                        : 'text-on-surface font-medium group-hover:text-primary'
                        }`}
                    >
                      Vol. {vol.volume}
                    </p>
                    <p className="text-[11px] text-on-surface-variant">{vol.chapterRange}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. SELECTED VOLUME HEADER CARD (Mockup 2 Top Card) */}
      {volumes.length > 0 && viewMode === 'volumes' && activeVolume && (
        <div
          ref={volumeHeaderRef}
          className="bg-surface-container-low rounded-2xl p-5 md:p-6 border border-outline-variant/40 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5"
        >
          {/* Left: Cover + Title + Segmented Progress */}
          <div className="flex items-center gap-4 md:gap-5 min-w-0">
            <div className="w-16 h-24 rounded-xl overflow-hidden shadow-sm border border-outline-variant/30 bg-surface-container-high shrink-0">
              {activeVolume.coverUrl || coverUrl ? (
                <BookCover
                  className="w-full h-full object-cover"
                  title={`${title} ${activeVolume.label}`}
                  coverUrl={activeVolume.coverUrl || coverUrl}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-on-surface-variant/30">
                  <span className="material-symbols-outlined text-[24px]">book</span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <h2 className="text-2xl md:text-3xl font-headline-md font-bold text-on-surface leading-tight">
                {activeVolume.label}
              </h2>
              <p className="text-xs sm:text-sm text-on-surface-variant font-medium">
                {activeVolume.chapterRange} · {activeVolume.chapterCount}{' '}
                {activeVolume.chapterCount === 1 ? 'chapter' : 'chapters'} · {activeVolume.totalPages}{' '}
                pages
              </p>

              {/* Segmented Volume Progress Bar */}
              <div className="flex items-center gap-3 mt-1 flex-wrap">
                <div className="flex items-center gap-1">
                  {activeVolume.chapters.slice(0, 16).map((ch) => {
                    const st = getChapterState(ch.id);
                    return (
                      <div
                        key={ch.id}
                        title={`Ch. ${ch.chapter} (${st.status})`}
                        className="h-1.5 w-4 sm:w-5 rounded-[999px] bg-outline-variant/35 overflow-hidden"
                      >
                        {st.status === 'read' ? (
                          <div className="h-full w-full bg-primary rounded-[999px]" />
                        ) : st.status === 'reading' ? (
                          <div
                            className="h-full bg-primary rounded-[999px]"
                            style={{ width: `${Math.max(25, st.percentage)}%` }}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                <span className="text-xs font-semibold text-on-surface">
                  {activeVolReadCount} of {activeVolume.chapterCount} read
                </span>
              </div>
            </div>
          </div>

          {/* Right: Action Pills & Volume Switcher */}
          <div className="flex flex-col items-start lg:items-end gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => {
                  const target = activeVolResumeCh || activeVolume.chapters[0];
                  if (target) {
                    openMangaReader({
                      chapterIds: [target.id],
                      volNum: activeVolume.volume,
                      chNum: target.chapter,
                      chTitle: target.title,
                      externalUrl: target.externalUrl,
                    });
                  }
                }}
                className="rounded-[999px] bg-primary text-on-primary px-5 py-2.5 text-xs sm:text-sm font-semibold hover:opacity-95 transition-opacity flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">play_arrow</span>
                <span>
                  {activeVolResumeCh && getChapterState(activeVolResumeCh.id).status === 'reading'
                    ? `Continue Ch. ${activeVolResumeCh.chapter}`
                    : activeVolResumeCh
                      ? `Read Ch. ${activeVolResumeCh.chapter}`
                      : `Read ${activeVolume.label}`}
                </span>
              </button>

              <button
                onClick={() => markVolumeRead(activeVolume.chapters, bookId)}
                className={`rounded-[999px] border px-4 py-2.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${activeVolAllRead
                  ? 'border-[#2e7d32]/40 bg-[#2e7d32]/10 text-[#2e7d32]'
                  : 'border-outline-variant/60 bg-surface hover:bg-surface-container text-on-surface'
                  }`}
              >
                {activeVolAllRead && (
                  <span className="material-symbols-outlined text-[16px]">check</span>
                )}
                <span>{activeVolAllRead ? 'Completed' : 'Mark volume as read'}</span>
              </button>
            </div>

            {/* Joined Prev / Next Volume Pill */}
            {(prevVolume || nextVolume) && (
              <div className="rounded-[999px] border border-outline-variant/50 bg-surface inline-flex divide-x divide-outline-variant/40 text-xs font-semibold overflow-hidden">
                <button
                  onClick={() => prevVolume && selectVolumeAndScroll(prevVolume.volume)}
                  disabled={!prevVolume}
                  className="px-3.5 py-1.5 hover:bg-surface-container disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center gap-1"
                >
                  <span>‹</span>
                  <span>{prevVolume ? `Vol. ${prevVolume.volume}` : 'Start'}</span>
                </button>
                <button
                  onClick={() => nextVolume && selectVolumeAndScroll(nextVolume.volume)}
                  disabled={!nextVolume}
                  className="px-3.5 py-1.5 hover:bg-surface-container disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center gap-1"
                >
                  <span>{nextVolume ? `Vol. ${nextVolume.volume}` : 'Latest'}</span>
                  <span>›</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. RICH CHAPTER LIST CARD (Mockup 2 Bottom Card) */}
      {volumes.length > 0 && (
        displayedChapters.length > 0 ? (
          <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 shadow-xs overflow-hidden divide-y divide-outline-variant/25">
            {displayedChapters.map((ch, idx) => {
              const st = getChapterState(ch.id);
              const isReading = st.status === 'reading';
              const isRead = st.status === 'read';
              const isNew = isRecentOrNewChapter(ch, latestChapterIds);
              const relDate = formatRelativeDate(ch.publishAt);
              const bookmarked = isChapterBookmarked(ch.id);
              const thumbUrl = ch.volumeCoverUrl || coverUrl;
              const cropPos = THUMB_POSITIONS[idx % THUMB_POSITIONS.length];

              return (
                <div
                  key={ch.id}
                  onMouseEnter={() => {
                    if (!ch.externalUrl && ch.id) {
                      const savedPage = Number(st?.currentPage) || 1;
                      prewarmMangaChapter({
                        title,
                        author: displayAuthor,
                        olid: bookId,
                        chapterId: ch.id,
                        startPageIndex: Math.max(0, savedPage - 1),
                        imageCount: 2,
                      });
                    }
                  }}
                  onClick={() =>
                    openMangaReader({
                      chapterIds: [ch.id],
                      volNum: ch.volume,
                      chNum: ch.chapter,
                      chTitle: ch.title,
                      externalUrl: ch.externalUrl,
                    })
                  }
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 px-4 md:px-6 py-4 transition-colors cursor-pointer group ${isReading
                    ? 'bg-[#ffdbcf]/45 border-l-4 border-l-primary'
                    : isRead
                      ? 'bg-surface/60 opacity-85 hover:opacity-100'
                      : 'bg-surface-container-lowest hover:bg-[#ffdbcf]/25'
                    }`}
                >
                  {/* Left: Thumbnail + CH Badge + Title/Progress */}
                  <div className="flex items-center gap-3.5 sm:gap-4 min-w-0 flex-1">
                    {/* 16:10 Chapter Preview Thumbnail */}
                    <div className="w-20 h-12 sm:w-24 sm:h-14 rounded-lg overflow-hidden border border-outline-variant/30 shrink-0 bg-surface-container-high">
                      {thumbUrl ? (
                        <BookCover
                          title={ch.title || `Chapter ${ch.chapter}`}
                          coverUrl={thumbUrl}
                          className={`w-full h-full object-cover ${cropPos} group-hover:scale-105 transition-transform duration-300`}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-on-surface-variant/30">
                          <span className="material-symbols-outlined text-[20px]">menu_book</span>
                        </div>
                      )}
                    </div>

                    {/* CH Pill Badge */}
                    <span className="rounded-[999px] border border-outline-variant/50 bg-surface-container-low px-3.5 py-1 text-xs font-bold tracking-wide text-on-surface shrink-0">
                      CH {ch.chapter}
                    </span>

                    {/* Title & Subtitle / Reading Bar */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="font-headline-sm text-base md:text-lg font-semibold text-on-surface truncate">
                          {ch.title ? ch.title : `Chapter ${ch.chapter}`}
                        </p>
                        {isNew && (
                          <span className="rounded-[999px] bg-[#e66025] text-white text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider shrink-0">
                            NEW
                          </span>
                        )}
                      </div>

                      {isReading ? (
                        <div className="flex items-center gap-2.5 mt-1.5">
                          <div className="w-32 sm:w-44 h-1.5 rounded-[999px] bg-outline-variant/40 overflow-hidden">
                            <div
                              className="h-full bg-primary rounded-[999px]"
                              style={{ width: `${Math.max(8, st.percentage)}%` }}
                            />
                          </div>
                          <span className="text-xs font-semibold text-on-surface-variant">
                            {st.percentage}%
                          </span>
                        </div>
                      ) : (
                        <p className="text-xs text-on-surface-variant truncate mt-0.5">
                          {viewMode === 'all' ? `Vol. ${ch.volume} · ` : ''}
                          {ch.group || 'Official English'}
                          {relDate ? ` · ${relDate}` : ''} · {ch.pages} pages
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Status + Action Pills */}
                  <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
                    {isRead ? (
                      <span className="rounded-[999px] bg-surface-container-high/85 text-on-surface-variant px-4 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[15px] text-[#2e7d32]">
                          check
                        </span>
                        <span>Read</span>
                      </span>
                    ) : isReading ? (
                      <>
                        <span className="text-xs font-semibold text-primary hidden md:inline">
                          Reading · page {st.currentPage} of {st.totalPages || ch.pages}
                        </span>
                        <span className="rounded-[999px] bg-primary text-on-primary px-5 py-1.5 text-xs font-semibold shadow-xs">
                          Resume
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="rounded-[999px] border border-outline-variant/60 bg-surface px-5 py-1.5 text-xs font-semibold text-on-surface group-hover:bg-[#e06328] group-hover:text-white group-hover:border-[#e06328] transition-colors inline-flex items-center gap-1">
                          <span>Read</span>
                          <span className="hidden group-hover:inline">›</span>
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleChapterBookmark(ch.id);
                          }}
                          title={bookmarked ? 'Remove chapter bookmark' : 'Bookmark chapter'}
                          className={`w-8 h-8 rounded-[999px] border flex items-center justify-center transition-colors cursor-pointer ${bookmarked
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-outline-variant/50 bg-surface text-on-surface-variant hover:text-primary'
                            }`}
                        >
                          <span
                            className="material-symbols-outlined text-[16px]"
                            style={{ fontVariationSettings: bookmarked ? "'FILL' 1" : "'FILL' 0" }}
                          >
                            bookmark
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Footer */}
            <div className="bg-surface-container-low/75 px-4 md:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 flex justify-start sm:justify-center">
                {viewMode === 'volumes' ? (
                  <button
                    onClick={() => {
                      setViewMode('all');
                      setShowAllChaptersInVol(true);
                    }}
                    className="text-xs sm:text-sm font-medium text-on-surface-variant hover:text-primary transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <span>Show all {allChaptersFlat.length} chapters</span>
                    <span className="material-symbols-outlined text-[18px]">expand_more</span>
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setViewMode('volumes');
                      setShowAllChaptersInVol(false);
                    }}
                    className="text-xs sm:text-sm font-medium text-on-surface-variant hover:text-primary transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <span>Back to Volume view</span>
                    <span className="material-symbols-outlined text-[18px]">expand_less</span>
                  </button>
                )}
              </div>

              {viewMode === 'volumes' && nextVolume && (
                <button
                  onClick={() => selectVolumeAndScroll(nextVolume.volume)}
                  className="rounded-[999px] border border-outline-variant/50 bg-surface hover:bg-surface-container pl-4 pr-1.5 py-1 text-xs font-semibold text-on-surface flex items-center gap-2.5 shadow-xs transition-colors cursor-pointer"
                >
                  <span>
                    Next: {nextVolume.label} · {nextVolume.chapterRange} →
                  </span>
                  <div className="w-7 h-9 rounded-md overflow-hidden bg-surface-container-high border border-outline-variant/30 shrink-0">
                    {(nextVolume.coverUrl || coverUrl) && (
                      <BookCover
                        title={nextVolume.label}
                        coverUrl={nextVolume.coverUrl || coverUrl}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-surface-container rounded-2xl p-8 text-center border border-outline-variant/25 text-on-surface-variant">
            No volumes or chapters matched "{chapterFilter}".
          </div>
        )
      )}
    </div>
  );
}
