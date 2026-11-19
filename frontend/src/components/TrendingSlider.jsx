import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import BookCover from './BookCover';
import { buildBookDetailUrl } from '../utils/mangaDetection';

export default function TrendingSlider({ books, isLoading }) {
  const navigate = useNavigate();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);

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

  if (isLoading || books.length === 0) {
    return (
      <div className="w-full h-[450px] md:h-[500px] bg-surface-container animate-pulse rounded-none"></div>
    );
  }

  const sliderBooks = books.slice(0, 5);

  const nextSlide = () => setCurrentIndex((prev) => (prev + 1) % sliderBooks.length);
  const prevSlide = () => setCurrentIndex((prev) => (prev === 0 ? sliderBooks.length - 1 : prev - 1));

  return (
    <div 
      className="relative w-full h-[450px] md:h-[500px] overflow-hidden group bg-surface-container-low"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {sliderBooks.map((book, index) => {
        const blurb = `Experience the timeless masterpiece by ${book.author}. ${book.firstPublishYear ? `First published in ${book.firstPublishYear}, t` : 'T'}his trending title continues to captivate readers around the world.`;
        
        return (
          <div 
            key={book.olid || index}
            className={`absolute inset-0 w-full h-full transition-opacity duration-500 ease-in-out ${
              index === currentIndex ? 'opacity-100 z-10' : 'opacity-0 z-0'
            }`}
          >
            {/* Background Image with blur for overall atmosphere */}
            <div className="absolute inset-0 w-full h-full overflow-hidden">
              <BookCover 
                coverUrl={book.coverUrl} 
                title={book.title}
                className="w-full h-full object-cover blur-xl scale-125 opacity-40"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/70 to-black/30"></div>
            </div>

            {/* Content Container */}
            <div className="relative z-20 w-full h-full max-w-7xl mx-auto px-10 md:px-20 flex flex-col-reverse md:flex-row items-center justify-center md:justify-between gap-8 pt-6 md:pt-0">
              
              {/* Text Side */}
              <div className="flex flex-col items-center text-center md:items-start md:text-left text-white w-full md:w-3/5 gap-3 pb-10 md:pb-0">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[18px]">trending_up</span>
                  <span className="text-primary font-bold tracking-wider text-xs md:text-sm uppercase">Trending This Week</span>
                </div>
                
                <h2 className="text-3xl md:text-5xl lg:text-6xl font-bold leading-tight line-clamp-2 drop-shadow-md">
                  {book.title}
                </h2>
                
                <p className="text-lg md:text-xl text-white/90 italic drop-shadow-sm">
                  by {book.author}
                </p>
                
                <p className="text-sm md:text-base text-white/70 line-clamp-2 md:line-clamp-3 mt-1 md:max-w-[90%]">
                  {blurb}
                </p>
                
                <button 
                  onClick={() => {
                    navigate(buildBookDetailUrl(book));
                  }}
                  className="mt-4 bg-primary hover:bg-primary/90 text-on-primary font-semibold px-6 md:px-8 py-2.5 md:py-3 rounded-full transition-all shadow-lg hover:shadow-primary/30 hover:-translate-y-0.5 flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px] md:text-[20px]">menu_book</span>
                  Read Now
                </button>
              </div>

              {/* Image Side */}
              <div className="w-1/2 md:w-2/5 max-w-[160px] md:max-w-[280px] shrink-0">
                <div className="relative aspect-[2/3] rounded-lg overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.5)] ring-1 ring-white/20 transform transition-transform duration-500 hover:scale-105">
                  <BookCover 
                    coverUrl={book.coverUrl} 
                    title={book.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
              
            </div>
          </div>
        );
      })}

      {/* Navigation Controls */}
      <button 
        onClick={prevSlide}
        className="absolute left-2 md:left-6 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity backdrop-blur-sm shadow-md"
        aria-label="Previous Slide"
      >
        <span className="material-symbols-outlined">chevron_left</span>
      </button>

      <button 
        onClick={nextSlide}
        className="absolute right-2 md:right-6 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity backdrop-blur-sm shadow-md"
        aria-label="Next Slide"
      >
        <span className="material-symbols-outlined">chevron_right</span>
      </button>

      {/* Dots Indicators */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2">
        {sliderBooks.map((_, idx) => (
          <button
            key={idx}
            onClick={() => setCurrentIndex(idx)}
            className={`w-2 h-2 rounded-full transition-all duration-300 shadow-sm ${
              idx === currentIndex ? 'bg-primary w-6' : 'bg-white/50 hover:bg-white'
            }`}
            aria-label={`Go to slide ${idx + 1}`}
          />
        ))}
      </div>
    </div>
  );
}
