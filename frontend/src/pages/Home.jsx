import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import BookSkeleton from '../components/BookSkeleton';
import BookCover from '../components/BookCover';
import TrendingSlider from '../components/TrendingSlider';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import BookRow from '../components/BookRow';
import { getTrendingBooks } from '../services/api';
import { useNavigate } from 'react-router-dom';
import { useLibrary } from '../context/LibraryContext';

export default function Home() {
  const [aiQuery, setAiQuery] = useState('');
  const [books, setBooks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { toggleSaveBook, isSaved } = useLibrary();

  useEffect(() => {
    const fetchBooks = async () => {
      setIsLoading(true);
      try {
        const results = await getTrendingBooks();
        setBooks(results || []);
      } catch (error) {
        console.error("Failed to fetch trending books", error);
        setBooks([]);
      }
      setIsLoading(false);
    };
    fetchBooks();
  }, []);

  const handleAiSubmit = (e) => {
    e.preventDefault();
    if (aiQuery.trim()) {
      navigate('/ai', { state: { initialQuery: aiQuery } });
    }
  };

  return (
    <div className="flex flex-col w-full px-4 md:px-8 py-6 gap-8 md:gap-12 pb-12">

      {/* Search Header */}
      <div className="flex flex-col gap-6 w-full max-w-2xl mx-auto pt-2 md:pt-4 text-center items-center">
        <h1 className="font-headline-lg-mobile md:font-headline-lg text-headline-lg-mobile md:text-headline-lg tracking-tight text-on-surface">
          What would you like to explore today?
        </h1>

        {/* Magic AI Search Bar */}
        <form onSubmit={handleAiSubmit} className="w-full relative group">
          <div className="absolute inset-0 bg-primary/20 blur-xl rounded-full opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-500 pointer-events-none"></div>
          <div className="relative flex items-center bg-surface-container-high rounded-full overflow-hidden shadow-sm border border-outline-variant/30 focus-within:border-primary/50 focus-within:shadow-[0_0_0_2px_rgba(157,62,26,0.2)] transition-all">
            <span className="material-symbols-outlined absolute left-4 text-primary text-[22px]" style={{ fontVariationSettings: "'FILL' 1" }}>
              auto_awesome
            </span>
            <input
              type="text"
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder="Ask Folio AI for recommendations..."
              className="w-full bg-transparent py-3.5 md:py-4 pl-12 pr-24 outline-none font-body-lg text-body-lg text-on-surface placeholder:text-on-surface-variant/70"
            />
            <button
              type="submit"
              className="absolute right-2 top-1/2 -translate-y-1/2 bg-primary text-on-primary font-label-md px-4 py-2 rounded-full hover:bg-primary/90 hover:shadow-md transition-all flex items-center gap-1.5"
            >
              <span className="hidden sm:inline">Ask</span>
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </button>
          </div>
        </form>
      </div>

      {/* Main Content Area */}
      <div className="flex flex-col gap-8 w-full relative">

        {/* Decorative elements */}
        <div className="absolute top-20 -left-10 w-40 h-40 bg-secondary/5 rounded-full blur-3xl -z-10 pointer-events-none"></div>
        <div className="absolute top-40 -right-10 w-60 h-60 bg-primary/5 rounded-full blur-3xl -z-10 pointer-events-none"></div>

        {/* Trending Hero Section */}
        <div className="-mx-4 md:mx-0 w-[calc(100%+2rem)] md:w-full overflow-hidden md:rounded-2xl shadow-sm border-y md:border border-outline-variant/20 relative z-0">
          <TrendingSlider books={books} isLoading={isLoading} />
        </div>

        <div className="flex flex-col gap-5">
          <div className="text-left md:text-center pt-2 pb-1 flex flex-col md:items-center">
            <h2 className="font-headline-lg-mobile md:font-headline-lg text-headline-lg-mobile md:text-headline-lg text-on-surface">Curator's Free Picks</h2>
            <p className="font-body-md text-body-md text-on-surface-variant italic mt-1">Hand-typeset open access editions</p>
          </div>

          {/* Responsive Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 md:gap-6">
            {isLoading ? (
              Array(4).fill(0).map((_, i) => <BookSkeleton key={`skel-${i}`} />)
            ) : books.length > 0 ? (
              books.map(book => (
                <div
                  key={book.olid || book.title}
                  onClick={() => {
                    navigate(buildBookDetailUrl(book));
                  }}
                  className="flex flex-col gap-2 group w-full cursor-pointer"
                >
                  <div className="relative w-full aspect-[2/3] rounded-md bg-surface-container overflow-hidden shadow-md group-hover:shadow-xl transition-all duration-300">
                    <div className="absolute top-0 left-0 bg-primary text-on-primary text-[10px] font-label-sm px-2 py-0.5 rounded-br font-semibold z-10 uppercase tracking-wider">
                      100% Free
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
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-secondary font-semibold font-label-sm text-label-sm">Free Edition</span>
                      <button className="bg-surface-container-lowest text-primary text-[11px] font-label-sm px-2 py-1 rounded shadow-xs hover:bg-primary hover:text-on-primary transition-all">
                        Read
                      </button>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="col-span-full py-10 flex flex-col items-center justify-center text-on-surface-variant">
                <span className="material-symbols-outlined text-[48px] mb-2 opacity-50">menu_book</span>
                <p>No books available right now.</p>
              </div>
            )}
          </div>
        </div>

        {/* Curated Book Rows */}
        <div className="flex flex-col gap-10 mt-6 min-w-0">
          <BookRow
            title="International Bestsellers"
            categorySlug="international-bestsellers"
            seeAllLink="/category/international-bestsellers"
          />
          <BookRow
            title="Award Winning"
            categorySlug="award-winning"
            seeAllLink="/category/award-winning"
          />
          <BookRow
            title="Manga & Graphic Novels"
            categorySlug="manga-graphic-novels"
            seeAllLink="/category/manga-graphic-novels"
          />
        </div>

      </div>
    </div>
  );
}
