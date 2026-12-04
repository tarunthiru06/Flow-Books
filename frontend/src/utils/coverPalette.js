import { useEffect, useState } from 'react';
import { API_ORIGIN } from '../config/apiBase';

const PROXY_IMAGE_BASE = `${API_ORIGIN}/api/proxy-image`;
const STORAGE_KEY = 'folio_cover_palettes_v1';
const paletteCache = new Map();

// Hydrate paletteCache synchronously from localStorage so palettes are instant (0ms) across navigations & reloads
try {
  const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
  if (raw) {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v === 'object' && v.base) {
          paletteCache.set(k, v);
        }
      }
    }
  }
} catch {
  // ignore storage errors
}

function persistPaletteCache() {
  try {
    if (typeof window === 'undefined') return;
    // Keep up to 150 most recent palettes in localStorage
    const entries = [...paletteCache.entries()].filter(([, v]) => v && v.base).slice(-150);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

function hslToRgb(h, s, l) {
  h /= 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

const toCss = ([r, g, b], a = 1) => (a === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`);

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function hashSeed(str) {
  let h = 2166136261;
  const s = String(str || 'manga');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Instant dark atmospheric fallback palette so the Manga hero UI renders
 * immediately on frame 0 without ever flashing a plain light-grey card.
 */
function buildInstantFallbackPalette(seedStr) {
  const h = hashSeed(seedStr) % 360;
  const accentH = (h + 45) % 360;
  const base = hslToRgb(h, 0.45, 0.15);
  const baseLight = hslToRgb(h, 0.45, 0.25);
  const glow = hslToRgb(accentH, 0.5, 0.52);
  const glow2 = hslToRgb((accentH + 40) % 360, 0.42, 0.48);
  const btn = hslToRgb(accentH, 0.65, 0.58);
  const lum = (0.2126 * btn[0] + 0.7152 * btn[1] + 0.0722 * btn[2]) / 255;

  return {
    base: toCss(base),
    baseLight: toCss(baseLight),
    glow: toCss(glow, 0.45),
    glow2: toCss(glow2, 0.3),
    accent: toCss(btn),
    accentSoft: toCss(btn, 0.35),
    onAccent: lum > 0.55 ? '#1f1a14' : '#ffffff',
    swatches: [toCss(hslToRgb(h, 0.45, 0.3)), toCss(btn), toCss(glow)],
  };
}

// ---------------------------------------------------------------------------
// Palette extraction (simple hue-bucket quantisation on a downscaled canvas)
// ---------------------------------------------------------------------------
function extractPalette(img) {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  const buckets = new Map();
  let totalSat = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    totalSat += s;
    count++;
    if (l < 0.08 || l > 0.93 || s < 0.18) continue;
    const key = Math.floor(h / 15);
    const b = buckets.get(key) || { n: 0, h: 0, s: 0, l: 0 };
    b.n++;
    b.h += h;
    b.s += s;
    b.l += l;
    buckets.set(key, b);
  }

  const avgSat = count ? totalSat / count : 0;
  const ranked = [...buckets.values()]
    .map((b) => ({ n: b.n, h: b.h / b.n, s: b.s / b.n, l: b.l / b.n }))
    .sort((a, b) => b.n * (0.5 + b.s) - a.n * (0.5 + a.s));

  const colourfulShare = ranked.reduce((sum, b) => sum + b.n, 0) / Math.max(1, count);
  if (!ranked.length || colourfulShare < 0.06 || avgSat < 0.08) return null;

  const primary = ranked[0];
  const accentCand =
    ranked.slice(1).find((b) => hueDistance(b.h, primary.h) > 40 && b.s > 0.35) ||
    ranked.slice(1).find((b) => hueDistance(b.h, primary.h) > 25) ||
    null;

  const baseS = Math.min(0.6, Math.max(0.4, primary.s * 0.85));
  const base = hslToRgb(primary.h, baseS, 0.16);
  const baseLight = hslToRgb(primary.h, baseS, 0.27);

  const glowHue = accentCand ? accentCand.h : (primary.h + 35) % 360;
  const glowS = accentCand ? Math.min(0.65, Math.max(0.4, accentCand.s * 0.85)) : baseS;
  const glow = hslToRgb(glowHue, glowS, 0.55);

  const thirdCand = ranked
    .slice(1)
    .find((b) => b !== accentCand && hueDistance(b.h, primary.h) > 30 && (!accentCand || hueDistance(b.h, accentCand.h) > 30));
  const glow2 = thirdCand
    ? hslToRgb(thirdCand.h, Math.min(0.6, Math.max(0.35, thirdCand.s)), 0.55)
    : hslToRgb((glowHue + 40) % 360, glowS * 0.8, 0.5);

  const btnSource = accentCand && accentCand.s >= primary.s * 0.8 ? accentCand : primary;
  const btnHue = btnSource.h;
  const btnS = Math.min(0.8, Math.max(0.55, btnSource.s));
  let btn = hslToRgb(btnHue, btnS, 0.58);
  if (primary.s < 0.25 && (!accentCand || accentCand.s < 0.3)) btn = [190, 86, 48];

  const lum = (0.2126 * btn[0] + 0.7152 * btn[1] + 0.0722 * btn[2]) / 255;
  const onAccent = lum > 0.55 ? '#1f1a14' : '#ffffff';

  const swatches = [
    toCss(hslToRgb(primary.h, baseS, 0.3)),
    toCss(btn),
    toCss(glow),
  ];

  return {
    base: toCss(base),
    baseLight: toCss(baseLight),
    glow: toCss(glow, 0.45),
    glow2: toCss(glow2, 0.3),
    accent: toCss(btn),
    accentSoft: toCss(btn, 0.35),
    onAccent,
    swatches,
  };
}

function proxied(url) {
  if (!url) return null;
  if (url.startsWith(PROXY_IMAGE_BASE)) return url;
  if (/^https?:\/\//i.test(url)) return `${PROXY_IMAGE_BASE}?url=${encodeURIComponent(url)}`;
  return url;
}

/**
 * Extract & cache palette directly from an already-loaded CORS-clean <img> element
 * (e.g. when a Manga card cover loads on the Homepage or Search results).
 */
export function cachePaletteFromImage(coverUrl, imgEl) {
  if (!coverUrl || !imgEl || paletteCache.has(coverUrl)) return;
  try {
    const result = extractPalette(imgEl);
    if (result) {
      paletteCache.set(coverUrl, result);
      persistPaletteCache();
    }
  } catch {
    // ignore cross-origin canvas error on non-proxied images
  }
}

/**
 * Proactively warm the cover palette in the background so clicking a card has 0ms palette delay.
 */
export function warmCoverPalette(coverUrl) {
  if (!coverUrl || typeof window === 'undefined' || paletteCache.has(coverUrl)) return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    try {
      const result = extractPalette(img);
      if (result) {
        paletteCache.set(coverUrl, result);
        persistPaletteCache();
      }
    } catch {
      // ignore
    }
  };
  img.src = proxied(coverUrl);
}

/**
 * Returns a colour theme derived from the cover image immediately:
 * - Uses cached palette synchronously (0ms) if already extracted.
 * - When `instantFallback` is true, returns an instant dark atmospheric palette on frame 0
 *   so the dark Manga hero UI never flashes a plain light-grey card while decoding.
 */
export function useCoverPalette(coverUrl, { instantFallback = false } = {}) {
  const getInitial = (url) => {
    if (!url) return null;
    if (paletteCache.has(url)) return paletteCache.get(url);
    return instantFallback ? buildInstantFallbackPalette(url) : null;
  };

  const [palette, setPalette] = useState(() => getInitial(coverUrl));

  useEffect(() => {
    if (!coverUrl) {
      setPalette(null);
      return undefined;
    }
    if (paletteCache.has(coverUrl)) {
      setPalette(paletteCache.get(coverUrl));
      return undefined;
    }

    if (instantFallback) {
      setPalette(buildInstantFallbackPalette(coverUrl));
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (cancelled) return;
      try {
        const result = extractPalette(img);
        if (result) {
          paletteCache.set(coverUrl, result);
          persistPaletteCache();
          setPalette(result);
        } else if (!instantFallback) {
          paletteCache.set(coverUrl, null);
          setPalette(null);
        }
      } catch {
        if (!instantFallback) {
          paletteCache.set(coverUrl, null);
          setPalette(null);
        }
      }
    };
    img.onerror = () => {
      if (!cancelled && !instantFallback) setPalette(null);
    };
    img.src = proxied(coverUrl);

    return () => {
      cancelled = true;
    };
  }, [coverUrl, instantFallback]);

  return palette;
}
