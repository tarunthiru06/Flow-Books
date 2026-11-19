import { NavLink, useNavigate } from 'react-router-dom';
import Logo from './Logo';
import BookCover from './BookCover';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';

export default function Sidebar() {
  const navigate = useNavigate();
  const { readingBooks } = useLibrary();

  // Only show up to 3 books where the user has read more than 5 pages
  const lastReadBooks = (readingBooks || [])
    .filter((b) => (Number(b?.pagesRead) || Number(b?.currentPage) || 0) > 5)
    .slice(0, 3);
  const getNavClass = ({ isActive }) =>
    `flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors font-label-md group ${
      isActive 
        ? 'bg-primary/10 text-primary font-bold' 
        : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
    }`;

  const getIconStyle = (isActive) => isActive ? { fontVariationSettings: "'FILL' 1" } : {};

  return (
    <aside className="fixed left-0 top-0 bottom-0 w-[260px] bg-surface-container-lowest border-r border-outline-variant/30 hidden md:flex flex-col z-50">
      {/* Logo Area */}
      <div className="h-16 flex items-center px-6 shrink-0 border-b border-outline-variant/20">
        <div className="flex items-center gap-2">
          <Logo className="h-8 w-8 object-contain" />
          <span className="font-headline-sm text-headline-sm text-on-surface tracking-tight leading-none">Folio Books</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto flex flex-col py-6 px-4 gap-8 custom-scrollbar">
        {/* Main Navigation */}
        <div className="flex flex-col gap-1">
          <NavLink to="/" className={getNavClass} end>
            {({ isActive }) => (
              <div className="flex items-center gap-3">
                <span className="material-symbols-outlined text-[20px]" style={getIconStyle(isActive)}>home</span>
                <span className="text-[14px]">Home</span>
              </div>
            )}
          </NavLink>
          <NavLink to="/explore" className={getNavClass}>
            {({ isActive }) => (
              <div className="flex items-center gap-3">
                <span className="material-symbols-outlined text-[20px]" style={getIconStyle(isActive)}>explore</span>
                <span className="text-[14px]">Explore</span>
              </div>
            )}
          </NavLink>
          <NavLink to="/library" className={getNavClass}>
            {({ isActive }) => (
              <>
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[20px]" style={getIconStyle(isActive)}>menu_book</span>
                  <span className="text-[14px]">Library</span>
                </div>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${isActive ? 'bg-primary/20 text-primary' : 'bg-surface-container-high text-on-surface-variant group-hover:bg-surface-container-highest group-hover:text-on-surface'}`}>
                  12
                </span>
              </>
            )}
          </NavLink>
          <NavLink to="/ai" className={getNavClass}>
            {({ isActive }) => (
              <div className="flex items-center gap-3">
                <span className="material-symbols-outlined text-[20px]" style={getIconStyle(isActive)}>temp_preferences_custom</span>
                <span className="text-[14px]">AI Scholar</span>
              </div>
            )}
          </NavLink>
        </div>

        {/* Continue Reading / Last Read Section (max 3 books with > 5 pages read) */}
        <div className="flex flex-col gap-2.5 mt-2 border-t border-outline-variant/15 pt-6">
          <div className="flex items-center justify-between px-3">
            <h3 className="font-label-sm text-[11px] uppercase tracking-wider text-outline">
              Continue Reading
            </h3>
            <span className="text-[10px] font-semibold text-primary uppercase tracking-wider">
              Last Read
            </span>
          </div>

          {lastReadBooks.length > 0 ? (
            <div className="flex flex-col gap-2">
              {lastReadBooks.map((book, idx) => (
                <div
                  key={book.olid || `${book.title}-${idx}`}
                  onClick={() => navigate(buildBookDetailUrl(book))}
                  className="flex gap-3 items-center p-2 rounded-xl hover:bg-surface-container transition-all duration-300 group cursor-pointer border border-transparent hover:border-outline-variant/30 hover:shadow-sm"
                >
                  <div className="w-11 aspect-[2/3] shrink-0 rounded overflow-hidden shadow-sm bg-surface-container-high border border-outline-variant/10">
                    <BookCover
                      title={book.title}
                      coverUrl={book.coverUrl || book.cover}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="flex flex-col flex-1 min-w-0 justify-center">
                    <h4 className="font-headline-sm text-[13.5px] text-on-surface leading-tight truncate group-hover:text-primary transition-colors">
                      {book.title}
                    </h4>
                    <span className="font-body-sm text-[11px] text-on-surface-variant truncate mt-0.5 mb-1.5">
                      {book.author || 'Unknown Author'}
                    </span>
                    <div className="w-full h-1.5 bg-surface-container-highest rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all duration-300"
                        style={{ width: `${book.progress || 0}%` }}
                      />
                    </div>
                    <span className="font-label-sm text-[9.5px] text-on-surface-variant font-bold tracking-wider uppercase mt-1.5 truncate">
                      Last read · p. {book.currentPage || book.pagesRead} ({book.progress || 0}%)
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3 py-3 rounded-xl bg-surface-container-low/60 border border-outline-variant/20 text-[11.5px] text-on-surface-variant leading-relaxed">
              Read more than 5 pages of any book to see your last 3 read titles here.
            </div>
          )}
        </div>
      </div>

      {/* User Profile Area */}
      <div className="p-4 border-t border-outline-variant/30 shrink-0">
        <div className="flex items-center gap-3 bg-surface-container rounded-xl p-2 cursor-pointer hover:bg-surface-container-high transition-colors">
          <img 
            alt="Profile" 
            className="w-10 h-10 rounded-full object-cover ring-1 ring-outline-variant/40" 
            src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=100&q=80"
          />
          <div className="flex flex-col flex-1 min-w-0">
            <span className="font-label-md text-[13px] text-on-surface truncate">Jane Doe</span>
            <span className="font-body-sm text-[11px] text-on-surface-variant truncate">jane@example.com</span>
          </div>
          <button className="text-on-surface-variant hover:text-primary transition-colors flex items-center justify-center w-8 h-8 rounded-full">
            <span className="material-symbols-outlined text-[18px]">settings</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
