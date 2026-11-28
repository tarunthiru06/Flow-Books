import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Logo from './Logo';
import GoogleUserMenu from './GoogleUserMenu';
import { scrollPageToTopInstant } from './ScrollToTop';

export default function Header({ title = "Folio Books", subtitle = "" }) {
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
    <header className="fixed top-0 left-0 md:left-[260px] right-0 h-16 z-40 bg-surface/85 backdrop-blur-xl border-b border-outline-variant/20 pt-safe flex items-center justify-between px-6">
      <form onSubmit={handleSearch} className="flex items-center w-full max-w-xl">
        <div className="w-full flex items-center bg-surface-container-low rounded-full px-4 py-2 gap-2 shadow-sm border border-outline-variant/30 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary transition-all">
          <span className="material-symbols-outlined text-outline text-[20px]">search</span>
          <input 
            className="w-full bg-transparent border-0 outline-none text-body-sm font-body-sm text-on-surface placeholder:text-outline" 
            placeholder="Search books, authors, genres..." 
            type="text" 
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </form>
      
      <div className="flex items-center gap-2.5 ml-4 shrink-0">
        <button
          type="button"
          onClick={() => navigate('/library')}
          aria-label="My Library"
          className="relative w-10 h-10 flex items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-primary transition-colors focus:outline-none cursor-pointer"
        >
          <span className="material-symbols-outlined text-[22px]">notifications</span>
          <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-primary ring-2 ring-surface"></span>
        </button>
        <GoogleUserMenu variant="header" />
      </div>
    </header>
  );
}
