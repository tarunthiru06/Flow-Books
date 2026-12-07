import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import BookCover from '../components/BookCover';
import TrendingSlider from '../components/TrendingSlider';
import { buildBookDetailUrl, buildDirectResumeUrl } from '../utils/mangaDetection';
import BookRow from '../components/BookRow';
import { getTrendingBooks } from '../services/api';
import { useLibrary } from '../context/LibraryContext';

const HOME_QUICK_CHIPS = [
  { label: 'Explore All', to: '/explore', icon: 'explore' },
  { label: 'Manga & Comics', to: '/category/manga-graphic-novels', icon: 'auto_stories' },
  { label: 'Bestsellers', to: '/category/bestsellers', icon: 'local_fire_department' },
  { label: 'Fiction', to: '/explore?genre=Fiction', icon: 'book_2' },
  { label: 'Fantasy', to: '/explore?genre=Fantasy', icon: 'temp_preferences_custom' },
  { label: 'Science', to: '/explore?genre=Science', icon: 'science' },
  { label: 'Philosophy', to: '/explore?genre=Philosophy', icon: 'psychology' },
  { label: 'My Library', to: '/library', icon: 'menu_book' },
];

export default function Home() {
  const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const [aiQuery, setAiQuery] = useState('');
  const [books, setBooks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { readingBooks } = useLibrary();

  const activeReadingBook = (readingBooks || []).find(
    (b) => (Number(b?.pagesRead) || Number(b?.currentPage) || 0) >= 1
  );

  useEffect(() => {
    const fetchBooks = async () => {
      setIsLoading(true);
      try {
        const results = await getTrendingBooks();
        setBooks(results || []);
      } catch (error) {
        console.error('Failed to fetch trending books', error);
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
    } else {
      navigate('/ai');
    }
  };

  return (
    <div className="flex flex-col w-full px-3.5 sm:px-6 md:px-8 py-4 sm:py-6 gap-5 sm:gap-7 md:gap-9 pb-10">
      {/* Top Website Hero Banner */}
      <div className="w-full max-w-5xl mx-auto overflow-hidden rounded-2xl sm:rounded-3xl shadow-md border border-[#e7d0c3]/60 bg-[#9e3b10]">
        <img
          src="/hero-banner.jpg"
          alt="Flow Books — Free Online Reader: Read free books and manga online, instant, live-verified, and ad-free."
          className="w-full h-[170px] sm:h-[250px] md:h-[310px] lg:h-[350px] object-cover object-center block select-none"
          loading="eager"
          decoding="async"
        />
      </div>

      {/* Search & Discovery Header */}
      <div className="flex flex-col gap-3.5 sm:gap-5 w-full max-w-2xl mx-auto pt-0.5 md:pt-1 text-center items-center">
        <h1 className="font-headline-lg-mobile md:font-headline-lg text-[23px] sm:text-3xl md:text-headline-lg leading-tight tracking-tight text-on-surface px-1">
          What would you like to explore today?
        </h1>

        {/* Magic AI Search Bar */}
        <form onSubmit={handleAiSubmit} className="w-full relative group">
          <div className="absolute inset-0 bg-primary/20 blur-xl rounded-full opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-500 pointer-events-none" />
          <div className="relative flex items-center bg-surface-container-high rounded-full overflow-hidden shadow-sm border border-outline-variant/30 focus-within:border-primary/50 focus-within:shadow-[0_0_0_2px_rgba(157,62,26,0.2)] transition-all">
            <span
              className="material-symbols-outlined absolute left-3.5 sm:left-4 text-primary text-[20px] sm:text-[22px]"
              style={{ fontVariationSettings: "'FILL' 1" }}
            >
              auto_awesome
            </span>
            <input
              type="text"
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder="Ask Flow AI for book picks..."
              className="w-full bg-transparent py-3 sm:py-3.5 md:py-4 pl-10 sm:pl-12 pr-14 sm:pr-24 outline-none font-body-lg text-[14px] sm:text-body-lg text-on-surface placeholder:text-on-surface-variant/75"
            />
            <button
              type="submit"
              className="absolute right-1.5 sm:right-2 top-1/2 -translate-y-1/2 bg-primary text-on-primary font-label-md px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-full hover:bg-primary/90 hover:shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <span className="hidden sm:inline">Ask</span>
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </button>
          </div>
        </form>

        {/* Quick Category & Feature Pills (Horizontally scrollable on mobile) */}
        <div
          className="flex items-center gap-2 w-full overflow-x-auto pb-0.5 -mx-3.5 px-3.5 sm:mx-0 sm:px-0 sm:justify-center sm:flex-wrap"
          style={{ scrollbarWidth: 'none' }}
        >
          {HOME_QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => navigate(chip.to)}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-white hover:bg-surface-container border border-outline-variant/35 px-3 py-1.5 text-[12px] font-medium text-on-surface shadow-2xs transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px] text-primary">
                {chip.icon}
              </span>
              <span>{chip.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Mobile "Continue Reading" Strip (surfaces sidebar feature right on mobile Home) */}
      {activeReadingBook && (
        <div
          onClick={() =>
            navigate(buildDirectResumeUrl(activeReadingBook) || buildBookDetailUrl(activeReadingBook))
          }
          className="md:hidden flex items-center gap-3.5 p-3 rounded-2xl bg-[#f6e6dd] border border-[#e7d0c3] shadow-2xs cursor-pointer"
        >
          <div className="w-11 aspect-[2/3] rounded-lg overflow-hidden shrink-0 shadow-xs bg-white">
            <BookCover
              title={activeReadingBook.title}
              coverUrl={activeReadingBook.coverUrl || activeReadingBook.cover}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex-1 min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#b4471f]">
              Continue Reading
            </span>
            <h3 className="text-[14px] font-semibold text-[#1f1a16] truncate">
              {activeReadingBook.title}
            </h3>
            <div className="flex items-center gap-2 mt-1">
              <div className="flex-1 h-1.5 rounded-full bg-white/80 overflow-hidden">
                <div
                  className="h-full bg-[#b4471f] rounded-full"
                  style={{ width: `${activeReadingBook.progress || 0}%` }}
                />
              </div>
              <span className="text-[11px] font-semibold text-[#5a5047] shrink-0">
                p. {activeReadingBook.currentPage || activeReadingBook.pagesRead || 1}
              </span>
            </div>
          </div>
          <span className="w-8 h-8 rounded-full bg-[#b4471f] text-white flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]">play_arrow</span>
          </span>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-col gap-7 sm:gap-9 w-full relative">
        {/* Trending Hero Section */}
        <div className="w-full overflow-hidden rounded-2xl shadow-sm border border-outline-variant/20 relative z-0">
          <TrendingSlider books={books} isLoading={isLoading} />
        </div>

        {/* 4 Curated Book Rows Below Trending Hero */}
        <div className="flex flex-col gap-8 sm:gap-10 min-w-0">
          <BookRow
            title="New Arrivals"
            subtitle={`Fresh picks for ${monthLabel} · refreshed every month`}
            categorySlug="new-arrivals"
            seeAllLink="/category/new-arrivals"
          />
          <BookRow
            title="Bestsellers"
            subtitle={`Top reads for ${monthLabel} · refreshed every month`}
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
            subtitle={`Curated editions for ${monthLabel} · refreshed every month`}
            categorySlug="staff-picks"
            seeAllLink="/category/staff-picks"
          />
        </div>
      </div>
    </div>
  );
}
