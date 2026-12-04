import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { scrollPageToTopInstant } from './ScrollToTop';

export default function Header() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const handleSearch = (e) => {
    e.preventDefault();
    if (query.trim()) {
      scrollPageToTopInstant();
      navigate(`/search?q=${encodeURIComponent(query.trim())}`);
    }
  };

  return (
    <header className="fixed top-0 left-0 md:left-[260px] right-0 h-16 z-40 bg-surface/90 backdrop-blur-xl border-b border-outline-variant/20 pt-safe flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6">
      {/* Search Bar */}
      <form onSubmit={handleSearch} className="flex items-center flex-1 min-w-0 max-w-xl">
        <div className="w-full flex items-center bg-surface-container-low rounded-full px-3.5 sm:px-4 py-2 gap-2 shadow-sm border border-outline-variant/30 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary transition-all min-w-0">
          <span className="material-symbols-outlined text-outline text-[19px] sm:text-[20px] shrink-0">
            search
          </span>
          <input
            className="w-full min-w-0 bg-transparent border-0 outline-none text-[13.5px] sm:text-body-sm font-body-sm text-on-surface placeholder:text-outline"
            placeholder="Search books, manga..."
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </form>

      {/* Right Action (Desktop Library Shortcut) */}
      <div className="hidden sm:flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => navigate('/library')}
          aria-label="My Library"
          className="relative w-10 h-10 flex items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-primary transition-colors focus:outline-none cursor-pointer"
        >
          <span className="material-symbols-outlined text-[22px]">bookmarks</span>
        </button>
      </div>
    </header>
  );
}
