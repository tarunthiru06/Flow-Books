import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import BookSkeleton from './BookSkeleton';
import BookCover from './BookCover';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { getBooksByCategory, prefetchBookOnHover, cancelBookHoverPrefetch } from '../services/api';
import { useNavigate } from 'react-router-dom';

export default function BookRow({ title, categorySlug, seeAllLink = '/explore' }) {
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
        const results = await getBooksByCategory(categorySlug, 12);
        setBooks(results || []);
      } catch (error) {
        console.error("Failed to fetch row books", error);
        setBooks([]);
      }
      setIsLoading(false);
    };
    fetchBooks();
  }, [categorySlug]);

  useEffect(() => {
    const handleResize = () => {
      if (rowRef.current && books.length > 0) {
        const containerWidth = rowRef.current.clientWidth;
        const scrollWidth = rowRef.current.scrollWidth;
        const pages = Math.max(1, Math.ceil(scrollWidth / containerWidth));
        setTotalPages(pages);
      }
    };
    
    // Initial calculate after render
    if (!isLoading && books.length > 0) {
      setTimeout(handleResize, 100);
    }
    
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [books, isLoading]);

  const handleScroll = () => {
    if (rowRef.current && totalPages > 1) {
      const scrollLeft = rowRef.current.scrollLeft;
      const containerWidth = rowRef.current.clientWidth;
      // Calculate current page based on how far we've scrolled
      const newPage = Math.min(totalPages, Math.max(1, Math.round(scrollLeft / containerWidth) + 1));
      if (newPage !== currentPage) {
        setCurrentPage(newPage);
      }
    }
  };

  const scrollLeft = () => {
    if (rowRef.current) {
      const containerWidth = rowRef.current.clientWidth;
      rowRef.current.scrollBy({ left: -containerWidth, behavior: 'smooth' });
    }
  };

  const scrollRight = () => {
    if (rowRef.current) {
      const containerWidth = rowRef.current.clientWidth;
      rowRef.current.scrollBy({ left: containerWidth, behavior: 'smooth' });
    }
  };

  // Hide any row with fewer than 6 books instead of showing a half-empty shelf
  if (!isLoading && books.length < 6) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4 w-full pt-2 min-w-0">
      <div className="flex items-end justify-between px-1">
        <h2 className="font-headline-lg-mobile md:font-headline-lg text-headline-lg-mobile md:text-headline-lg text-on-surface">{title}</h2>
        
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
                className="flex flex-col gap-2 group min-w-[155px] w-[155px] md:min-w-[180px] md:w-[180px] cursor-pointer snap-start shrink-0"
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
                        : 'opacity-0 group-hover:opacity-100 text-on-surface-variant hover:text-primary'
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
                    <span className="material-symbols-outlined text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
                    <span className="font-semibold">4.8</span>
                    <span className="text-on-surface-variant text-[10.5px] truncate">
                      • {book.firstPublishYear || 'Free'}
                    </span>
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
