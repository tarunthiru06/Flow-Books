import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import BookSkeleton from '../components/BookSkeleton';
import BookCover from '../components/BookCover';
import { getBooksByCategory, prefetchBookOnHover, cancelBookHoverPrefetch } from '../services/api';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { scrollPageToTopInstant } from '../components/ScrollToTop';

/**
 * Converts a URL slug into a human-readable category title.
 * Handles special cases like "manga-graphic-novels" → "Manga & Graphic Novels"
 */
function formatCategoryTitle(slug) {
  if (!slug) return '';

  const specialTitles = {
    'new-arrivals': 'New Arrivals',
    'bestsellers': 'Bestsellers',
    'international-bestsellers': 'International Bestsellers',
    'staff-picks': 'Staff Picks',
    'award-winning': 'Award Winning',
    'manga-graphic-novels': 'Manga & Graphic Novels',
    'non-fiction': 'Non-Fiction',
  };

  if (specialTitles[slug]) return specialTitles[slug];

  // Generic: split on hyphens, capitalize each word
  return slug
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export default function CategoryResults() {
  const { categoryName } = useParams();
  const navigate = useNavigate();
  const [books, setBooks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const { toggleSaveBook, isSaved } = useLibrary();

  const title = formatCategoryTitle(categoryName);

  useEffect(() => {
    scrollPageToTopInstant();
    const fetchBooks = async () => {
      if (categoryName) {
        setIsLoading(true);
        try {
          const results = await getBooksByCategory(categoryName, 24);
          setBooks(results || []);
        } catch (error) {
          console.error('Failed to fetch category books:', error);
          setBooks([]);
        }
        setIsLoading(false);
        scrollPageToTopInstant();
      }
    };
    fetchBooks();
  }, [categoryName]);

  return (
    <div className="flex flex-col w-full px-4 md:px-8 py-6 gap-8 pb-12">
      {/* Page Header */}
      <div className="flex flex-col gap-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-on-surface-variant hover:text-primary font-label-md text-label-md transition-colors self-start group"
        >
          <span className="material-symbols-outlined text-[18px] group-hover:-translate-x-0.5 transition-transform">arrow_back</span>
          <span>Back to Home</span>
        </Link>

        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-primary text-[28px]" style={{ fontVariationSettings: "'FILL' 1" }}>
              auto_stories
            </span>
            <h1 className="font-headline-lg text-headline-lg tracking-tight text-on-surface">
              {title}
            </h1>
          </div>
          <p className="font-body-md text-on-surface-variant text-[15px]">
            {isLoading
              ? 'Loading collection...'
              : `${books.length} books in this collection`}
          </p>
        </div>
      </div>

      {/* Books Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 md:gap-6">
        {isLoading ? (
          Array(12)
            .fill(0)
            .map((_, i) => <BookSkeleton key={`skel-cat-${i}`} />)
        ) : books.length > 0 ? (
          books.map((book, idx) => (
            <div
              key={book.olid || `cat-book-${idx}`}
              onMouseEnter={() => prefetchBookOnHover(book, categoryName)}
              onMouseLeave={() => cancelBookHoverPrefetch(book)}
              onClick={() => navigate(buildBookDetailUrl(book, categoryName))}
              className="flex flex-col gap-2 group w-full cursor-pointer"
            >
              <div className="relative w-full aspect-[2/3] rounded-lg bg-surface-container overflow-hidden shadow-sm group-hover:shadow-lg group-hover:-translate-y-1 transition-all duration-300 border border-outline-variant/15">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSaveBook(book);
                  }}
                  className={`absolute top-2 right-2 w-8 h-8 rounded-full bg-surface-container-lowest/90 backdrop-blur-sm border border-outline-variant/30 flex items-center justify-center z-10 shadow-xs transition-all cursor-pointer ${
                    isSaved(book.olid, book.title)
                      ? 'opacity-100 text-primary'
                      : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 text-on-surface-variant hover:text-primary'
                  }`}
                >
                  <span className="material-symbols-outlined text-[17px]" style={{ fontVariationSettings: isSaved(book.olid, book.title) ? "'FILL' 1" : "'FILL' 0" }}>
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
                <h4 className="font-headline-sm text-headline-sm text-on-surface text-[15px] leading-snug line-clamp-2 group-hover:text-primary transition-colors">
                  {book.title}
                </h4>
                <span className="font-body-sm text-body-sm text-on-surface-variant italic text-[13px] line-clamp-1">
                  {book.author}
                </span>
                <div className="flex items-center gap-1 text-[11px] text-primary mt-0.5">
                  {book.rating ? (
                    <>
                      <span
                        className="material-symbols-outlined text-[13px]"
                        style={{ fontVariationSettings: "'FILL' 1" }}
                      >
                        star
                      </span>
                      <span className="font-semibold">{Number(book.rating).toFixed(1)}</span>
                      {book.firstPublishYear && (
                        <span className="text-on-surface-variant text-[10.5px]">
                          • {book.firstPublishYear}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-on-surface-variant text-[11px]">
                      {book.firstPublishYear || 'Free'}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="col-span-full py-16 flex flex-col items-center justify-center text-on-surface-variant gap-3">
            <span className="material-symbols-outlined text-[56px] opacity-40">
              menu_book
            </span>
            <p className="font-body-md text-[15px]">
              No books found in "{title}".
            </p>
            <Link
              to="/"
              className="text-primary hover:text-primary/80 font-label-md text-label-md flex items-center gap-1 transition-colors mt-1"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              Browse other collections
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
