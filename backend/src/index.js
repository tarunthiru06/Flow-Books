require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Basic health check route
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Book routes
const bookRoutes = require('./routes/bookRoutes');
app.use('/api/books', bookRoutes);

// Progress routes
const progressRoutes = require('./routes/progressRoutes');
app.use('/api/progress', progressRoutes);

// Folio Concierge AI routes (linked to backend/src/prompts/folio-concierge.md)
const aiConciergeService = require('./services/aiConciergeService');
app.get('/api/ai/config', (req, res) => {
  res.json(aiConciergeService.getConciergeConfig());
});

app.post('/api/ai/chat', async (req, res) => {
  try {
    const clientApiKey = req.headers['x-ai-api-key'] || req.body?.apiKey || null;
    const { messages, userLibrary } = req.body || {};
    const result = await aiConciergeService.chatWithConcierge({
      messages: Array.isArray(messages) ? messages : [],
      userLibrary: userLibrary || {},
      clientApiKey,
    });
    res.json(result);
  } catch (err) {
    console.error('Folio Concierge error:', err.message);
    res.status(500).json({ error: 'AI Concierge error', message: err.message });
  }
});

// PDF proxy route — bypasses CORS restrictions on archive.org
const { Readable } = require('stream');
app.get('/api/proxy-pdf', async (req, res) => {
  const pdfUrl = req.query.url;
  if (!pdfUrl || !pdfUrl.startsWith('https://archive.org/download/') || /encrypted/i.test(pdfUrl)) {
    return res.status(400).json({ error: 'Invalid or missing URL' });
  }
  try {
    const response = await fetch(pdfUrl, { redirect: 'follow' });
    if (!response.ok || !response.body) {
      return res.status(response.status || 502).json({ error: `Archive returned ${response.status}` });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    const length = response.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);
    // Stream the response body to the client (no full in-memory buffering)
    Readable.fromWeb(response.body).on('error', (e) => {
      console.error('PDF stream error:', e.message);
      res.destroy(e);
    }).pipe(res);
  } catch (err) {
    console.error('PDF proxy error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to fetch PDF' });
  }
});

// Image proxy route — serves MangaDex / OpenLibrary / Archive covers & pages reliably
const ALLOWED_IMAGE_HOSTS = new Set([
  'uploads.mangadex.org',
  'covers.openlibrary.org',
  'archive.org',
]);

function isAllowedImageHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (ALLOWED_IMAGE_HOSTS.has(host)) return true;
  return host.endsWith('.mangadex.network') || host.endsWith('.archive.org');
}

app.get('/api/proxy-image', async (req, res) => {
  const imageUrl = req.query.url;
  if (!imageUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !isAllowedImageHost(parsed.hostname)) {
    return res.status(400).json({ error: 'Disallowed image host' });
  }

  try {
    const response = await fetch(parsed.toString(), {
      redirect: 'follow',
      headers: {
        'User-Agent': 'FolioBookExplorer/1.0 (image proxy)',
        Accept: 'image/*,*/*;q=0.8',
      },
    });
    if (!response.ok || !response.body) {
      return res.status(response.status || 502).end();
    }
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return res.status(502).json({ error: 'Upstream did not return an image' });
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const length = response.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);

    Readable.fromWeb(response.body).on('error', (e) => {
      console.error('Image stream error:', e.message);
      res.destroy(e);
    }).pipe(res);
  } catch (err) {
    console.error('Image proxy error:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to fetch image' });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
