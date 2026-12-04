import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import BookSkeleton from './BookSkeleton';
import BookCover from './BookCover';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { getBooksByCategory, prefetchBookOnHover, cancelBookHoverPrefetch } from '../services/api';
import { useNavigate } from 'react-router-dom';

export default function BookRow({ title, categorySlug, seeAllLink = '/explore', subtitle = '' }) {
  const [books, setBooks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const rowRef = useRef(null);
  
  // Calculate simple pagination based on scroll position
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const navigate = useNavigate();
  const { toggleSaveBook, isSaved } = useLibrary();

  useEffect(() => {
    const fetchBooks = async () => {
      setIsLoading(true);
      try {
        const results = await getBooksByCategory(categorySlug, 18);
        setBooks(results || []);
        setCurrentPage(1);
        if (rowRef.current) rowRef.current.scrollLeft = 0;
      } catch (error) {
        console.error("Failed to fetch row books", error);
        setBooks([]);
      }
      setIsLoading(false);
    };
    fetchBooks();
  }, [categorySlug]);

  useEffect(() => {
    const updatePagination = () => {
      if (!rowRef.current || books.length === 0) return;
      const containerWidth = rowRef.current.clientWidth;
      const scrollWidth = rowRef.current.scrollWidth;
      const maxScroll = Math.max(0, scrollWidth - containerWidth);
      if (maxScroll <= 12 || containerWidth <= 0) {
        setTotalPages(1);
        setCurrentPage(1);
        return;
      }
      const rawPages = scrollWidth / containerWidth;
      const pages = rawPages > 2.35 ? Math.ceil(rawPages - 0.35) : 2;
      setTotalPages(pages);
      const progress = Math.min(1, Math.max(0, rowRef.current.scrollLeft / maxScroll));
      setCurrentPage(Math.min(pages, Math.max(1, Math.round(progress * (pages - 1)) + 1)));
    };
    
    // Initial calculate after render
    let timer = null;
    if (!isLoading && books.length > 0) {
      timer = setTimeout(updatePagination, 80);
    }
    
    window.addEventListener('resize', updatePagination);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('resize', updatePagination);
    };
  }, [books, isLoading]);

  const handleScroll = () => {
    if (!rowRef.current || totalPages <= 1) return;
    const maxScroll = rowRef.current.scrollWidth - rowRef.current.clientWidth;
    if (maxScroll <= 12) {
      if (currentPage !== 1) setCurrentPage(1);
      return;
    }
    const progress = Math.min(1, Math.max(0, rowRef.current.scrollLeft / maxScroll));
    const newPage = Math.min(totalPages, Math.max(1, Math.round(progress * (totalPages - 1)) + 1));
    if (newPage !== currentPage) {
      setCurrentPage(newPage);
    }
  };

  const scrollToPage = (targetPage) => {
    if (!rowRef.current || totalPages <= 1) return;
    const clamped = Math.min(totalPages, Math.max(1, targetPage));
    const maxScroll = Math.max(0, rowRef.current.scrollWidth - rowRef.current.clientWidth);
    const targetLeft = ((clamped - 1) / (totalPages - 1)) * maxScroll;
    setCurrentPage(clamped);
    rowRef.current.scrollTo({ left: targetLeft, behavior: 'smooth' });
  };

  const scrollLeft = () => {
    scrollToPage(currentPage - 1);
  };

  const scrollRight = () => {
    scrollToPage(currentPage + 1);
  };

  // Hide any row with fewer than 6 books instead of showing a half-empty shelf
  if (!isLoading && books.length < 6) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4 w-full pt-2 min-w-0">
      <div className="flex items-end justify-between px-1">
        <div className="min-w-0">
          <h2 className="font-headline-lg-mobile md:font-headline-lg text-headline-lg-mobile md:text-headline-lg text-on-surface">{title}</h2>
          {subtitle && (
            <p className="text-[11.5px] sm:text-[12.5px] text-on-surface-variant mt-0.5">{subtitle}</p>
          )}
        </div>
        
        <div className="flex items-center gap-6">
          <div className="hidden md:flex items-center gap-3 text-on-surface-variant font-label-sm">
            <span>Page {currentPage} of {totalPages}</span>
            <div className="flex gap-1.5">
              <button 
                onClick={scrollLeft}
                disabled={currentPage === 1}
                className="w-8 h-8 rounded-full bg-surface hover:bg-surface-dim border border-outline-variant/30 flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
              >
                <span className="material-symbols-outlined text-[18px]">chevron_left</span>
              </button>
              <button 
                onClick={scrollRight}
                disabled={currentPage === totalPages}
                className="w-8 h-8 rounded-full bg-surface hover:bg-surface-dim border border-outline-variant/30 flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
              >
                <span className="material-symbols-outlined text-[18px]">chevron_right</span>
              </button>
            </div>
          </div>
          
          <Link to={seeAllLink} className="text-primary hover:text-primary/80 font-label-md text-label-md transition-colors flex items-center gap-1">
            See All <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </Link>
        </div>
      </div>
      
      <div 
        ref={rowRef}
        onScroll={handleScroll}
        className="flex gap-4 md:gap-6 overflow-x-auto pb-6 snap-x snap-mandatory w-full min-w-0"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        <style dangerouslySetInnerHTML={{__html: `
          div::-webkit-scrollbar { display: none; }
        `}} />
        {isLoading ? (
          Array(6).fill(0).map((_, i) => (
            <div key={`skel-row-${i}`} className="min-w-[150px] md:min-w-[180px] snap-start">
              <BookSkeleton />
            </div>
          ))
        ) : books.length > 0 ? (
          books.map((book, idx) => {
            const saved = isSaved(book.olid, book.title);
            return (
              <div 
                key={book.olid || `book-${idx}`} 
                onMouseEnter={() => prefetchBookOnHover(book, categorySlug)}
                onMouseLeave={() => cancelBookHoverPrefetch(book)}
                onClick={() => {
                  navigate(buildBookDetailUrl(book, categorySlug));
                }}
                className="flex flex-col gap-2 group min-w-[138px] w-[138px] sm:min-w-[155px] sm:w-[155px] md:min-w-[180px] md:w-[180px] cursor-pointer snap-start shrink-0"
              >
                <div className="relative w-full aspect-[2/3] rounded-lg bg-surface-container overflow-hidden shadow-sm group-hover:shadow-lg group-hover:-translate-y-1 transition-all duration-300 border border-outline-variant/15">
                  <button
                    type="button"
                    aria-label={saved ? 'Remove from library' : 'Save to library'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSaveBook(book);
                    }}
                    className={`absolute top-2 right-2 w-8 h-8 rounded-full bg-surface-container-lowest/90 backdrop-blur-sm border border-outline-variant/30 flex items-center justify-center z-10 shadow-xs transition-all cursor-pointer ${
                      saved
                        ? 'opacity-100 text-primary'
                        : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    <span
                      className="material-symbols-outlined text-[17px]"
                      style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" }}
                    >
                      bookmark
                    </span>
                  </button>

                  <BookCover 
                    className="w-full h-full object-cover" 
                    title={book.title} 
                    author={book.author}
                    coverUrl={book.coverUrl} 
                  />
                </div>
                <div className="flex flex-col gap-0.5 mt-1">
                  <h4 className="font-headline-sm text-headline-sm text-on-surface text-[14px] md:text-[15px] leading-snug line-clamp-2 group-hover:text-primary transition-colors">
                    {book.title}
                  </h4>
                  <span className="font-body-sm text-body-sm text-on-surface-variant italic text-[12px] md:text-[13px] line-clamp-1">
                    {book.author}
                  </span>
                  <div className="flex items-center gap-1 text-[11px] text-primary mt-0.5">
                    {book.rating ? (
                      <>
                        <span className="material-symbols-outlined text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
                        <span className="font-semibold">{Number(book.rating).toFixed(1)}</span>
                        {book.firstPublishYear && (
                          <span className="text-on-surface-variant text-[10.5px] truncate">
                            • {book.firstPublishYear}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-on-surface-variant text-[11px] truncate">
                        {book.firstPublishYear || 'Free'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        ) : null}
      </div>
    </div>
  );
}
