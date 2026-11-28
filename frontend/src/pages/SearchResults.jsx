import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import BookSkeleton from '../components/BookSkeleton';
import BookCover from '../components/BookCover';
import { searchBooks, prefetchBookOnHover, cancelBookHoverPrefetch } from '../services/api';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { scrollPageToTopInstant } from '../components/ScrollToTop';

export default function SearchResults() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.get('q');
  const [books, setBooks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const { toggleSaveBook, isSaved } = useLibrary();

  useEffect(() => {
    scrollPageToTopInstant();
    const fetchBooks = async () => {
      if (query) {
        setIsLoading(true);
        try {
          const results = await searchBooks(query);
          setBooks(results || []);
        } catch (error) {
          console.error(error);
          setBooks([]);
        }
        setIsLoading(false);
        scrollPageToTopInstant();
      }
    };
    fetchBooks();
  }, [query]);

  return (
    <div className="flex flex-col w-full px-4 md:px-8 py-6 gap-8 pb-12">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline-lg text-headline-lg tracking-tight text-on-surface">
          Results for "{query}"
        </h1>
        <p className="font-body-md text-on-surface-variant text-[15px]">
          {isLoading ? 'Searching...' : `Found ${books.length} matching books`}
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
                  <span className="material-symbols-outlined text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
                  <span className="font-semibold">4.8</span>
                  <span className="text-on-surface-variant text-[10px]">• {book.firstPublishYear || 'Unknown'}</span>
                </div>
                <h4 className="font-headline-sm text-headline-sm text-on-surface text-[15px] leading-tight line-clamp-1 group-hover:text-primary transition-colors">{book.title}</h4>
                <span className="font-body-sm text-body-sm text-on-surface-variant italic text-[13px] line-clamp-1">{book.author}</span>
              </div>
            </div>
          ))
        ) : (
          <div className="col-span-full py-10 flex flex-col items-center justify-center text-on-surface-variant">
            <span className="material-symbols-outlined text-[48px] mb-2 opacity-50">search_off</span>
            <p>No results found for "{query}".</p>
          </div>
        )}
      </div>
    </div>
  );
}
