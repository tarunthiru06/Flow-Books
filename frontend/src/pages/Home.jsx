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

        {/* 4 Curated Book Rows Below Trending Hero */}
        <div className="flex flex-col gap-10 mt-2 min-w-0">
          <BookRow
            title="New Arrivals"
            categorySlug="new-arrivals"
            seeAllLink="/category/new-arrivals"
          />
          <BookRow
            title="Bestsellers"
            categorySlug="bestsellers"
            seeAllLink="/category/bestsellers"
          />
          <BookRow
            title="Manga & Graphic Novels"
            categorySlug="manga-graphic-novels"
            seeAllLink="/category/manga-graphic-novels"
          />
          <BookRow
            title="Staff Picks"
            categorySlug="staff-picks"
            seeAllLink="/category/staff-picks"
          />
        </div>

      </div>
    </div>
  );
}
