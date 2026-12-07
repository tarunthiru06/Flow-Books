import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { useLibrary } from '../context/LibraryContext';
import { resolveArchiveBook, getReadingUrls, getGutenbergText } from '../services/api';
import {
  resolveMangaChapterCached,
  preloadMangaWindow,
  prewarmMangaChapter,
} from '../services/mangaPreloadService';
import { resolveImageUrl } from '../components/BookCover';
import { API_ORIGIN } from '../config/apiBase';

function paginatePlainText(rawText, charsPerPage = 2200) {
  const paragraphs = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').trim())
    .filter(Boolean);

  const chunks = [];
  let current = [];
  let len = 0;

  for (const para of paragraphs) {
    if (len + para.length > charsPerPage && current.length > 0) {
      chunks.push(current.join('\n\n'));
      current = [para];
      len = para.length;
    } else {
      current.push(para);
      len += para.length + 2;
    }
  }
  if (current.length > 0) chunks.push(current.join('\n\n'));
  return chunks;
}

const themes = {
  light: { bg: 'bg-[#fcfbf9]', text: 'text-[#2c2825]', ui: 'bg-white border-outline-variant/20' },
  sepia: { bg: 'bg-[#f4ecd8]', text: 'text-[#5b4636]', ui: 'bg-[#f4ecd8] border-[#d3c5a3]' },
  dark: { bg: 'bg-[#1a1a1a]', text: 'text-[#cccccc]', ui: 'bg-[#242424] border-[#333333]' }
};

export default function Reader() {
  const { bookId } = useParams();
  const [searchParams] = useSearchParams();
  const type = searchParams.get('type') || 'pdf';
  const title = searchParams.get('title') || 'Book';
  const passedIaId = searchParams.get('iaId');
  const passedPdfUrl = searchParams.get('pdf');     // verified PDF from BookDetail
  const passedTextUrl = searchParams.get('textUrl'); // verified Gutenberg plain text URL
  const passedPages = searchParams.get('pages');    // verified scan page count
  const passedChapterIds = searchParams.get('chapterIds'); // chosen volume/chapter IDs
  const passedVol = searchParams.get('vol');
  const passedCh = searchParams.get('ch');
  const navigate = useNavigate();

  const seriesCtx =
    type === 'manga' && window.verifiedMangaSeries?.bookId === bookId
      ? window.verifiedMangaSeries
      : null;
  const seriesVolumes = seriesCtx?.volumes || [];
  const allChapters = seriesCtx?.allChapters || [];
  const activeFirstChapterId = passedChapterIds ? passedChapterIds.split(',')[0] : null;
  const activeChapterIdx = allChapters.findIndex((c) => c.id === activeFirstChapterId);
  const prevChapter = activeChapterIdx > 0 ? allChapters[activeChapterIdx - 1] : null;
  const nextChapter =
    activeChapterIdx >= 0 && activeChapterIdx < allChapters.length - 1
      ? allChapters[activeChapterIdx + 1]
      : null;

  const jumpToMangaChapter = (ch) => {
    if (!ch) return;
    const p = new URLSearchParams(searchParams);
    p.set('chapterIds', ch.id);
    if (ch.volume) p.set('vol', String(ch.volume));
    if (ch.chapter) p.set('ch', String(ch.chapter));
    if (ch.title) p.set('chTitle', ch.title);
    else p.delete('chTitle');
    navigate(`/read/${bookId}?${p}`, { replace: true });
  };

  const [pages, setPages] = useState([]);
  const [currentPage, setCurrentPage] = useState(0);
  const [theme, setTheme] = useState('dark');
  const [isLoading, setIsLoading] = useState(true);
  const [loadPercent, setLoadPercent] = useState(null);
  const [isPageJumping, setIsPageJumping] = useState(false);
  const [error, setError] = useState(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pageInput, setPageInput] = useState(''); // for the jump-to-page field
  const [isEditingPage, setIsEditingPage] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [focusToast, setFocusToast] = useState(false);
  const [pageTurnAnim, setPageTurnAnim] = useState(null);
  const [pageLayout, setPageLayout] = useState('single'); // 'single' | 'double'
  const [canDoubleSpread, setCanDoubleSpread] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  
  const {
    readingBooks,
    getBookSavedPage,
    getChapterState,
    getTemporaryReadingUrl,
    updateProgress,
    updateChapterProgress,
  } = useLibrary();

  const canvasRef = useRef(null);
  const rightCanvasRef = useRef(null);
  const spreadStageRef = useRef(null);
  const turnOverlayCanvasRef = useRef(null);
  const snapshotBufferCanvasRef = useRef(null);
  const mangaImgRef = useRef(null);
  const textCardRef = useRef(null);
  const turnAnimTimerRef = useRef(null);
  const turnSeqRef = useRef(0);
  const lastFocusToggleAtRef = useRef(0);
  const focusToastTimerRef = useRef(null);
  const edgeClickTimerRef = useRef(null);
  const resolvedMediaRef = useRef({
    directPdfUrl: passedPdfUrl || null,
    directTextUrl: passedTextUrl || null,
    iaId: passedIaId || null,
    directChapterId: activeFirstChapterId || null,
    directVolume: passedVol || null,
    directChapterNum: passedCh || null,
  });
  const viewportStageRef = useRef(null);
  const zoomContentRef = useRef(null);
  const zoomStateRef = useRef({ scale: 1, x: 0, y: 0 });
  const gestureRef = useRef({
    mode: null, // 'pinch' | 'pan' | 'swipe'
    startDist: 0,
    startScale: 1,
    startX: 0,
    startY: 0,
    startMidX: 0,
    startMidY: 0,
    swipeStartX: null,
    swipeStartY: null,
    hadMultiTouch: false,
    lastTapTime: 0,
    lastTapX: 0,
    lastTapY: 0,
  });
  const activePdfTaskRef = useRef(null);
  const activePdfDocRef = useRef(null);
  const activeRenderTaskRef = useRef(null);
  const activeRightRenderTaskRef = useRef(null);
  const preRenderedPagesRef = useRef(new Map());
  const bgRenderTaskRef = useRef(null);

  const isDoublePage = pageLayout === 'double' && canDoubleSpread && type !== 'ia-embed' && pages.length > 1;
  const pageStep = isDoublePage ? 2 : 1;
  const hasRightPage = isDoublePage && currentPage + 1 < pages.length;
  const displayedLastPageNum = hasRightPage ? currentPage + 2 : currentPage + 1;

  useEffect(() => {
    const onResize = () => setCanDoubleSpread(window.innerWidth >= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const clampPan = (x, y, scale) => {
    if (scale <= 1.01 || !viewportStageRef.current) return { x: 0, y: 0 };
    const rect = viewportStageRef.current.getBoundingClientRect();
    const maxX = Math.max(0, (rect.width * (scale - 1)) / 2);
    const maxY = Math.max(0, (rect.height * (scale - 1)) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    };
  };

  const applyZoomTransform = (nextScale, nextX, nextY, animate = false) => {
    const clampedScale = Math.min(4, Math.max(1, nextScale));
    const finalScale = clampedScale < 1.02 ? 1 : clampedScale;
    const { x, y } = clampPan(nextX, nextY, finalScale);
    zoomStateRef.current = { scale: finalScale, x, y };
    if (zoomContentRef.current) {
      zoomContentRef.current.style.transition = animate ? 'transform 180ms ease-out' : 'none';
      zoomContentRef.current.style.transform =
        finalScale === 1
          ? 'translate3d(0px, 0px, 0px) scale(1)'
          : `translate3d(${x}px, ${y}px, 0px) scale(${finalScale})`;
    }
    setZoomPercent(Math.round(finalScale * 100));
  };

  const resetZoom = (animate = true) => {
    applyZoomTransform(1, 0, 0, animate);
  };

  const toggleFocusMode = useCallback(() => {
    const now = Date.now();
    // Guard against mobile touchend + synthesized dblclick firing within 350ms
    if (now - lastFocusToggleAtRef.current < 350) return;
    lastFocusToggleAtRef.current = now;

    if (edgeClickTimerRef.current) {
      clearTimeout(edgeClickTimerRef.current);
      edgeClickTimerRef.current = null;
    }

    setIsFocusMode((prev) => {
      const next = !prev;
      if (focusToastTimerRef.current) clearTimeout(focusToastTimerRef.current);
      if (next) {
        setFocusToast(true);
        focusToastTimerRef.current = setTimeout(() => setFocusToast(false), 1600);
      } else {
        setFocusToast(false);
      }
      return next;
    });
  }, []);

  const turnToPage = useCallback(
    (targetIdx) => {
      if (!pages.length) return;
      const clamped = Math.min(Math.max(0, targetIdx), pages.length - 1);
      if (clamped === currentPage) return;

      const dir = clamped > currentPage ? 'next' : 'prev';

      if (type !== 'ia-embed' && zoomStateRef.current.scale <= 1.03) {
        let rect = null;
        if ((type === 'pdf' || type === 'local-pdf') && canvasRef.current && canvasRef.current.width > 0) {
          const rightReady =
            hasRightPage && rightCanvasRef.current && rightCanvasRef.current.width > 0;
          rect =
            rightReady && spreadStageRef.current
              ? spreadStageRef.current.getBoundingClientRect()
              : canvasRef.current.getBoundingClientRect();
          if (!snapshotBufferCanvasRef.current) {
            snapshotBufferCanvasRef.current = document.createElement('canvas');
          }
          const snap = snapshotBufferCanvasRef.current;
          const leftW = canvasRef.current.width;
          const leftH = canvasRef.current.height;
          const rightW = rightReady ? rightCanvasRef.current.width : 0;
          const rightH = rightReady ? rightCanvasRef.current.height : 0;
          snap.width = leftW + rightW;
          snap.height = Math.max(leftH, rightH);
          const sCtx = snap.getContext('2d');
          if (sCtx) {
            sCtx.clearRect(0, 0, snap.width, snap.height);
            sCtx.drawImage(canvasRef.current, 0, 0);
            if (rightReady) {
              sCtx.drawImage(rightCanvasRef.current, leftW, 0);
            }
          }
        } else if (type === 'manga' && (spreadStageRef.current || mangaImgRef.current)) {
          rect = (isDoublePage && spreadStageRef.current ? spreadStageRef.current : mangaImgRef.current).getBoundingClientRect();
        } else if (type === 'text' && textCardRef.current) {
          rect = textCardRef.current.getBoundingClientRect();
        }

        if (rect && rect.width > 20 && rect.height > 20) {
          if (turnAnimTimerRef.current) clearTimeout(turnAnimTimerRef.current);
          const animId = ++turnSeqRef.current;
          setPageTurnAnim({
            id: animId,
            dir,
            width: rect.width,
            height: rect.height,
            wasDouble: isDoublePage,
            prevImgUrl: type === 'manga' ? resolveImageUrl(pages[currentPage]) : null,
            prevRightImgUrl:
              type === 'manga' && hasRightPage ? resolveImageUrl(pages[currentPage + 1]) : null,
            prevText: type === 'text' ? pages[currentPage] : null,
            prevRightText: type === 'text' && hasRightPage ? pages[currentPage + 1] : null,
          });
          turnAnimTimerRef.current = setTimeout(() => {
            setPageTurnAnim((curr) => (curr?.id === animId ? null : curr));
          }, 520);
        }
      }

      setCurrentPage(clamped);
    },
    [currentPage, pages, type, isDoublePage, hasRightPage]
  );

  useLayoutEffect(() => {
    if (
      pageTurnAnim &&
      (type === 'pdf' || type === 'local-pdf') &&
      turnOverlayCanvasRef.current &&
      snapshotBufferCanvasRef.current
    ) {
      const dest = turnOverlayCanvasRef.current;
      const src = snapshotBufferCanvasRef.current;
      dest.width = src.width;
      dest.height = src.height;
      const ctx = dest.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, dest.width, dest.height);
        ctx.drawImage(src, 0, 0);
      }
    }
  }, [pageTurnAnim, type]);

  useEffect(() => {
    return () => {
      if (turnAnimTimerRef.current) clearTimeout(turnAnimTimerRef.current);
      if (focusToastTimerRef.current) clearTimeout(focusToastTimerRef.current);
      if (edgeClickTimerRef.current) clearTimeout(edgeClickTimerRef.current);
    };
  }, []);

  const resolveStartingBookPage = (totalPages) => {
    if (!totalPages || totalPages <= 1) return 0;
    const explicitPage = parseInt(searchParams.get('page') || '', 10);
    if (!Number.isNaN(explicitPage) && explicitPage >= 1) {
      return Math.min(explicitPage - 1, totalPages - 1);
    }
    const savedPage = getBookSavedPage ? getBookSavedPage(bookId, title) : null;
    if (savedPage && savedPage > 1) {
      return Math.min(savedPage - 1, totalPages - 1);
    }
    return 0;
  };

  const resolveStartingMangaPage = (chapterId, totalPages) => {
    if (!totalPages || totalPages <= 1) return 0;
    const explicitPage = parseInt(searchParams.get('page') || '', 10);
    if (!Number.isNaN(explicitPage) && explicitPage >= 1) {
      return Math.min(explicitPage - 1, totalPages - 1);
    }
    if (chapterId) {
      if (getChapterState) {
        const chState = getChapterState(chapterId);
        const savedChPage = Number(chState?.currentPage) || 0;
        if (savedChPage > 1 && savedChPage < totalPages) {
          return Math.min(savedChPage - 1, totalPages - 1);
        }
      }
      // Never bleed another chapter's series-level page number into a different/unread chapter
      return 0;
    }
    const savedBookPage = getBookSavedPage ? getBookSavedPage(bookId, title) : null;
    if (savedBookPage && savedBookPage > 1 && savedBookPage < totalPages) {
      return Math.min(savedBookPage - 1, totalPages - 1);
    }
    return 0;
  };

  const handlePageInputCommit = () => {
    const num = parseInt(pageInput, 10);
    if (!isNaN(num) && num >= 1 && num <= pages.length) {
      setCurrentPage(num - 1);
    }
    setIsEditingPage(false);
    setPageInput('');
  };

  const handlePageInputKeyDown = (e) => {
    if (e.key === 'Enter') handlePageInputCommit();
    if (e.key === 'Escape') { setIsEditingPage(false); setPageInput(''); }
  };

  // Initialize
  useEffect(() => {
    let cancelled = false;

    const cleanupPdf = () => {
      if (bgRenderTaskRef.current) {
        try { bgRenderTaskRef.current.cancel(); } catch {}
        bgRenderTaskRef.current = null;
      }
      for (const entry of preRenderedPagesRef.current.values()) {
        try {
          entry.canvas.width = 0;
          entry.canvas.height = 0;
        } catch {}
      }
      preRenderedPagesRef.current.clear();
      if (activeRenderTaskRef.current) {
        try { activeRenderTaskRef.current.cancel(); } catch {}
        activeRenderTaskRef.current = null;
      }
      if (activeRightRenderTaskRef.current) {
        try { activeRightRenderTaskRef.current.cancel(); } catch {}
        activeRightRenderTaskRef.current = null;
      }
      if (activePdfTaskRef.current) {
        try { activePdfTaskRef.current.destroy(); } catch {}
        activePdfTaskRef.current = null;
      }
      if (activePdfDocRef.current) {
        try { activePdfDocRef.current.destroy(); } catch {}
        activePdfDocRef.current = null;
      }
    };

    const loadContent = async () => {
      setIsLoading(true);
      setError(null);
      if (type !== 'manga') {
        cleanupPdf();
        setPdfDoc(null);
      }
      try {
        const cleanTitle = title.split(/[-(:]/)[0].trim(); // Clean title of subtitles
        
        if (type === 'local-pdf') {
          if (!window.localPdfData) throw new Error("No local PDF data found. Please select a file again.");
          
          if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`;
            const loadingTask = window.pdfjsLib.getDocument({ data: window.localPdfData });
            activePdfTaskRef.current = loadingTask;
            const pdf = await loadingTask.promise;
            if (cancelled) {
              pdf.destroy();
              return;
            }
            activePdfDocRef.current = pdf;
            setPdfDoc(pdf);
            setPages(Array(pdf.numPages).fill('pdf-page'));
            setCurrentPage(resolveStartingBookPage(pdf.numPages));
          } else {
             throw new Error("PDF.js library not loaded");
          }
        } else if (type === 'manga') {
          const tempStored = getTemporaryReadingUrl ? getTemporaryReadingUrl(bookId, title) : null;
          const targetChapterIds = passedChapterIds || tempStored?.directChapterId || null;
          const author = searchParams.get('author') || '';
          const result = await resolveMangaChapterCached({
            title,
            author,
            olid: bookId,
            chapterIds: targetChapterIds,
          });
          if (cancelled) return;
          if (result.status !== 'available') {
            throw new Error(result.message || `No verified English chapters found for "${title}".`);
          }
          if (result.format === 'pdf' && result.pdf?.url) {
            const p = new URLSearchParams({ type: 'pdf', title, pdf: result.pdf.url });
            if (result.pageCount) p.set('pages', String(result.pageCount));
            navigate(`/read/${bookId}?${p}`, { replace: true });
            return;
          }
          if (!Array.isArray(result.pages) || result.pages.length === 0) {
            throw new Error('No readable chapter pages returned for this manga.');
          }
          const resolvedChId =
            (targetChapterIds ? String(targetChapterIds).split(',')[0].trim() : null) ||
            activeFirstChapterId ||
            result.chapterId ||
            null;
          const startIdx = resolveStartingMangaPage(resolvedChId, result.pages.length);
          // Immediately kick off image preloading/decoding for the opening spread + next 8 pages
          preloadMangaWindow(result.pages, startIdx, { ahead: 8, behind: 2 });
          setPages(result.pages);
          setCurrentPage(startIdx);
          resolvedMediaRef.current = {
            directPdfUrl: null,
            directTextUrl: null,
            iaId: result.identifier || passedIaId || null,
            directChapterId: resolvedChId,
            directVolume: passedVol || tempStored?.directVolume || result.volumeNumber || null,
            directChapterNum: passedCh || tempStored?.directChapterNum || result.chapterNumber || null,
          };
        } else if (type === 'pdf') {
          // 1. Use passed PDF URL or temporarily stored Currently Reading direct URL before hitting backend resolver
          const tempStored = getTemporaryReadingUrl ? getTemporaryReadingUrl(bookId, title) : null;
          let archivePdfUrl =
            passedPdfUrl && passedPdfUrl.startsWith('https://archive.org/download/')
              ? passedPdfUrl
              : tempStored?.directPdfUrl && tempStored.directPdfUrl.startsWith('https://archive.org/download/')
              ? tempStored.directPdfUrl
              : null;
          let expectedScanPages = Number(passedPages) || Number(tempStored?.pageCount) || null;
          let resolvedIaId = passedIaId || tempStored?.iaId || null;

          if (!archivePdfUrl) {
            const author = searchParams.get('author') || '';
            const result = await resolveArchiveBook({ title, author, olid: bookId, type: 'pdf' });
            if (cancelled) return;
            if (result.status !== 'available') {
              throw new Error(result.message || `No verified PDF found for "${cleanTitle}" on Internet Archive.`);
            }
            if (result.format === 'text' && result.textUrl) {
              const p = new URLSearchParams({ type: 'text', title, textUrl: result.textUrl });
              navigate(`/read/${bookId}?${p}`, { replace: true });
              return;
            }
            archivePdfUrl = result.pdf.url;
            expectedScanPages = result.pageCount || null;
            resolvedIaId = result.identifier || resolvedIaId;
          }

          resolvedMediaRef.current = {
            directPdfUrl: archivePdfUrl,
            directTextUrl: null,
            iaId: resolvedIaId,
            directChapterId: null,
            directVolume: null,
            directChapterNum: null,
          };
          
          // 2. Load PDF from our pre-warmed localhost RAM cache / single tee stream
          //    (Avoids 8+ sequential 2.5s Range round-trips to archive.org on non-linearized scans!)
          const proxyUrl = `${API_ORIGIN}/api/proxy-pdf?url=${encodeURIComponent(archivePdfUrl)}`;
          
          if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`;
            
            try {
              setLoadPercent(0);
              const fetchController = new AbortController();
              activePdfTaskRef.current = { destroy: () => fetchController.abort() };

              const pdfResponse = await fetch(proxyUrl, { signal: fetchController.signal });
              if (!pdfResponse.ok) throw new Error(`Proxy returned HTTP ${pdfResponse.status}`);

              const totalBytes = Number(pdfResponse.headers.get('content-length')) || 0;
              let pdfData;

              if (pdfResponse.body && totalBytes > 0) {
                const reader = pdfResponse.body.getReader();
                const buffer = new Uint8Array(totalBytes);
                let offset = 0;
                const extraChunks = [];

                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (cancelled) return;
                  if (value && value.byteLength > 0) {
                    if (offset + value.byteLength <= buffer.byteLength) {
                      buffer.set(value, offset);
                    } else {
                      extraChunks.push(value);
                    }
                    offset += value.byteLength;
                    setLoadPercent(Math.min(99, Math.round((offset / totalBytes) * 100)));
                  }
                }

                if (extraChunks.length === 0) {
                  pdfData = offset === buffer.byteLength ? buffer : buffer.subarray(0, offset);
                } else {
                  const combined = new Uint8Array(offset);
                  const initialLen = Math.min(offset, buffer.byteLength);
                  combined.set(buffer.subarray(0, initialLen), 0);
                  let pos = initialLen;
                  for (const c of extraChunks) {
                    combined.set(c, pos);
                    pos += c.byteLength;
                  }
                  pdfData = combined;
                }
              } else {
                pdfData = new Uint8Array(await pdfResponse.arrayBuffer());
              }

              setLoadPercent(100);
              const docTask = window.pdfjsLib.getDocument({ data: pdfData });
              activePdfTaskRef.current = docTask;
              const pdf = await docTask.promise;

              if (cancelled) {
                pdf.destroy();
                return;
              }

              // 3. Final check: real PDF page count vs. the verified scan page count
              if (expectedScanPages && Math.abs(pdf.numPages - expectedScanPages) > Math.max(10, expectedScanPages * 0.2)) {
                console.warn(`[Reader] PDF has ${pdf.numPages} pages, verified scan has ${expectedScanPages}`);
              }

              activePdfDocRef.current = pdf;
              setPdfDoc(pdf);
              setPages(Array(pdf.numPages).fill('pdf-page'));
              setCurrentPage(resolveStartingBookPage(pdf.numPages));
            } catch (pdfErr) {
               if (cancelled || pdfErr?.name === 'AbortError') return;
               console.error("PDF fetch failed:", pdfErr);
               throw new Error(`Could not load PDF for "${cleanTitle}". Try using the Upload PDF button to load a local file instead.`);
            }
          } else {
             throw new Error("PDF.js library not loaded");
          }
        } else if (type === 'text') {
          const tempStored = getTemporaryReadingUrl ? getTemporaryReadingUrl(bookId, title) : null;
          let targetTextUrl = passedTextUrl || tempStored?.directTextUrl || null;
          if (!targetTextUrl) {
            const author = searchParams.get('author') || '';
            const urls = await getReadingUrls(bookId, title, author);
            targetTextUrl = urls?.textUrl;
          }
          if (!targetTextUrl) {
            throw new Error(`No English Gutenberg text found for "${cleanTitle}".`);
          }
          resolvedMediaRef.current = {
            directPdfUrl: null,
            directTextUrl: targetTextUrl,
            iaId: passedIaId || null,
            directChapterId: null,
            directVolume: null,
            directChapterNum: null,
          };
          const rawText = await getGutenbergText(targetTextUrl);
          if (cancelled) return;
          if (!rawText) {
            throw new Error(`Could not load text content for "${cleanTitle}".`);
          }
          const textPages = paginatePlainText(rawText);
          if (!textPages.length) {
            throw new Error(`Text content was empty for "${cleanTitle}".`);
          }
          setPages(textPages);
          setCurrentPage(resolveStartingBookPage(textPages.length));
        } else if (type === 'ia-embed') {
          setPages(['ia-embed']);
        }
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          setError(`Failed to load ${type} content: ` + err.message);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    loadContent();
    return () => {
      cancelled = true;
      if (type !== 'manga') {
        cleanupPdf();
      }
    };
  }, [bookId, type, title, passedChapterIds]);

  // Render PDF page(s) via 0ms off-screen bitmap cache + double-buffered swap + rolling 8-page pre-renderer
  useEffect(() => {
    if ((type === 'pdf' || type === 'local-pdf') && pdfDoc && canvasRef.current) {
      let cancelled = false;
      let spinnerTimer = null;

      if (bgRenderTaskRef.current) {
        try { bgRenderTaskRef.current.cancel(); } catch {}
        bgRenderTaskRef.current = null;
      }
      if (activeRenderTaskRef.current) {
        try { activeRenderTaskRef.current.cancel(); } catch {}
        activeRenderTaskRef.current = null;
      }
      if (activeRightRenderTaskRef.current) {
        try { activeRightRenderTaskRef.current.cancel(); } catch {}
        activeRightRenderTaskRef.current = null;
      }

      const renderScale = Math.min(2.0, Math.max(1.4, (window.devicePixelRatio || 1) * 1.15));
      const leftPageNum = Math.min(Math.max(1, currentPage + 1), pdfDoc.numPages);
      const rightPageNum = hasRightPage ? currentPage + 2 : null;
      const cache = preRenderedPagesRef.current;

      const blitToVisible = (cachedEntry, targetCanvas) => {
        if (!cachedEntry || !targetCanvas) return;
        if (targetCanvas.width !== cachedEntry.width || targetCanvas.height !== cachedEntry.height) {
          targetCanvas.width = cachedEntry.width;
          targetCanvas.height = cachedEntry.height;
        }
        const ctx = targetCanvas.getContext('2d');
        ctx.drawImage(cachedEntry.canvas, 0, 0);
      };

      const renderPageToOffscreen = async (pageNum, taskRef) => {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return null;
        const vp = page.getViewport({ scale: renderScale });
        const offscreen = document.createElement('canvas');
        offscreen.width = Math.round(vp.width);
        offscreen.height = Math.round(vp.height);
        const offCtx = offscreen.getContext('2d');
        const task = page.render({ canvasContext: offCtx, viewport: vp });
        if (taskRef) taskRef.current = task;
        await task.promise;
        if (cancelled) {
          offscreen.width = 0;
          offscreen.height = 0;
          return null;
        }
        const entry = {
          canvas: offscreen,
          width: offscreen.width,
          height: offscreen.height,
          scale: renderScale,
        };
        cache.set(pageNum, entry);
        return entry;
      };

      const prunePageCache = (minKeep, maxKeep) => {
        for (const [pNum, entry] of cache.entries()) {
          if (pNum < minKeep || pNum > maxKeep) {
            try {
              entry.canvas.width = 0;
              entry.canvas.height = 0;
            } catch {}
            cache.delete(pNum);
          }
        }
      };

      const renderSpread = async () => {
        const leftCached = cache.get(leftPageNum);
        const rightCached = rightPageNum ? cache.get(rightPageNum) : null;
        const leftHit = leftCached && leftCached.scale === renderScale;
        const rightHit = !rightPageNum || (rightCached && rightCached.scale === renderScale);

        // Fast 0ms path: both visible pages are already pre-rendered as off-screen bitmaps!
        if (leftHit && rightHit) {
          blitToVisible(leftCached, canvasRef.current);
          if (rightPageNum && rightCanvasRef.current) {
            blitToVisible(rightCached, rightCanvasRef.current);
          }
          setIsPageJumping(false);
        } else {
          // Only show pill if a cold random jump genuinely takes >500ms; visible canvas stays intact until swap!
          spinnerTimer = setTimeout(() => {
            if (!cancelled) setIsPageJumping(true);
          }, 500);

          try {
            const renderOne = async (pageNum, targetCanvas, taskRef) => {
              if (!pageNum || pageNum > pdfDoc.numPages || !targetCanvas) return;
              const hit = cache.get(pageNum);
              if (hit && hit.scale === renderScale) {
                blitToVisible(hit, targetCanvas);
                return;
              }
              const entry = await renderPageToOffscreen(pageNum, taskRef);
              if (entry && !cancelled && targetCanvas) {
                blitToVisible(entry, targetCanvas);
              }
            };

            await Promise.all([
              renderOne(leftPageNum, canvasRef.current, activeRenderTaskRef),
              rightPageNum && rightCanvasRef.current
                ? renderOne(rightPageNum, rightCanvasRef.current, activeRightRenderTaskRef)
                : Promise.resolve(),
            ]);
          } catch (err) {
            if (err?.name !== 'RenderingCancelledException' && !cancelled) {
              console.error("Error rendering PDF page", err);
            }
          } finally {
            clearTimeout(spinnerTimer);
            if (!cancelled) setIsPageJumping(false);
          }
        }

        if (cancelled) return;

        // Rolling background bitmap pre-renderer: pre-render next 8 pages + previous 2 pages off-screen
        // so every forward/backward page flip is literally 0ms with zero blank flash!
        const baseNum = rightPageNum || leftPageNum;
        prunePageCache(leftPageNum - 3, baseNum + 10);

        const queue = [];
        for (let ahead = 1; ahead <= 8; ahead++) {
          const n = baseNum + ahead;
          if (n <= pdfDoc.numPages) queue.push(n);
        }
        for (let back = 1; back <= 2; back++) {
          const p = leftPageNum - back;
          if (p >= 1) queue.push(p);
        }

        for (const pNum of queue) {
          if (cancelled) return;
          const existing = cache.get(pNum);
          if (existing && existing.scale === renderScale) continue;
          // Yield a frame so UI clicks & page-curl animations stay silky 60fps
          await new Promise((r) => setTimeout(r, 18));
          if (cancelled) return;
          try {
            await renderPageToOffscreen(pNum, bgRenderTaskRef);
          } catch (bgErr) {
            if (bgErr?.name !== 'RenderingCancelledException') {
              // ignore background pre-render errors silently
            }
            if (cancelled) return;
          }
        }
        bgRenderTaskRef.current = null;
      };

      renderSpread();
      return () => {
        cancelled = true;
        clearTimeout(spinnerTimer);
        if (bgRenderTaskRef.current) {
          try { bgRenderTaskRef.current.cancel(); } catch {}
          bgRenderTaskRef.current = null;
        }
        if (activeRenderTaskRef.current) {
          try { activeRenderTaskRef.current.cancel(); } catch {}
          activeRenderTaskRef.current = null;
        }
        if (activeRightRenderTaskRef.current) {
          try { activeRightRenderTaskRef.current.cancel(); } catch {}
          activeRightRenderTaskRef.current = null;
        }
      };
    }
  }, [currentPage, pdfDoc, type, isDoublePage, hasRightPage]);

  // Rolling Manga Image Preloader & Next-Chapter Pre-warmer (strictly manga only)
  // Pre-decodes next 8 pages + previous 2 pages into RAM so every page turn is 0ms,
  // and silently pre-warms the next chapter when approaching the end of the current chapter.
  useEffect(() => {
    if (type !== 'manga' || !Array.isArray(pages) || pages.length === 0) return;

    const controller = new AbortController();
    preloadMangaWindow(pages, currentPage, {
      ahead: 8,
      behind: 2,
      signal: controller.signal,
    });

    if (nextChapter?.id && !nextChapter.externalUrl && currentPage >= pages.length - 4) {
      prewarmMangaChapter({
        title,
        author: searchParams.get('author') || '',
        olid: bookId,
        chapterId: nextChapter.id,
        startPageIndex: 0,
        imageCount: 3,
      });
    }

    return () => {
      controller.abort();
    };
  }, [type, pages, currentPage, nextChapter, title, bookId]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (isEditingPage) return;
      if (e.key === 'Escape' && isFocusMode) {
        setIsFocusMode(false);
        setFocusToast(false);
        return;
      }
      if (e.key === 'ArrowRight') {
        turnToPage(currentPage + pageStep);
      } else if (e.key === 'ArrowLeft') {
        turnToPage(currentPage - pageStep);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pages.length, currentPage, pageStep, turnToPage, isEditingPage, isFocusMode]);

  // Update progress
  useEffect(() => {
    if (!isLoading && pages.length > 0 && type !== 'ia-embed') {
      const passedAuthor = searchParams.get('author');
      const passedCover = searchParams.get('cover');
      const bookObj = {
        olid: bookId,
        title: title,
        author: passedAuthor || 'Unknown Author',
        coverUrl:
          passedCover ||
          (bookId && /^OL\d+M$/i.test(bookId)
            ? `https://covers.openlibrary.org/b/olid/${bookId}-L.jpg`
            : null),
        readFormat: type,
        isManga: type === 'manga',
        ...resolvedMediaRef.current,
      };
      // For multi-chapter manga, finishing 1 chapter should keep the series in "Continue Reading"
      // instead of prematurely marking the entire manga series 100% completed.
      const effectiveProgressPage =
        type === 'manga' && nextChapter && displayedLastPageNum >= pages.length
          ? Math.max(1, pages.length - 1)
          : displayedLastPageNum;
      updateProgress(bookObj, effectiveProgressPage, pages.length);

      const loadedChapterId = resolvedMediaRef.current?.directChapterId;
      if (
        type === 'manga' &&
        loadedChapterId &&
        (!activeFirstChapterId || loadedChapterId === activeFirstChapterId)
      ) {
        // Save the anchor (left) page so 2-Page Spread at pages 1–2 doesn't record page 2
        // and cause reopening to skip page 1; only mark completed when reaching the final page.
        const savedMangaPage =
          displayedLastPageNum >= pages.length ? pages.length : currentPage + 1;
        updateChapterProgress(loadedChapterId, savedMangaPage, pages.length, {
          bookId,
          volume: passedVol || resolvedMediaRef.current?.directVolume,
          chapter: passedCh || resolvedMediaRef.current?.directChapterNum,
          title,
        });
      }
    }
  }, [currentPage, displayedLastPageNum, pages.length, type, isLoading, activeFirstChapterId, bookId, passedVol, passedCh, title]);

  // Reset zoom level when turning pages or switching chapters
  useEffect(() => {
    resetZoom(false);
  }, [currentPage, bookId, passedChapterIds]);

  // Pinch-to-zoom (two fingers), pan when zoomed, double-tap zoom, swipe page turn, and trackpad pinch
  useEffect(() => {
    const stage = viewportStageRef.current;
    if (!stage || type === 'ia-embed') return;

    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    const getTouchMid = (t1, t2) => ({
      x: (t1.clientX + t2.clientX) / 2,
      y: (t1.clientY + t2.clientY) / 2,
    });

    const onTouchStart = (e) => {
      if (e.touches.length === 1 && e.target?.closest?.('button')) return;
      const g = gestureRef.current;
      if (e.touches.length >= 2) {
        e.preventDefault();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const mid = getTouchMid(e.touches[0], e.touches[1]);
        g.mode = 'pinch';
        g.hadMultiTouch = true;
        g.startDist = Math.max(dist, 10);
        g.startScale = zoomStateRef.current.scale;
        g.startX = zoomStateRef.current.x;
        g.startY = zoomStateRef.current.y;
        g.startMidX = mid.x;
        g.startMidY = mid.y;
        g.swipeStartX = null;
        g.swipeStartY = null;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        g.hadMultiTouch = false;
        if (zoomStateRef.current.scale > 1.02) {
          g.mode = 'pan';
          g.startX = zoomStateRef.current.x;
          g.startY = zoomStateRef.current.y;
          g.startMidX = t.clientX;
          g.startMidY = t.clientY;
          g.swipeStartX = null;
          g.swipeStartY = null;
        } else {
          g.mode = 'swipe';
          g.swipeStartX = t.clientX;
          g.swipeStartY = t.clientY;
        }
      }
    };

    const onTouchMove = (e) => {
      const g = gestureRef.current;
      if (e.touches.length >= 2) {
        e.preventDefault();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const mid = getTouchMid(e.touches[0], e.touches[1]);
        if (g.mode !== 'pinch') {
          g.mode = 'pinch';
          g.hadMultiTouch = true;
          g.startDist = Math.max(dist, 10);
          g.startScale = zoomStateRef.current.scale;
          g.startX = zoomStateRef.current.x;
          g.startY = zoomStateRef.current.y;
          g.startMidX = mid.x;
          g.startMidY = mid.y;
          return;
        }
        const rect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const rawScale = Math.min(4, Math.max(1, g.startScale * (dist / g.startDist)));
        const ratio = rawScale / g.startScale;
        const nextX = (mid.x - cx) - (g.startMidX - cx - g.startX) * ratio;
        const nextY = (mid.y - cy) - (g.startMidY - cy - g.startY) * ratio;
        applyZoomTransform(rawScale, nextX, nextY, false);
      } else if (e.touches.length === 1 && g.mode === 'pan' && zoomStateRef.current.scale > 1.02) {
        e.preventDefault();
        const t = e.touches[0];
        const nextX = g.startX + (t.clientX - g.startMidX);
        const nextY = g.startY + (t.clientY - g.startMidY);
        applyZoomTransform(zoomStateRef.current.scale, nextX, nextY, false);
      }
    };

    const onTouchEnd = (e) => {
      const g = gestureRef.current;

      // If transitioning from 2 fingers down to 1 finger while zoomed, smoothly continue panning
      if (e.touches.length === 1 && zoomStateRef.current.scale > 1.02) {
        const t = e.touches[0];
        g.mode = 'pan';
        g.startX = zoomStateRef.current.x;
        g.startY = zoomStateRef.current.y;
        g.startMidX = t.clientX;
        g.startMidY = t.clientY;
        return;
      }

      if (e.touches.length === 0) {
        if (zoomStateRef.current.scale < 1.05 && zoomStateRef.current.scale !== 1) {
          resetZoom(true);
        }

        const changed = e.changedTouches?.[0];
        if (!g.hadMultiTouch && changed) {
          const endX = changed.clientX;
          const endY = changed.clientY;
          const dx = g.swipeStartX !== null ? endX - g.swipeStartX : 0;
          const dy = g.swipeStartY !== null ? endY - g.swipeStartY : 0;
          const movedLittle = Math.hypot(dx, dy) < 12;

          // Double-tap on mobile toggles Focus Mode
          const now = Date.now();
          if (
            movedLittle &&
            now - g.lastTapTime < 300 &&
            Math.hypot(endX - g.lastTapX, endY - g.lastTapY) < 36
          ) {
            g.lastTapTime = 0;
            toggleFocusMode();
            g.mode = null;
            g.swipeStartX = null;
            g.swipeStartY = null;
            return;
          }

          if (movedLittle) {
            g.lastTapTime = now;
            g.lastTapX = endX;
            g.lastTapY = endY;
          }

          // Single-finger horizontal swipe turns page with curl animation when not zoomed in
          if (
            g.mode === 'swipe' &&
            zoomStateRef.current.scale <= 1.02 &&
            Math.abs(dx) > 55 &&
            Math.abs(dx) > Math.abs(dy) * 1.3
          ) {
            if (dx < 0) turnToPage(currentPage + pageStep);
            else turnToPage(currentPage - pageStep);
          }
        }

        g.mode = null;
        g.swipeStartX = null;
        g.swipeStartY = null;
        g.hadMultiTouch = false;
      }
    };

    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const prev = zoomStateRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextScale = Math.min(4, Math.max(1, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      const nextX = (e.clientX - cx) - (e.clientX - cx - prev.x) * ratio;
      const nextY = (e.clientY - cy) - (e.clientY - cy - prev.y) * ratio;
      applyZoomTransform(nextScale, nextX, nextY, false);
    };

    stage.addEventListener('touchstart', onTouchStart, { passive: false });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onTouchEnd, { passive: true });
    stage.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
      stage.removeEventListener('wheel', onWheel);
    };
  }, [pages.length, type, currentPage, pageStep, turnToPage, toggleFocusMode]);

  const currentTheme = themes[theme];
  const isZoomed = zoomPercent > 102;

  const paperBackGradient =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(0,0,0,0.55) 0%, #3a3a3a 22%, #2b2b2b 58%, #1e1e1e 88%, rgba(0,0,0,0.45) 100%)'
      : theme === 'sepia'
      ? 'linear-gradient(90deg, rgba(62,45,30,0.28) 0%, #fbf5e6 24%, #eadcc0 62%, #dcc9a3 90%, rgba(62,45,30,0.22) 100%)'
      : 'linear-gradient(90deg, rgba(0,0,0,0.22) 0%, #ffffff 24%, #f3f0e8 64%, #e5e0d5 90%, rgba(0,0,0,0.18) 100%)';

  const handleEdgeSingleClick = (dirSign) => {
    if (edgeClickTimerRef.current) clearTimeout(edgeClickTimerRef.current);
    edgeClickTimerRef.current = setTimeout(() => {
      edgeClickTimerRef.current = null;
      turnToPage(currentPage + dirSign * pageStep);
    }, 210);
  };

  const renderPageTurnOverlay = () => {
    if (!pageTurnAnim || isZoomed) return null;
    const isNext = pageTurnAnim.dir === 'next';

    return (
      <div
        key={pageTurnAnim.id}
        aria-hidden="true"
        className="pointer-events-none absolute z-20 overflow-hidden select-none"
        style={{
          width: `${pageTurnAnim.width}px`,
          height: `${pageTurnAnim.height}px`,
        }}
      >
        {/* Snapshot of the outgoing page being peeled away (Next) or uncovered (Prev) */}
        <div
          className={isNext ? 'flow-peel-front-next w-full h-full' : 'flow-peel-hold-prev w-full h-full'}
        >
          {(type === 'pdf' || type === 'local-pdf') && (
            <canvas
              ref={turnOverlayCanvasRef}
              className={`w-full h-full object-contain ${theme === 'sepia' ? 'bg-[#f4ecd8]' : 'bg-white'}`}
              style={{
                filter:
                  theme === 'dark'
                    ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)'
                    : theme === 'sepia'
                    ? 'url(#flow-sepia-paper)'
                    : 'none',
              }}
            />
          )}
          {type === 'manga' && pageTurnAnim.prevImgUrl && (
            <div className="w-full h-full flex items-center justify-center">
              <img
                src={pageTurnAnim.prevImgUrl}
                referrerPolicy="no-referrer"
                alt=""
                className={`${pageTurnAnim.prevRightImgUrl ? 'w-1/2' : 'w-full'} h-full object-contain`}
                style={{
                  filter:
                    theme === 'dark'
                      ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)'
                      : theme === 'sepia'
                      ? 'sepia(0.5)'
                      : 'none',
                }}
              />
              {pageTurnAnim.prevRightImgUrl && (
                <img
                  src={pageTurnAnim.prevRightImgUrl}
                  referrerPolicy="no-referrer"
                  alt=""
                  className="w-1/2 h-full object-contain"
                  style={{
                    filter:
                      theme === 'dark'
                        ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)'
                        : theme === 'sepia'
                        ? 'sepia(0.5)'
                        : 'none',
                  }}
                />
              )}
            </div>
          )}
          {type === 'text' && pageTurnAnim.prevText != null && (
            <div
              className={`w-full h-full overflow-hidden rounded-xl border ${currentTheme.ui} ${
                pageTurnAnim.prevRightText ? 'grid grid-cols-2 divide-x divide-current/10' : ''
              }`}
            >
              <div className="p-6 md:p-10 font-serif text-base md:text-lg leading-relaxed space-y-5 whitespace-pre-wrap overflow-hidden">
                {pageTurnAnim.prevText}
              </div>
              {pageTurnAnim.prevRightText && (
                <div className="p-6 md:p-10 font-serif text-base md:text-lg leading-relaxed space-y-5 whitespace-pre-wrap overflow-hidden">
                  {pageTurnAnim.prevRightText}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Soft cast shadow onto the underneath page ahead of the fold */}
        <div
          className={isNext ? 'flow-curl-shadow-next' : 'flow-curl-shadow-prev'}
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            width: '16%',
            background: isNext
              ? 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.28) 75%, rgba(0,0,0,0.42) 100%)'
              : 'linear-gradient(270deg, transparent 0%, rgba(0,0,0,0.28) 75%, rgba(0,0,0,0.42) 100%)',
          }}
        />

        {/* Cylindrical curled paper back-side rolling across the page */}
        <div
          className={isNext ? 'flow-curl-flap-next' : 'flow-curl-flap-prev'}
          style={{
            position: 'absolute',
            top: '-2%',
            bottom: '-2%',
            width: '15%',
            background: paperBackGradient,
            boxShadow: isNext
              ? '-10px 0 22px rgba(0,0,0,0.28), inset -2px 0 4px rgba(255,255,255,0.45)'
              : '10px 0 22px rgba(0,0,0,0.28), inset 2px 0 4px rgba(255,255,255,0.45)',
            borderRadius: isNext ? '6px 0 0 6px' : '0 6px 6px 0',
          }}
        />
      </div>
    );
  };

  return (
    <div className={`fixed inset-0 z-[100] flex flex-col w-full h-full transition-colors duration-300 ${currentTheme.bg} ${currentTheme.text}`}>
      <style>{`
        @keyframes flowPeelFrontNext {
          0%   { clip-path: inset(0 0% 0 0); }
          100% { clip-path: inset(0 100% 0 0); }
        }
        @keyframes flowCurlFlapNext {
          0%   { left: 100%; transform: skewY(-2.5deg) scaleX(0.55); opacity: 0.95; }
          35%  { transform: skewY(-3.2deg) scaleX(1.05); opacity: 1; }
          88%  { opacity: 0.96; }
          100% { left: -16%; transform: skewY(-1deg) scaleX(0.7); opacity: 0; }
        }
        @keyframes flowCurlShadowNext {
          0%   { left: 86%; opacity: 0.25; }
          30%  { opacity: 0.9; }
          100% { left: -28%; opacity: 0; }
        }
        @keyframes flowPeelHoldPrev {
          0%   { clip-path: inset(0 0 0 0%); }
          100% { clip-path: inset(0 0 0 100%); }
        }
        @keyframes flowCurlFlapPrev {
          0%   { left: -15%; transform: skewY(2.5deg) scaleX(0.6); opacity: 0.85; }
          35%  { transform: skewY(3.2deg) scaleX(1.05); opacity: 1; }
          88%  { opacity: 0.96; }
          100% { left: 100%; transform: skewY(1deg) scaleX(0.7); opacity: 0; }
        }
        @keyframes flowCurlShadowPrev {
          0%   { left: -2%; opacity: 0.4; }
          40%  { opacity: 0.9; }
          100% { left: 100%; opacity: 0; }
        }
        .flow-peel-front-next {
          animation: flowPeelFrontNext 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .flow-curl-flap-next {
          animation: flowCurlFlapNext 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .flow-curl-shadow-next {
          animation: flowCurlShadowNext 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .flow-peel-hold-prev {
          animation: flowPeelHoldPrev 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .flow-curl-flap-prev {
          animation: flowCurlFlapPrev 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .flow-curl-shadow-prev {
          animation: flowCurlShadowPrev 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>
      
      {/* Top Bar (collapses smoothly in Focus Mode) */}
      <div
        className={`flex-shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 transition-all duration-300 ease-out overflow-hidden ${currentTheme.ui} ${
          isFocusMode
            ? 'max-h-0 py-0 opacity-0 -translate-y-full border-b-0 pointer-events-none'
            : 'max-h-24 py-2.5 sm:py-3 pt-safe shadow-sm border-b opacity-100 translate-y-0'
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <button onClick={() => navigate(-1)} className="flex items-center gap-1 opacity-80 hover:opacity-100 transition-opacity shrink-0 cursor-pointer p-1">
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
            <span className="font-label-md hidden md:inline">Back</span>
          </button>
          <span className="font-headline-sm text-[14px] sm:text-base line-clamp-1">{title}</span>
          {type === 'manga' && (passedVol || passedCh) && (
            <span className="hidden sm:inline-block bg-primary/20 text-primary text-xs font-semibold px-2.5 py-1 rounded-full shrink-0">
              {passedVol ? `Vol. ${passedVol}` : ''}
              {passedVol && passedCh ? ' · ' : ''}
              {passedCh ? `Ch. ${passedCh}` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* In-Reader Volume / Chapter Switcher for Manga */}
          {type === 'manga' && seriesVolumes.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => jumpToMangaChapter(prevChapter)}
                disabled={!prevChapter}
                title={prevChapter ? `Previous: Ch. ${prevChapter.chapter}` : 'First chapter'}
                className="px-2 py-1 rounded-lg border border-current/20 text-[11px] sm:text-xs font-semibold opacity-80 hover:opacity-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
              >
                ‹ Ch
              </button>
              <select
                value={activeFirstChapterId || ''}
                onChange={(e) => {
                  const chosen = allChapters.find((c) => c.id === e.target.value);
                  if (chosen) jumpToMangaChapter(chosen);
                }}
                className="max-w-[115px] sm:max-w-[220px] rounded-lg border border-current/20 bg-transparent px-1.5 sm:px-2.5 py-1 text-[11px] sm:text-xs font-semibold outline-none cursor-pointer"
              >
                {seriesVolumes.map((v) => (
                  <optgroup key={v.volume} label={v.label} className="bg-[#242424] text-white">
                    {(v.chapters || []).map((c) => (
                      <option key={c.id} value={c.id} className="bg-[#242424] text-white">
                        Vol. {v.volume} · Ch. {c.chapter}
                        {c.title ? ` — ${c.title}` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <button
                onClick={() => jumpToMangaChapter(nextChapter)}
                disabled={!nextChapter}
                title={nextChapter ? `Next: Ch. ${nextChapter.chapter}` : 'Latest chapter'}
                className="px-2 py-1 rounded-lg border border-current/20 text-[11px] sm:text-xs font-semibold opacity-80 hover:opacity-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
              >
                Ch ›
              </button>
            </div>
          )}

          {/* Single Toggle Button for Two-Page Book Spread (Desktop & Tablet md+) */}
          {type !== 'ia-embed' && pages.length > 1 && (
            <button
              type="button"
              aria-pressed={pageLayout === 'double'}
              onClick={() => setPageLayout((prev) => (prev === 'double' ? 'single' : 'double'))}
              title={
                pageLayout === 'double'
                  ? 'Two-page view is ON — click for single page'
                  : 'Switch to two-page book view'
              }
              className={`hidden md:inline-flex h-8 px-3 rounded-full border items-center gap-1.5 text-xs font-semibold transition-all cursor-pointer ${
                pageLayout === 'double'
                  ? 'bg-primary text-on-primary border-primary shadow-sm ring-2 ring-primary/30'
                  : 'bg-black/5 dark:bg-white/10 border-current/15 opacity-80 hover:opacity-100'
              }`}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H11a2 2 0 0 1 1 .27A2 2 0 0 1 13 3h6.5A2.5 2.5 0 0 1 22 5.5v13a1 1 0 0 1-1 1H13.5a1.5 1.5 0 0 0-1.5 1.5 1.5 1.5 0 0 0-1.5-1.5H3a1 1 0 0 1-1-1v-13Z" />
                <path d="M12 3.3v16.2" />
                <path d="M5.5 8h3.5M5.5 11.5h3.5M15 8h3.5M15 11.5h3.5" />
              </svg>
              <span>2-Page</span>
            </button>
          )}

          {/* Theme Toggle */}
          <div className="flex items-center bg-black/5 dark:bg-white/5 rounded-full p-1">
            <button onClick={() => setTheme('light')} className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-white border border-black/10 flex items-center justify-center ${theme === 'light' ? 'ring-2 ring-primary ring-offset-1' : ''}`} title="Light"></button>
            <button onClick={() => setTheme('sepia')} className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[#f4ecd8] border border-black/10 mx-1 flex items-center justify-center ${theme === 'sepia' ? 'ring-2 ring-primary ring-offset-1' : ''}`} title="Sepia"></button>
            <button onClick={() => setTheme('dark')} className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[#1a1a1a] border border-white/10 flex items-center justify-center ${theme === 'dark' ? 'ring-2 ring-primary ring-offset-1' : ''}`} title="Dark"></button>
          </div>
        </div>
      </div>

      {/* Main Reading Area (Double-click on PC or Double-tap on Mobile toggles Focus Mode) */}
      <div
        ref={viewportStageRef}
        onDoubleClick={(e) => {
          if (e.target?.closest?.('button, input, select')) return;
          toggleFocusMode();
        }}
        style={{ touchAction: type === 'text' && !isZoomed ? 'pan-y' : 'none' }}
        className="flex-1 flex justify-center w-full overflow-hidden relative group bg-black/5 dark:bg-black/40 select-none"
      >
        {/* Brief Focus Mode Pill */}
        {focusToast && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 rounded-full bg-black/75 text-white px-3.5 py-1.5 text-xs font-medium shadow-lg backdrop-blur-sm">
            <span className="material-symbols-outlined text-[15px]">fullscreen</span>
            <span>Focus mode · Double-click or double-tap to exit</span>
          </div>
        )}
        
        {/* Invisible Left/Right Click Areas for Navigation (disabled while zoomed so panning never flips pages) */}
        {type !== 'ia-embed' && !isZoomed && (
          <>
            <div 
              className="absolute left-0 top-0 bottom-0 w-1/6 cursor-pointer z-10"
              onClick={() => handleEdgeSingleClick(-1)}
            />
            <div 
              className="absolute right-0 top-0 bottom-0 w-1/6 cursor-pointer z-10"
              onClick={() => handleEdgeSingleClick(1)}
            />
          </>
        )}

        {/* Floating Zoom Reset Pill */}
        {isZoomed && (
          <button
            type="button"
            onClick={() => resetZoom(true)}
            className="absolute top-3 right-3 z-30 flex items-center gap-1.5 rounded-full bg-black/75 text-white px-3 py-1.5 text-xs font-semibold shadow-lg backdrop-blur-sm active:scale-95 transition-transform cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]">zoom_out_map</span>
            <span>{zoomPercent}% · Reset</span>
          </button>
        )}

        <div
          ref={zoomContentRef}
          style={{ transformOrigin: 'center center', willChange: 'transform' }}
          className={`w-full h-full flex items-center justify-center ${type === 'text' && !isZoomed ? 'overflow-auto' : 'overflow-hidden'} ${
            isFocusMode ? 'p-1.5 sm:p-2 md:p-4' : 'p-3 sm:p-4 md:p-8'
          } z-0 transition-[padding] duration-300`}
        >
          {isLoading ? (
            <div className="flex flex-col items-center gap-4">
              <span className="material-symbols-outlined animate-spin text-[40px] text-primary">progress_activity</span>
              <p className="font-body-lg">
                {type === 'pdf' && loadPercent !== null && loadPercent > 0
                  ? `Opening book... ${loadPercent}%`
                  : `Loading ${type}...`}
              </p>
              {type === 'pdf' && loadPercent !== null && loadPercent > 0 && (
                <div className="w-48 h-1.5 rounded-full bg-current/15 overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-150"
                    style={{ width: `${loadPercent}%` }}
                  />
                </div>
              )}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-4 text-center max-w-md">
              <span className="material-symbols-outlined text-[48px] text-error">error</span>
              <p className="font-body-lg text-error">{error}</p>
            </div>
          ) : pages.length > 0 ? (
            type === 'ia-embed' ? (
              <iframe 
                src={`https://archive.org/embed/${bookId}?ui=embed`}
                width="100%" 
                height="100%" 
                frameBorder="0" 
                webkitallowfullscreen="true" 
                mozallowfullscreen="true" 
                allowFullScreen 
                className="w-full h-full rounded-md shadow-2xl"
                title={title}
              ></iframe>
            ) : type === 'manga' ? (
              <div className="relative flex items-center justify-center w-full h-full">
                <div
                  ref={spreadStageRef}
                  className="relative inline-flex items-center justify-center max-w-full max-h-full shadow-2xl"
                >
                  <img 
                    ref={mangaImgRef}
                    src={resolveImageUrl(pages[currentPage])} 
                    referrerPolicy="no-referrer"
                    alt={`Page ${currentPage + 1}`}
                    className={`${hasRightPage ? 'max-w-[46vw]' : 'max-w-full'} max-h-[calc(100vh-8rem)] object-contain transition-all duration-300`}
                    style={{
                      filter: theme === 'dark' ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)' : theme === 'sepia' ? 'sepia(0.5)' : 'none',
                    }}
                  />
                  {hasRightPage && (
                    <>
                      <img
                        src={resolveImageUrl(pages[currentPage + 1])}
                        referrerPolicy="no-referrer"
                        alt={`Page ${currentPage + 2}`}
                        className="max-w-[46vw] max-h-[calc(100vh-8rem)] object-contain transition-all duration-300"
                        style={{
                          filter: theme === 'dark' ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)' : theme === 'sepia' ? 'sepia(0.5)' : 'none',
                        }}
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-0 left-1/2 -ml-3 w-6 z-10"
                        style={{
                          background:
                            'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.14) 40%, rgba(0,0,0,0.28) 50%, rgba(255,255,255,0.18) 56%, transparent 100%)',
                        }}
                      />
                    </>
                  )}
                </div>
                {renderPageTurnOverlay()}
              </div>
            ) : type === 'text' ? (
              <div className="relative flex items-center justify-center w-full h-full">
                <div
                  ref={textCardRef}
                  className={`w-full ${
                    hasRightPage ? 'max-w-5xl grid grid-cols-2 relative' : 'max-w-2xl'
                  } max-h-full overflow-y-auto rounded-xl shadow-xl border transition-colors duration-300 select-text ${currentTheme.ui}`}
                >
                  <div className="p-6 md:p-10 font-serif text-base md:text-lg leading-relaxed space-y-5 whitespace-pre-wrap">
                    {pages[currentPage]}
                  </div>
                  {hasRightPage && (
                    <>
                      <div className="p-6 md:p-10 font-serif text-base md:text-lg leading-relaxed space-y-5 whitespace-pre-wrap border-l border-current/10">
                        {pages[currentPage + 1]}
                      </div>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-0 left-1/2 -ml-3 w-6"
                        style={{
                          background:
                            'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.08) 42%, rgba(0,0,0,0.16) 50%, rgba(255,255,255,0.12) 58%, transparent 100%)',
                        }}
                      />
                    </>
                  )}
                </div>
                {renderPageTurnOverlay()}
              </div>
            ) : (
              <div className="relative flex items-center justify-center w-full h-full">
                <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true">
                  <defs>
                    <filter id="flow-sepia-paper" colorInterpolationFilters="sRGB">
                      <feColorMatrix
                        type="matrix"
                        values="0.737 0 0 0 0.220  0 0.755 0 0 0.170  0 0 0.717 0 0.130  0 0 0 1 0"
                      />
                    </filter>
                  </defs>
                </svg>
                <div
                  ref={spreadStageRef}
                  className="relative inline-flex items-center justify-center h-full max-h-full max-w-full shadow-2xl"
                >
                  <canvas 
                    ref={canvasRef}
                    className={`${
                      hasRightPage ? 'max-w-[45vw]' : 'max-w-full'
                    } max-h-full object-contain transition-all duration-300 ${
                      theme === 'sepia' ? 'bg-[#f4ecd8]' : 'bg-white'
                    }`}
                    style={{
                      filter:
                        theme === 'dark'
                          ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)'
                          : theme === 'sepia'
                          ? 'url(#flow-sepia-paper)'
                          : 'none',
                    }}
                  />
                  {hasRightPage && (
                    <>
                      <canvas
                        ref={rightCanvasRef}
                        className={`max-w-[45vw] max-h-full object-contain transition-all duration-300 ${
                          theme === 'sepia' ? 'bg-[#f4ecd8]' : 'bg-white'
                        }`}
                        style={{
                          filter:
                            theme === 'dark'
                              ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)'
                              : theme === 'sepia'
                              ? 'url(#flow-sepia-paper)'
                              : 'none',
                        }}
                      />
                      {/* Realistic Center Book-Spine Crease */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-0 left-1/2 -ml-3 w-6 z-10"
                        style={{
                          background:
                            theme === 'dark'
                              ? 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.4) 42%, rgba(0,0,0,0.65) 50%, rgba(255,255,255,0.08) 57%, transparent 100%)'
                              : 'linear-gradient(90deg, transparent 0%, rgba(45,32,20,0.12) 40%, rgba(45,32,20,0.25) 50%, rgba(255,255,255,0.28) 57%, transparent 100%)',
                        }}
                      />
                    </>
                  )}
                </div>
                {renderPageTurnOverlay()}
                {isPageJumping && (
                  <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full bg-black/75 text-white px-3.5 py-1.5 text-xs font-medium shadow-lg backdrop-blur-sm">
                    <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                    <span>Loading page {currentPage + 1}...</span>
                  </div>
                )}
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* Bottom Bar (collapses smoothly in Focus Mode) */}
      <div
        className={`flex-shrink-0 flex flex-col w-full shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] transition-all duration-300 ease-out overflow-hidden ${currentTheme.ui} ${
          isFocusMode
            ? 'max-h-0 pb-0 opacity-0 translate-y-full border-t-0 pointer-events-none'
            : 'max-h-24 pb-safe border-t opacity-100 translate-y-0'
        }`}
      >
        <div className="w-full h-1 bg-black/5 dark:bg-white/5">
          <div 
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${pages.length > 0 ? (displayedLastPageNum / pages.length) * 100 : 0}%` }}
          ></div>
        </div>
        
        <div className="flex items-center justify-between px-4 py-3">
          <button 
            onClick={() => turnToPage(currentPage - pageStep)}
            disabled={currentPage === 0 || pages.length === 0}
            className="flex items-center gap-2 opacity-70 hover:opacity-100 disabled:opacity-30 transition-opacity p-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[24px]">chevron_left</span>
            <span className="font-label-md hidden sm:inline">Prev</span>
          </button>
          
          {/* Page Jump */}
          {pages.length > 0 ? (
            <div className="flex items-center gap-1.5 font-label-md opacity-70 hover:opacity-100 transition-opacity">
              <span className="hidden sm:inline">{hasRightPage ? 'Pages' : 'Page'}</span>
              {isEditingPage ? (
                <input
                  type="number"
                  value={pageInput}
                  min={1}
                  max={pages.length}
                  autoFocus
                  onChange={e => setPageInput(e.target.value)}
                  onBlur={handlePageInputCommit}
                  onKeyDown={handlePageInputKeyDown}
                  className="w-14 text-center rounded-md border px-1 py-0.5 text-sm font-semibold bg-transparent border-current outline-none focus:ring-2 focus:ring-primary"
                />
              ) : (
                <button
                  onClick={() => { setIsEditingPage(true); setPageInput(String(currentPage + 1)); }}
                  title="Click to jump to page"
                  className="font-semibold underline-offset-2 hover:underline hover:text-primary transition-colors cursor-pointer"
                >
                  {hasRightPage ? `${currentPage + 1}–${currentPage + 2}` : currentPage + 1}
                </button>
              )}
              <span>of {pages.length}</span>
            </div>
          ) : (
            <span className="font-label-md opacity-70">...</span>
          )}
          
          <button 
            onClick={() => turnToPage(currentPage + pageStep)}
            disabled={displayedLastPageNum >= pages.length || pages.length === 0}
            className="flex items-center gap-2 opacity-70 hover:opacity-100 disabled:opacity-30 transition-opacity p-2 cursor-pointer"
          >
            <span className="font-label-md hidden sm:inline">Next</span>
            <span className="material-symbols-outlined text-[24px]">chevron_right</span>
          </button>
        </div>
      </div>

    </div>
  );
}
