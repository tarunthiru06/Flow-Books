import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { resolveImageUrl } from '../components/BookCover';
import GoogleUserMenu from '../components/GoogleUserMenu';
import { useAuth } from '../context/AuthContext';
import { useLibrary, getLocalDateKey } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { searchBooks } from '../services/api';

// ---------------------------------------------------------------------------
// Deterministic cover palette & 8 geometric motifs (strictly within the spec)
// ---------------------------------------------------------------------------
const DETERMINISTIC_PALETTES = [
  { bg: '#2d382c', motif: '#8b9977', text: '#f4f1ea', sub: '#c9d1be' }, // deep olive
  { bg: '#e4549b', motif: '#5bc0de', text: '#1f1a16', sub: '#2c1a24' }, // magenta rose
  { bg: '#4a90c2', motif: '#dfb13b', text: '#f7f4ee', sub: '#e2ecf5' }, // cerulean blue
  { bg: '#121b28', motif: '#b4471f', text: '#e5a93c', sub: '#d89b38' }, // midnight navy
  { bg: '#d58936', motif: '#e6b16a', text: '#1f1a16', sub: '#2b1e10' }, // warm ochre
  { bg: '#1e2b3c', motif: '#3a5473', text: '#e5c068', sub: '#b0bfd1' }, // dark slate
  { bg: '#133b47', motif: '#2b7a8c', text: '#f1ebe4', sub: '#8ecae6' }, // deep petrol
  { bg: '#132340', motif: '#723d64', text: '#e5a93c', sub: '#b86b9e' }, // twilight navy
  { bg: '#7c1f24', motif: '#c27d32', text: '#f2d398', sub: '#e8c587' }, // deep crimson
  { bg: '#231d38', motif: '#665499', text: '#f1ebe4', sub: '#c8bfe7' }, // dark plum
  { bg: '#c83b2b', motif: '#e5a93c', text: '#f7f3eb', sub: '#f3d8a0' }, // terracotta red
];

const MOTIF_TYPES = [
  'inner-frame',
  'dot-grid',
  'bottom-arc',
  'concentric-rings',
  'rising-sun',
  'vertical-bars',
  'diagonal-split',
  'horizontal-band',
];

function hashString(str) {
  let h = 2166136261;
  const s = String(str || 'book');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

// ---------------------------------------------------------------------------
// Curated default library items matching the reference design
// ---------------------------------------------------------------------------
const DEFAULT_WANT_TO_READ = [
  {
    olid: 'lib-dorian-gray',
    title: 'The Picture of Dorian Gray',
    author: 'Oscar Wilde',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439570-L.jpg',
    genre: 'Fiction',
    pages: 254,
    addedLabel: 'Added 2 days ago',
    addedOrder: 1,
    paletteIdx: 0,
    motif: 'inner-frame',
    centeredFrame: true,
  },
  {
    olid: 'lib-manga-stats',
    title: 'The Manga Guide to Statistics',
    author: 'Shin Takahashi',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9781593271893-L.jpg',
    genre: 'Non-fiction',
    pages: 232,
    addedLabel: 'Added 2 days ago',
    addedOrder: 2,
    paletteIdx: 1,
    motif: 'dot-grid',
  },
  {
    olid: 'lib-tintin-amerique',
    title: 'Tintin en Amérique',
    author: 'Hergé',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9782203001022-L.jpg',
    genre: 'Comics',
    pages: 62,
    addedLabel: 'Added 3 days ago',
    addedOrder: 3,
    paletteIdx: 2,
    motif: 'bottom-arc',
  },
  {
    olid: 'lib-adventures-tintin',
    title: 'The Adventures of Tintin',
    author: 'Hergé',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780316358330-L.jpg',
    genre: 'Comics',
    pages: 128,
    addedLabel: 'Added 5 days ago',
    addedOrder: 4,
    paletteIdx: 3,
    motif: 'concentric-rings',
  },
  {
    olid: 'lib-dune',
    title: 'Dune',
    author: 'Frank Herbert',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780441172719-L.jpg',
    genre: 'Sci-fi',
    pages: 688,
    addedLabel: 'Added 1 week ago',
    addedOrder: 5,
    paletteIdx: 4,
    motif: 'rising-sun',
  },
  {
    olid: 'lib-educated',
    title: 'Educated',
    author: 'Tara Westover',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780399590504-L.jpg',
    genre: 'Memoir',
    pages: 352,
    addedLabel: 'Added 1 week ago',
    addedOrder: 6,
    paletteIdx: 5,
    motif: 'vertical-bars',
  },
  {
    olid: 'lib-project-hail-mary',
    title: 'Project Hail Mary',
    author: 'Andy Weir',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593135204-L.jpg',
    genre: 'Sci-fi',
    pages: 496,
    addedLabel: 'Added 2 weeks ago',
    addedOrder: 7,
    paletteIdx: 6,
    motif: 'concentric-rings',
  },
  {
    olid: 'lib-circe',
    title: 'Circe',
    author: 'Madeline Miller',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780316556347-L.jpg',
    genre: 'Fantasy',
    pages: 400,
    addedLabel: 'Added 2 weeks ago',
    addedOrder: 8,
    paletteIdx: 7,
    motif: 'bottom-arc',
  },
  {
    olid: 'lib-pachinko',
    title: 'Pachinko',
    author: 'Min Jin Lee',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9781455563920-L.jpg',
    genre: 'Fiction',
    pages: 496,
    addedLabel: 'Added 3 weeks ago',
    addedOrder: 9,
    paletteIdx: 8,
    motif: 'diagonal-split',
  },
  {
    olid: 'lib-babel',
    title: 'Babel',
    author: 'R. F. Kuang',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780063021426-L.jpg',
    genre: 'Fantasy',
    pages: 560,
    addedLabel: 'Added 1 month ago',
    addedOrder: 10,
    paletteIdx: 9,
    motif: 'vertical-bars',
  },
  {
    olid: 'lib-never-let-me-go',
    title: 'Never Let Me Go',
    author: 'Kazuo Ishiguro',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9781400078776-L.jpg',
    genre: 'Fiction',
    pages: 288,
    addedLabel: 'Added 1 month ago',
    addedOrder: 11,
    paletteIdx: 0,
    motif: 'horizontal-band',
  },
  {
    olid: 'lib-left-hand-darkness',
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780441478125-L.jpg',
    genre: 'Sci-fi',
    pages: 304,
    addedLabel: 'Added 1 month ago',
    addedOrder: 12,
    paletteIdx: 2,
    motif: 'rising-sun',
  },
  {
    olid: 'lib-exhalation',
    title: 'Exhalation',
    author: 'Ted Chiang',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9781101947883-L.jpg',
    genre: 'Sci-fi',
    pages: 368,
    addedLabel: 'Added 2 months ago',
    addedOrder: 13,
    paletteIdx: 6,
    motif: 'inner-frame',
  },
  {
    olid: 'lib-meditations',
    title: 'Meditations',
    author: 'Marcus Aurelius',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780812968255-L.jpg',
    genre: 'Philosophy',
    pages: 256,
    addedLabel: 'Added 2 months ago',
    addedOrder: 14,
    paletteIdx: 4,
    motif: 'dot-grid',
  },
];

const DEFAULT_CURRENTLY_READING = [
  {
    olid: 'lib-klara-and-the-sun',
    title: 'Klara and the Sun',
    author: 'Kazuo Ishiguro',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593318171-L.jpg',
    genre: 'Sci-fi',
    pages: 303,
    currentPage: 208,
    progress: 68,
    chapterLabel: 'Chapter 14 · about 1 h 40 m left',
    addedLabel: 'Started 5 days ago',
    addedOrder: 1,
    paletteIdx: 10,
    motif: 'rising-sun',
  },
  {
    olid: 'lib-tomorrow-x3',
    title: 'Tomorrow, and Tomorrow, and Tomorrow',
    author: 'Gabrielle Zevin',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780593321201-L.jpg',
    genre: 'Fiction',
    pages: 416,
    currentPage: 175,
    progress: 42,
    chapterLabel: 'Chapter 6 · about 4 h 10 m left',
    addedLabel: 'Started 2 weeks ago',
    addedOrder: 2,
    paletteIdx: 4,
    motif: 'bottom-arc',
  },
  {
    olid: 'lib-brief-history-time',
    title: 'A Brief History of Time',
    author: 'Stephen Hawking',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780553380163-L.jpg',
    genre: 'Science',
    pages: 212,
    currentPage: 53,
    progress: 25,
    chapterLabel: 'Chapter 3 · about 2 h 50 m left',
    addedLabel: 'Started 3 weeks ago',
    addedOrder: 3,
    paletteIdx: 3,
    motif: 'concentric-rings',
  },
];

const DEFAULT_COMPLETED = [
  {
    olid: 'lib-remains-of-the-day',
    title: 'The Remains of the Day',
    author: 'Kazuo Ishiguro',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780679731726-L.jpg',
    genre: 'Fiction',
    pages: 258,
    progress: 100,
    addedLabel: 'Finished 1 week ago',
    addedOrder: 1,
    paletteIdx: 0,
    motif: 'inner-frame',
  },
  {
    olid: 'lib-sapiens',
    title: 'Sapiens',
    author: 'Yuval Noah Harari',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780062316097-L.jpg',
    genre: 'History',
    pages: 443,
    progress: 100,
    addedLabel: 'Finished 2 weeks ago',
    addedOrder: 2,
    paletteIdx: 4,
    motif: 'rising-sun',
  },
  {
    olid: 'lib-1984',
    title: 'Nineteen Eighty-Four',
    author: 'George Orwell',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780451524935-L.jpg',
    genre: 'Sci-fi',
    pages: 328,
    progress: 100,
    addedLabel: 'Finished 3 weeks ago',
    addedOrder: 3,
    paletteIdx: 8,
    motif: 'diagonal-split',
  },
  {
    olid: 'lib-pride-and-prejudice',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780141439518-L.jpg',
    genre: 'Fiction',
    pages: 279,
    progress: 100,
    addedLabel: 'Finished 1 month ago',
    addedOrder: 4,
    paletteIdx: 9,
    motif: 'inner-frame',
  },
  {
    olid: 'lib-brave-new-world',
    title: 'Brave New World',
    author: 'Aldous Huxley',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780060850524-L.jpg',
    genre: 'Sci-fi',
    pages: 268,
    progress: 100,
    addedLabel: 'Finished 2 months ago',
    addedOrder: 5,
    paletteIdx: 6,
    motif: 'concentric-rings',
  },
  {
    olid: 'lib-great-gatsby',
    title: 'The Great Gatsby',
    author: 'F. Scott Fitzgerald',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780743273565-L.jpg',
    genre: 'Fiction',
    pages: 180,
    progress: 100,
    addedLabel: 'Finished 2 months ago',
    addedOrder: 6,
    paletteIdx: 5,
    motif: 'vertical-bars',
  },
  {
    olid: 'lib-the-road',
    title: 'The Road',
    author: 'Cormac McCarthy',
    coverUrl: 'https://covers.openlibrary.org/b/isbn/9780307387899-L.jpg',
    genre: 'Fiction',
    pages: 287,
    progress: 100,
    addedLabel: 'Finished 3 months ago',
    addedOrder: 7,
    paletteIdx: 3,
    motif: 'horizontal-band',
  },
];

const KNOWN_COVER_BY_TITLE = new Map(
  [...DEFAULT_WANT_TO_READ, ...DEFAULT_CURRENTLY_READING, ...DEFAULT_COMPLETED].map((b) => [
    b.title.toLowerCase(),
    b,
  ])
);

const WEEK_BARS = [
  { day: 'M', heightPct: 45, isToday: false },
  { day: 'T', heightPct: 68, isToday: false },
  { day: 'W', heightPct: 38, isToday: false },
  { day: 'T', heightPct: 92, isToday: true },
  { day: 'F', heightPct: 62, isToday: false },
  { day: 'S', heightPct: 26, isToday: false },
  { day: 'S', heightPct: 50, isToday: false },
];

// ---------------------------------------------------------------------------
// Geometric Motif SVG / DOM Renderer (strictly above the author line)
// ---------------------------------------------------------------------------
function CoverMotif({ motif, color }) {
  switch (motif) {
    case 'inner-frame':
      return (
        <div className="absolute inset-2.5 pointer-events-none z-10">
          <div className="w-full h-full border" style={{ borderColor: color, opacity: 0.7 }} />
          <div
            className="absolute inset-1 border"
            style={{ borderColor: color, opacity: 0.45 }}
          />
        </div>
      );

    case 'dot-grid':
      return (
        <div className="absolute inset-x-0 top-[36%] bottom-[24%] flex items-center justify-center pointer-events-none z-10">
          <div className="grid grid-cols-4 gap-2.5">
            {Array.from({ length: 12 }).map((_, i) => (
              <span
                key={i}
                className="w-2.5 h-2.5 rounded-full block"
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </div>
      );

    case 'bottom-arc':
      return (
        <svg
          viewBox="0 0 100 150"
          className="absolute inset-0 w-full h-full pointer-events-none z-0"
          preserveAspectRatio="none"
        >
          <circle cx="96" cy="142" r="54" fill={color} />
        </svg>
      );

    case 'concentric-rings':
      return (
        <svg
          viewBox="0 0 100 150"
          className="absolute inset-0 w-full h-full pointer-events-none z-0"
          preserveAspectRatio="none"
        >
          <circle cx="95" cy="142" r="56" fill="none" stroke={color} strokeWidth="3.5" />
          <circle cx="95" cy="142" r="41" fill="none" stroke={color} strokeWidth="3.5" />
          <circle cx="95" cy="142" r="26" fill="none" stroke={color} strokeWidth="3.5" />
        </svg>
      );

    case 'rising-sun':
      return (
        <svg
          viewBox="0 0 100 150"
          className="absolute inset-0 w-full h-full pointer-events-none z-0"
          preserveAspectRatio="none"
        >
          <circle
            cx="50"
            cy="152"
            r="46"
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            opacity="0.65"
          />
          <circle cx="50" cy="152" r="34" fill={color} />
        </svg>
      );

    case 'vertical-bars': {
      const barHeights = [46, 72, 34, 88, 60];
      return (
        <div className="absolute inset-x-4 top-[40%] bottom-[22%] flex items-end justify-between gap-2 pointer-events-none z-10">
          {barHeights.map((h, i) => (
            <div
              key={i}
              className="flex-1"
              style={{ height: `${h}%`, backgroundColor: color, opacity: 0.85 }}
            />
          ))}
        </div>
      );
    }

    case 'diagonal-split':
      return (
        <svg
          viewBox="0 0 100 150"
          className="absolute inset-0 w-full h-full pointer-events-none z-0"
          preserveAspectRatio="none"
        >
          <polygon points="18,150 100,78 100,150" fill={color} />
        </svg>
      );

    case 'horizontal-band':
    default:
      return (
        <div className="absolute inset-x-0 top-[46%] flex flex-col gap-2 pointer-events-none z-10">
          <div className="h-4 w-full" style={{ backgroundColor: color, opacity: 0.75 }} />
          <div className="h-1.5 w-full" style={{ backgroundColor: color, opacity: 0.45 }} />
        </div>
      );
  }
}

/**
 * Book Cover Component:
 * Prefers the book's real cover image (<img> with object-fit: cover; width:100%; height:100%; loading="lazy"; alt="Cover of {title}").
 * Falls back to the generated deterministic colored placeholder ONLY when:
 *   (a) the book has no cover URL, OR
 *   (b) the <img> fails to load (onerror or 1x1 blank pixel).
 * When a real image is shown, NO title/author text or geometric motif is drawn.
 */
function LibraryBookCover({ book, size = 'normal', dynamicCovers = {} }) {
  const titleKey = (book.title || '').trim().toLowerCase();
  const known = KNOWN_COVER_BY_TITLE.get(titleKey);
  const olidCover =
    book.olid && /^OL\d+M$/i.test(book.olid)
      ? `https://covers.openlibrary.org/b/olid/${book.olid}-L.jpg`
      : null;

  const rawCover =
    book.coverUrl ||
    book.cover ||
    dynamicCovers[titleKey] ||
    known?.coverUrl ||
    olidCover ||
    null;

  const resolved = resolveImageUrl(rawCover);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolved]);

  if (resolved && !imgFailed) {
    return (
      <img
        src={resolved}
        alt={`Cover of ${book.title}`}
        loading="lazy"
        referrerPolicy="no-referrer"
        style={{ objectFit: 'cover', width: '100%', height: '100%' }}
        className="w-full h-full object-cover block select-none"
        onLoad={(e) => {
          if (e.currentTarget.naturalWidth < 10) {
            setImgFailed(true);
          }
        }}
        onError={() => setImgFailed(true)}
      />
    );
  }

  // Fallback placeholder (only when no cover URL or <img> errored)
  const seed = hashString(book.olid || book.title);
  const palIdx =
    typeof book.paletteIdx === 'number'
      ? book.paletteIdx % DETERMINISTIC_PALETTES.length
      : seed % DETERMINISTIC_PALETTES.length;
  const motif =
    book.motif || MOTIF_TYPES[(seed >> 3) % MOTIF_TYPES.length];
  const pal = DETERMINISTIC_PALETTES[palIdx];
  const isSmall = size === 'small';

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none flex flex-col justify-between"
      style={{ backgroundColor: pal.bg }}
    >
      {/* Left spine subtle crease */}
      <div
        className="absolute left-0 top-0 bottom-0 w-2 z-20 pointer-events-none"
        style={{
          background:
            'linear-gradient(to right, rgba(255,255,255,0.18) 0%, rgba(0,0,0,0.18) 55%, transparent 100%)',
        }}
      />

      {/* Geometric motif */}
      <CoverMotif motif={motif} color={pal.motif} />

      {/* Title & Author (kept strictly clear of overlapping the motif) */}
      <div
        className={`relative z-20 flex flex-col justify-between h-full ${
          isSmall ? 'p-2' : 'p-4 pb-3.5'
        }`}
      >
        <div className={isSmall ? '' : 'pt-4'}>
          <p
            className={`font-semibold leading-[1.16] tracking-tight line-clamp-3 ${
              isSmall ? 'text-[7.5px] text-center mt-2' : 'text-[16px] sm:text-[17px]'
            }`}
            style={{
              fontFamily: "'Fraunces', Georgia, serif",
              color: pal.text,
            }}
          >
            {book.title}
          </p>
        </div>

        {!isSmall && book.author && (
          <p
            className="uppercase tracking-[0.16em] text-[9.5px] font-medium truncate pt-2"
            style={{
              fontFamily: "'JetBrains Mono', monospace",
              color: pal.sub,
            }}
          >
            {book.author}
          </p>
        )}
      </div>
    </div>
  );
}

export default function Library() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    savedBooks,
    readingBooks,
    completedBooks,
    readingActivity,
    chapterProgress,
    saveBook,
    removeBook,
    updateProgress,
    moveBookToShelf,
  } = useLibrary();

  const [activeShelf, setActiveShelf] = useState('want'); // 'reading' | 'completed' | 'want'
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('date'); // 'date' | 'title' | 'author' | 'pages'
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'
  const [openMenuId, setOpenMenuId] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newBookForm, setNewBookForm] = useState({
    title: '',
    author: '',
    genre: 'Fiction',
    pages: '320',
    shelf: 'want',
  });

  // Track local overrides (e.g. marking a default book finished or deleting/adding)
  const [extraWant, setExtraWant] = useState([]);
  const [extraReading, setExtraReading] = useState([]);
  const [extraCompleted, setExtraCompleted] = useState([]);
  const [removedIds, setRemovedIds] = useState([]);
  const [dynamicCovers, setDynamicCovers] = useState({});

  const searchInputRef = useRef(null);
  const fileInputRef = useRef(null);

  // ⌘K / Ctrl+K shortcut to focus "Search your library…"
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setOpenMenuId(null);
        setShowAddModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Merge user's real LibraryContext books with the default shelves (deduplicating by title and preserving real coverUrl)
  const mergeShelf = (contextList, extraList, defaultList, defaultStatus) => {
    const byKey = new Map();
    const all = [...extraList, ...(contextList || []), ...defaultList];
    all.forEach((b, idx) => {
      const titleKey = (b.title || b.olid || '').trim().toLowerCase();
      if (!titleKey || removedIds.includes(titleKey)) return;
      const known = KNOWN_COVER_BY_TITLE.get(titleKey);
      const olidCover =
        b.olid && /^OL\d+M$/i.test(b.olid)
          ? `https://covers.openlibrary.org/b/olid/${b.olid}-L.jpg`
          : null;

      if (byKey.has(titleKey)) {
        const existing = byKey.get(titleKey);
        if (!existing.coverUrl && (b.coverUrl || b.cover || known?.coverUrl || olidCover)) {
          existing.coverUrl = b.coverUrl || b.cover || known?.coverUrl || olidCover;
        }
        if ((!existing.author || existing.author === 'Unknown Author') && b.author) {
          existing.author = b.author;
        }
        return;
      }

      byKey.set(titleKey, {
        ...(known || {}),
        ...b,
        olid: b.olid || known?.olid || `book-${idx}`,
        author:
          b.author && b.author !== 'Unknown Author'
            ? b.author
            : known?.author || 'Unknown Author',
        coverUrl:
          b.coverUrl || b.cover || known?.coverUrl || olidCover || null,
        genre: b.genre || known?.genre || (b.isManga ? 'Comics' : 'Fiction'),
        pages: Number(b.pages) || known?.pages || 280,
        addedLabel: b.addedLabel || known?.addedLabel || 'Added recently',
        addedOrder: b.addedOrder ?? idx,
        shelfStatus: defaultStatus,
      });
    });
    return [...byKey.values()];
  };

  // Reset local transient overrides whenever active Gmail user changes
  useEffect(() => {
    setExtraWant([]);
    setExtraReading([]);
    setExtraCompleted([]);
    setRemovedIds([]);
  }, [user?.id]);

  const wantToReadList = useMemo(
    () =>
      mergeShelf(
        savedBooks,
        extraWant,
        user ? [] : DEFAULT_WANT_TO_READ,
        'want'
      ),
    [savedBooks, extraWant, removedIds, user]
  );

  const currentlyReadingList = useMemo(
    () =>
      mergeShelf(
        readingBooks,
        extraReading,
        user ? [] : DEFAULT_CURRENTLY_READING,
        'reading'
      )
        .filter((b) =>
          user
            ? (Number(b?.pagesRead) || Number(b?.currentPage) || 0) >= 1
            : (Number(b?.pagesRead) || Number(b?.currentPage) || 0) > 5
        )
        .slice(0, user ? 12 : 3),
    [readingBooks, extraReading, removedIds, user]
  );

  const completedList = useMemo(
    () =>
      mergeShelf(
        completedBooks,
        extraCompleted,
        user ? [] : DEFAULT_COMPLETED,
        'completed'
      ),
    [completedBooks, extraCompleted, removedIds, user]
  );

  // Automatically look up real covers for any user-saved books in localStorage that lacked a coverUrl
  useEffect(() => {
    const allBooks = [...currentlyReadingList, ...wantToReadList, ...completedList];
    const missing = allBooks.filter((b) => {
      const key = (b.title || '').trim().toLowerCase();
      return (
        key &&
        !b.coverUrl &&
        !b.cover &&
        !KNOWN_COVER_BY_TITLE.get(key)?.coverUrl &&
        !(b.olid && /^OL\d+M$/i.test(b.olid)) &&
        dynamicCovers[key] === undefined
      );
    });
    if (!missing.length) return;

    let cancelled = false;
    (async () => {
      const updates = {};
      for (const b of missing.slice(0, 6)) {
        const key = b.title.trim().toLowerCase();
        try {
          const results = await searchBooks(b.title);
          const match = (results || []).find((r) => r.coverUrl);
          updates[key] = match?.coverUrl || null;
        } catch {
          updates[key] = null;
        }
      }
      if (!cancelled && Object.keys(updates).length) {
        setDynamicCovers((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentlyReadingList, wantToReadList, completedList, dynamicCovers]);

  // Automatically updates whenever the calendar year changes (2026 -> 2027 -> ...)
  const currentYear = new Date().getFullYear();
  const previousYear = currentYear - 1;

  // "Books saved" strictly counts the user's Want to Read wishlist (not Currently Reading + Completed)
  const totalBooksSaved = wantToReadList.length;

  const { finishedCount, finishedPrevYearCount, yearComparisonLabel } = useMemo(() => {
    let thisYr = 0;
    let prevYr = 0;
    completedList.forEach((b) => {
      const ts = b.finishedAt || b.lastReadAt;
      const yr = ts ? new Date(ts).getFullYear() : currentYear;
      if (yr === currentYear) thisYr += 1;
      else if (yr === previousYear) prevYr += 1;
    });
    const diff = thisYr - prevYr;
    let label = `${prevYr} in ${previousYear}`;
    if (diff > 0) label = `+${diff} vs ${previousYear}`;
    else if (diff < 0) label = `${diff} vs ${previousYear}`;
    else if (thisYr > 0 && prevYr === thisYr) label = `Same as ${previousYear}`;
    return {
      finishedCount: thisYr,
      finishedPrevYearCount: prevYr,
      yearComparisonLabel: label,
    };
  }, [completedList, currentYear, previousYear]);

  const readingGoalTarget = 12;
  const readingGoalFilled = Math.min(readingGoalTarget, finishedCount);
  const readingGoalPct = Math.min(
    100,
    Math.round((finishedCount / readingGoalTarget) * 100)
  );

  // Build real daily reading activity (merging explicit daily logs + backfilled timestamps from read books/chapters)
  const { streakDays, liveWeekBars } = useMemo(() => {
    const byDate = { ...(readingActivity || {}) };
    const backfill = {};

    readingBooks.forEach((b) => {
      if (b?.lastReadAt) {
        const k = getLocalDateKey(b.lastReadAt);
        const p = Number(b.pagesRead) || Number(b.currentPage) || 0;
        if (k && p > 0) backfill[k] = (backfill[k] || 0) + p;
      }
    });
    completedBooks.forEach((b) => {
      const ts = b?.finishedAt || b?.lastReadAt;
      if (ts) {
        const k = getLocalDateKey(ts);
        const p = Number(b.totalPages) || Number(b.pages) || 250;
        if (k && p > 0) backfill[k] = (backfill[k] || 0) + p;
      }
    });
    Object.values(chapterProgress || {}).forEach((ch) => {
      if (ch?.updatedAt) {
        const k = getLocalDateKey(ch.updatedAt);
        const p = Number(ch.currentPage) || 0;
        if (k && p > 0) backfill[k] = (backfill[k] || 0) + p;
      }
    });

    for (const [k, pages] of Object.entries(backfill)) {
      if (!byDate[k] || Number(byDate[k]) < pages) {
        byDate[k] = pages;
      }
    }

    // Calculate consecutive daily reading streak ending today (or yesterday if not read yet today)
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = getLocalDateKey(todayStart.getTime());

    let streak = 0;
    const cursor = new Date(todayStart);
    if (!(Number(byDate[todayKey]) > 0)) {
      // Check if streak is still alive from yesterday
      cursor.setDate(cursor.getDate() - 1);
    }
    while (true) {
      const k = getLocalDateKey(cursor.getTime());
      if (Number(byDate[k]) > 0) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }

    // Build Mon..Sun bars for the current local calendar week
    const dayOfWeek = todayStart.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(todayStart);
    monday.setDate(todayStart.getDate() + diffToMonday);

    const shortLetters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    const fullNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const rawDays = shortLetters.map((letter, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      const dateKey = getLocalDateKey(d.getTime());
      const pages = Number(byDate[dateKey]) || 0;
      return {
        day: letter,
        fullName: fullNames[idx],
        dateKey,
        pages,
        isToday: dateKey === todayKey,
      };
    });

    const maxPagesInWeek = Math.max(25, ...rawDays.map((d) => d.pages));
    const bars = rawDays.map((d) => ({
      ...d,
      heightPct:
        d.pages > 0 ? Math.max(22, Math.round((d.pages / maxPagesInWeek) * 100)) : 8,
    }));

    return { streakDays: streak, liveWeekBars: bars };
  }, [readingActivity, readingBooks, completedBooks, chapterProgress]);

  const totalPagesReadReal = useMemo(() => {
    let sum = 0;
    readingBooks.forEach((b) => {
      sum += Number(b.pagesRead) || Number(b.currentPage) || 0;
    });
    completedBooks.forEach((b) => {
      sum += Number(b.totalPages) || Number(b.pages) || 250;
    });
    Object.values(chapterProgress || {}).forEach((ch) => {
      sum += Number(ch?.currentPage) || 0;
    });
    return sum;
  }, [readingBooks, completedBooks, chapterProgress]);

  // Featured currently reading book (strictly real when signed into Gmail)
  const featuredReading = user
    ? currentlyReadingList[0] || null
    : currentlyReadingList[0] || DEFAULT_CURRENTLY_READING[0];
  const featuredPct = featuredReading?.progress || 0;
  const featuredTotalPages = featuredReading?.totalPages || featuredReading?.pages || 300;
  const featuredCurrentPage =
    featuredReading?.currentPage ||
    Math.round((featuredPct / 100) * featuredTotalPages);

  // Up next from Want to read (top 3)
  const upNextList = useMemo(() => wantToReadList.slice(0, 3), [wantToReadList]);

  // Active shelf books filtered by search & sorted
  const displayedBooks = useMemo(() => {
    const raw =
      activeShelf === 'reading'
        ? currentlyReadingList
        : activeShelf === 'completed'
        ? completedList
        : wantToReadList;

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? raw.filter(
          (b) =>
            b.title?.toLowerCase().includes(q) ||
            b.author?.toLowerCase().includes(q) ||
            b.genre?.toLowerCase().includes(q)
        )
      : raw;

    const sorted = [...filtered];
    if (sortBy === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === 'author') {
      sorted.sort((a, b) => a.author.localeCompare(b.author));
    } else if (sortBy === 'pages') {
      sorted.sort((a, b) => (b.pages || 0) - (a.pages || 0));
    } else {
      sorted.sort((a, b) => (a.addedOrder ?? 0) - (b.addedOrder ?? 0));
    }
    return sorted;
  }, [
    activeShelf,
    currentlyReadingList,
    completedList,
    wantToReadList,
    searchQuery,
    sortBy,
  ]);

  const handleFileUpload = (event) => {
    const file = event.target.files?.[0];
    if (file && file.type === 'application/pdf') {
      const reader = new FileReader();
      reader.onload = (e) => {
        window.localPdfData = e.target.result;
        navigate(
          `/read/local?type=local-pdf&title=${encodeURIComponent(
            file.name.replace(/\.pdf$/i, '')
          )}`
        );
      };
      reader.readAsArrayBuffer(file);
    }
  };

  const handleMarkFeaturedFinished = () => {
    if (!featuredReading) return;
    const key = (featuredReading.olid || featuredReading.title).toLowerCase();
    updateProgress(featuredReading, 100, 100);
    setExtraCompleted((prev) => [
      {
        ...featuredReading,
        progress: 100,
        addedLabel: 'Finished today',
        addedOrder: -1,
      },
      ...prev.filter((b) => (b.olid || b.title).toLowerCase() !== key),
    ]);
    setExtraReading((prev) =>
      prev.filter((b) => (b.olid || b.title).toLowerCase() !== key)
    );
  };

  const handleMoveBook = (book, targetShelf) => {
    const key = (book.olid || book.title).toLowerCase();
    setOpenMenuId(null);

    if (moveBookToShelf) {
      moveBookToShelf(book, targetShelf);
    }

    setExtraWant((prev) => prev.filter((b) => (b.olid || b.title).toLowerCase() !== key));
    setExtraReading((prev) => prev.filter((b) => (b.olid || b.title).toLowerCase() !== key));
    setExtraCompleted((prev) => prev.filter((b) => (b.olid || b.title).toLowerCase() !== key));

    if (targetShelf === 'remove') {
      if (!user) setRemovedIds((prev) => [...prev, key]);
      return;
    }
  };

  const handleAddBookSubmit = (e) => {
    e.preventDefault();
    if (!newBookForm.title.trim()) return;
    const created = {
      olid: `custom-${Date.now()}`,
      title: newBookForm.title.trim(),
      author: newBookForm.author.trim() || 'Unknown Author',
      genre: newBookForm.genre || 'Fiction',
      pages: Number(newBookForm.pages) || 280,
      addedLabel: 'Added just now',
      addedOrder: -1,
      progress: newBookForm.shelf === 'completed' ? 100 : newBookForm.shelf === 'reading' ? 10 : 0,
    };

    if (newBookForm.shelf === 'reading') {
      updateProgress(created, 10, 100);
      setExtraReading((prev) => [created, ...prev]);
      setActiveShelf('reading');
    } else if (newBookForm.shelf === 'completed') {
      updateProgress(created, 100, 100);
      setExtraCompleted((prev) => [created, ...prev]);
      setActiveShelf('completed');
    } else {
      saveBook(created);
      setExtraWant((prev) => [created, ...prev]);
      setActiveShelf('want');
    }

    setNewBookForm({
      title: '',
      author: '',
      genre: 'Fiction',
      pages: '320',
      shelf: 'want',
    });
    setShowAddModal(false);
  };

  // Ring progress calculation (radius 20 -> circumference ~125.66)
  const ringRadius = 19;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (featuredPct / 100) * ringCircumference;

  const cssVars = {
    '--lib-bg': '#faf8f5',
    '--lib-card': '#ffffff',
    '--lib-sunken': '#f2eee8',
    '--lib-border': '#e7e1d8',
    '--lib-text': '#1f1a16',
    '--lib-muted': '#6f655b',
    '--lib-faint': '#9a9087',
    '--lib-accent': '#b4471f',
    '--lib-accent-soft': '#f6e6dd',
    '--lib-star': '#d08a1a',
    '--lib-good': '#5f7d4f',
  };

  return (
    <div
      style={{
        ...cssVars,
        backgroundColor: 'var(--lib-bg)',
        color: 'var(--lib-text)',
        fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      }}
      className="min-h-screen w-full transition-colors duration-200"
      onClick={() => openMenuId && setOpenMenuId(null)}
    >
      {/* Scoped Responsive & Accessibility Rules */}
      <style>{`
        @media (max-width: 860px) {
          aside.fixed.left-0.top-0.bottom-0 {
            display: none !important;
          }
          div.flex.flex-col.min-h-screen.relative {
            width: 100% !important;
            margin-left: 0 !important;
          }
          header.lib-sticky-topbar {
            left: 0 !important;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .lib-motion, .lib-motion * {
            transition-duration: 0.01ms !important;
            animation-duration: 0.01ms !important;
          }
        }
        .lib-focus:focus-visible {
          outline: 2px solid var(--lib-accent);
          outline-offset: 2px;
        }
        .lib-tabular {
          font-variant-numeric: tabular-nums;
        }
      `}</style>

      {/* STICKY TOP BAR (Replaces generic header while on My Library) */}
      <header
        style={{
          backgroundColor: 'var(--lib-bg)',
          borderColor: 'var(--lib-border)',
        }}
        className="lib-sticky-topbar fixed top-0 left-0 md:left-[260px] right-0 h-16 z-40 border-b px-4 sm:px-6 md:px-10 flex items-center justify-between gap-4"
      >
        {/* Search Input with ⌘K hint */}
        <div className="relative flex-1 max-w-md">
          <span
            style={{ color: 'var(--lib-faint)' }}
            className="material-symbols-outlined text-[18px] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
          >
            search
          </span>
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search your library…"
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
              color: 'var(--lib-text)',
            }}
            className="lib-focus w-full rounded-lg border pl-10 pr-14 py-1.5 text-[13.5px] placeholder:text-[var(--lib-faint)] outline-none"
          />
          <kbd
            style={{
              backgroundColor: 'var(--lib-sunken)',
              borderColor: 'var(--lib-border)',
              color: 'var(--lib-muted)',
              fontFamily: "'JetBrains Mono', monospace",
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10.5px] rounded border pointer-events-none"
          >
            ⌘K
          </kbd>
        </div>

        {/* Right Actions: Notifications Bell + Google Account Menu */}
        <div className="flex items-center gap-2.5">
          {/* Notifications Bell with Unread Dot */}
          <button
            type="button"
            aria-label="Notifications"
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
              color: 'var(--lib-muted)',
            }}
            className="lib-focus relative w-9 h-9 rounded-lg border flex items-center justify-center hover:text-[var(--lib-text)] cursor-pointer"
          >
            <span className="material-symbols-outlined text-[19px]">notifications</span>
            <span
              style={{ backgroundColor: 'var(--lib-accent)' }}
              className="absolute top-2 right-2 w-2 h-2 rounded-full"
            />
          </button>
          <GoogleUserMenu variant="header" />
        </div>
      </header>

      {/* MAIN PAGE CONTENT */}
      <div className="lib-motion max-w-[1280px] mx-auto px-4 sm:px-6 md:px-10 py-7 flex flex-col gap-7 pb-16">
        {/* 1. PAGE HEADER */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
              className="text-[30px] sm:text-[34px] font-semibold tracking-tight leading-tight"
            >
              My Library
            </h1>
            <p
              style={{ color: 'var(--lib-muted)' }}
              className="lib-tabular text-[13.5px] mt-1 flex flex-wrap items-center gap-2"
            >
              <span>
                {totalBooksSaved} {totalBooksSaved === 1 ? 'book' : 'books'} saved · {finishedCount} finished in {currentYear}
              </span>
              {user && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-2.5 py-0.5 text-[11.5px] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                  Synced to {user.email}
                </span>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            style={{ backgroundColor: 'var(--lib-accent)', color: '#ffffff' }}
            className="lib-focus px-4 py-2.5 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 shadow-2xs hover:opacity-95 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[17px]">add</span>
            <span>Add a book</span>
          </button>
        </div>

        {/* 2. STATS ROW (4 equal cards, wrap to 2x2 on tablet) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Books saved */}
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
            }}
            className="rounded-xl border p-4 flex flex-col justify-between gap-1.5"
          >
            <div
              style={{ color: 'var(--lib-muted)' }}
              className="flex items-center gap-1.5 text-[12px] font-medium"
            >
              <span
                style={{ color: 'var(--lib-accent)' }}
                className="material-symbols-outlined text-[15px]"
              >
                bookmark
              </span>
              <span>Books saved</span>
            </div>
            <p
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
              className="lib-tabular text-[28px] font-semibold leading-none mt-1"
            >
              {totalBooksSaved}
            </p>
            <p style={{ color: 'var(--lib-faint)' }} className="text-[11.5px]">
              in want to read
            </p>
          </div>

          {/* Card 2: Finished in currentYear */}
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
            }}
            className="rounded-xl border p-4 flex flex-col justify-between gap-1.5"
          >
            <div
              style={{ color: 'var(--lib-muted)' }}
              className="flex items-center gap-1.5 text-[12px] font-medium"
            >
              <span
                style={{ color: 'var(--lib-accent)' }}
                className="material-symbols-outlined text-[15px]"
              >
                trending_up
              </span>
              <span className="lib-tabular">Finished in {currentYear}</span>
            </div>
            <p
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
              className="lib-tabular text-[28px] font-semibold leading-none mt-1"
            >
              {finishedCount}
            </p>
            <p
              style={{ color: 'var(--lib-faint)' }}
              className="lib-tabular text-[11.5px]"
            >
              {yearComparisonLabel}
            </p>
          </div>

          {/* Card 3: Pages read */}
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
            }}
            className="rounded-xl border p-4 flex flex-col justify-between gap-1.5"
          >
            <div
              style={{ color: 'var(--lib-muted)' }}
              className="flex items-center gap-1.5 text-[12px] font-medium"
            >
              <span
                style={{ color: 'var(--lib-accent)' }}
                className="material-symbols-outlined text-[15px]"
              >
                menu_book
              </span>
              <span>Pages read</span>
            </div>
            <p
              style={{ fontFamily: "'Fraunces', Georgia, serif" }}
              className="lib-tabular text-[28px] font-semibold leading-none mt-1"
            >
              {user ? totalPagesReadReal.toLocaleString() : (totalPagesReadReal || 3120).toLocaleString()}
            </p>
            <p
              style={{ color: 'var(--lib-faint)' }}
              className="lib-tabular text-[11.5px]"
            >
              {user
                ? `~${Math.max(0, Math.round(totalPagesReadReal / 45))} hours`
                : '~52 hours'}
            </p>
          </div>

          {/* Card 4: Real Weekly Activity & Consecutive Reading Streak (Mon–Sun) */}
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
            }}
            className="rounded-xl border p-4 flex flex-col justify-between gap-2"
          >
            <div
              style={{ color: 'var(--lib-muted)' }}
              className="flex items-center gap-1.5 text-[12px] font-medium"
            >
              <span
                style={{ color: 'var(--lib-accent)' }}
                className="material-symbols-outlined text-[15px]"
              >
                equalizer
              </span>
              <span className="lib-tabular">
                This week · {streakDays}-{streakDays === 1 ? 'day' : 'day'} streak
              </span>
            </div>

            <div className="flex items-end justify-between gap-2 pt-1 h-[48px]">
              {liveWeekBars.map((bar, idx) => (
                <div
                  key={`${bar.dateKey}-${idx}`}
                  title={`${bar.fullName} (${bar.dateKey}): ${bar.pages} ${bar.pages === 1 ? 'page' : 'pages'} read`}
                  className="flex-1 flex flex-col items-center justify-end h-full gap-1"
                >
                  <div className="w-full flex items-end justify-center flex-1">
                    <div
                      style={{
                        height: `${bar.heightPct}%`,
                        backgroundColor:
                          bar.pages > 0
                            ? 'var(--lib-accent)'
                            : bar.isToday
                            ? 'var(--lib-muted)'
                            : 'var(--lib-border)',
                        opacity: bar.pages > 0 ? (bar.isToday ? 1 : 0.72) : bar.isToday ? 0.45 : 0.75,
                      }}
                      className="w-full rounded-[3px] transition-all duration-300"
                    />
                  </div>
                  <span
                    style={{
                      color: bar.isToday ? 'var(--lib-text)' : 'var(--lib-faint)',
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                    className={`text-[9.5px] leading-none ${bar.isToday ? 'font-bold' : 'font-medium'}`}
                  >
                    {bar.day}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 3. FEATURED ROW (2 columns: ~60% / ~40%, stacks on tablet) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* LEFT (~60%): Currently reading card */}
          <div
            style={{
              backgroundColor: 'var(--lib-accent-soft)',
              borderColor: 'var(--lib-border)',
            }}
            className="lg:col-span-7 rounded-[18px] border p-6 sm:p-7 flex flex-col justify-between gap-6"
          >
            {featuredReading ? (
              <div className="flex flex-col sm:flex-row items-center sm:items-center gap-6">
                {/* Book Cover on the left (vertically centered) */}
                <div
                  onClick={() => navigate(buildBookDetailUrl(featuredReading))}
                  className="w-[116px] sm:w-[126px] aspect-[2/3] rounded-lg overflow-hidden shadow-[0_12px_24px_-8px_rgba(31,26,22,0.32)] shrink-0 cursor-pointer"
                >
                  <LibraryBookCover book={featuredReading} dynamicCovers={dynamicCovers} />
                </div>

                {/* Right Column: Eyebrow, Title, Author, Circular Ring, Buttons */}
                <div className="flex-1 min-w-0 flex flex-col items-start">
                  <div
                    style={{
                      color: 'var(--lib-accent)',
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                    className="text-[10.5px] font-semibold uppercase tracking-[0.14em] flex items-center gap-1.5"
                  >
                    <span
                      style={{ backgroundColor: 'var(--lib-accent)' }}
                      className="w-1.5 h-1.5 rounded-full inline-block"
                    />
                    <span>CURRENTLY READING</span>
                  </div>

                  <h2
                    onClick={() => navigate(buildBookDetailUrl(featuredReading))}
                    style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                    className="text-[22px] sm:text-[25px] font-semibold leading-tight mt-1.5 cursor-pointer hover:underline"
                  >
                    {featuredReading.title}
                  </h2>

                  <p
                    style={{
                      color: 'var(--lib-muted)',
                      fontFamily: "'Fraunces', Georgia, serif",
                    }}
                    className="italic text-[14px] mt-0.5"
                  >
                    {featuredReading.author}
                  </p>

                  {/* Circular Progress Ring + Page / Time Left */}
                  <div className="flex items-center gap-3.5 mt-4">
                    <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
                      <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44">
                        <circle
                          cx="22"
                          cy="22"
                          r={ringRadius}
                          fill="none"
                          stroke="var(--lib-border)"
                          strokeWidth="3.5"
                        />
                        <circle
                          cx="22"
                          cy="22"
                          r={ringRadius}
                          fill="none"
                          stroke="var(--lib-accent)"
                          strokeWidth="3.5"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringOffset}
                        />
                      </svg>
                      <span
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        className="lib-tabular absolute text-[10.5px] font-semibold"
                      >
                        {featuredPct}%
                      </span>
                    </div>

                    <div className="lib-tabular">
                      <p className="text-[13px] font-semibold">
                        p. {featuredCurrentPage} of {featuredTotalPages}
                      </p>
                      <p
                        style={{ color: 'var(--lib-muted)' }}
                        className="text-[12px] mt-0.5"
                      >
                        {featuredReading.chapterLabel ||
                          `${Math.max(0, featuredTotalPages - featuredCurrentPage)} pages remaining`}
                      </p>
                    </div>
                  </div>

                  {/* Buttons: Resume reading & Mark finished */}
                  <div className="flex flex-wrap items-center gap-2.5 mt-5">
                    <button
                      type="button"
                      onClick={() => navigate(buildBookDetailUrl(featuredReading))}
                      style={{
                        backgroundColor: 'var(--lib-accent)',
                        color: '#ffffff',
                      }}
                      className="lib-focus px-4 py-2 rounded-lg text-[12.5px] font-semibold hover:opacity-95 cursor-pointer"
                    >
                      Resume reading
                    </button>

                    <button
                      type="button"
                      onClick={handleMarkFeaturedFinished}
                      style={{
                        backgroundColor: 'var(--lib-card)',
                        borderColor: 'var(--lib-border)',
                        color: 'var(--lib-text)',
                      }}
                      className="lib-focus px-4 py-2 rounded-lg border text-[12.5px] font-medium hover:opacity-85 cursor-pointer"
                    >
                      Mark finished
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start justify-center py-4 gap-3">
                <div
                  style={{
                    color: 'var(--lib-accent)',
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                  className="text-[10.5px] font-semibold uppercase tracking-[0.14em] flex items-center gap-1.5"
                >
                  <span
                    style={{ backgroundColor: 'var(--lib-accent)' }}
                    className="w-1.5 h-1.5 rounded-full inline-block"
                  />
                  <span>CURRENTLY READING</span>
                </div>
                <h2
                  style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                  className="text-[22px] sm:text-[25px] font-semibold leading-tight"
                >
                  Start reading your first book
                </h2>
                <p style={{ color: 'var(--lib-muted)' }} className="text-[13.5px] max-w-md">
                  Every book you save or read is automatically tied to{' '}
                  <span className="font-semibold text-[var(--lib-text)]">{user?.email}</span>,
                  including your exact page number.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/explore')}
                  style={{ backgroundColor: 'var(--lib-accent)', color: '#ffffff' }}
                  className="lib-focus mt-1 px-4 py-2 rounded-lg text-[12.5px] font-semibold hover:opacity-95 cursor-pointer"
                >
                  Explore catalog
                </button>
              </div>
            )}

            {/* Pinned to Bottom: Dynamic currentYear reading goal */}
            <div
              style={{ borderColor: 'var(--lib-border)' }}
              className="pt-4 border-t flex flex-col gap-2"
            >
              <div className="flex items-center justify-between text-[12px]">
                <span style={{ color: 'var(--lib-muted)' }} className="lib-tabular">
                  {currentYear} reading goal
                </span>
                <span className="lib-tabular font-semibold">
                  {finishedCount} of {readingGoalTarget} books
                </span>
              </div>

              {/* Thin progress bar (~58%) */}
              <div
                style={{ backgroundColor: 'var(--lib-border)' }}
                className="w-full h-1.5 rounded-full overflow-hidden"
              >
                <div
                  style={{
                    width: `${readingGoalPct}%`,
                    backgroundColor: 'var(--lib-accent)',
                  }}
                  className="h-full rounded-full"
                />
              </div>

              {/* 12 small segments with 7 filled in accent */}
              <div className="flex items-center gap-1 pt-0.5 max-w-[210px]">
                {Array.from({ length: readingGoalTarget }).map((_, i) => {
                  const filled = i < readingGoalFilled;
                  return (
                    <span
                      key={i}
                      style={{
                        backgroundColor: filled
                          ? 'var(--lib-accent)'
                          : 'var(--lib-border)',
                      }}
                      className="h-3 flex-1 rounded-[2px]"
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT (~40%): Up next from Want to read */}
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
            }}
            className="lg:col-span-5 rounded-[18px] border p-6 flex flex-col justify-start gap-4"
          >
            <span
              style={{
                color: 'var(--lib-muted)',
                fontFamily: "'JetBrains Mono', monospace",
              }}
              className="text-[10.5px] uppercase tracking-[0.14em] font-medium"
            >
              UP NEXT FROM WANT TO READ
            </span>

            <div
              className={`flex flex-col gap-3.5 flex-1 ${
                upNextList.length > 0 ? 'justify-start pt-0.5' : 'justify-center'
              }`}
            >
              {upNextList.length > 0 ? (
                upNextList.map((book) => (
                  <div
                    key={book.olid || book.title}
                    onClick={() => navigate(buildBookDetailUrl(book))}
                    className="flex items-center gap-4 group cursor-pointer"
                  >
                    <div className="w-[56px] h-[82px] rounded-md overflow-hidden shadow-xs shrink-0">
                      <LibraryBookCover book={book} size="small" dynamicCovers={dynamicCovers} />
                    </div>
                    <div className="min-w-0">
                      <h3
                        style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                        className="text-[14.5px] font-semibold leading-snug truncate group-hover:text-[var(--lib-accent)] transition-colors"
                      >
                        {book.title}
                      </h3>
                      <p
                        style={{ color: 'var(--lib-muted)' }}
                        className="lib-tabular text-[12px] mt-0.5 truncate"
                      >
                        {book.author} · {book.pages || 254} pages
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-6 text-center flex flex-col items-center gap-2">
                  <span
                    style={{ color: 'var(--lib-faint)' }}
                    className="material-symbols-outlined text-[28px]"
                  >
                    bookmark_add
                  </span>
                  <p style={{ color: 'var(--lib-muted)' }} className="text-[13px] max-w-xs">
                    Bookmark any book or manga to build your Want to Read list.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 4. FILTER BAR */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {/* Left: Three pill tabs ("Want to read" active by default) */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              {
                key: 'reading',
                label: 'Currently reading',
                count: currentlyReadingList.length,
              },
              {
                key: 'completed',
                label: 'Completed',
                count: completedList.length,
              },
              {
                key: 'want',
                label: 'Want to read',
                count: wantToReadList.length,
              },
            ].map((tab) => {
              const selected = activeShelf === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveShelf(tab.key)}
                  style={
                    selected
                      ? {
                          backgroundColor: 'var(--lib-accent)',
                          borderColor: 'var(--lib-accent)',
                          color: '#ffffff',
                        }
                      : {
                          backgroundColor: 'var(--lib-card)',
                          borderColor: 'var(--lib-border)',
                          color: 'var(--lib-text)',
                        }
                  }
                  className="lib-focus rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{tab.label}</span>
                  <span
                    style={
                      selected
                        ? {
                            backgroundColor: 'rgba(255,255,255,0.22)',
                            color: '#ffffff',
                            fontFamily: "'JetBrains Mono', monospace",
                          }
                        : {
                            backgroundColor: 'var(--lib-sunken)',
                            color: 'var(--lib-muted)',
                            fontFamily: "'JetBrains Mono', monospace",
                          }
                    }
                    className="lib-tabular px-1.5 py-0.2 rounded-full text-[11px] font-semibold"
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Right: Sort dropdown & Grid/List view toggle */}
          <div className="flex items-center gap-2.5">
            <div
              style={{
                backgroundColor: 'var(--lib-card)',
                borderColor: 'var(--lib-border)',
              }}
              className="rounded-lg border px-3 py-1.5 flex items-center gap-1.5 text-[12.5px]"
            >
              <span style={{ color: 'var(--lib-muted)' }}>Sort:</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                style={{
                  backgroundColor: 'transparent',
                  color: 'var(--lib-text)',
                }}
                className="lib-focus font-medium outline-none cursor-pointer"
              >
                <option value="date" style={{ color: '#1f1a16' }}>
                  Date added
                </option>
                <option value="title" style={{ color: '#1f1a16' }}>
                  Title A–Z
                </option>
                <option value="author" style={{ color: '#1f1a16' }}>
                  Author
                </option>
                <option value="pages" style={{ color: '#1f1a16' }}>
                  Page count
                </option>
              </select>
            </div>

            {/* Grid / List View Toggle */}
            <div
              style={{
                backgroundColor: 'var(--lib-card)',
                borderColor: 'var(--lib-border)',
              }}
              className="rounded-lg border p-0.5 flex items-center"
            >
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                style={
                  viewMode === 'grid'
                    ? {
                        backgroundColor: 'var(--lib-sunken)',
                        color: 'var(--lib-text)',
                      }
                    : { color: 'var(--lib-muted)' }
                }
                className="lib-focus w-7 h-7 rounded-md flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">
                  grid_view
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                style={
                  viewMode === 'list'
                    ? {
                        backgroundColor: 'var(--lib-sunken)',
                        color: 'var(--lib-text)',
                      }
                    : { color: 'var(--lib-muted)' }
                }
                className="lib-focus w-7 h-7 rounded-md flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">
                  view_list
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* 5. BOOK GRID (5 desktop → 4 tablet → 3 → 2 phone) OR LIST VIEW */}
        {displayedBooks.length === 0 ? (
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
              color: 'var(--lib-muted)',
            }}
            className="rounded-2xl border p-12 text-center"
          >
            {searchQuery.trim()
              ? `No books matched “${searchQuery}” on this shelf.`
              : `No books in ${
                  activeShelf === 'reading'
                    ? 'Currently reading'
                    : activeShelf === 'completed'
                    ? 'Completed'
                    : 'Want to read'
                } yet.`}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-5">
            {displayedBooks.map((book) => {
              const menuKey = book.olid || book.title;
              const isMenuOpen = openMenuId === menuKey;
              const isReading = activeShelf === 'reading';
              const isCompleted = activeShelf === 'completed';

              return (
                <div
                  key={menuKey}
                  onClick={() => navigate(buildBookDetailUrl(book))}
                  className="flex flex-col group cursor-pointer relative"
                >
                  {/* Book Cover */}
                  <div className="relative w-full aspect-[2/3] rounded-xl overflow-hidden shadow-[0_10px_22px_-6px_rgba(31,26,22,0.2)] transition-transform duration-200 group-hover:-translate-y-1 mb-3">
                    <LibraryBookCover book={book} dynamicCovers={dynamicCovers} />

                    {/* Status Badge Top-Left */}
                    {isCompleted ? (
                      <span
                        style={{
                          backgroundColor: 'var(--lib-good)',
                          color: '#ffffff',
                        }}
                        className="absolute top-2.5 left-2.5 z-30 px-2 py-0.5 rounded-full text-[10px] font-medium flex items-center gap-1 shadow-xs"
                      >
                        <span className="material-symbols-outlined text-[12px]">
                          check
                        </span>
                        <span>Completed</span>
                      </span>
                    ) : isReading ? (
                      <span
                        style={{
                          backgroundColor: 'var(--lib-accent)',
                          color: '#ffffff',
                        }}
                        className="lib-tabular absolute top-2.5 left-2.5 z-30 px-2 py-0.5 rounded-full text-[10px] font-medium flex items-center gap-1 shadow-xs"
                      >
                        <span className="material-symbols-outlined text-[12px]">
                          auto_stories
                        </span>
                        <span>Last read · {book.progress || 25}%</span>
                      </span>
                    ) : (
                      <span
                        style={{
                          backgroundColor: 'rgba(31, 26, 22, 0.82)',
                          color: '#ffffff',
                        }}
                        className="absolute top-2.5 left-2.5 z-30 px-2 py-0.5 rounded-full text-[10px] font-medium flex items-center gap-1 backdrop-blur-xs"
                      >
                        <span className="material-symbols-outlined text-[12px]">
                          schedule
                        </span>
                        <span>Want to read</span>
                      </span>
                    )}

                    {/* "⋯" More-Options Button Top-Right (appears on hover) */}
                    <button
                      type="button"
                      aria-label="More options"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuId(isMenuOpen ? null : menuKey);
                      }}
                      style={{
                        backgroundColor: 'rgba(31, 26, 22, 0.78)',
                        color: '#ffffff',
                      }}
                      className={`lib-focus absolute top-2.5 right-2.5 z-30 w-7 h-7 rounded-full flex items-center justify-center transition-opacity cursor-pointer ${
                        isMenuOpen
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        more_horiz
                      </span>
                    </button>

                    {/* For currently-reading books only: thin progress bar across bottom of cover */}
                    {isReading && (
                      <div className="absolute bottom-0 inset-x-0 h-1.5 bg-black/35 z-30">
                        <div
                          style={{
                            width: `${book.progress || 25}%`,
                            backgroundColor: 'var(--lib-accent)',
                          }}
                          className="h-full"
                        />
                      </div>
                    )}
                  </div>

                  {/* Quick Dropdown Menu */}
                  {isMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        backgroundColor: 'var(--lib-card)',
                        borderColor: 'var(--lib-border)',
                        color: 'var(--lib-text)',
                      }}
                      className="absolute top-11 right-2 z-50 w-44 rounded-xl border shadow-lg py-1.5 text-[12px]"
                    >
                      {activeShelf !== 'reading' && (
                        <button
                          type="button"
                          onClick={() => handleMoveBook(book, 'reading')}
                          className="w-full px-3 py-1.5 text-left hover:bg-[var(--lib-sunken)] cursor-pointer"
                        >
                          Move to Currently reading
                        </button>
                      )}
                      {activeShelf !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => handleMoveBook(book, 'completed')}
                          className="w-full px-3 py-1.5 text-left hover:bg-[var(--lib-sunken)] cursor-pointer"
                        >
                          Mark as Completed
                        </button>
                      )}
                      {activeShelf !== 'want' && (
                        <button
                          type="button"
                          onClick={() => handleMoveBook(book, 'want')}
                          className="w-full px-3 py-1.5 text-left hover:bg-[var(--lib-sunken)] cursor-pointer"
                        >
                          Move to Want to read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleMoveBook(book, 'remove')}
                        style={{ color: 'var(--lib-accent)' }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[var(--lib-sunken)] cursor-pointer"
                      >
                        Remove from library
                      </button>
                    </div>
                  )}

                  {/* Below Cover: Title (serif, max 2 lines), Author (muted), Genre Chip + Mono Timestamp */}
                  <h3
                    style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                    className="text-[14.5px] font-semibold leading-snug line-clamp-2 group-hover:text-[var(--lib-accent)] transition-colors"
                  >
                    {book.title}
                  </h3>

                  <p
                    style={{ color: 'var(--lib-muted)' }}
                    className="text-[12px] truncate mt-0.5"
                  >
                    {book.author}
                  </p>

                  <div className="flex items-center gap-2 flex-wrap mt-1.5">
                    <span
                      style={{
                        backgroundColor: 'var(--lib-sunken)',
                        color: 'var(--lib-muted)',
                      }}
                      className="px-2 py-0.5 rounded text-[10.5px] font-medium"
                    >
                      {book.genre || 'Fiction'}
                    </span>

                    <span
                      style={{
                        color: 'var(--lib-faint)',
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                      className="lib-tabular text-[10.5px]"
                    >
                      {book.addedLabel || 'Added 2 days ago'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* List View */
          <div
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
            }}
            className="rounded-2xl border divide-y divide-[var(--lib-border)] overflow-hidden"
          >
            {displayedBooks.map((book) => (
              <div
                key={book.olid || book.title}
                onClick={() => navigate(buildBookDetailUrl(book))}
                className="p-4 flex items-center justify-between gap-4 hover:bg-[var(--lib-sunken)]/50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-12 h-18 rounded-md overflow-hidden shrink-0 shadow-xs">
                    <LibraryBookCover book={book} size="small" dynamicCovers={dynamicCovers} />
                  </div>
                  <div className="min-w-0">
                    <h3
                      style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                      className="text-[15px] font-semibold truncate"
                    >
                      {book.title}
                    </h3>
                    <p
                      style={{ color: 'var(--lib-muted)' }}
                      className="lib-tabular text-[12.5px] mt-0.5"
                    >
                      {book.author} · {book.pages || 280} pages
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    style={{
                      backgroundColor: 'var(--lib-sunken)',
                      color: 'var(--lib-muted)',
                    }}
                    className="px-2.5 py-0.5 rounded text-[11px] font-medium"
                  >
                    {book.genre || 'Fiction'}
                  </span>
                  <span
                    style={{
                      color: 'var(--lib-faint)',
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                    className="lib-tabular text-[11px] hidden sm:inline"
                  >
                    {book.addedLabel}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ADD A BOOK MODAL */}
      {showAddModal && (
        <div
          onClick={() => setShowAddModal(false)}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--lib-card)',
              borderColor: 'var(--lib-border)',
              color: 'var(--lib-text)',
            }}
            className="w-full max-w-md rounded-2xl border p-6 shadow-xl"
          >
            <div className="flex items-center justify-between mb-4">
              <h2
                style={{ fontFamily: "'Fraunces', Georgia, serif" }}
                className="text-[20px] font-semibold"
              >
                Add a book to your library
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                style={{ color: 'var(--lib-muted)' }}
                className="lib-focus w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">
                  close
                </span>
              </button>
            </div>

            <form onSubmit={handleAddBookSubmit} className="flex flex-col gap-3.5">
              <div>
                <label
                  style={{ color: 'var(--lib-muted)' }}
                  className="text-[12px] font-medium block mb-1"
                >
                  Book title
                </label>
                <input
                  type="text"
                  required
                  value={newBookForm.title}
                  onChange={(e) =>
                    setNewBookForm((f) => ({ ...f, title: e.target.value }))
                  }
                  placeholder="e.g. The Shadow of the Wind"
                  style={{
                    backgroundColor: 'var(--lib-bg)',
                    borderColor: 'var(--lib-border)',
                    color: 'var(--lib-text)',
                  }}
                  className="lib-focus w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none"
                />
              </div>

              <div>
                <label
                  style={{ color: 'var(--lib-muted)' }}
                  className="text-[12px] font-medium block mb-1"
                >
                  Author
                </label>
                <input
                  type="text"
                  value={newBookForm.author}
                  onChange={(e) =>
                    setNewBookForm((f) => ({ ...f, author: e.target.value }))
                  }
                  placeholder="e.g. Carlos Ruiz Zafón"
                  style={{
                    backgroundColor: 'var(--lib-bg)',
                    borderColor: 'var(--lib-border)',
                    color: 'var(--lib-text)',
                  }}
                  className="lib-focus w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    style={{ color: 'var(--lib-muted)' }}
                    className="text-[12px] font-medium block mb-1"
                  >
                    Genre
                  </label>
                  <select
                    value={newBookForm.genre}
                    onChange={(e) =>
                      setNewBookForm((f) => ({ ...f, genre: e.target.value }))
                    }
                    style={{
                      backgroundColor: 'var(--lib-bg)',
                      borderColor: 'var(--lib-border)',
                      color: 'var(--lib-text)',
                    }}
                    className="lib-focus w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none"
                  >
                    <option value="Fiction">Fiction</option>
                    <option value="Non-fiction">Non-fiction</option>
                    <option value="Sci-fi">Sci-fi</option>
                    <option value="Fantasy">Fantasy</option>
                    <option value="Comics">Comics</option>
                    <option value="Memoir">Memoir</option>
                    <option value="Philosophy">Philosophy</option>
                  </select>
                </div>

                <div>
                  <label
                    style={{ color: 'var(--lib-muted)' }}
                    className="text-[12px] font-medium block mb-1"
                  >
                    Shelf
                  </label>
                  <select
                    value={newBookForm.shelf}
                    onChange={(e) =>
                      setNewBookForm((f) => ({ ...f, shelf: e.target.value }))
                    }
                    style={{
                      backgroundColor: 'var(--lib-bg)',
                      borderColor: 'var(--lib-border)',
                      color: 'var(--lib-text)',
                    }}
                    className="lib-focus w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none"
                  >
                    <option value="want">Want to read</option>
                    <option value="reading">Currently reading</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  style={{
                    borderColor: 'var(--lib-border)',
                    color: 'var(--lib-muted)',
                  }}
                  className="lib-focus px-4 py-2 rounded-lg border text-[13px] font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    backgroundColor: 'var(--lib-accent)',
                    color: '#ffffff',
                  }}
                  className="lib-focus px-4 py-2 rounded-lg text-[13px] font-semibold cursor-pointer"
                >
                  Save to Library
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
