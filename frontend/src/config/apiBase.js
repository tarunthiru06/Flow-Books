/**
 * Automatically points to http://localhost:5000 during local Vite development,
 * and uses same-origin relative paths ('') when deployed on Netlify / mobile apps.
 */
const isLocalDev =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port !== '8888';

export const API_ORIGIN =
  import.meta.env.VITE_API_ORIGIN !== undefined
    ? import.meta.env.VITE_API_ORIGIN
    : isLocalDev
    ? 'http://localhost:5000'
    : '';
