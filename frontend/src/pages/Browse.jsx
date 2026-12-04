import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { resolveImageUrl } from '../components/BookCover';
import {
  getExploreBooks,
  getPersonalizedRecommendations,
  getCachedPersonalizedRecommendations,
  prefetchBookOnHover,
  cancelBookHoverPrefetch,
} from '../services/api';
import { getExploreSessionBooks, saveExploreSessionBooks } from '../services/exploreSession';
import { getBookDescription, getCachedBookDescription } from '../services/bookDescriptionService';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl, isMangaTitle } from '../utils/mangaDetection';

// ---------------------------------------------------------------------------
// Palette presets for the editorial colored cover placeholder (and mini covers)
// Matches the warm book-cover aesthetic with bottom-right geometric circle accent
// ---------------------------------------------------------------------------
const COVER_PALETTES = [
  { bg: '#ead8c3', circle: '#e8a5b8', text: '#1f1a16', sub: '#5a4d41' }, // warm sand + rose
  { bg: '#7b1d1d', circle: '#c93b2b', text: '#f6d173', sub: '#f3e5d8' }, // crimson + gold/vermilion
  { bg: '#2c7574', circle: '#dfc755', text: '#132a2a', sub: '#132a2a' }, // deep teal + mustard
  { bg: '#d6dbe0', circle: '#6f7780', text: '#1f1a16', sub: '#3e4348' }, // cool stone + slate
  { bg: '#193b33', circle: '#d9483b', text: '#f4f1ea', sub: '#d8d2c7' }, // forest green + coral
  { bg: '#f1d6ce', circle: '#e5928b', text: '#6e1d2a', sub: '#6e1d2a' }, // blush pink + berry
  { bg: '#d98a2b', circle: '#e8b44c', text: '#1f1a16', sub: '#2c2218' }, // ochre + amber
  { bg: '#1d2d5c', circle: '#4b6cb7', text: '#f4f1ea', sub: '#cbd5e1' }, // midnight blue + indigo
];

const GENRE_PILLS = [
  { label: 'All', slug: '', count: '48,210' },
  { label: 'Fiction', slug: 'fiction', count: '14,820' },
  { label: 'Non-Fiction', slug: 'non-fiction', count: '9,340' },
  { label: 'Science', slug: 'science', count: '4,110' },
  { label: 'History', slug: 'history', count: '5,890' },
  { label: 'Philosophy', slug: 'philosophy', count: '1,940' },
  { label: 'Art', slug: 'art', count: '2,210' },
  { label: 'Romance', slug: 'romance', count: '6,850' },
  { label: 'Fantasy', slug: 'fantasy', count: '5,440' },
  { label: 'Manga', slug: 'manga-graphic-novels', count: '1,680' },
];

const TRENDING_META = [
  { delta: '+2', rating: '4.6', reviews: '38k', genre: 'Romance' },
  { delta: '-1', rating: '4.8', reviews: '91k', genre: 'Fantasy' },
  { delta: '+1', rating: '4.3', reviews: '22k', genre: 'Romance' },
  { delta: '+4', rating: '4.7', reviews: '64k', genre: 'Fantasy' },
  { delta: '+3', rating: '4.5', reviews: '41k', genre: 'Horror' },
  { delta: 'New', rating: '4.2', reviews: '19k', genre: 'Romance' },
];

const CURATED_COLLECTIONS = [
  {
    id: 'short-reads',
    title: 'Big ideas, short reads',
    subtitle: '18 books under 200 pages',
    genre: 'Science',
    covers: [
      { title: 'Sapiens', author: 'Y. N. Harari', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780062316097-L.jpg', bg: '#d98a2b', circle: '#e8b44c', text: '#1f1a16' },
      { title: 'Flatland', author: 'E. A. Abbott', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780486272634-L.jpg', bg: '#f1ede4', circle: '#d96b43', text: '#1f1a16' },
      { title: 'Cosmos', author: 'Carl Sagan', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780345539434-L.jpg', bg: '#1b2c59', circle: '#4e6ec2', text: '#ffffff' },
    ],
  },
  {
    id: 'winter-turners',
    title: 'Winter page-turners',
    subtitle: '24 books for long nights',
    genre: 'Fiction',
    covers: [
      { title: 'It', author: 'Stephen King', coverUrl: 'https://covers.openlibrary.org/b/isbn/9781501142970-L.jpg', bg: '#193b33', circle: '#d9483b', text: '#ffffff' },
      { title: 'A Game of Thrones', author: 'G. R. R. Martin', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780553593716-L.jpg', bg: '#d6dbe0', circle: '#6f7780', text: '#1f1a16' },
      { title: "Harry Potter and the Philosopher's Stone", author: 'J. K. Rowling', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780590353427-L.jpg', bg: '#8d2323', circle: '#d44b38', text: '#f6d173' },
    ],
  },
  {
    id: 'philosophy-beginners',
    title: 'Philosophy for beginners',
    subtitle: '12 books, curated by AI Scholar',
    genre: 'Philosophy',
    covers: [
      { title: 'Meditations', author: 'Marcus Aurelius', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780812968255-L.jpg', bg: '#3e4e34', circle: '#6f845e', text: '#f4f1ea' },
      { title: 'The Republic', author: 'Plato', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140455113-L.jpg', bg: '#EAE3D2', circle: '#b9aa8e', text: '#1f1a16' },
      { title: 'Nicomachean Ethics', author: 'Aristotle', coverUrl: 'https://covers.openlibrary.org/b/isbn/9780140449495-L.jpg', bg: '#5a2d38', circle: '#9e5063', text: '#f4f1ea' },
    ],
  },
];

const REC_ANCHOR_STORAGE_KEY = 'folio_explore_rec_anchor_v1';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Selects a stable anchor (Book OR Manga) for the Explore recommendations card so casual
 * 5-second peeks never flip the recommendations, while keeping Manga -> Manga and Book -> Book:
 *   1. Most recently Completed item (updates immediately when a new item is finished)
 *   2. Existing 7-day locked anchor in localStorage (auto-upgraded with isManga/olid if needed)
 *   3. Meaningful read (>= 30% progress or >= 25 pages read) OR a Saved item (locked for 7 days)
 *   4. Otherwise null -> renders "Recommended to Start With"
 */
function detectAnchorIsManga(item) {
  if (!item) return false;
  return Boolean(
    item.isManga ||
      item.readFormat === 'manga' ||
      item.source === 'mangadex' ||
      isMangaTitle(item.title, item)
  );
}

function resolveRecommendationAnchor({ completedBooks, readingBooks, savedBooks }) {
  const isValidItem = (b) => Boolean(b?.title);
  const allLibraryItems = [
    ...(completedBooks || []),
    ...(readingBooks || []),
    ...(savedBooks || []),
  ];

  const topCompleted = (completedBooks || []).find(isValidItem);
  if (topCompleted) {
    const anchor = {
      title: topCompleted.title,
      author: topCompleted.author || '',
      olid: topCompleted.olid || '',
      isManga: detectAnchorIsManga(topCompleted),
      reason: 'completed',
      lockedAt: Date.now(),
    };
    try {
      window.localStorage.setItem(REC_ANCHOR_STORAGE_KEY, JSON.stringify(anchor));
    } catch {}
    return anchor;
  }

  try {
    const raw = window.localStorage.getItem(REC_ANCHOR_STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (
        saved?.title &&
        saved.reason !== 'completed' &&
        Date.now() - Number(saved.lockedAt || 0) < SEVEN_DAYS_MS
      ) {
        const libMatch = allLibraryItems.find(
          (b) => b?.title && b.title.toLowerCase() === saved.title.toLowerCase()
        );
        const resolvedIsManga =
          typeof saved.isManga === 'boolean'
            ? saved.isManga
            : detectAnchorIsManga(libMatch || saved);
        const resolvedOlid = saved.olid || libMatch?.olid || '';
        const upgraded = {
          title: saved.title,
          author: saved.author || libMatch?.author || '',
          olid: resolvedOlid,
          isManga: resolvedIsManga,
          reason: saved.reason || 'locked',
          lockedAt: saved.lockedAt,
        };
        if (typeof saved.isManga !== 'boolean' || (!saved.olid && resolvedOlid)) {
          window.localStorage.setItem(REC_ANCHOR_STORAGE_KEY, JSON.stringify(upgraded));
        }
        return upgraded;
      }
    }
  } catch {}

  const meaningfulRead = (readingBooks || []).find(
    (b) => isValidItem(b) && (Number(b.progress) >= 30 || Number(b.pagesRead) >= 25)
  );
  const candidate = meaningfulRead || (savedBooks || []).find(isValidItem);
  if (candidate) {
    const anchor = {
      title: candidate.title,
      author: candidate.author || '',
      olid: candidate.olid || '',
      isManga: detectAnchorIsManga(candidate),
      reason: meaningfulRead ? 'progress' : 'saved',
      lockedAt: Date.now(),
    };
    try {
      window.localStorage.setItem(REC_ANCHOR_STORAGE_KEY, JSON.stringify(anchor));
    } catch {}
    return anchor;
  }

  return null;
}

const AUTHORS_TO_FOLLOW = [
  { id: 'ishiguro', initials: 'KI', name: 'Kazuo Ishiguro', booksCount: '8 books', color: '#496a52' },
  { id: 'leguin', initials: 'UL', name: 'Ursula K. Le Guin', booksCount: '23 books', color: '#6b558a' },
  { id: 'chiang', initials: 'TC', name: 'Ted Chiang', booksCount: '12 books', color: '#9c5231' },
];

/**
 * Book Cover Component:
 * Prefers the book's real cover image (<img> with object-fit: cover; width:100%; height:100%; loading="lazy"; alt="Cover of {title}").
 * Falls back to the generated colored placeholder ONLY when:
 *   (a) the book has no cover URL, OR
 *   (b) the <img> fails to load (onerror or 1x1 blank pixel).
 * When a real image is shown, NO title/author text or geometric motif is drawn.
 */
function ExploreBookCover({
  title,
  author,
  coverUrl,
  paletteIndex = 0,
  customPalette = null,
  compact = false,
}) {
  const pal = customPalette || COVER_PALETTES[paletteIndex % COVER_PALETTES.length];
  const resolved = resolveImageUrl(coverUrl);
  const [imgState, setImgState] = useState(() => (resolved ? 'loading' : 'failed'));

  useEffect(() => {
    setImgState(resolved ? 'loading' : 'failed');
  }, [resolved]);

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none flex flex-col justify-between"
      style={{ backgroundColor: pal.bg }}
    >
      {/* Subtle left book-spine highlight & crease */}
      <div
        className="absolute left-0 top-0 bottom-0 w-2.5 z-10 pointer-events-none"
        style={{
          background:
            'linear-gradient(to right, rgba(255,255,255,0.22) 0%, rgba(0,0,0,0.12) 45%, rgba(255,255,255,0.08) 75%, transparent 100%)',
        }}
      />

      {/* Geometric bottom-right circle motif */}
      <div
        className="absolute -bottom-[18%] -right-[18%] w-[72%] aspect-square rounded-full pointer-events-none transition-transform duration-500 group-hover:scale-105"
        style={{ backgroundColor: pal.circle }}
      />

      {/* Warm editorial cover placeholder stays visible while the real cover loads (zero white flash!) */}
      <div
        className={`relative z-10 flex flex-col justify-between h-full ${
          compact ? 'p-2' : 'p-3.5 sm:p-4'
        }`}
      >
        <p
          className={`font-['Fraunces',Georgia,serif] font-semibold tracking-tight leading-[1.15] line-clamp-4 ${
            compact ? 'text-[9px]' : 'text-[15px] sm:text-[17px]'
          }`}
          style={{ color: pal.text }}
        >
          {title}
        </p>

        {author && (
          <p
            className={`font-['Inter',sans-serif] uppercase tracking-[0.14em] font-medium truncate ${
              compact ? 'text-[6px]' : 'text-[9.5px]'
            }`}
            style={{ color: pal.sub || pal.text, opacity: 0.85 }}
          >
            {author}
          </p>
        )}
      </div>

      {resolved && imgState !== 'failed' && (
        <img
          src={resolved}
          alt={`Cover of ${title}`}
          loading="lazy"
          referrerPolicy="no-referrer"
          style={{ objectFit: 'cover', width: '100%', height: '100%' }}
          className={`absolute inset-0 z-20 w-full h-full object-cover block select-none transition-all duration-500 group-hover:scale-[1.03] ${
            imgState === 'loaded' ? 'opacity-100' : 'opacity-0'
          }`}
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth < 10) {
              setImgState('failed');
            } else {
              setImgState('loaded');
            }
          }}
          onError={() => setImgState('failed')}
        />
      )}
    </div>
  );
}

export default function Browse() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const currentGenre = searchParams.get('genre') || '';
  const categoryParam = searchParams.get('category') || '';

  const [books, setBooks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [trendingRange, setTrendingRange] = useState('week'); // 'week' | 'month' | 'all'
  const [followedAuthors, setFollowedAuthors] = useState(() => {
    try {
      const raw = window.localStorage.getItem('folio_followed_authors');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const { toggleSaveBook, isSaved, readingBooks, completedBooks, savedBooks } = useLibrary();

  useEffect(() => {
    try {
      window.localStorage.setItem('folio_followed_authors', JSON.stringify(followedAuthors));
    } catch {
      // ignore storage errors
    }
  }, [followedAuthors]);

  const activeSlug = useMemo(() => {
    if (categoryParam) return categoryParam.toLowerCase();
    if (currentGenre) {
      const match = GENRE_PILLS.find(
        (g) => g.label.toLowerCase() === currentGenre.toLowerCase() || g.slug === currentGenre.toLowerCase()
      );
      return match ? match.slug : currentGenre.toLowerCase();
    }
    return '';
  }, [currentGenre, categoryParam]);

  useEffect(() => {
    let cancelled = false;
    const sessionKey = activeSlug || 'all';
    const cachedSession = getExploreSessionBooks(sessionKey);
    if (cachedSession && cachedSession.length > 0) {
      setBooks(cachedSession);
      setIsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    const fetchBooks = async () => {
      setIsLoading(true);
      try {
        const results = await getExploreBooks(activeSlug || 'explore-all', 18);
        if (!cancelled) {
          setBooks(results || []);
          saveExploreSessionBooks(sessionKey, results || []);
        }
      } catch (error) {
        console.error('Error loading Explore books:', error);
        if (!cancelled) setBooks([]);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    fetchBooks();
    return () => {
      cancelled = true;
    };
  }, [activeSlug]);

  const [featuredDesc, setFeaturedDesc] = useState('');

  // Featured Editor's Pick book (uses the genre's verified lead book when filtered)
  const featuredBook = useMemo(() => {
    if (activeSlug && books.length > 0) {
      const b = books[0];
      const pagesNum = Number(b.pageCount) || 320;
      const hours = Math.max(2, Math.round(pagesNum / 45));
      return {
        ...b,
        title: b.title,
        author: b.author || 'Featured Author',
        olid: b.olid || 'OL28286614M',
        coverUrl: b.coverUrl || null,
        isManga: Boolean(b.isManga),
        description:
          featuredDesc ||
          `A top-rated ${b.genre || currentGenre || 'featured'} edition by ${b.author || 'an acclaimed author'}, verified and ready to read immediately on Folio.`,
        rating: Number(b.rating || 4.4).toFixed(1),
        ratingsCount: b.firstPublishYear ? `Published ${b.firstPublishYear}` : 'Verified Edition',
        pages: b.pageCount ? String(b.pageCount) : 'Full',
        readingTime: `~${hours} h`,
        genre: b.genre || currentGenre || 'Featured',
        subgenre: b.isManga ? 'Illustrated' : 'Readable Now',
        useEditorialCover: false,
      };
    }
    const leadAll = books[0];
    return {
      ...(leadAll || {}),
      title: leadAll?.title || 'Tomorrow, and Tomorrow, and Tomorrow',
      author: leadAll?.author || 'Gabrielle Zevin',
      olid: leadAll?.olid || 'OL35621358M',
      coverUrl:
        leadAll?.coverUrl || 'https://covers.openlibrary.org/b/isbn/9780593321201-L.jpg',
      isManga: false,
      description:
        featuredDesc ||
        'Two friends build video games together over thirty years, and learn that the worlds they make are easier to love than each other.',
      rating: Number(leadAll?.rating || 4.6).toFixed(1),
      ratingsCount: leadAll?.firstPublishYear
        ? `Published ${leadAll.firstPublishYear}`
        : 'Verified Edition',
      pages: leadAll?.pageCount ? String(leadAll.pageCount) : '416',
      readingTime: '~8 h',
      genre: leadAll?.genre || 'Fiction',
      subgenre: 'Readable Now',
    };
  }, [activeSlug, books, currentGenre, featuredDesc]);

  useEffect(() => {
    if (!featuredBook?.title || featuredBook.isManga) {
      setFeaturedDesc('');
      return;
    }
    let cancelled = false;
    const cached = getCachedBookDescription(featuredBook.title, featuredBook.author);
    if (cached) {
      setFeaturedDesc(cached);
      return;
    }
    setFeaturedDesc('');
    getBookDescription(featuredBook.title, featuredBook.author, featuredBook.olid)
      .then((d) => {
        if (!cancelled && d) setFeaturedDesc(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [featuredBook?.title, featuredBook?.author, featuredBook?.olid, featuredBook?.isManga]);

  // Distinct 6-book slices for This week / This month / All time (never just reversing the same 5 books!)
  const topSixBooks = useMemo(() => {
    if (trendingRange === 'month' && books.length >= 12) {
      return books.slice(6, 12);
    }
    if (trendingRange === 'all' && books.length >= 18) {
      return books.slice(12, 18);
    }
    if (trendingRange === 'month' && books.length > 6) {
      return books.slice(6, 12);
    }
    if (trendingRange === 'all' && books.length > 6) {
      return [...books].sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)).slice(0, 6);
    }
    return books.slice(0, 6);
  }, [books, trendingRange]);

  const remainingBooks = useMemo(() => {
    const shownKeys = new Set(topSixBooks.map((b) => String(b.olid || b.title).toLowerCase()));
    return books.filter((b) => !shownKeys.has(String(b.olid || b.title).toLowerCase()));
  }, [books, topSixBooks]);

  const recAnchor = useMemo(
    () => resolveRecommendationAnchor({ completedBooks, readingBooks, savedBooks }),
    [completedBooks, readingBooks, savedBooks]
  );

  const recExcludeKey = useMemo(() => {
    const titles = new Set();
    (completedBooks || []).forEach((b) => b?.title && titles.add(b.title));
    (savedBooks || []).forEach((b) => b?.title && titles.add(b.title));
    (readingBooks || []).forEach((b) => {
      if (b?.title && (Number(b.progress) >= 20 || Number(b.pagesRead) >= 15)) {
        titles.add(b.title);
      }
    });
    return [...titles].join('||');
  }, [completedBooks, savedBooks, readingBooks]);

  const [recState, setRecState] = useState(() => {
    const initialExcludes = recExcludeKey ? recExcludeKey.split('||').filter(Boolean) : [];
    const initialCached = getCachedPersonalizedRecommendations(
      recAnchor?.title || '',
      initialExcludes,
      Boolean(recAnchor?.isManga)
    );
    return {
      books: initialCached?.books || [],
      exploreGenre: initialCached?.exploreGenre || (recAnchor?.isManga ? 'Manga' : 'Fiction'),
      loading: !initialCached?.books?.length,
    };
  });

  useEffect(() => {
    let cancelled = false;
    const seedTitle = recAnchor?.title || '';
    const seedAuthor = recAnchor?.author || '';
    const seedOlid = recAnchor?.olid || '';
    const isMangaAnchor = Boolean(recAnchor?.isManga);
    const excludeTitles = recExcludeKey ? recExcludeKey.split('||').filter(Boolean) : [];
    const cached = getCachedPersonalizedRecommendations(seedTitle, excludeTitles, isMangaAnchor);
    if (cached?.books?.length) {
      setRecState({
        books: cached.books,
        exploreGenre: cached.exploreGenre || (isMangaAnchor ? 'Manga' : 'Fiction'),
        loading: false,
      });
      return () => {
        cancelled = true;
      };
    }

    setRecState((prev) => ({ ...prev, loading: prev.books.length === 0 }));

    getPersonalizedRecommendations({
      seedTitle,
      seedAuthor,
      seedOlid,
      isManga: isMangaAnchor,
      excludeTitles,
      limit: 4,
    }).then((data) => {
      if (cancelled) return;
      setRecState({
        books: Array.isArray(data?.books) ? data.books : [],
        exploreGenre: data?.exploreGenre || (isMangaAnchor ? 'Manga' : 'Fiction'),
        loading: false,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [recAnchor?.title, recAnchor?.author, recAnchor?.olid, recAnchor?.isManga, recExcludeKey]);

  const handleSelectGenre = (pill) => {
    if (!pill.slug) {
      navigate('/explore');
    } else {
      navigate(`/explore?genre=${encodeURIComponent(pill.label)}`);
    }
  };

  const toggleFollowAuthor = (id) => {
    setFollowedAuthors((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const featuredSaved = isSaved(featuredBook.olid, featuredBook.title);

  return (
    <div
      className="min-h-full w-full px-4 sm:px-6 md:px-10 py-6 md:py-8 flex flex-col gap-7 pb-16"
      style={{
        backgroundColor: '#faf8f5',
        color: '#1f1a16',
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      }}
    >
      {/* 1. TOP HEADER & GENRE PILLS */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h1
            className="text-[30px] md:text-[36px] font-semibold tracking-tight leading-tight text-[#1f1a16]"
            style={{ fontFamily: "'Fraunces', Georgia, serif" }}
          >
            Explore
          </h1>
          <p className="text-[13.5px] md:text-[14px] text-[#6f655b]">
            48,210 titles across 8 genres. Updated every morning.
          </p>
        </div>

        {/* Genre Filter Pills Row */}
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0"
          style={{ scrollbarWidth: 'none' }}
        >
          {GENRE_PILLS.map((pill) => {
            const isSelected =
              (!activeSlug && !pill.slug) ||
              (activeSlug &&
                (activeSlug === pill.slug ||
                  activeSlug === pill.label.toLowerCase()));

            return (
              <button
                key={pill.label}
                onClick={() => handleSelectGenre(pill)}
                className={`shrink-0 rounded-[999px] px-3.5 py-1.5 text-[13px] font-medium border transition-all flex items-center gap-1.5 cursor-pointer ${
                  isSelected
                    ? 'bg-[#1f1a16] text-white border-[#1f1a16] shadow-xs'
                    : 'bg-white text-[#1f1a16] border-[#e7e1d8] hover:border-[#1f1a16]/35'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`text-[11px] ${
                    isSelected ? 'text-white/70' : 'text-[#6f655b]'
                  }`}
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. FEATURED BANNER (~60% left) + 3 STACKED CURATED LIST CARDS (~40% right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Featured Editor's Pick Banner */}
        <div
          className="lg:col-span-7 rounded-2xl p-6 sm:p-7 md:p-8 relative overflow-hidden flex flex-col sm:flex-row items-center gap-6 md:gap-8 shadow-sm"
          style={{
            background:
              'radial-gradient(85% 120% at 12% 10%, #7c3818 0%, #381d14 52%, #1d1622 100%)',
          }}
        >
          {/* Subtle ambient highlight */}
          <div
            className="absolute inset-0 pointer-events-none opacity-30"
            style={{
              background:
                'radial-gradient(60% 80% at 85% 90%, rgba(180, 71, 31, 0.35) 0%, transparent 70%)',
            }}
          />

          {/* Large Book Cover */}
          <div
            onClick={() => navigate(buildBookDetailUrl(featuredBook, activeSlug))}
            className="relative z-10 w-[135px] sm:w-[155px] md:w-[168px] aspect-[2/3] rounded-md overflow-hidden shadow-[0_20px_40px_-12px_rgba(0,0,0,0.65)] shrink-0 cursor-pointer group"
          >
            <ExploreBookCover
              title={featuredBook.title}
              author={featuredBook.author}
              coverUrl={featuredBook.coverUrl}
              preferEditorial={featuredBook.useEditorialCover}
              customPalette={{
                bg: '#eee3cf',
                circle: '#df9a42',
                text: '#1f1a16',
                sub: '#4a3f35',
              }}
            />
          </div>

          {/* Right: Details & Actions */}
          <div className="relative z-10 flex-1 min-w-0 flex flex-col justify-center text-white">
            <span
              className="text-[11px] uppercase tracking-[0.15em] text-[#e08b58] font-medium mb-2"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              EDITOR&apos;S PICK · NOVEMBER
            </span>

            <h2
              onClick={() => navigate(buildBookDetailUrl(featuredBook, activeSlug))}
              className="text-2xl sm:text-[28px] md:text-[32px] font-semibold leading-[1.15] tracking-tight text-white hover:text-[#f5d0b5] transition-colors cursor-pointer"
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
            >
              {featuredBook.title}
            </h2>

            <p
              className="text-[15px] italic text-white/80 mt-1.5"
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
            >
              {featuredBook.author}
            </p>

            <p className="text-[13.5px] text-white/75 leading-relaxed line-clamp-2 mt-3 max-w-xl">
              {featuredBook.description}
            </p>

            {/* Stats Row */}
            <div className="grid grid-cols-4 gap-3 max-w-md mt-4 pt-3 border-t border-white/10">
              <div>
                <p
                  className="text-[14px] font-semibold text-white"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {featuredBook.rating}
                </p>
                <p className="text-[11px] text-white/60">{featuredBook.ratingsCount}</p>
              </div>
              <div>
                <p
                  className="text-[14px] font-semibold text-white"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {featuredBook.pages}
                </p>
                <p className="text-[11px] text-white/60">pages</p>
              </div>
              <div>
                <p
                  className="text-[14px] font-semibold text-white"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {featuredBook.readingTime}
                </p>
                <p className="text-[11px] text-white/60">reading time</p>
              </div>
              <div>
                <p className="text-[13.5px] font-semibold text-white truncate">
                  {featuredBook.genre}
                </p>
                <p className="text-[11px] text-white/60 truncate">{featuredBook.subgenre}</p>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 mt-5">
              <button
                onClick={() => navigate(buildBookDetailUrl(featuredBook, activeSlug))}
                className="bg-[#faf8f5] hover:bg-white text-[#1f1a16] px-4 py-2.5 rounded-lg text-[13px] font-semibold transition-all shadow-xs hover:-translate-y-0.5 cursor-pointer"
              >
                Start reading
              </button>
              <button
                onClick={() => toggleSaveBook(featuredBook)}
                className={`px-4 py-2.5 rounded-lg text-[13px] font-medium border transition-colors cursor-pointer ${
                  featuredSaved
                    ? 'border-[#e08b58] bg-[#b4471f]/30 text-white'
                    : 'border-white/25 bg-white/5 hover:bg-white/15 text-white'
                }`}
              >
                {featuredSaved ? 'In library ✓' : 'Add to library'}
              </button>
            </div>
          </div>
        </div>

        {/* Right: 3 Stacked Curated List Cards */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-3.5">
          {CURATED_COLLECTIONS.map((item) => (
            <div
              key={item.id}
              onClick={() => navigate(`/explore?genre=${encodeURIComponent(item.genre)}`)}
              className="flex-1 bg-white border border-[#e7e1d8] rounded-2xl px-4 py-3.5 flex items-center justify-between gap-4 hover:border-[#b4471f]/50 hover:shadow-sm transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-4 min-w-0">
                {/* 3 Overlapping Slightly Rotated Mini Covers */}
                <div className="relative flex items-center w-[108px] h-[68px] shrink-0 pl-1">
                  {item.covers.map((mini, idx) => {
                    const rotations = ['-rotate-6', 'rotate-0', 'rotate-6'];
                    const offsets = ['left-1 z-10', 'left-8 z-20', 'left-15 z-30'];
                    return (
                      <div
                        key={mini.title}
                        className={`absolute top-1 w-[44px] h-[62px] rounded-[4px] overflow-hidden shadow-md border border-black/10 transition-transform duration-300 group-hover:scale-105 ${rotations[idx]} ${offsets[idx]}`}
                      >
                        <ExploreBookCover
                          title={mini.title}
                          author=""
                          coverUrl={mini.coverUrl}
                          compact
                          customPalette={{
                            bg: mini.bg,
                            circle: mini.circle,
                            text: mini.text,
                          }}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Title & Subtitle */}
                <div className="min-w-0">
                  <h3
                    className="text-[15.5px] font-semibold text-[#1f1a16] group-hover:text-[#b4471f] transition-colors truncate"
                    style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                  >
                    {item.title}
                  </h3>
                  <p className="text-[12.5px] text-[#6f655b] truncate mt-0.5">{item.subtitle}</p>
                </div>
              </div>

              <span className="material-symbols-outlined text-[18px] text-[#6f655b] group-hover:text-[#1f1a16] group-hover:translate-x-0.5 transition-all shrink-0">
                chevron_right
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 3. "TRENDING NOW" SECTION (6 books per row on desktop, 3 on tablet, 2 on phone) */}
      <div className="flex flex-col gap-5 pt-2">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2
              className="text-[22px] md:text-[24px] font-semibold text-[#1f1a16] leading-tight"
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
            >
              {activeSlug
                ? `${
                    GENRE_PILLS.find((g) => g.slug === activeSlug)?.label ||
                    currentGenre ||
                    categoryParam
                  } books`
                : 'Trending now'}
            </h2>
            <p className="text-[13px] text-[#6f655b] mt-0.5">
              {activeSlug
                ? `Most-opened English editions in this category`
                : 'Most-opened books on Folio this week'}
            </p>
          </div>

          {/* Segmented Tab Switch: This week / This month / All time */}
          <div className="inline-flex items-center bg-white border border-[#e7e1d8] rounded-lg p-1 self-start sm:self-auto">
            {[
              { key: 'week', label: 'This week' },
              { key: 'month', label: 'This month' },
              { key: 'all', label: 'All time' },
            ].map((tab) => (
              <button
                key={tab.key}
                onClick={() => setTrendingRange(tab.key)}
                className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                  trendingRange === tab.key
                    ? 'bg-[#faf8f5] text-[#1f1a16] font-semibold shadow-2xs border border-[#e7e1d8]/80'
                    : 'text-[#6f655b] hover:text-[#1f1a16]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* 6-Book Row (2 cols on phone, 3 on tablet, 6 on desktop) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-5">
          {isLoading ? (
            Array(6)
              .fill(0)
              .map((_, i) => (
                <div key={`skel-trend-${i}`} className="flex flex-col gap-3 animate-pulse">
                  <div className="w-full aspect-[2/3] rounded-xl bg-[#e7e1d8]/60" />
                  <div className="h-4 w-3/4 rounded bg-[#e7e1d8]/70" />
                  <div className="h-3 w-1/2 rounded bg-[#e7e1d8]/50" />
                </div>
              ))
          ) : topSixBooks.length > 0 ? (
            topSixBooks.map((book, idx) => {
              const meta = TRENDING_META[idx % TRENDING_META.length];
              const saved = isSaved(book.olid, book.title);
              const displayRating = Number(book.rating || 4.3).toFixed(1);
              const genreTag = book.isManga
                ? 'Manga'
                : book.genre ||
                  GENRE_PILLS.find((g) => g.slug === activeSlug)?.label ||
                  'Fiction';

              return (
                <div
                  key={book.olid || `${book.title}-${idx}`}
                  onMouseEnter={() => prefetchBookOnHover(book, activeSlug)}
                  onMouseLeave={() => cancelBookHoverPrefetch(book)}
                  onClick={() => navigate(buildBookDetailUrl(book, activeSlug))}
                  className="flex flex-col group cursor-pointer"
                >
                  {/* Cover Container with Rank Change Badge, Hover Bookmark & Outlined Rank Number */}
                  <div className="relative w-full aspect-[2/3] mb-3.5">
                    <div className="w-full h-full rounded-xl overflow-hidden shadow-[0_10px_22px_-6px_rgba(31,26,22,0.18)] border border-[#e7e1d8]/80 bg-white">
                      <ExploreBookCover
                        title={book.title}
                        author={book.author}
                        coverUrl={book.coverUrl}
                        paletteIndex={idx}
                      />
                    </div>

                    {/* Top-left rank change badge (+2, -1, New) */}
                    <span
                      className="absolute top-2.5 left-2.5 z-20 bg-[#1f1a16]/85 text-white text-[10.5px] font-medium px-2 py-0.5 rounded-md backdrop-blur-xs"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {meta.delta}
                    </span>

                    {/* Top-right bookmark button (appears on hover or when saved) */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSaveBook(book);
                      }}
                      title={saved ? 'Remove from library' : 'Save to library'}
                      className={`absolute top-2.5 right-2.5 z-20 w-7 h-7 rounded-full bg-white/90 backdrop-blur-xs border border-[#e7e1d8] flex items-center justify-center transition-all cursor-pointer ${
                        saved
                          ? 'opacity-100 text-[#b4471f]'
                          : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 text-[#1f1a16] hover:text-[#b4471f]'
                      }`}
                    >
                      <span
                        className="material-symbols-outlined text-[16px]"
                        style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        bookmark
                      </span>
                    </button>

                    {/* Large Outlined Rank Number (1-6) overlapping bottom-left */}
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-3 -left-1.5 z-20 text-[42px] leading-none font-bold text-white select-none pointer-events-none drop-shadow-[0_2px_4px_rgba(31,26,22,0.28)]"
                      style={{
                        fontFamily: "'Fraunces', Georgia, serif",
                        WebkitTextStroke: '1.75px #1f1a16',
                      }}
                    >
                      {idx + 1}
                    </span>
                  </div>

                  {/* Book Title (max 2 lines), Author & Rating + Genre Tag */}
                  <div className="flex flex-col gap-1 pt-0.5">
                    <h3
                      className="text-[15px] font-semibold text-[#1f1a16] leading-snug line-clamp-2 group-hover:text-[#b4471f] transition-colors"
                      style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                    >
                      {book.title}
                    </h3>

                    <p className="text-[12.5px] text-[#6f655b] truncate">{book.author}</p>

                    <div className="flex items-center gap-1.5 flex-wrap text-[12px] mt-0.5">
                      <span className="text-[#d08a1a] text-[13px] leading-none">★</span>
                      <span
                        className="font-semibold text-[#1f1a16]"
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {displayRating}
                      </span>
                      <span className="text-[#6f655b]">·</span>
                      <span className="bg-[#efeae2] text-[#6f655b] px-2 py-0.5 rounded text-[11px] font-medium truncate max-w-[115px]">
                        {genreTag}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="col-span-full py-10 text-center text-[#6f655b] bg-white rounded-2xl border border-[#e7e1d8]">
              No titles found for this category.
            </div>
          )}
        </div>

        {/* Additional books when a genre category returns > 6 books */}
        {!isLoading && remainingBooks.length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-5 pt-4">
            {remainingBooks.slice(0, 12).map((book, idx) => {
              const saved = isSaved(book.olid, book.title);
              const displayRating = Number(book.rating || 4.2).toFixed(1);
              const genreTag = book.isManga
                ? 'Manga'
                : book.genre ||
                  GENRE_PILLS.find((g) => g.slug === activeSlug)?.label ||
                  'Fiction';

              return (
                <div
                  key={book.olid || `${book.title}-more-${idx}`}
                  onMouseEnter={() => prefetchBookOnHover(book, activeSlug)}
                  onMouseLeave={() => cancelBookHoverPrefetch(book)}
                  onClick={() => navigate(buildBookDetailUrl(book, activeSlug))}
                  className="flex flex-col group cursor-pointer"
                >
                  <div className="relative w-full aspect-[2/3] mb-3">
                    <div className="w-full h-full rounded-xl overflow-hidden shadow-[0_8px_18px_-6px_rgba(31,26,22,0.16)] border border-[#e7e1d8]/80 bg-white">
                      <ExploreBookCover
                        title={book.title}
                        author={book.author}
                        coverUrl={book.coverUrl}
                        paletteIndex={idx + 3}
                      />
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSaveBook(book);
                      }}
                      title={saved ? 'Remove from library' : 'Save to library'}
                      className={`absolute top-2.5 right-2.5 z-20 w-7 h-7 rounded-full bg-white/90 backdrop-blur-xs border border-[#e7e1d8] flex items-center justify-center transition-all cursor-pointer ${
                        saved
                          ? 'opacity-100 text-[#b4471f]'
                          : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 text-[#1f1a16] hover:text-[#b4471f]'
                      }`}
                    >
                      <span
                        className="material-symbols-outlined text-[16px]"
                        style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        bookmark
                      </span>
                    </button>
                  </div>

                  <h3
                    className="text-[14.5px] font-semibold text-[#1f1a16] leading-snug line-clamp-2 group-hover:text-[#b4471f] transition-colors"
                    style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                  >
                    {book.title}
                  </h3>
                  <p className="text-[12px] text-[#6f655b] truncate mt-0.5">{book.author}</p>
                  <div className="flex items-center gap-1.5 flex-wrap text-[11.5px] mt-1">
                    <span className="text-[#d08a1a]">★</span>
                    <span
                      className="font-semibold text-[#1f1a16]"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {displayRating}
                    </span>
                    <span className="text-[#6f655b]">·</span>
                    <span className="bg-[#efeae2] text-[#6f655b] px-2 py-0.5 rounded text-[10.5px] font-medium truncate max-w-[115px]">
                      {genreTag}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. BOTTOM TWO SIDE-BY-SIDE CARDS: "Because you read [last book]" & "Authors to follow" */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-3">
        {/* Left Card: Because you read [anchor book] / Recommended to Start With */}
        <div className="bg-white border border-[#e7e1d8] rounded-2xl p-6 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h3
              className="text-[18px] md:text-[20px] font-semibold text-[#1f1a16] truncate"
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
              title={recAnchor?.title ? `Because you read ${recAnchor.title}` : 'Recommended to Start With'}
            >
              {recAnchor?.title ? `Because you read ${recAnchor.title}` : 'Recommended to Start With'}
            </h3>
            <button
              onClick={() =>
                navigate(`/explore?genre=${encodeURIComponent(recState.exploreGenre || 'Fiction')}`)
              }
              className="text-[12.5px] font-semibold text-[#b4471f] hover:underline shrink-0 cursor-pointer"
            >
              See all
            </button>
          </div>

          <div className="divide-y divide-[#e7e1d8]/70">
            {recState.loading && recState.books.length === 0
              ? [1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-4 animate-pulse"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <span
                        className="text-[11px] text-[#6f655b]/50 w-5 shrink-0"
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {String(n).padStart(2, '0')}
                      </span>
                      <div className="w-10 h-14 rounded-[4px] bg-[#efeae2] shrink-0" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="h-3.5 bg-[#efeae2] rounded w-3/5" />
                        <div className="h-2.5 bg-[#f4f0ea] rounded w-2/5" />
                      </div>
                    </div>
                    <div className="w-7 h-6 bg-[#f4f0ea] rounded shrink-0" />
                  </div>
                ))
              : recState.books.map((item, idx) => {
                  const rankLabel = String(idx + 1).padStart(2, '0');
                  const ratingText = Number(item.rating || 4.2).toFixed(1);
                  return (
                    <div
                      key={item.olid || `${item.title}-${idx}`}
                      onClick={() => navigate(buildBookDetailUrl(item))}
                      onMouseEnter={() => prefetchBookOnHover(item)}
                      onMouseLeave={() => cancelBookHoverPrefetch()}
                      className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-4 hover:bg-[#faf8f5] -mx-2 px-2 rounded-xl transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span
                          className="text-[11px] text-[#6f655b] w-5 shrink-0"
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {rankLabel}
                        </span>

                        <div className="w-10 h-14 rounded-[4px] overflow-hidden shadow-xs border border-[#e7e1d8] shrink-0">
                          <ExploreBookCover
                            title={item.title}
                            author=""
                            coverUrl={item.coverUrl}
                            compact
                            paletteIndex={idx + 2}
                          />
                        </div>

                        <div className="min-w-0">
                          <h4
                            className="text-[14.5px] font-semibold text-[#1f1a16] group-hover:text-[#b4471f] transition-colors truncate"
                            style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                          >
                            {item.title}
                          </h4>
                          <p className="text-[12px] text-[#6f655b] truncate mt-0.5">
                            {item.author}
                            {item.firstPublishYear ? ` · ${item.firstPublishYear}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col items-end shrink-0">
                        <span className="text-[#d08a1a] text-[11px] leading-none">★</span>
                        <span
                          className="text-[12.5px] font-semibold text-[#1f1a16] mt-0.5"
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {ratingText}
                        </span>
                      </div>
                    </div>
                  );
                })}
          </div>
        </div>

        {/* Right Card: Authors to follow */}
        <div className="bg-white border border-[#e7e1d8] rounded-2xl p-6 shadow-2xs flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-5">
            <h3
              className="text-[18px] md:text-[20px] font-semibold text-[#1f1a16]"
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
            >
              Authors to follow
            </h3>
            <button
              onClick={() => navigate('/search?q=Kazuo+Ishiguro')}
              className="text-[12.5px] font-semibold text-[#b4471f] hover:underline shrink-0 cursor-pointer"
            >
              See all
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 flex-1">
            {AUTHORS_TO_FOLLOW.map((authorItem) => {
              const isFollowing = followedAuthors.includes(authorItem.id);
              return (
                <div
                  key={authorItem.id}
                  onClick={() => navigate(`/search?q=${encodeURIComponent(authorItem.name)}`)}
                  className="bg-[#faf8f5] border border-[#e7e1d8] rounded-xl p-4 flex flex-col items-center justify-center text-center gap-2 hover:border-[#b4471f]/40 transition-all cursor-pointer"
                >
                  {/* Circle Avatar */}
                  <div
                    className="w-12 h-12 rounded-full flex items-center justify-center text-white font-semibold text-[15px] shadow-xs mb-1"
                    style={{
                      backgroundColor: authorItem.color,
                      fontFamily: "'Fraunces', Georgia, serif",
                    }}
                  >
                    {authorItem.initials}
                  </div>

                  <h4
                    className="text-[13.5px] font-semibold text-[#1f1a16] leading-snug line-clamp-1"
                    style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                  >
                    {authorItem.name}
                  </h4>

                  <p className="text-[11.5px] text-[#6f655b]">{authorItem.booksCount}</p>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFollowAuthor(authorItem.id);
                    }}
                    className={`mt-1.5 px-4 py-1 rounded-md text-[12px] font-medium border transition-colors cursor-pointer ${
                      isFollowing
                        ? 'bg-[#1f1a16] text-white border-[#1f1a16]'
                        : 'bg-white text-[#1f1a16] border-[#e7e1d8] hover:border-[#1f1a16]/40'
                    }`}
                  >
                    {isFollowing ? 'Following' : 'Follow'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
