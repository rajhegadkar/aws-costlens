import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';

/**
 * Local single-admin session authentication.
 *
 * v3.1 changes:
 *  - Sessions are server-side only (opaque random tokens). The stateless HMAC fallback was removed,
 *    so a logged-out token can never become valid again (previously it revived after a restart).
 *  - Tokens are accepted ONLY from the Authorization header (no ?token= query string).
 *  - Public-path matching is case-insensitive and relative to the /api mount point, closing the
 *    upper-case path bypass (/API/...).
 *  - Session lifetime reduced from 7 days to SESSION_HOURS (default 12h).
 */

export const DEFAULT_USER = 'admin';
export const DEFAULT_PASSWORD = 'admin123';

const SESSION_HOURS = Math.min(Math.max(Number(process.env.SESSION_HOURS) || 12, 1), 168);
const SESSION_DURATION_MS = SESSION_HOURS * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 1000;

// token -> { username, expiresAt }
const activeSessions = new Map<string, { username: string; expiresAt: number }>();

function pruneSessions() {
  const now = Date.now();
  for (const [token, session] of activeSessions.entries()) {
    if (now > session.expiresAt) {
      activeSessions.delete(token);
    }
  }
  // Hard cap: evict the oldest sessions first (Map preserves insertion order)
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldest = activeSessions.keys().next().value;
    if (oldest === undefined) break;
    activeSessions.delete(oldest);
  }
}

function safeStringCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf-8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf-8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getConfiguredCredentials() {
  return {
    user: (process.env.APP_ADMIN_USER || DEFAULT_USER).trim(),
    password: (process.env.APP_ADMIN_PASSWORD || DEFAULT_PASSWORD).trim()
  };
}

export function isUsingDefaultCredentials(): boolean {
  const { user, password } = getConfiguredCredentials();
  return PLACEHOLDER_PASSWORDS.has(password) || (user === DEFAULT_USER && password.length < 8);
}

const PLACEHOLDER_PASSWORDS = new Set([DEFAULT_PASSWORD, 'change-me-to-a-long-passphrase']);

export function isWeakPassword(): boolean {
  const { password } = getConfiguredCredentials();
  return PLACEHOLDER_PASSWORDS.has(password) || password.length < 10;
}

export function generateToken(username: string): string {
  pruneSessions();
  const token = crypto.randomBytes(32).toString('base64url');
  activeSessions.set(token, { username, expiresAt: Date.now() + SESSION_DURATION_MS });
  return token;
}

export function verifyToken(token: string | undefined | null): { valid: boolean; username?: string } {
  if (!token || typeof token !== 'string' || token.length > 256) {
    return { valid: false };
  }
  const session = activeSessions.get(token);
  if (!session) return { valid: false };
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return { valid: false };
  }
  return { valid: true, username: session.username };
}

export function authenticateUser(
  username: string,
  password: string
): { success: boolean; token?: string; error?: string } {
  if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
    return { success: false, error: 'Username and password are required' };
  }
  if (username.length > 128 || password.length > 256) {
    return { success: false, error: 'Invalid username or password' };
  }

  const { user, password: expectedPassword } = getConfiguredCredentials();
  const userMatch = safeStringCompare(username.trim(), user);
  const passMatch = safeStringCompare(password, expectedPassword);

  if (userMatch && passMatch) {
    return { success: true, token: generateToken(user) };
  }
  return { success: false, error: 'Invalid username or password' };
}

export function invalidateToken(token: string | undefined | null) {
  if (!token) return;
  activeSessions.delete(token);
}

export function getBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    return t || null;
  }
  return null;
}

/** Paths (relative to the /api mount, lower-cased) that do not require a session. */
const PUBLIC_API_PATHS = new Set(['/health', '/auth/login', '/auth/verify', '/auth/logout', '/config/fx']);

/**
 * Must be mounted at '/api' (app.use('/api', authMiddleware, apiRouter)).
 * req.path is then relative to /api for every casing of the prefix, so /API/x and /api/x are
 * treated identically. Unknown/odd paths default to REQUIRING auth.
 */
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const relPath = (req.path || '/').toLowerCase().replace(/\/+$/, '') || '/';
  if (PUBLIC_API_PATHS.has(relPath)) {
    return next();
  }

  const token = getBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  const result = verifyToken(token);
  if (!result.valid) {
    return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
  }

  (req as any).user = result.username;
  next();
}

/** Test helper: clear all sessions. */
export function resetSessions() {
  activeSessions.clear();
}
