import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import BookCover from './BookCover';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { prefetchBookDescription } from '../services/bookDescriptionService';

export default function TrendingSlider({ books, isLoading }) {
  const navigate = useNavigate();
  const { toggleSaveBook, isSaved } = useLibrary();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const touchStartX = useRef(null);

  // Auto-rotate every 5 seconds
  useEffect(() => {
    if (isLoading || books.length === 0) return;

    if (!isHovered) {
      const interval = setInterval(() => {
        setCurrentIndex((prev) => (prev + 1) % Math.min(books.length, 5));
      }, 5000);
      return () => clearInterval(interval);
    }
  }, [isHovered, books.length, isLoading]);

  const sliderBooks = (books || []).slice(0, 5);
  const activeBook = sliderBooks[currentIndex] || sliderBooks[0] || null;

  useEffect(() => {
    if (!isLoading && activeBook?.title) {
      prefetchBookDescription(activeBook.title, activeBook.author || '', activeBook.olid || '');
    }
  }, [isLoading, activeBook?.title, activeBook?.author, activeBook?.olid]);

  if (isLoading || books.length === 0 || !activeBook) {
    return (
      <div className="w-full h-[250px] sm:h-[320px] md:h-[460px] bg-surface-container animate-pulse rounded-2xl" />
    );
  }

  const saved = isSaved(activeBook.olid, activeBook.title);

  const nextSlide = () => setCurrentIndex((prev) => (prev + 1) % sliderBooks.length);
  const prevSlide = () =>
    setCurrentIndex((prev) => (prev === 0 ? sliderBooks.length - 1 : prev - 1));

  const handleTouchStart = (e) => {
    touchStartX.current = e.touches?.[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches?.[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) > 40) {
      if (delta < 0) nextSlide();
      else prevSlide();
    }
  };

  const blurb = `Experience the acclaimed work by ${activeBook.author}.${
    activeBook.firstPublishYear ? ` First published in ${activeBook.firstPublishYear}, this` : ' This'
  } pick continues to captivate Folio readers.`;

  return (
    <div
      className="relative w-full min-h-[245px] sm:min-h-[300px] md:h-[460px] overflow-hidden group bg-[#1b1613] rounded-2xl"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Atmospheric Blurred Cover Backdrop */}
      <div className="absolute inset-0 w-full h-full overflow-hidden pointer-events-none">
        <BookCover
          key={activeBook.olid || activeBook.title}
          coverUrl={activeBook.coverUrl}
          title={activeBook.title}
          className="w-full h-full object-cover blur-2xl scale-125 opacity-45 transition-all duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#14100e]/95 via-[#1c1512]/80 to-[#1c1512]/55" />
      </div>

      {/* Main Slide Content — Side-by-Side on Mobile & Desktop, Zero Clipping */}
      <div className="relative z-20 w-full h-full max-w-7xl mx-auto px-4 sm:px-8 md:px-16 py-5 sm:py-7 md:py-10 pb-11 sm:pb-12 flex flex-row items-center justify-between gap-4 sm:gap-7 md:gap-10">
        {/* Book Cover (Left on mobile for clean editorial hierarchy, Right on md+) */}
        <div
          onClick={() => navigate(buildBookDetailUrl(activeBook))}
          className="w-[104px] sm:w-[140px] md:w-[235px] shrink-0 md:order-2 cursor-pointer"
        >
          <div className="relative aspect-[2/3] rounded-xl overflow-hidden shadow-[0_18px_40px_rgba(0,0,0,0.55)] ring-1 ring-white/25">
            <BookCover
              coverUrl={activeBook.coverUrl}
              title={activeBook.title}
              className="w-full h-full object-cover"
            />
          </div>
        </div>

        {/* Text & Actions */}
        <div className="flex flex-col items-start text-left text-white flex-1 min-w-0 md:w-3/5 md:order-1 gap-1.5 sm:gap-2.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-2.5 py-0.5 backdrop-blur-xs">
            <span className="material-symbols-outlined text-[#ff9e6d] text-[15px] sm:text-[17px]">
              trending_up
            </span>
            <span className="text-[#ffb088] font-bold tracking-wider text-[10px] sm:text-xs uppercase">
              Featured This Month
            </span>
          </div>

          <h2
            onClick={() => navigate(buildBookDetailUrl(activeBook))}
            className="text-[19px] sm:text-3xl md:text-5xl font-bold leading-snug md:leading-tight line-clamp-2 drop-shadow-sm cursor-pointer"
            style={{ fontFamily: "'Fraunces', Georgia, serif" }}
          >
            {activeBook.title}
          </h2>

          <p className="text-[13px] sm:text-base md:text-xl text-white/85 italic truncate max-w-full">
            by {activeBook.author}
          </p>

          <p className="hidden sm:line-clamp-2 md:line-clamp-3 text-sm md:text-base text-white/75 mt-0.5 max-w-xl">
            {blurb}
          </p>

          <div className="flex items-center gap-2.5 mt-2 sm:mt-3">
            <button
              type="button"
              onClick={() => navigate(buildBookDetailUrl(activeBook))}
              className="bg-[#c85226] hover:bg-[#b4471f] text-white font-semibold px-4 sm:px-6 md:px-7 py-2 sm:py-2.5 rounded-full text-[12.5px] sm:text-sm transition-all shadow-lg flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px] sm:text-[19px]">
                menu_book
              </span>
              <span>Read Now</span>
            </button>

            <button
              type="button"
              onClick={() => toggleSaveBook(activeBook)}
              aria-label={saved ? 'Remove from library' : 'Save to library'}
              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                saved
                  ? 'bg-white/25 border-white/60 text-white'
                  : 'bg-white/10 hover:bg-white/20 border-white/25 text-white/90'
              }`}
            >
              <span
                className="material-symbols-outlined text-[18px]"
                style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" }}
              >
                bookmark
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Desktop Prev/Next Arrows */}
      <button
        type="button"
        onClick={prevSlide}
        className="hidden md:flex absolute left-4 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 text-white items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity backdrop-blur-sm shadow-md cursor-pointer"
        aria-label="Previous Slide"
      >
        <span className="material-symbols-outlined">chevron_left</span>
      </button>

      <button
        type="button"
        onClick={nextSlide}
        className="hidden md:flex absolute right-4 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 text-white items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity backdrop-blur-sm shadow-md cursor-pointer"
        aria-label="Next Slide"
      >
        <span className="material-symbols-outlined">chevron_right</span>
      </button>

      {/* Dots Indicators */}
      <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2">
        {sliderBooks.map((_, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setCurrentIndex(idx)}
            className={`h-1.5 rounded-full transition-all duration-300 ${
              idx === currentIndex ? 'bg-[#ff9e6d] w-6' : 'bg-white/40 hover:bg-white/75 w-1.5'
            }`}
            aria-label={`Go to slide ${idx + 1}`}
          />
        ))}
      </div>
    </div>
  );
}
