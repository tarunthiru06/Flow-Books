import { useEffect, useState } from 'react';

const PROXY_IMAGE_BASE = 'http://localhost:5000/api/proxy-image';
const paletteCache = new Map();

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

  const buckets = new Map(); // key: hue bucket (24 buckets) -> stats
  let totalSat = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    totalSat += s;
    count++;
    // ignore near-white / near-black / greys for hue buckets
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

  // Pale / monochrome cover -> no tint (keep the default cream design)
  const colourfulShare = ranked.reduce((sum, b) => sum + b.n, 0) / Math.max(1, count);
  if (!ranked.length || colourfulShare < 0.06 || avgSat < 0.08) return null;

  const primary = ranked[0];
  // Accent: the most prominent colour with a clearly different hue, preferring saturated ones
  const accentCand =
    ranked.slice(1).find((b) => hueDistance(b.h, primary.h) > 40 && b.s > 0.35) ||
    ranked.slice(1).find((b) => hueDistance(b.h, primary.h) > 25) ||
    null;

  // Base background: deep but still clearly coloured version of the dominant hue (good contrast for white text)
  const baseS = Math.min(0.6, Math.max(0.4, primary.s * 0.85));
  const base = hslToRgb(primary.h, baseS, 0.16);
  const baseLight = hslToRgb(primary.h, baseS, 0.27);

  // Glow colour: accent hue (or shifted dominant hue) as a soft secondary aurora
  const glowHue = accentCand ? accentCand.h : (primary.h + 35) % 360;
  const glowS = accentCand ? Math.min(0.65, Math.max(0.4, accentCand.s * 0.85)) : baseS;
  const glow = hslToRgb(glowHue, glowS, 0.55);

  // Third colour for a second, smaller glow (another distinct hue if available)
  const thirdCand = ranked
    .slice(1)
    .find((b) => b !== accentCand && hueDistance(b.h, primary.h) > 30 && (!accentCand || hueDistance(b.h, accentCand.h) > 30));
  const glow2 = thirdCand
    ? hslToRgb(thirdCand.h, Math.min(0.6, Math.max(0.35, thirdCand.s)), 0.55)
    : hslToRgb((glowHue + 40) % 360, glowS * 0.8, 0.5);

  // Button accent: prefer the warmest saturated colour among primary/accent so it pops on the dark base
  const btnSource = accentCand && accentCand.s >= primary.s * 0.8 ? accentCand : primary;
  const btnHue = btnSource.h;
  const btnS = Math.min(0.8, Math.max(0.55, btnSource.s));
  let btn = hslToRgb(btnHue, btnS, 0.58);
  // Fall back to the app's burnt orange if colours are too dull
  if (primary.s < 0.25 && (!accentCand || accentCand.s < 0.3)) btn = [190, 86, 48];

  // Readable text colour on the button (dark text on light/yellow accents, white on deep ones)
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
 * Returns a colour theme derived from the cover image, or null while loading /
 * when the cover is pale or monochrome (caller keeps the default theme).
 */
export function useCoverPalette(coverUrl) {
  const [palette, setPalette] = useState(() => (coverUrl ? paletteCache.get(coverUrl) ?? null : null));

  useEffect(() => {
    if (!coverUrl) {
      setPalette(null);
      return undefined;
    }
    if (paletteCache.has(coverUrl)) {
      setPalette(paletteCache.get(coverUrl));
      return undefined;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (cancelled) return;
      try {
        const result = extractPalette(img);
        paletteCache.set(coverUrl, result);
        setPalette(result);
      } catch (err) {
        // Canvas tainted or unreadable -> keep default theme
        paletteCache.set(coverUrl, null);
        setPalette(null);
      }
    };
    img.onerror = () => {
      if (!cancelled) setPalette(null);
    };
    img.src = proxied(coverUrl);

    return () => {
      cancelled = true;
    };
  }, [coverUrl]);

  return palette;
}
