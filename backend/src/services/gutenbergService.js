

const {
  mainTitleOf,
  bestTitleScore,
  exactMainTitle,
  authorMatches,
} = require('./bookDetector');

/**
 * Service to interact with the Gutendex API for Project Gutenberg books.
 * Strictly verifies English language, title similarity, and author match.
 */

let gutendexDownUntil = 0;

async function getGutenbergUrls(title, author) {
  if (Date.now() < gutendexDownUntil) {
    return null;
  }
  try {
    const cleanTitle = mainTitleOf(title);
    let query = cleanTitle;
    if (author && !/unknown/i.test(author)) {
      query += ` ${author}`;
    }

    // languages=en -> only English Project Gutenberg texts (strict 2.5s timeout so 503s never stall Search)
    const searchUrl = `https://gutendex.com/books/?languages=en&search=${encodeURIComponent(query)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    let response;
    try {
      response = await fetch(searchUrl, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      if (response.status >= 500) {
        gutendexDownUntil = Date.now() + 2 * 60 * 1000;
      }
      console.error(`Gutendex API error: ${response.status}`);
      return null;
    }

    const data = await response.json();
    if (!data.results || data.results.length === 0) {
      return null;
    }

    const ctx = { title, mainTitle: cleanTitle, author };

    // Find the first candidate that actually matches the requested book and author in English
    for (const book of data.results) {
      const langs = Array.isArray(book.languages) ? book.languages : [];
      if (!langs.includes('en')) continue;

      const tScore = bestTitleScore(ctx, book.title);
      const exactTitle = exactMainTitle(ctx, book.title);
      if (!exactTitle && tScore < 0.75) continue;

      const bookAuthors = (book.authors || []).map((a) => a.name).join('; ');
      const aMatch = authorMatches(author, bookAuthors);
      // If caller specified a known author, require the author to match
      if (author && !/unknown/i.test(author) && aMatch === false) continue;

      const formats = book.formats || {};
      const textUrl =
        formats['text/plain; charset=utf-8'] ||
        formats['text/plain; charset=us-ascii'] ||
        formats['text/plain'] ||
        Object.entries(formats).find(([k]) => k.startsWith('text/plain'))?.[1];
      const pdfUrl = formats['application/pdf'] || null;
      const epubUrl = formats['application/epub+zip'] || null;

      if (!textUrl) continue;

      const confidence = +(Math.min(0.98, (exactTitle ? 0.85 : tScore * 0.8) + (aMatch ? 0.13 : 0))).toFixed(2);

      return {
        textUrl,
        pdfUrl,
        epubUrl,
        gutenbergId: book.id,
        title: book.title,
        author: bookAuthors || author || 'Unknown Author',
        confidence,
      };
    }

    return null;
  } catch (error) {
    gutendexDownUntil = Date.now() + 2 * 60 * 1000;
    return null;
  }
}

function stripGutenbergBoilerplate(raw) {
  let text = String(raw || '');
  const startMatch = text.match(/\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^*]*\*\*\*/i);
  if (startMatch) {
    text = text.slice(startMatch.index + startMatch[0].length);
  }
  const endMatch = text.match(/\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^*]*\*\*\*/i);
  if (endMatch) {
    text = text.slice(0, endMatch.index);
  }
  return text.trim();
}

async function getGutenbergText(textUrl) {
  try {
    const response = await fetch(textUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch text: ${response.status}`);
    }
    const text = await response.text();
    return stripGutenbergBoilerplate(text);
  } catch (error) {
    console.error('Error fetching Gutenberg text:', error);
    throw error;
  }
}

module.exports = {
  getGutenbergUrls,
  getGutenbergText,
};
