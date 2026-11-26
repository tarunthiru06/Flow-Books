import { useEffect, useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Instantly resets page & main container scroll position to the very top (0, 0).
 */
export function scrollPageToTopInstant() {
  if (typeof window === 'undefined') return;

  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  } catch {
    window.scrollTo(0, 0);
  }

  if (document.documentElement) {
    document.documentElement.scrollTop = 0;
    document.documentElement.scrollLeft = 0;
  }
  if (document.body) {
    document.body.scrollTop = 0;
    document.body.scrollLeft = 0;
  }

  const mainEl = document.querySelector('main');
  if (mainEl) {
    mainEl.scrollTop = 0;
    mainEl.scrollLeft = 0;
  }
}

export default function ScrollToTop() {
  const { pathname, search, key } = useLocation();

  useEffect(() => {
    if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
  }, []);

  useLayoutEffect(() => {
    scrollPageToTopInstant();
    const rafId = window.requestAnimationFrame(() => {
      scrollPageToTopInstant();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [pathname, search, key]);

  return null;
}
