import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { LibraryProvider } from './context/LibraryContext';
import { syncAiScholarRoute } from './services/aiScholarSession';
import { syncSearchSessionRoute } from './services/searchSession';
import { syncExploreSessionRoute } from './services/exploreSession';
import Layout from './components/Layout';
import ScrollToTop from './components/ScrollToTop';
import Home from './pages/Home';
import Browse from './pages/Browse';
import SearchResults from './pages/SearchResults';
import Library from './pages/Library';
import AiCompanion from './pages/AiCompanion';
import BookDetail from './pages/BookDetail';
import CategoryResults from './pages/CategoryResults';
import Reader from './pages/Reader';

function AppContent() {
  const location = useLocation();

  useEffect(() => {
    syncAiScholarRoute(location.pathname);
    syncSearchSessionRoute(location.pathname);
    syncExploreSessionRoute(location.pathname);
  }, [location.pathname]);

  let title = "Folio Books";
  let subtitle = "";

  switch (location.pathname) {
    case '/':
      subtitle = "Home / Discover";
      break;
    case '/explore':
      subtitle = "Explore / Catalog";
      break;
    case '/library':
      subtitle = "My Vault / Library";
      break;
    case '/ai':
      subtitle = "AI Scholar / Companion";
      break;
    default:
      if (location.pathname.startsWith('/book/')) {
        subtitle = "Book Detail / Overview";
      } else if (location.pathname.startsWith('/read/')) {
        subtitle = "Reader / Immersive Mode";
      }
      break;
  }

  return (
    <Routes>
      <Route path="/" element={<Layout headerTitle={title} headerSubtitle={subtitle} />}>
        <Route index element={<Home />} />
        <Route path="explore" element={<Browse />} />
        <Route path="search" element={<SearchResults />} />
        <Route path="library" element={<Library />} />
        <Route path="ai" element={<AiCompanion />} />
        <Route path="book/:bookId" element={<BookDetail />} />
        <Route path="category/:categoryName" element={<CategoryResults />} />
        <Route path="read/:bookId" element={<Reader />} />
      </Route>
    </Routes>
  );
}

function App() {
  return (
    <LibraryProvider>
      <BrowserRouter>
        <ScrollToTop />
        <AppContent />
      </BrowserRouter>
    </LibraryProvider>
  );
}

export default App;
