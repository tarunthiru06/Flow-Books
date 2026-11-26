const MANGA_KEYWORDS = [
  'manga', 'manhwa', 'manhua', 'webtoon', 'graphic novel', 'comic', 'doujinshi',
  'shonen', 'shojo', 'seinen', 'isekai',
  'naruto', 'boruto', 'bleach', 'one piece', 'my hero academia', 'attack on titan',
  'jujutsu kaisen', 'demon slayer', 'kimetsu no yaiba', 'dragon ball', 'death note',
  'solo leveling', 'chainsaw man', 'one-punch man', 'one punch man', 'spy x family',
  'hunter x hunter', 'fullmetal alchemist', 'tokyo ghoul', 'berserk', 'vagabond',
  'vinland saga', 'monster', 'uzumaki', 'akira', 'fruits basket', 'sailor moon',
  'haikyu', 'blue lock', 'frieren', 'dandadan', 'oshi no ko', 'my star', 'horimiya',
  'kaguya-sama', 'komi can\'t communicate', 'mieruko-chan', 'iruma-kun',
  'eminence in shadow', 'shield hero', 'reincarnated as a slime', 'inuyasha',
  'evangelion', 'fairy tail', 'black clover', 'gintama', 'mob psycho', 'jojo\'s bizarre',
  'yu-gi-oh', 'promised neverland', 'dr. stone', 'fire force', 'soul eater',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isMangaTitle = (title, book = null) => {
  if (book?.olid && UUID_RE.test(book.olid)) return true;
  if (book?.source === 'mangadex') return true;
  const cover = String(book?.coverUrl || book?.cover || '');
  if (cover.includes('uploads.mangadex.org')) return true;
  // OpenLibrary records explicitly marked isManga === false (e.g. "How to Draw Manga" or "Monster" novel) are regular books
  if (book && book.isManga === false && book.olid && /^OL\d+[MW]$/i.test(book.olid)) return false;
  if (book?.firstPublishYear && Number(book.firstPublishYear) < 1950) return false;
  if (book?.isManga && (!book?.olid || !/^OL\d+[MW]$/i.test(book.olid))) return true;
  if (!title) return false;
  const titleLower = String(title).toLowerCase();
  return MANGA_KEYWORDS.some((kw) => titleLower.includes(kw));
};

export const buildBookDetailUrl = (book, categorySlug = '') => {
  const isManga = categorySlug === 'manga-graphic-novels' || isMangaTitle(book?.title, book);
  const type = isManga ? 'manga' : 'pdf';
  const id = book?.olid || 'unknown';
  const params = new URLSearchParams({ type, title: book?.title || 'Unknown Title' });
  if (book?.author && !/unknown/i.test(book.author)) params.set('author', book.author);
  const cover = book?.coverUrl || book?.cover;
  if (cover) params.set('cover', cover);
  return `/book/${encodeURIComponent(id)}?${params.toString()}`;
};
