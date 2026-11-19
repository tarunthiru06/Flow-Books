import React, { useState, useEffect, useRef } from 'react';

const PROXY_IMAGE_BASE = 'http://localhost:5000/api/proxy-image';

export function resolveImageUrl(url) {
  if (!url) return null;
  if (url.startsWith(PROXY_IMAGE_BASE)) return url;
  if (/^https?:\/\/(uploads\.mangadex\.org|[^/]+\.mangadex\.network)\//i.test(url)) {
    return `${PROXY_IMAGE_BASE}?url=${encodeURIComponent(url)}`;
  }
  return url;
}

export default function BookCover({ title, coverUrl, className }) {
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
    return (
      <div className={`flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-primary/10 to-surface-container-highest border border-outline-variant/20 ${className}`}>
        <span className="font-headline-sm font-bold text-[14px] md:text-[15px] leading-tight text-on-surface opacity-80 line-clamp-4">{title}</span>
        <span className="material-symbols-outlined mt-3 opacity-20 text-[24px]">auto_stories</span>
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      src={srcUrl}
      alt={title}
      referrerPolicy="no-referrer"
      className={className}
      onLoad={handleLoad}
      onError={handleError}
    />
  );
}
