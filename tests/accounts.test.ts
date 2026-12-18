/**
 * December 2026: user accounts, server-enforced roles and sessions that survive a restart.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'costlens-accounts-'));
process.env.USERS_PATH = path.join(tmp, 'users.json');
process.env.SESSION_STORE_PATH = path.join(tmp, 'sessions.json');
process.env.APP_ADMIN_PASSWORD = 'accounts-admin-pass';

const { app } = await import('../server/index.js');
const { setDemoMode } = await import('../server/aws/costExplorerService.js');
const { resetAllRateLimiters } = await import('../server/security/rateLimiter.js');
const auth = await import('../server/security/auth.js');
const { isApiAllowed } = await import('../shared/roles.js');

let server: Server;
let base = '';
let adminToken = '';

async function login(username: string, password: string) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return { status: res.status, body: await res.json() };
}

function call(token: string, method: string, p: string, body?: unknown) {
  return fetch(`${base}/api${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function addUser(username: string, role: string, password = 'a-long-password-1') {
  const res = await call(adminToken, 'POST', '/auth/users', { username, password, role });
  expect(res.status).toBe(200);
  return (await login(username, password)).body.token as string;
}

beforeAll(async () => {
  setDemoMode(true);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  resetAllRateLimiters();
  adminToken = (await login('admin', 'accounts-admin-pass')).body.token;
});

beforeEach(() => resetAllRateLimiters());

afterAll(() => {
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('user accounts', () => {
  it('an administrator adds a user who can then sign in with their own role', async () => {
    const token = await addUser('priya.finance', 'finance');
    expect(token).toBeTruthy();
    const verify = await fetch(`${base}/api/auth/verify`, { headers: { Authorization: `Bearer ${token}` } });
    expect(await verify.json()).toMatchObject({ valid: true, username: 'priya.finance', role: 'finance' });
  });

  it('stores only password hashes, never the password', () => {
    const raw = fs.readFileSync(process.env.USERS_PATH!, 'utf-8');
    expect(raw).not.toContain('a-long-password-1');
    expect(raw).toContain('"hash"');
  });

  it('rejects short passwords, duplicates and the .env admin name', async () => {
    expect((await call(adminToken, 'POST', '/auth/users', { username: 'shorty', password: 'short', role: 'viewer' })).status).toBe(400);
    expect((await call(adminToken, 'POST', '/auth/users', { username: 'priya.finance', password: 'another-long-one', role: 'viewer' })).status).toBe(409);
    expect((await call(adminToken, 'POST', '/auth/users', { username: 'ADMIN', password: 'another-long-one', role: 'viewer' })).status).toBe(409);
    expect((await call(adminToken, 'POST', '/auth/users', { username: 'x y', password: 'another-long-one', role: 'viewer' })).status).toBe(400);
  });

  it('a wrong password does not sign in', async () => {
    expect((await login('priya.finance', 'wrong-password')).status).toBe(401);
  });
});

describe('roles are enforced by the server', () => {
  it('viewer: overview and departments yes; bill, inventory and any change no', async () => {
    const t = await addUser('vera.viewer', 'viewer');
    expect((await call(t, 'GET', '/cost/overview')).status).toBe(200);
    expect((await call(t, 'GET', '/cost/departments')).status).toBe(200);
    expect((await call(t, 'GET', '/cost/invoice')).status).toBe(403);
    expect((await call(t, 'GET', '/inventory/resources')).status).toBe(403);
    expect((await call(t, 'POST', '/cost/departments/assign', { resourceId: 'i-1', departmentId: 'dept-eng' })).status).toBe(403);
    expect((await call(t, 'POST', '/auth/profile', { demoMode: false })).status).toBe(403);
    expect((await call(t, 'GET', '/auth/users')).status).toBe(403);
    const denied = await call(t, 'GET', '/cost/invoice');
    expect((await denied.json()).error).toMatch(/Executive Viewer/);
  });

  it('finance: may change department rules, may not touch AWS settings or users', async () => {
    const t = (await login('priya.finance', 'a-long-password-1')).body.token;
    expect((await call(t, 'GET', '/cost/invoice')).status).toBe(200);
    expect((await call(t, 'POST', '/cost/departments/config', {})).status).toBe(400); // allowed, invalid body
    expect((await call(t, 'GET', '/inventory/activity')).status).toBe(403);
    expect((await call(t, 'POST', '/auth/credentials', {})).status).toBe(403);
    expect((await call(t, 'GET', '/security/audit')).status).toBe(403);
  });

  it('devops: inventory and settings view yes; settings changes no', async () => {
    const t = await addUser('dev.ops', 'devops');
    expect((await call(t, 'GET', '/inventory/resources')).status).toBe(200);
    expect((await call(t, 'GET', '/security/audit')).status).toBe(200);
    expect((await call(t, 'POST', '/auth/profile', { demoMode: true })).status).toBe(403);
    expect((await call(t, 'DELETE', '/auth/credentials')).status).toBe(403);
    expect((await call(t, 'POST', '/cost/departments/config', {})).status).toBe(403);
  });

  it('unknown endpoints are administrator-only (deny by default)', () => {
    expect(isApiAllowed('finance', 'GET', '/some/new/endpoint')).toBe(false);
    expect(isApiAllowed('admin', 'GET', '/some/new/endpoint')).toBe(true);
    expect(isApiAllowed('viewer', 'GET', '/COST/OVERVIEW/')).toBe(true);
  });

  it('a role change applies to an open session at once', async () => {
    const t = await addUser('mover', 'viewer');
    expect((await call(t, 'GET', '/cost/invoice')).status).toBe(403);
    expect((await call(adminToken, 'PATCH', '/auth/users/mover', { role: 'finance' })).status).toBe(200);
    expect((await call(t, 'GET', '/cost/invoice')).status).toBe(200);
  });

  it('deleting a user ends their sessions', async () => {
    const t = await addUser('leaver', 'viewer');
    expect((await call(adminToken, 'DELETE', '/auth/users/leaver')).status).toBe(200);
    expect((await call(t, 'GET', '/cost/overview')).status).toBe(401);
    expect((await login('leaver', 'a-long-password-1')).status).toBe(401);
  });
});

describe('passwords', () => {
  it('a user changes their own password; other devices are signed out, this one stays', async () => {
    const pw = 'first-password-1';
    const deviceA = await addUser('changer', 'viewer', pw);
    const deviceB = (await login('changer', pw)).body.token;
    expect((await call(deviceA, 'POST', '/auth/password', { currentPassword: 'nope', newPassword: 'second-password-2' })).status).toBe(400);
    expect((await call(deviceA, 'POST', '/auth/password', { currentPassword: pw, newPassword: 'second-password-2' })).status).toBe(200);
    expect((await call(deviceA, 'GET', '/cost/overview')).status).toBe(200);
    expect((await call(deviceB, 'GET', '/cost/overview')).status).toBe(401);
    expect((await login('changer', 'second-password-2')).status).toBe(200);
  });

  it('the .env administrator changes the password in .env, not in the app', async () => {
    expect((await call(adminToken, 'POST', '/auth/password', { currentPassword: 'accounts-admin-pass', newPassword: 'whatever-long-1' })).status).toBe(400);
    expect((await call(adminToken, 'PATCH', '/auth/users/admin', { role: 'viewer' })).status).toBe(400);
  });

  it('an administrator password reset signs the user out', async () => {
    const t = await addUser('resetme', 'viewer');
    expect((await call(adminToken, 'PATCH', '/auth/users/resetme', { password: 'brand-new-password' })).status).toBe(200);
    expect((await call(t, 'GET', '/cost/overview')).status).toBe(401);
  });
});

describe('sessions survive a restart', () => {
  it('keeps hashed tokens on disk and accepts them after reloading', async () => {
    const t = await addUser('stayer', 'viewer');
    const raw = fs.readFileSync(process.env.SESSION_STORE_PATH!, 'utf-8');
    expect(raw).not.toContain(t); // only SHA-256 hashes are stored
    auth.reloadSessions(); // what a server restart does
    expect((await call(t, 'GET', '/cost/overview')).status).toBe(200);
  });

  it('a logged-out token stays invalid after a restart', async () => {
    const t = (await login('stayer', 'a-long-password-1')).body.token;
    await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${t}` } });
    auth.reloadSessions();
    expect((await call(t, 'GET', '/cost/overview')).status).toBe(401);
  });
});
