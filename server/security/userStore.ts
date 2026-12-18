import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UserRole } from '../../shared/types.js';
import { isUserRole } from '../../shared/roles.js';
import { HttpError } from '../http.js';

/**
 * Additional dashboard accounts (the administrator from .env always exists on top of these).
 *
 * Stored in data/users.json with scrypt password hashes (never the password itself). Managed by an
 * administrator in Settings -> Users & roles.
 */

export interface StoredUser {
  username: string;
  role: UserRole;
  salt: string; // base64
  hash: string; // base64, scrypt(password, salt)
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  username: string;
  role: UserRole;
  source: 'env' | 'file';
  createdAt?: string;
  updatedAt?: string;
}

const USERNAME_PATTERN = /^[A-Za-z0-9._@-]{2,64}$/;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 256;
const MAX_USERS = 200;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

function usersPath(): string {
  return path.resolve(process.cwd(), process.env.USERS_PATH || './data/users.json');
}

let cache: StoredUser[] | null = null;
let cacheMtime = -1;

function readAll(): StoredUser[] {
  const p = usersPath();
  let mtime = 0;
  try {
    mtime = fs.statSync(p).mtimeMs;
  } catch {
    cache = [];
    cacheMtime = 0;
    return cache;
  }
  // Re-read when the file changes on disk (hand edits apply without a restart)
  if (cache && mtime === cacheMtime) return cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.users) ? parsed.users : [];
    cache = list.filter(
      (u: any) =>
        u && typeof u.username === 'string' && USERNAME_PATTERN.test(u.username) && isUserRole(u.role) &&
        typeof u.salt === 'string' && typeof u.hash === 'string'
    );
  } catch (err: any) {
    console.error('[USERS] Could not read', p, '-', err?.message || err);
    cache = [];
  }
  cacheMtime = mtime;
  return cache!;
}

function writeAll(users: StoredUser[]) {
  const p = usersPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ users }, null, 2), { encoding: 'utf-8', mode: 0o600 });
  try {
    fs.renameSync(tmp, p);
  } catch {
    fs.writeFileSync(p, JSON.stringify({ users }, null, 2), { encoding: 'utf-8', mode: 0o600 });
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
  cache = users;
  try {
    cacheMtime = fs.statSync(p).mtimeMs;
  } catch {
    cacheMtime = -1;
  }
}

function hashPassword(password: string, salt: Buffer): Buffer {
  return crypto.scryptSync(password, salt, 32, SCRYPT);
}

// Used for unknown usernames so a failed sign-in takes as long as a real one
const DUMMY_SALT = crypto.randomBytes(16);
const DUMMY_HASH = hashPassword('dummy-password-for-timing', DUMMY_SALT);

export function envAdminUsername(): string {
  return (process.env.APP_ADMIN_USER || 'admin').trim();
}

export function validatePassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new HttpError(400, `Passwords must be at least ${MIN_PASSWORD} characters.`);
  }
  if (password.length > MAX_PASSWORD) throw new HttpError(400, 'Password is too long.');
  return password;
}

function validateUsername(username: unknown): string {
  const u = typeof username === 'string' ? username.trim() : '';
  if (!USERNAME_PATTERN.test(u)) {
    throw new HttpError(400, 'Usernames are 2-64 characters: letters, digits, dot, dash, underscore or @.');
  }
  return u;
}

function findIndex(users: StoredUser[], username: string): number {
  const lower = username.toLowerCase();
  return users.findIndex(u => u.username.toLowerCase() === lower);
}

/** Returns the role if the username/password match a stored account, otherwise null. */
export function verifyFileUser(username: string, password: string): { username: string; role: UserRole } | null {
  const users = readAll();
  const i = findIndex(users, username.trim());
  if (i < 0) {
    crypto.timingSafeEqual(hashPassword(password, DUMMY_SALT), DUMMY_HASH);
    return null;
  }
  const u = users[i];
  const expected = Buffer.from(u.hash, 'base64');
  const actual = hashPassword(password, Buffer.from(u.salt, 'base64'));
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  return { username: u.username, role: u.role };
}

/** Current role of a stored account (null when it does not exist). */
export function getFileUserRole(username: string): UserRole | null {
  const users = readAll();
  const i = findIndex(users, username);
  return i >= 0 ? users[i].role : null;
}

export function listUsers(): PublicUser[] {
  const env: PublicUser = { username: envAdminUsername(), role: 'admin', source: 'env' };
  return [
    env,
    ...readAll().map(u => ({ username: u.username, role: u.role, source: 'file' as const, createdAt: u.createdAt, updatedAt: u.updatedAt }))
  ];
}

export function addUser(input: { username: unknown; password: unknown; role: unknown }): PublicUser[] {
  const username = validateUsername(input.username);
  const password = validatePassword(input.password);
  if (!isUserRole(input.role)) throw new HttpError(400, 'Choose a valid role.');
  if (username.toLowerCase() === envAdminUsername().toLowerCase()) {
    throw new HttpError(409, 'That username is the administrator account from the .env file.');
  }
  const users = [...readAll()];
  if (findIndex(users, username) >= 0) throw new HttpError(409, 'A user with that name already exists.');
  if (users.length >= MAX_USERS) throw new HttpError(400, `At most ${MAX_USERS} users are supported.`);
  const salt = crypto.randomBytes(16);
  const now = new Date().toISOString();
  users.push({
    username,
    role: input.role,
    salt: salt.toString('base64'),
    hash: hashPassword(password, salt).toString('base64'),
    createdAt: now,
    updatedAt: now
  });
  writeAll(users);
  return listUsers();
}

export function updateUser(usernameRaw: string, changes: { role?: unknown; password?: unknown }): PublicUser[] {
  if (usernameRaw.toLowerCase() === envAdminUsername().toLowerCase()) {
    throw new HttpError(400, 'The .env administrator is changed in the .env file (APP_ADMIN_USER / APP_ADMIN_PASSWORD).');
  }
  const users = [...readAll()];
  const i = findIndex(users, usernameRaw);
  if (i < 0) throw new HttpError(404, 'User not found.');
  const u = { ...users[i] };
  if (changes.role !== undefined) {
    if (!isUserRole(changes.role)) throw new HttpError(400, 'Choose a valid role.');
    u.role = changes.role;
  }
  if (changes.password !== undefined) {
    const password = validatePassword(changes.password);
    const salt = crypto.randomBytes(16);
    u.salt = salt.toString('base64');
    u.hash = hashPassword(password, salt).toString('base64');
  }
  u.updatedAt = new Date().toISOString();
  users[i] = u;
  writeAll(users);
  return listUsers();
}

export function deleteUser(usernameRaw: string): PublicUser[] {
  if (usernameRaw.toLowerCase() === envAdminUsername().toLowerCase()) {
    throw new HttpError(400, 'The .env administrator cannot be deleted here.');
  }
  const users = [...readAll()];
  const i = findIndex(users, usernameRaw);
  if (i < 0) throw new HttpError(404, 'User not found.');
  users.splice(i, 1);
  writeAll(users);
  return listUsers();
}

/** Test helper */
export function resetUserCache() {
  cache = null;
  cacheMtime = -1;
}
