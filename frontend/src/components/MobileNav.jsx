import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useLibrary } from '../context/LibraryContext';

export default function MobileNav() {
  const location = useLocation();
  const { savedBooks } = useLibrary();

  const isReaderRoute = location.pathname.startsWith('/read/');
  const savedCount = savedBooks?.length || 0;

  if (isReaderRoute) return null;

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed bottom-0 left-0 right-0 z-50 md:hidden bg-[#faf8f5]/95 backdrop-blur-xl border-t border-[#e7e1d8] pb-safe shadow-[0_-4px_20px_rgba(31,26,22,0.06)]"
    >
      <div className="grid grid-cols-4 h-16 max-w-lg mx-auto px-1">
        {[
          { to: '/', label: 'Home', icon: 'home', end: true },
          { to: '/explore', label: 'Explore', icon: 'explore' },
          { to: '/library', label: 'Library', icon: 'menu_book', badge: savedCount },
          { to: '/ai', label: 'AI Scholar', icon: 'auto_awesome' },
        ].map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                isActive ? 'text-[#b4471f]' : 'text-[#6f655b] hover:text-[#1f1a16]'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <div className="relative flex items-center justify-center px-3.5 py-0.5 rounded-full">
                  {isActive && (
                    <span className="absolute inset-0 rounded-full bg-[#b4471f]/12" />
                  )}
                  <span
                    className="material-symbols-outlined text-[22px] relative z-10"
                    style={isActive ? { fontVariationSettings: "'FILL' 1" } : undefined}
                  >
                    {tab.icon}
                  </span>
                  {tab.badge > 0 && (
                    <span className="absolute -top-1 right-1 z-20 min-w-[16px] h-4 px-1 rounded-full bg-[#b4471f] text-white text-[9.5px] font-bold flex items-center justify-center">
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </div>
                <span className={`text-[10.5px] leading-none ${isActive ? 'font-bold' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
