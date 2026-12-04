const express = require('express');
const router = express.Router();
const authService = require('../services/authService');

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

// Public Google OAuth Client ID config for frontend GIS SDK
router.get('/config', (req, res) => {
  res.json({
    googleClientId: authService.getGoogleClientId(),
  });
});

// Verify real Google OAuth token/credential and return Gmail user + their saved library
router.post('/google', async (req, res) => {
  try {
    const { accessToken, credential } = req.body || {};
    const session = await authService.loginWithGoogle({ accessToken, credential });
    res.json(session);
  } catch (err) {
    console.error('[authRoutes] Google sign-in failed:', err.message);
    res.status(401).json({ error: 'Google authentication failed', message: err.message });
  }
});

// Sign in or register with Email/Gmail + password (works in mobile browsers, PWAs, and Android/iOS WebViews)
router.post('/email', async (req, res) => {
  try {
    const { email, password, name } = req.body || {};
    const session = await authService.loginWithEmail({ email, password, name });
    res.json(session);
  } catch (err) {
    console.error('[authRoutes] Email sign-in failed:', err.message);
    res.status(400).json({ error: 'Sign-in failed', message: err.message });
  }
});

// Restore logged-in Gmail user + their latest synced library
router.get('/me', (req, res) => {
  const token = extractBearerToken(req);
  const session = authService.getSessionUser(token);
  if (!session) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
  res.json(session);
});

// Save per-Gmail library (savedBooks, readingBooks, completedBooks, bookPositions, chapterProgress, etc.)
router.put('/library', (req, res) => {
  const token = extractBearerToken(req);
  const updated = authService.updateUserLibrary(token, req.body?.library || req.body || {});
  if (!updated) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json({ ok: true, updatedAt: updated.updatedAt });
});

module.exports = router;
