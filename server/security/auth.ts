import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Request, Response, NextFunction } from 'express';
import type { UserRole } from '../../shared/types.js';
import { isApiAllowed, ROLE_DEFINITIONS } from '../../shared/roles.js';
import { envAdminUsername, getFileUserRole, verifyFileUser } from './userStore.js';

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
 *
 * December 2026:
 *  - Sessions survive a server restart: they are kept in data/sessions.json as SHA-256 hashes of
 *    the tokens (a copy of the file cannot be used to sign in), with their expiry time.
 *  - Several accounts: the .env administrator plus users in data/users.json, each with a role.
 *    The role is checked on the server for every API call (shared/roles.ts), not only in the menu.
 */

export const DEFAULT_USER = 'admin';
export const DEFAULT_PASSWORD = 'admin123';

const SESSION_HOURS = Math.min(Math.max(Number(process.env.SESSION_HOURS) || 12, 1), 168);
const SESSION_DURATION_MS = SESSION_HOURS * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 1000;

interface SessionRecord {
  username: string;
  expiresAt: number;
  /** Only used for accounts that are neither the .env admin nor in users.json (tests). */
  role?: UserRole;
}

// sha256(token) -> session. Raw tokens are never stored, in memory or on disk.
const activeSessions = new Map<string, SessionRecord>();

function tokenKey(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf-8').digest('hex');
}

function sessionStorePath(): string | null {
  if (process.env.SESSION_STORE_PATH) return path.resolve(process.cwd(), process.env.SESSION_STORE_PATH);
  // Unit tests use memory only unless a path is given
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return null;
  return path.resolve(process.cwd(), './data/sessions.json');
}

function persistSessions() {
  const p = sessionStorePath();
  if (!p) return;
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const now = Date.now();
    const out: Record<string, SessionRecord> = {};
    for (const [k, v] of activeSessions) if (v.expiresAt > now) out[k] = v;
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmp, p);
  } catch (err: any) {
    console.warn('[AUTH] Could not save sessions:', err?.message || err);
  }
}

/** Loads saved sessions (called at startup; exported for tests). */
export function reloadSessions() {
  activeSessions.clear();
  const p = sessionStorePath();
  if (!p) return;
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const now = Date.now();
    for (const [k, v] of Object.entries<any>(raw || {})) {
      if (/^[a-f0-9]{64}$/.test(k) && v && typeof v.username === 'string' && Number(v.expiresAt) > now) {
        activeSessions.set(k, { username: v.username, expiresAt: Number(v.expiresAt), role: v.role });
      }
    }
  } catch {
    // no saved sessions yet
  }
}
reloadSessions();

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
    user: envAdminUsername() || DEFAULT_USER,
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

export function generateToken(username: string, role?: UserRole): string {
  pruneSessions();
  const token = crypto.randomBytes(32).toString('base64url');
  activeSessions.set(tokenKey(token), { username, expiresAt: Date.now() + SESSION_DURATION_MS, ...(role ? { role } : {}) });
  persistSessions();
  return token;
}

/**
 * The account's role now (a role change by an administrator applies to open sessions at once).
 * null: the account no longer exists, so the session must end.
 */
export function resolveRole(username: string, sessionRole?: UserRole): UserRole | null {
  if (username === envAdminUsername()) return 'admin';
  const fileRole = getFileUserRole(username);
  if (fileRole) return fileRole;
  return sessionRole || null;
}

export function verifyToken(token: string | undefined | null): { valid: boolean; username?: string; role?: UserRole } {
  if (!token || typeof token !== 'string' || token.length > 256) {
    return { valid: false };
  }
  const key = tokenKey(token);
  const session = activeSessions.get(key);
  if (!session) return { valid: false };
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(key);
    persistSessions();
    return { valid: false };
  }
  const role = resolveRole(session.username, session.role);
  if (!role) {
    activeSessions.delete(key);
    persistSessions();
    return { valid: false };
  }
  return { valid: true, username: session.username, role };
}

/** Ends every session of one account (after it is deleted or its password is changed). */
export function invalidateUserSessions(username: string, exceptToken?: string | null) {
  const keep = exceptToken ? tokenKey(exceptToken) : null;
  const lower = username.toLowerCase();
  let changed = false;
  for (const [k, v] of activeSessions) {
    if (v.username.toLowerCase() === lower && k !== keep) {
      activeSessions.delete(k);
      changed = true;
    }
  }
  if (changed) persistSessions();
}

export function authenticateUser(
  username: string,
  password: string
): { success: boolean; token?: string; username?: string; role?: UserRole; error?: string } {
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
    return { success: true, token: generateToken(user), username: user, role: 'admin' };
  }
  if (!userMatch) {
    const fileUser = verifyFileUser(username, password);
    if (fileUser) {
      return { success: true, token: generateToken(fileUser.username), username: fileUser.username, role: fileUser.role };
    }
  }
  return { success: false, error: 'Invalid username or password' };
}

export function invalidateToken(token: string | undefined | null) {
  if (!token) return;
  if (activeSessions.delete(tokenKey(token))) persistSessions();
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
  if (!result.valid || !result.role) {
    return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
  }

  // Role-based access, enforced here for every API call (the menu only hides pages)
  if (!isApiAllowed(result.role, req.method || 'GET', relPath)) {
    return res.status(403).json({
      error: `Your role (${ROLE_DEFINITIONS[result.role].label}) does not have access to this. Ask an administrator.`
    });
  }

  (req as any).user = result.username;
  (req as any).role = result.role;
  next();
}

/** Test helper: clear all sessions. */
export function resetSessions() {
  activeSessions.clear();
  persistSessions();
}
