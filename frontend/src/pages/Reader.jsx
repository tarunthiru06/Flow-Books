import React, { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { useLibrary } from '../context/LibraryContext';
import { resolveArchiveBook, getReadingUrls, getGutenbergText } from '../services/api';
import { resolveImageUrl } from '../components/BookCover';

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
  
  const { readingBooks, getBookSavedPage, updateProgress, updateChapterProgress } = useLibrary();

  const canvasRef = useRef(null);
  const activePdfTaskRef = useRef(null);
  const activePdfDocRef = useRef(null);
  const activeRenderTaskRef = useRef(null);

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
      if (activeRenderTaskRef.current) {
        try { activeRenderTaskRef.current.cancel(); } catch {}
        activeRenderTaskRef.current = null;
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
          setCurrentPage(0);
          // 1. If specific chapterIds were chosen from the Volumes/Chapters list, fetch those pages
          const author = searchParams.get('author') || '';
          const result = await resolveArchiveBook({
            title,
            author,
            olid: bookId,
            type: 'manga',
            includePages: true,
            chapterIds: passedChapterIds || null,
          });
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
          setPages(result.pages);
        } else if (type === 'pdf') {
          // 1. Use the PDF already verified on the detail page, otherwise ask the detector
          let archivePdfUrl = passedPdfUrl && passedPdfUrl.startsWith('https://archive.org/download/') ? passedPdfUrl : null;
          let expectedScanPages = Number(passedPages) || null;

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
          }
          
          // 2. Load PDF from our pre-warmed localhost RAM cache / single tee stream
          //    (Avoids 8+ sequential 2.5s Range round-trips to archive.org on non-linearized scans!)
          const proxyUrl = `http://localhost:5000/api/proxy-pdf?url=${encodeURIComponent(archivePdfUrl)}`;
          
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
          let targetTextUrl = passedTextUrl;
          if (!targetTextUrl) {
            const author = searchParams.get('author') || '';
            const urls = await getReadingUrls(bookId, title, author);
            targetTextUrl = urls?.textUrl;
          }
          if (!targetTextUrl) {
            throw new Error(`No English Gutenberg text found for "${cleanTitle}".`);
          }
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

  // Render PDF page when currentPage changes + pre-decode next 3 pages in worker cache
  useEffect(() => {
    if ((type === 'pdf' || type === 'local-pdf') && pdfDoc && canvasRef.current) {
      let cancelled = false;
      let spinnerTimer = null;

      if (activeRenderTaskRef.current) {
        try { activeRenderTaskRef.current.cancel(); } catch {}
        activeRenderTaskRef.current = null;
      }

      const renderPage = async () => {
        spinnerTimer = setTimeout(() => {
          if (!cancelled) setIsPageJumping(true);
        }, 180);

        try {
          const targetPageNumber = Math.min(Math.max(1, currentPage + 1), pdfDoc.numPages);
          const page = await pdfDoc.getPage(targetPageNumber);
          if (cancelled || !canvasRef.current) return;

          const canvas = canvasRef.current;
          const context = canvas.getContext('2d');
          
          // Calculate scale to fit container height/width
          const viewport = page.getViewport({ scale: 1.5 });
          canvas.height = viewport.height;
          canvas.width = viewport.width;

          const renderTask = page.render({
            canvasContext: context,
            viewport: viewport,
          });
          activeRenderTaskRef.current = renderTask;
          
          await renderTask.promise;
          if (cancelled) return;

          // Pre-fetch & parse the next 3 pages ahead in the background so turning pages (e.g. 30 -> 31) is 0ms
          for (let ahead = 1; ahead <= 3; ahead++) {
            const nextNum = targetPageNumber + ahead;
            if (nextNum <= pdfDoc.numPages) {
              pdfDoc
                .getPage(nextNum)
                .then((p) => p.getOperatorList())
                .catch(() => {});
            }
          }
        } catch (err) {
          if (err?.name !== 'RenderingCancelledException' && !cancelled) {
            console.error("Error rendering PDF page", err);
          }
        } finally {
          clearTimeout(spinnerTimer);
          if (!cancelled) setIsPageJumping(false);
        }
      };

      renderPage();
      return () => {
        cancelled = true;
        clearTimeout(spinnerTimer);
        if (activeRenderTaskRef.current) {
          try { activeRenderTaskRef.current.cancel(); } catch {}
          activeRenderTaskRef.current = null;
        }
      };
    }
  }, [currentPage, pdfDoc, type]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'ArrowRight') {
        setCurrentPage(p => Math.min(p + 1, pages.length - 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentPage(p => Math.max(p - 1, 0));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pages.length]);

  // Update progress
  useEffect(() => {
    if (!isLoading && pages.length > 0 && type !== 'ia-embed') {
      // Assuming we don't have cover URL here, but we can store title. 
      // This is a minimal book object needed for context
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
      };
      // pages.length might be 1 if it's a single page manga. 
      // If so, page 1 of 1 is 100%. If page 1 of 10, it's 10%.
      updateProgress(bookObj, currentPage + 1, pages.length);

      if (type === 'manga' && activeFirstChapterId) {
        updateChapterProgress(activeFirstChapterId, currentPage + 1, pages.length, {
          bookId,
          volume: passedVol,
          chapter: passedCh,
          title,
        });
      }
    }
  }, [currentPage, pages.length, type, isLoading, activeFirstChapterId, bookId, passedVol, passedCh, title]);

  const currentTheme = themes[theme];

  return (
    <div className={`fixed inset-0 z-[100] flex flex-col w-full h-full transition-colors duration-300 ${currentTheme.bg} ${currentTheme.text}`}>
      
      {/* Top Bar */}
      <div className={`flex-shrink-0 flex items-center justify-between px-4 py-3 shadow-sm border-b transition-colors duration-300 ${currentTheme.ui}`}>
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={() => navigate(-1)} className="flex items-center gap-1 opacity-70 hover:opacity-100 transition-opacity shrink-0 cursor-pointer">
            <span className="material-symbols-outlined text-[20px]">close</span>
            <span className="font-label-md hidden md:inline">Close</span>
          </button>
          <span className="font-headline-sm line-clamp-1">{title}</span>
          {type === 'manga' && (passedVol || passedCh) && (
            <span className="hidden sm:inline-block bg-primary/20 text-primary text-xs font-semibold px-2.5 py-1 rounded-full shrink-0">
              {passedVol ? `Vol. ${passedVol}` : ''}
              {passedVol && passedCh ? ' · ' : ''}
              {passedCh ? `Ch. ${passedCh}` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* In-Reader Volume / Chapter Switcher for Manga */}
          {type === 'manga' && seriesVolumes.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => jumpToMangaChapter(prevChapter)}
                disabled={!prevChapter}
                title={prevChapter ? `Previous: Ch. ${prevChapter.chapter}` : 'First chapter'}
                className="px-2 py-1 rounded-lg border border-current/20 text-xs font-semibold opacity-80 hover:opacity-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
              >
                Prev Ch
              </button>
              <select
                value={activeFirstChapterId || ''}
                onChange={(e) => {
                  const chosen = allChapters.find((c) => c.id === e.target.value);
                  if (chosen) jumpToMangaChapter(chosen);
                }}
                className="max-w-[160px] sm:max-w-[220px] rounded-lg border border-current/20 bg-transparent px-2.5 py-1 text-xs font-semibold outline-none cursor-pointer"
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
                className="px-2 py-1 rounded-lg border border-current/20 text-xs font-semibold opacity-80 hover:opacity-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
              >
                Next Ch
              </button>
            </div>
          )}

          {/* Theme Toggle */}
          <div className="flex items-center bg-black/5 dark:bg-white/5 rounded-full p-1">
            <button onClick={() => setTheme('light')} className={`w-6 h-6 rounded-full bg-white border border-black/10 flex items-center justify-center ${theme === 'light' ? 'ring-2 ring-primary ring-offset-1' : ''}`} title="Light"></button>
            <button onClick={() => setTheme('sepia')} className={`w-6 h-6 rounded-full bg-[#f4ecd8] border border-black/10 mx-1 flex items-center justify-center ${theme === 'sepia' ? 'ring-2 ring-primary ring-offset-1' : ''}`} title="Sepia"></button>
            <button onClick={() => setTheme('dark')} className={`w-6 h-6 rounded-full bg-[#1a1a1a] border border-white/10 flex items-center justify-center ${theme === 'dark' ? 'ring-2 ring-primary ring-offset-1' : ''}`} title="Dark"></button>
          </div>
        </div>
      </div>

      {/* Main Reading Area */}
      <div className="flex-1 flex justify-center w-full overflow-hidden relative group bg-black/5 dark:bg-black/40">
        
        {/* Invisible Left/Right Click Areas for Navigation */}
        {type !== 'ia-embed' && (
          <>
            <div 
              className="absolute left-0 top-0 bottom-0 w-1/4 cursor-pointer z-10"
              onClick={() => setCurrentPage(p => Math.max(p - 1, 0))}
            />
            <div 
              className="absolute right-0 top-0 bottom-0 w-1/4 cursor-pointer z-10"
              onClick={() => setCurrentPage(p => Math.min(p + 1, pages.length - 1))}
            />
          </>
        )}

        <div className="w-full h-full flex items-center justify-center overflow-auto p-4 md:p-8 z-0">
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
              <img 
                src={resolveImageUrl(pages[currentPage])} 
                referrerPolicy="no-referrer"
                alt={`Page ${currentPage + 1}`}
                className="max-w-full max-h-full object-contain shadow-2xl transition-all duration-300"
                style={{
                  filter: theme === 'dark' ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)' : theme === 'sepia' ? 'sepia(0.5)' : 'none',
                }}
              />
            ) : type === 'text' ? (
              <div className={`w-full max-w-2xl max-h-full overflow-y-auto rounded-xl shadow-xl p-6 md:p-12 border transition-colors duration-300 ${currentTheme.ui}`}>
                <div className="font-serif text-base md:text-lg leading-relaxed space-y-5 whitespace-pre-wrap">
                  {pages[currentPage]}
                </div>
              </div>
            ) : (
              <div className="relative flex items-center justify-center w-full h-full">
                <canvas 
                  ref={canvasRef}
                  className="max-w-full max-h-full object-contain shadow-2xl bg-white transition-all duration-300"
                  style={{
                    filter: theme === 'dark' ? 'invert(0.9) hue-rotate(180deg) contrast(1.2)' : theme === 'sepia' ? 'sepia(0.5)' : 'none',
                  }}
                />
                {isPageJumping && (
                  <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-full bg-black/75 text-white px-3.5 py-1.5 text-xs font-medium shadow-lg backdrop-blur-sm">
                    <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                    <span>Loading page {currentPage + 1}...</span>
                  </div>
                )}
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* Bottom Bar */}
      <div className={`flex-shrink-0 flex flex-col w-full shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] border-t transition-colors duration-300 ${currentTheme.ui}`}>
        <div className="w-full h-1 bg-black/5 dark:bg-white/5">
          <div 
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${pages.length > 0 ? ((currentPage + 1) / pages.length) * 100 : 0}%` }}
          ></div>
        </div>
        
        <div className="flex items-center justify-between px-4 py-3">
          <button 
            onClick={() => setCurrentPage(p => Math.max(p - 1, 0))}
            disabled={currentPage === 0 || pages.length === 0}
            className="flex items-center gap-2 opacity-70 hover:opacity-100 disabled:opacity-30 transition-opacity p-2"
          >
            <span className="material-symbols-outlined text-[24px]">chevron_left</span>
            <span className="font-label-md hidden sm:inline">Prev</span>
          </button>
          
          {/* Page Jump */}
          {pages.length > 0 ? (
            <div className="flex items-center gap-1.5 font-label-md opacity-70 hover:opacity-100 transition-opacity">
              <span className="hidden sm:inline">Page</span>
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
                  className="font-semibold underline-offset-2 hover:underline hover:text-primary transition-colors"
                >
                  {currentPage + 1}
                </button>
              )}
              <span>of {pages.length}</span>
            </div>
          ) : (
            <span className="font-label-md opacity-70">...</span>
          )}
          
          <button 
            onClick={() => setCurrentPage(p => Math.min(p + 1, pages.length - 1))}
            disabled={currentPage === pages.length - 1 || pages.length === 0}
            className="flex items-center gap-2 opacity-70 hover:opacity-100 disabled:opacity-30 transition-opacity p-2"
          >
            <span className="font-label-md hidden sm:inline">Next</span>
            <span className="material-symbols-outlined text-[24px]">chevron_right</span>
          </button>
        </div>
      </div>

    </div>
  );
}
