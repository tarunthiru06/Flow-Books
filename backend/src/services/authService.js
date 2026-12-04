const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_GOOGLE_CLIENT_ID =
  '163291413318-t7i0mckftp24ptt9suqlkvm8os58orid.apps.googleusercontent.com';

const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL
);
const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'folio-data')
  : path.join(__dirname, '../../data');
// Use .store / .key extensions so nodemon (which watches .js/.json) never restarts on user sync writes
const USERS_STORE_FILE = path.join(DATA_DIR, 'users.store');
const SECRET_KEY_FILE = path.join(DATA_DIR, 'auth-secret.key');
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch {}

function getGoogleClientId() {
  return (process.env.GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID).trim();
}

function getSigningSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim()) {
    return process.env.AUTH_SECRET.trim();
  }
  if (IS_SERVERLESS) {
    return crypto
      .createHash('sha256')
      .update(`folio-books-serverless-hmac:${getGoogleClientId()}`)
      .digest('hex');
  }
  try {
    if (fs.existsSync(SECRET_KEY_FILE)) {
      return fs.readFileSync(SECRET_KEY_FILE, 'utf8').trim();
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(SECRET_KEY_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return 'folio-fallback-local-hmac-secret-key';
  }
}

const SIGNING_SECRET = getSigningSecret();

function emptyLibrary() {
  return {
    savedBooks: [],
    readingBooks: [],
    completedBooks: [],
    bookPositions: {},
    readingActivity: {},
    chapterProgress: {},
    bookmarkedChapters: [],
    followedAuthors: [],
    updatedAt: Date.now(),
  };
}

function sanitizeLibrary(raw = {}) {
  return {
    savedBooks: Array.isArray(raw.savedBooks) ? raw.savedBooks.slice(0, 500) : [],
    readingBooks: Array.isArray(raw.readingBooks) ? raw.readingBooks.slice(0, 50) : [],
    completedBooks: Array.isArray(raw.completedBooks) ? raw.completedBooks.slice(0, 500) : [],
    bookPositions:
      raw.bookPositions && typeof raw.bookPositions === 'object' && !Array.isArray(raw.bookPositions)
        ? raw.bookPositions
        : {},
    readingActivity:
      raw.readingActivity && typeof raw.readingActivity === 'object' && !Array.isArray(raw.readingActivity)
        ? raw.readingActivity
        : {},
    chapterProgress:
      raw.chapterProgress && typeof raw.chapterProgress === 'object' && !Array.isArray(raw.chapterProgress)
        ? raw.chapterProgress
        : {},
    bookmarkedChapters: Array.isArray(raw.bookmarkedChapters)
      ? raw.bookmarkedChapters.slice(0, 1000)
      : [],
    followedAuthors: Array.isArray(raw.followedAuthors) ? raw.followedAuthors.slice(0, 200) : [],
    updatedAt: Date.now(),
  };
}

function loadUsersStore() {
  try {
    if (!fs.existsSync(USERS_STORE_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(USERS_STORE_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    console.error('[authService] Failed reading users store:', err.message);
    return {};
  }
}

function saveUsersStore(store) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(USERS_STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('[authService] Failed saving users store:', err.message);
  }
}

let usersCache = loadUsersStore();

function signSessionToken(payload) {
  const body = Buffer.from(
    JSON.stringify({
      sub: payload.sub,
      email: payload.email,
      name: payload.name || '',
      picture: payload.picture || null,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SIGNING_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed?.sub || !parsed?.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verify a real Google OAuth access_token or ID credential directly against Google's servers.
 */
async function verifyGoogleIdentity({ accessToken, credential }) {
  const expectedClientId = getGoogleClientId();

  if (accessToken) {
    // 1. Check token audience with Google tokeninfo so tokens from other apps are rejected
    const tokenInfoRes = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!tokenInfoRes.ok) {
      throw new Error('Google rejected the access token. Please sign in again.');
    }
    const tokenInfo = await tokenInfoRes.json();
    if (tokenInfo.aud !== expectedClientId && tokenInfo.azp !== expectedClientId) {
      throw new Error('Google token client_id mismatch.');
    }

    // 2. Fetch full Google profile (sub, email, name, picture)
    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!userInfoRes.ok) {
      throw new Error('Could not fetch Google account profile.');
    }
    const profile = await userInfoRes.json();
    if (!profile?.sub || !profile?.email) {
      throw new Error('Google account did not return an email address.');
    }
    return {
      sub: String(profile.sub),
      email: String(profile.email).toLowerCase(),
      emailVerified: Boolean(profile.email_verified),
      name: profile.name || profile.given_name || profile.email.split('@')[0],
      picture: profile.picture || null,
    };
  }

  if (credential) {
    const idRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    if (!idRes.ok) {
      throw new Error('Google rejected the ID credential. Please sign in again.');
    }
    const idInfo = await idRes.json();
    if (idInfo.aud !== expectedClientId) {
      throw new Error('Google credential client_id mismatch.');
    }
    if (!idInfo?.sub || !idInfo?.email) {
      throw new Error('Google credential missing email.');
    }
    return {
      sub: String(idInfo.sub),
      email: String(idInfo.email).toLowerCase(),
      emailVerified: idInfo.email_verified === 'true' || idInfo.email_verified === true,
      name: idInfo.name || idInfo.given_name || idInfo.email.split('@')[0],
      picture: idInfo.picture || null,
    };
  }

  throw new Error('Missing Google accessToken or credential.');
}

async function loginWithGoogle({ accessToken, credential }) {
  const googleProfile = await verifyGoogleIdentity({ accessToken, credential });
  const existing = usersCache[googleProfile.sub];
  const now = Date.now();

  const record = {
    user: {
      id: googleProfile.sub,
      email: googleProfile.email,
      name: googleProfile.name,
      picture: googleProfile.picture,
      createdAt: existing?.user?.createdAt || now,
      lastLoginAt: now,
    },
    library: existing?.library ? sanitizeLibrary(existing.library) : emptyLibrary(),
  };

  usersCache[googleProfile.sub] = record;
  saveUsersStore(usersCache);

  const sessionToken = signSessionToken({
    sub: googleProfile.sub,
    email: googleProfile.email,
    name: googleProfile.name,
    picture: googleProfile.picture,
  });

  return {
    token: sessionToken,
    user: record.user,
    library: record.library,
  };
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function findRecordByEmail(normalizedEmail) {
  for (const [key, rec] of Object.entries(usersCache)) {
    if (rec?.user?.email && rec.user.email.toLowerCase() === normalizedEmail) {
      return { key, record: rec };
    }
  }
  return null;
}

async function loginWithEmail({ email, password, name }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  const rawPass = String(password || '');
  if (rawPass.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }

  const now = Date.now();
  const found = findRecordByEmail(normalizedEmail);
  const subKey = found ? found.key : `email:${normalizedEmail}`;
  const existing = found ? found.record : null;

  if (existing?.passwordHash && existing?.passwordSalt) {
    const candidateHash = hashPassword(rawPass, existing.passwordSalt);
    const a = Buffer.from(candidateHash, 'hex');
    const b = Buffer.from(existing.passwordHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('Incorrect password for this email account.');
    }
  }

  const salt = existing?.passwordSalt || crypto.randomBytes(16).toString('hex');
  const passwordHash = existing?.passwordHash || hashPassword(rawPass, salt);
  const cleanName =
    String(name || '').trim() ||
    existing?.user?.name ||
    normalizedEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  const record = {
    user: {
      id: subKey,
      email: normalizedEmail,
      name: cleanName,
      picture: existing?.user?.picture || null,
      createdAt: existing?.user?.createdAt || now,
      lastLoginAt: now,
    },
    passwordSalt: salt,
    passwordHash,
    library: existing?.library ? sanitizeLibrary(existing.library) : emptyLibrary(),
  };

  usersCache[subKey] = record;
  saveUsersStore(usersCache);

  const sessionToken = signSessionToken({
    sub: subKey,
    email: normalizedEmail,
    name: record.user.name,
    picture: record.user.picture,
  });

  return {
    token: sessionToken,
    user: record.user,
    library: record.library,
  };
}

function getSessionUser(token) {
  const verified = verifySessionToken(token);
  if (!verified) return null;
  let record = usersCache[verified.sub];
  if (!record) {
    // Reconstruct user seamlessly if a serverless container cold-started
    record = {
      user: {
        id: verified.sub,
        email: verified.email,
        name: verified.name || verified.email?.split('@')[0] || 'Reader',
        picture: verified.picture || null,
        lastLoginAt: Date.now(),
      },
      library: emptyLibrary(),
    };
    usersCache[verified.sub] = record;
  }
  return {
    user: record.user,
    library: record.library || emptyLibrary(),
  };
}

function updateUserLibrary(token, rawLibrary) {
  const verified = verifySessionToken(token);
  if (!verified) return null;
  let record = usersCache[verified.sub];
  if (!record) {
    record = {
      user: {
        id: verified.sub,
        email: verified.email,
        name: verified.name || verified.email?.split('@')[0] || 'Reader',
        picture: verified.picture || null,
      },
      library: emptyLibrary(),
    };
  }

  record.library = sanitizeLibrary(rawLibrary);
  record.user.lastActiveAt = Date.now();
  usersCache[verified.sub] = record;
  saveUsersStore(usersCache);

  return record.library;
}

module.exports = {
  getGoogleClientId,
  loginWithGoogle,
  loginWithEmail,
  getSessionUser,
  updateUserLibrary,
};
