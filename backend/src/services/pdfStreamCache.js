/**
 * pdfStreamCache.js
 * ---------------------------------------------------------------------------
 * Eliminates Internet Archive's 2–3s per-request TTFB penalty by:
 *   1. Pre-warming the verified PDF into a bounded in-memory LRU cache the
 *      instant a user opens BookDetail (before they even click "Read Book").
 *   2. Sharing ("teeing") an already-in-flight download stream with /api/proxy-pdf
 *      so clicking "Read Book" flushes all buffered megabytes in <2ms and pipes
 *      only the remaining tail over the existing connection.
 *   3. Serving cached PDFs (full 200 OK or 206 Partial Content Range slices)
 *      straight from localhost RAM in ~1ms.
 * ---------------------------------------------------------------------------
 */

const MAX_CACHE_TOTAL_BYTES = 160 * 1024 * 1024; // 160 MB total LRU cap
const MAX_SINGLE_PDF_BYTES = 45 * 1024 * 1024;   // Stream >45 MB scans directly without RAM caching
const CACHE_TTL_MS = 45 * 60 * 1000;             // 45 minutes
const USER_AGENT = 'FolioBookExplorer/1.0 (pdf stream accelerator)';

const completedCache = new Map(); // pdfUrl -> { buffer, size, lastAccessedAt, createdAt }
const activeDownloads = new Map(); // pdfUrl -> in-flight state
const tooLargeUrls = new Set();
let totalCachedBytes = 0;

function isValidArchivePdfUrl(pdfUrl) {
  return (
    typeof pdfUrl === 'string' &&
    pdfUrl.startsWith('https://archive.org/download/') &&
    !/encrypted/i.test(pdfUrl)
  );
}

function evictIfNeeded(incomingBytes = 0) {
  const now = Date.now();
  // First purge expired entries
  for (const [key, entry] of completedCache.entries()) {
    if (now - entry.lastAccessedAt > CACHE_TTL_MS) {
      totalCachedBytes -= entry.size;
      completedCache.delete(key);
    }
  }
  // Map preserves insertion order; delete oldest-accessed entries until under cap
  while (completedCache.size > 0 && totalCachedBytes + incomingBytes > MAX_CACHE_TOTAL_BYTES) {
    let oldestKey = null;
    let oldestTime = Infinity;
    for (const [key, entry] of completedCache.entries()) {
      if (entry.lastAccessedAt < oldestTime) {
        oldestTime = entry.lastAccessedAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    const removed = completedCache.get(oldestKey);
    totalCachedBytes -= removed.size;
    completedCache.delete(oldestKey);
  }
}

function getCompletedPdf(pdfUrl) {
  const entry = completedCache.get(pdfUrl);
  if (!entry) return null;
  if (Date.now() - entry.lastAccessedAt > CACHE_TTL_MS) {
    totalCachedBytes -= entry.size;
    completedCache.delete(pdfUrl);
    return null;
  }
  entry.lastAccessedAt = Date.now();
  return entry.buffer;
}

function startOrJoinDownload(pdfUrl) {
  if (!isValidArchivePdfUrl(pdfUrl)) return null;
  if (tooLargeUrls.has(pdfUrl)) return null;
  if (getCompletedPdf(pdfUrl)) return null;
  if (activeDownloads.has(pdfUrl)) {
    return activeDownloads.get(pdfUrl);
  }

  const controller = new AbortController();
  const state = {
    url: pdfUrl,
    status: 'connecting', // 'connecting' | 'streaming' | 'done' | 'error' | 'too_large'
    contentLength: null,
    chunks: [],
    bytesReceived: 0,
    error: null,
    headersReadyCallbacks: new Set(),
    listeners: new Set(),
  };

  activeDownloads.set(pdfUrl, state);

  (async () => {
    try {
      const res = await fetch(pdfUrl, {
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });

      if (!res.ok || !res.body) {
        throw new Error(`Archive returned HTTP ${res.status}`);
      }

      const lenHeader = Number(res.headers.get('content-length')) || null;
      state.contentLength = lenHeader;

      if (lenHeader && lenHeader > MAX_SINGLE_PDF_BYTES) {
        tooLargeUrls.add(pdfUrl);
        state.status = 'too_large';
        controller.abort();
        activeDownloads.delete(pdfUrl);
        for (const cb of state.headersReadyCallbacks) cb(state);
        state.headersReadyCallbacks.clear();
        return;
      }

      state.status = 'streaming';
      for (const cb of state.headersReadyCallbacks) cb(state);
      state.headersReadyCallbacks.clear();

      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          state.bytesReceived += buf.length;

          if (state.bytesReceived > MAX_SINGLE_PDF_BYTES) {
            tooLargeUrls.add(pdfUrl);
            state.status = 'too_large';
            state.chunks = [];
            controller.abort();
            activeDownloads.delete(pdfUrl);
            const err = new Error('PDF exceeded single-file cache limit');
            for (const l of state.listeners) l.onError?.(err);
            state.listeners.clear();
            return;
          }

          state.chunks.push(buf);
          for (const l of state.listeners) {
            l.onChunk?.(buf);
          }
        }
      }

      const fullBuffer = Buffer.concat(state.chunks, state.bytesReceived);
      state.chunks = [];
      state.status = 'done';
      activeDownloads.delete(pdfUrl);

      evictIfNeeded(fullBuffer.length);
      completedCache.set(pdfUrl, {
        buffer: fullBuffer,
        size: fullBuffer.length,
        createdAt: Date.now(),
        lastAccessedAt: Date.now(),
      });
      totalCachedBytes += fullBuffer.length;

      for (const l of state.listeners) {
        l.onEnd?.();
      }
      state.listeners.clear();
    } catch (err) {
      state.status = 'error';
      state.error = err;
      state.chunks = [];
      activeDownloads.delete(pdfUrl);
      for (const cb of state.headersReadyCallbacks) cb(state);
      state.headersReadyCallbacks.clear();
      for (const l of state.listeners) {
        l.onError?.(err);
      }
      state.listeners.clear();
    }
  })();

  return state;
}

function warmPdf(pdfUrl) {
  if (!isValidArchivePdfUrl(pdfUrl)) return false;
  if (getCompletedPdf(pdfUrl)) return true;
  startOrJoinDownload(pdfUrl);
  return true;
}

/**
 * Serve a cached Buffer (with full HTTP 200 or 206 Range support) in ~1ms.
 */
function serveFromBuffer(req, res, buffer) {
  const total = buffer.length;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
  res.setHeader('Cache-Control', 'public, max-age=3600');

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
    const [startStr, endStr] = rangeHeader.trim().replace(/^bytes=/i, '').split('-');
    let start = startStr ? parseInt(startStr, 10) : 0;
    let end = endStr ? parseInt(endStr, 10) : total - 1;
    if (!startStr && endStr) {
      // Suffix range bytes=-N
      start = Math.max(0, total - parseInt(endStr, 10));
      end = total - 1;
    }
    if (start >= total || start < 0 || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`);
      return res.end();
    }
    end = Math.min(end, total - 1);
    const slice = buffer.subarray(start, end + 1);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(slice.length));
    if (req.method === 'HEAD') return res.end();
    return res.end(slice);
  }

  res.status(200);
  res.setHeader('Content-Length', String(total));
  if (req.method === 'HEAD') return res.end();
  return res.end(buffer);
}

module.exports = {
  isValidArchivePdfUrl,
  getCompletedPdf,
  startOrJoinDownload,
  warmPdf,
  serveFromBuffer,
  isTooLarge: (url) => tooLargeUrls.has(url),
};
