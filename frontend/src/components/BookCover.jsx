import React, { useState, useEffect, useRef } from 'react';
import { cachePaletteFromImage } from '../utils/coverPalette';
import { API_ORIGIN } from '../config/apiBase';

const PROXY_IMAGE_BASE = `${API_ORIGIN}/api/proxy-image`;

export function resolveImageUrl(url) {
  if (!url) return null;
  if (url.startsWith(PROXY_IMAGE_BASE)) return url;
  if (/^https?:\/\/(uploads\.mangadex\.org|[^/]+\.mangadex\.network)\//i.test(url)) {
    return `${PROXY_IMAGE_BASE}?url=${encodeURIComponent(url)}`;
  }
  return url;
}

const FALLBACK_PALETTES = [
  { bg: '#2d382c', accent: '#8b9977', text: '#f4f1ea' },
  { bg: '#7c1f24', accent: '#c27d32', text: '#f2d398' },
  { bg: '#1e2b3c', accent: '#4b6cb7', text: '#f4f1ea' },
  { bg: '#133b47', accent: '#2b7a8c', text: '#f1ebe4' },
  { bg: '#5a2d38', accent: '#9e5063', text: '#f4f1ea' },
  { bg: '#3e4e34', accent: '#6f845e', text: '#f4f1ea' },
  { bg: '#231d38', accent: '#665499', text: '#f1ebe4' },
];

function hashTitle(str) {
  let h = 2166136261;
  const s = String(str || 'book');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export default function BookCover({ title, author, coverUrl, className }) {
  const imgRef = useRef(null);
  const [triedProxy, setTriedProxy] = useState(false);
  const [imgStatus, setImgStatus] = useState(coverUrl ? 'loading' : 'fallback');

  const resolvedBase = resolveImageUrl(coverUrl);
  const srcUrl =
    triedProxy && coverUrl && /^https?:\/\//i.test(coverUrl) && !resolvedBase?.startsWith(PROXY_IMAGE_BASE)
      ? `${PROXY_IMAGE_BASE}?url=${encodeURIComponent(coverUrl)}`
      : resolvedBase;

  useEffect(() => {
    setTriedProxy(false);
    if (!coverUrl) {
      setImgStatus('fallback');
      return;
    }
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth >= 10) {
      setImgStatus('loaded');
    } else {
      setImgStatus('loading');
    }
  }, [coverUrl]);

  const handleLoad = (e) => {
    // Open Library sometimes returns a 1x1 transparent GIF instead of 404
    if (e.target.naturalWidth < 10) {
      setImgStatus('fallback');
    } else {
      setImgStatus('loaded');
      if (srcUrl?.startsWith(PROXY_IMAGE_BASE) && coverUrl) {
        cachePaletteFromImage(coverUrl, e.target);
      }
    }
  };

  const handleError = () => {
    if (
      !triedProxy &&
      coverUrl &&
      /^https?:\/\//i.test(coverUrl) &&
      !srcUrl?.startsWith(PROXY_IMAGE_BASE)
    ) {
      setTriedProxy(true);
    } else {
      setImgStatus('fallback');
    }
  };

  if (imgStatus === 'fallback' || !srcUrl) {
    const pal = FALLBACK_PALETTES[hashTitle(title) % FALLBACK_PALETTES.length];
    return (
      <div
        style={{ backgroundColor: pal.bg, color: pal.text }}
        className={`relative flex flex-col justify-between p-3.5 text-left overflow-hidden select-none ${className}`}
      >
        <div
          style={{ backgroundColor: pal.accent }}
          className="absolute -bottom-[18%] -right-[18%] w-[68%] aspect-square rounded-full opacity-80 pointer-events-none"
        />
        <span className="relative z-10 font-headline-sm font-bold text-[14px] md:text-[15px] leading-snug line-clamp-4">
          {title}
        </span>
        {author && (
          <span className="relative z-10 text-[9.5px] uppercase tracking-[0.14em] opacity-80 truncate">
            {author}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      src={srcUrl}
      crossOrigin={srcUrl?.startsWith(PROXY_IMAGE_BASE) ? 'anonymous' : undefined}
      alt={`Cover of ${title}`}
      loading="lazy"
      referrerPolicy="no-referrer"
      style={{ objectFit: 'cover', width: '100%', height: '100%' }}
      className={className}
      onLoad={handleLoad}
      onError={handleError}
    />
  );
}
