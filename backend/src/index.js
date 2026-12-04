require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors({
  exposedHeaders: ['Accept-Ranges', 'Content-Range', 'Content-Length'],
}));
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

// Real Google OAuth Sign-In & Per-Gmail Library Sync routes
const authRoutes = require('./routes/authRoutes');
app.use('/api/auth', authRoutes);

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

// PDF proxy route — serves from pre-warmed localhost RAM cache (~1ms), tees in-flight downloads, or streams with HTTP Range
const { Readable } = require('stream');
const pdfStreamCache = require('./services/pdfStreamCache');
const pdfRedirectCache = new Map();
const REDIRECT_TTL_MS = 30 * 60 * 1000;

// Pre-warm endpoint called as soon as BookDetail resolves a PDF URL (before user clicks Read Book)
app.post('/api/proxy-pdf/warm', (req, res) => {
  const pdfUrl = req.body?.url || req.query?.url;
  if (!pdfStreamCache.isValidArchivePdfUrl(pdfUrl)) {
    return res.status(400).json({ ok: false });
  }
  const alreadyReady = Boolean(pdfStreamCache.getCompletedPdf(pdfUrl));
  pdfStreamCache.warmPdf(pdfUrl);
  res.json({ ok: true, cached: alreadyReady });
});

const handleProxyPdf = async (req, res) => {
  const pdfUrl = req.query.url;
  if (!pdfStreamCache.isValidArchivePdfUrl(pdfUrl)) {
    return res.status(400).json({ error: 'Invalid or missing URL' });
  }

  // 1. Instant ~1ms serve if the PDF is already in our localhost RAM cache (supports both 200 & 206 Range!)
  const cachedBuffer = pdfStreamCache.getCompletedPdf(pdfUrl);
  if (cachedBuffer) {
    return pdfStreamCache.serveFromBuffer(req, res, cachedBuffer);
  }

  // 2. If this is a full GET (no Range) and eligible for caching, join/start the shared pre-warm download!
  //    Any megabytes already downloaded while user was on BookDetail flush immediately in <2ms!
  if (req.method === 'GET' && !req.headers.range && !pdfStreamCache.isTooLarge(pdfUrl)) {
    const shared = pdfStreamCache.startOrJoinDownload(pdfUrl);
    if (shared) {
      const attachToShared = (st) => {
        if (res.headersSent || res.writableEnded) return;
        const completedAfterWait = pdfStreamCache.getCompletedPdf(pdfUrl);
        if (completedAfterWait) {
          return pdfStreamCache.serveFromBuffer(req, res, completedAfterWait);
        }
        if (st.status === 'too_large' || st.status === 'error') {
          return streamDirectFromArchive(req, res, pdfUrl);
        }

        res.status(200);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
        if (st.contentLength) {
          res.setHeader('Content-Length', String(st.contentLength));
        }

        // Flush all chunks already buffered in RAM immediately
        for (const chunk of st.chunks) {
          res.write(chunk);
        }

        const listener = {
          onChunk: (buf) => {
            if (!res.writableEnded) res.write(buf);
          },
          onEnd: () => {
            if (!res.writableEnded) res.end();
          },
          onError: () => {
            if (!res.headersSent) {
              res.status(502).json({ error: 'PDF stream interrupted' });
            } else if (!res.writableEnded) {
              res.destroy();
            }
          },
        };

        st.listeners.add(listener);
        res.on('close', () => {
          st.listeners.delete(listener);
        });
      };

      if (shared.status === 'connecting') {
        shared.headersReadyCallbacks.add(attachToShared);
        res.on('close', () => shared.headersReadyCallbacks.delete(attachToShared));
        return;
      }
      return attachToShared(shared);
    }
  }

  return streamDirectFromArchive(req, res, pdfUrl);
};

async function streamDirectFromArchive(req, res, pdfUrl) {
  const upstreamController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      upstreamController.abort();
    }
  });

  try {
    const upstreamHeaders = {
      'User-Agent': 'FolioBookExplorer/1.0 (pdf proxy)',
    };
    if (req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const cachedRedirect = pdfRedirectCache.get(pdfUrl);
    const initialTarget =
      cachedRedirect && Date.now() < cachedRedirect.expiry ? cachedRedirect.directUrl : pdfUrl;

    let response = await fetch(initialTarget, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      redirect: 'follow',
      headers: upstreamHeaders,
      signal: upstreamController.signal,
    });

    if (initialTarget !== pdfUrl && !response.ok && response.status !== 206) {
      pdfRedirectCache.delete(pdfUrl);
      response = await fetch(pdfUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        redirect: 'follow',
        headers: upstreamHeaders,
        signal: upstreamController.signal,
      });
    }

    if (!response.ok && response.status !== 206) {
      return res.status(response.status || 502).json({ error: `Archive returned ${response.status}` });
    }

    if (response.url && response.url !== pdfUrl) {
      pdfRedirectCache.set(pdfUrl, {
        directUrl: response.url,
        expiry: Date.now() + REDIRECT_TTL_MS,
      });
    }

    res.status(response.status);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Accept-Ranges', response.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
    res.setHeader('Cache-Control', 'public, max-age=3600');

    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    const length = response.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);

    if (req.method === 'HEAD' || !response.body) {
      return res.end();
    }

    const nodeStream = Readable.fromWeb(response.body);
    nodeStream.on('error', (e) => {
      if (upstreamController.signal.aborted || e.name === 'AbortError' || /premature close|aborted/i.test(e.message)) {
        return;
      }
      console.error('PDF stream error:', e.message);
      res.destroy(e);
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (upstreamController.signal.aborted || err.name === 'AbortError') {
      return;
    }
    console.error('PDF proxy error:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to fetch PDF' });
  }
}
app.get('/api/proxy-pdf', handleProxyPdf);
app.head('/api/proxy-pdf', handleProxyPdf);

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

// Start server when run directly (local dev / Node server); export app for Netlify serverless wrapper
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

module.exports = app;
