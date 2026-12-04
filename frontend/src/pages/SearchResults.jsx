import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import BookSkeleton from '../components/BookSkeleton';
import BookCover from '../components/BookCover';
import {
  searchBooks,
  verifySearchCandidateBook,
  prefetchBookOnHover,
  cancelBookHoverPrefetch,
} from '../services/api';
import { getSearchSessionBooks, saveSearchSessionBooks } from '../services/searchSession';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { scrollPageToTopInstant } from '../components/ScrollToTop';

export default function SearchResults() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.get('q');
  const [books, setBooks] = useState(() => getSearchSessionBooks(query) || []);
  const [isLoading, setIsLoading] = useState(() => !getSearchSessionBooks(query));
  const [extraCandidates, setExtraCandidates] = useState([]);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const { toggleSaveBook, isSaved } = useLibrary();

  useEffect(() => {
    let cancelled = false;

    const fetchAndVerifyAllAtOnce = async () => {
      if (!query) return;

      const cachedSessionBooks = getSearchSessionBooks(query);
      if (cachedSessionBooks && cachedSessionBooks.length > 0) {
        setBooks(cachedSessionBooks);
        setExtraCandidates([]);
        setIsLoading(false);
        return;
      }

      scrollPageToTopInstant();
      setBooks([]);
      setExtraCandidates([]);
      setIsLoading(true);

      try {
        const rawResults = (await searchBooks(query)) || [];
        if (cancelled) return;

        // 1 SINGLE parallel wave on the top 6 pending Open Library candidates (~4-5s total max!)
        const pendingIndices = [];
        const leftoverCandidates = [];
        rawResults.forEach((b, idx) => {
          if (!b?.isManga && !b?.pdfUrl && !b?.textUrl) {
            if (pendingIndices.length < 6) {
              pendingIndices.push(idx);
            } else if (leftoverCandidates.length < 10) {
              leftoverCandidates.push(b);
            }
          }
        });

        const resolvedByIdx = new Map();
        if (pendingIndices.length > 0) {
          const outcomes = await Promise.all(
            pendingIndices.map(async (origIdx) => {
              const cand = rawResults[origIdx];
              const res = await verifySearchCandidateBook(cand);
              return { origIdx, res };
            })
          );
          if (cancelled) return;
          for (const { origIdx, res } of outcomes) {
            resolvedByIdx.set(origIdx, res);
          }
        }

        if (cancelled) return;

        // Reassemble in exact ranked order, deduplicating by stream URL and normalized title
        const finalList = [];
        const seenUrls = new Set();
        const seenTitles = new Set();
        for (let idx = 0; idx < rawResults.length; idx++) {
          const item = rawResults[idx];
          if (!item) continue;

          const normT = String(item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');

          if (item.isManga) {
            if (normT && seenTitles.has(`manga:${normT}`)) continue;
            if (normT) seenTitles.add(`manga:${normT}`);
            finalList.push(item);
            continue;
          }

          if (item.pdfUrl || item.textUrl) {
            const u = item.pdfUrl || item.textUrl;
            if (!seenUrls.has(u) && (!normT || !seenTitles.has(`book:${normT}`))) {
              seenUrls.add(u);
              if (normT) seenTitles.add(`book:${normT}`);
              finalList.push(item);
            }
            continue;
          }

          const res = resolvedByIdx.get(idx);
          if (res?.available && (res.pdfUrl || res.textUrl)) {
            const u = res.pdfUrl || res.textUrl;
            if (!seenUrls.has(u) && (!normT || !seenTitles.has(`book:${normT}`))) {
              seenUrls.add(u);
              if (normT) seenTitles.add(`book:${normT}`);
              finalList.push({
                ...item,
                pdfUrl: res.pdfUrl || null,
                textUrl: res.textUrl || null,
                iaId: res.iaId || item.iaId || null,
                pageCount: res.pageCount || item.pageCount || null,
              });
            }
          }
        }

        setBooks(finalList);
        setExtraCandidates(leftoverCandidates);
        saveSearchSessionBooks(query, finalList);
        setIsLoading(false);
        scrollPageToTopInstant();
      } catch (error) {
        console.error(error);
        if (!cancelled) {
          setBooks([]);
          setExtraCandidates([]);
          setIsLoading(false);
        }
      }
    };

    fetchAndVerifyAllAtOnce();
    return () => {
      cancelled = true;
    };
  }, [query]);

  const handleLoadMore = async () => {
    if (isLoadingMore || extraCandidates.length === 0) return;
    setIsLoadingMore(true);
    const nextBatch = extraCandidates.slice(0, 6);
    const remaining = extraCandidates.slice(6);

    try {
      const outcomes = await Promise.all(
        nextBatch.map(async (cand) => ({
          cand,
          res: await verifySearchCandidateBook(cand),
        }))
      );

      const seenUrls = new Set(books.map((b) => b.pdfUrl || b.textUrl).filter(Boolean));
      const seenTitles = new Set(
        books.map((b) => `book:${String(b.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')}`)
      );

      const added = [];
      for (const { cand, res } of outcomes) {
        if (!res?.available || (!res.pdfUrl && !res.textUrl)) continue;
        const u = res.pdfUrl || res.textUrl;
        const normT = `book:${String(cand.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')}`;
        if (seenUrls.has(u) || seenTitles.has(normT)) continue;
        seenUrls.add(u);
        seenTitles.add(normT);
        added.push({
          ...cand,
          pdfUrl: res.pdfUrl || null,
          textUrl: res.textUrl || null,
          iaId: res.iaId || cand.iaId || null,
          pageCount: res.pageCount || cand.pageCount || null,
        });
      }

      const updated = [...books, ...added];
      setBooks(updated);
      setExtraCandidates(remaining);
      saveSearchSessionBooks(query, updated);
    } finally {
      setIsLoadingMore(false);
    }
  };

  return (
    <div className="flex flex-col w-full px-4 md:px-8 py-6 gap-8 pb-12">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline-lg text-headline-lg tracking-tight text-on-surface">
          Results for "{query}"
        </h1>
        <p className="font-body-md text-on-surface-variant text-[15px]">
          {isLoading
            ? 'Finding & verifying readable books...'
            : `Found ${books.length} readable ${books.length === 1 ? 'book' : 'books'}`}
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4 md:gap-6">
        {isLoading ? (
          Array(6).fill(0).map((_, i) => <BookSkeleton key={`skel-search-${i}`} />)
        ) : books.length > 0 ? (
          books.map(book => (
            <div 
              key={book.olid || book.title} 
              onMouseEnter={() => prefetchBookOnHover(book)}
              onMouseLeave={() => cancelBookHoverPrefetch(book)}
              onClick={() => {
                navigate(buildBookDetailUrl(book));
              }}
              className="flex flex-col gap-2 group w-full cursor-pointer"
            >
              <div className="relative w-full aspect-[2/3] rounded-md bg-surface-container overflow-hidden shadow-md group-hover:shadow-xl transition-all duration-300">
                <div className={`absolute top-0 left-0 text-[10px] font-label-sm px-2 py-0.5 rounded-br font-semibold z-10 uppercase tracking-wider ${book.isManga ? 'bg-[#1f1a16]/90 text-white' : 'bg-primary/90 text-on-primary'}`}>
                  {book.isManga ? 'Manga' : 'Book'}
                </div>
                <button 
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSaveBook(book);
                  }}
                  className={`absolute top-1 right-1 w-7 h-7 rounded-full bg-surface-container-lowest/80 backdrop-blur-sm text-on-surface-variant hover:text-primary flex items-center justify-center z-10 transition-colors ${isSaved(book.olid, book.title) ? 'text-primary' : ''}`}
                >
                  <span className="material-symbols-outlined text-[16px]" style={{ fontVariationSettings: isSaved(book.olid, book.title) ? "'FILL' 1" : "'FILL' 0" }}>
                    bookmark
                  </span>
                </button>
                <BookCover 
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" 
                  title={book.title} 
                  coverUrl={book.coverUrl} 
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1 text-[11px] text-primary">
                  {book.isManga && book.rating ? (
                    <>
                      <span className="material-symbols-outlined text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
                      <span className="font-semibold">{Number(book.rating).toFixed(1)}</span>
                      {book.firstPublishYear && (
                        <span className="text-on-surface-variant text-[10.5px]">• {book.firstPublishYear}</span>
                      )}
                    </>
                  ) : (
                    <span className="text-on-surface-variant text-[11px] font-medium">
                      {book.firstPublishYear ? book.firstPublishYear : 'English Edition'}
                    </span>
                  )}
                </div>
                <h4 className="font-headline-sm text-headline-sm text-on-surface text-[15px] leading-tight line-clamp-1 group-hover:text-primary transition-colors">{book.title}</h4>
                <span className="font-body-sm text-body-sm text-on-surface-variant italic text-[13px] line-clamp-1">{book.author}</span>
              </div>
            </div>
          ))
        ) : (
          <div className="col-span-full py-10 flex flex-col items-center justify-center text-on-surface-variant">
            <span className="material-symbols-outlined text-[48px] mb-2 opacity-50">search_off</span>
            <p>No free readable editions found on Internet Archive or MangaDex for "{query}".</p>
          </div>
        )}
      </div>

      {!isLoading && extraCandidates.length > 0 && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={isLoadingMore}
            className="px-5 py-2.5 rounded-full border border-outline-variant/50 bg-surface-container-lowest hover:bg-surface-container text-sm font-semibold text-on-surface hover:text-primary transition-colors shadow-2xs disabled:opacity-60 cursor-pointer flex items-center gap-2"
          >
            {isLoadingMore ? (
              <>
                <span className="material-symbols-outlined animate-spin text-[17px]">progress_activity</span>
                <span>Checking more editions...</span>
              </>
            ) : (
              <span>Show more readable editions</span>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
