import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from '../server/index.js';
import { setDemoMode } from '../server/aws/costExplorerService.js';
import { resetAllRateLimiters } from '../server/security/rateLimiter.js';
import { authenticateUser } from '../server/security/auth.js';
import {
  validateCredentialInput,
  setAppCredentials,
  clearAppCredentials,
  getAppCredentials,
  getCredentialSummary,
  setCredentialVerifier,
  resetCredentialStore
} from '../server/aws/credentialStore.js';
import { getClientConfig, getCredentialSource } from '../server/aws/awsClients.js';
import { HttpError } from '../server/http.js';

// AWS documentation example values (not real credentials)
const KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

let tmpDir = '';
let storeFile = '';
let server: Server;
let base = '';

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'costlens-creds-'));
  storeFile = path.join(tmpDir, 'aws-credentials.enc.json');
  process.env.CREDENTIAL_STORE_PATH = storeFile;
  process.env.APP_ADMIN_PASSWORD = 'test-admin-passphrase-123';
  setCredentialVerifier(async creds => {
    if (creds.secretAccessKey.startsWith('bad')) {
      throw new HttpError(400, 'AWS rejected these credentials (InvalidClientTokenId). Check the key, secret and that the key is active.');
    }
    return { accountId: '111122223333', arn: 'arn:aws:iam::111122223333:user/costlens-readonly' };
  });
  server = app.listen(0, '0.0.0.0');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
  clearAppCredentials();
  setCredentialVerifier(null);
  delete process.env.CREDENTIAL_STORE_PATH;
  delete process.env.APP_ADMIN_PASSWORD;
  setDemoMode(true);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetAllRateLimiters();
});

describe('access key input validation', () => {
  it('accepts a well-formed long-term key', () => {
    expect(validateCredentialInput({ accessKeyId: KEY_ID, secretAccessKey: SECRET, region: 'ap-south-1' }).region).toBe('ap-south-1');
  });

  it('rejects malformed keys, missing session tokens and bad regions', () => {
    expect(() => validateCredentialInput({ accessKeyId: 'AKIA123', secretAccessKey: SECRET })).toThrow(/20 characters/);
    expect(() => validateCredentialInput({ accessKeyId: KEY_ID, secretAccessKey: 'short' })).toThrow(/40 characters/);
    expect(() => validateCredentialInput({ accessKeyId: 'ASIAIOSFODNN7EXAMPLE', secretAccessKey: SECRET })).toThrow(/Session Token/);
    expect(() => validateCredentialInput({ accessKeyId: KEY_ID, secretAccessKey: SECRET, region: 'mars-1' })).toThrow(/Region/);
  });
});

describe('credential store', () => {
  it('keeps keys in memory only when remember is false', async () => {
    await setAppCredentials({ accessKeyId: KEY_ID, secretAccessKey: SECRET }, false);
    expect(fs.existsSync(storeFile)).toBe(false);
    expect(getAppCredentials()?.accessKeyId).toBe(KEY_ID);
    expect(getCredentialSource()).toBe('app-access-key');
    expect(getClientConfig().credentials.secretAccessKey).toBe(SECRET);
    clearAppCredentials();
    expect(getAppCredentials()).toBeNull();
  });

  it('saves keys encrypted, reloads them, and ignores them if the admin password changes', async () => {
    await setAppCredentials({ accessKeyId: KEY_ID, secretAccessKey: SECRET, region: 'ap-south-1' }, true);
    const raw = fs.readFileSync(storeFile, 'utf-8');
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(KEY_ID);

    resetCredentialStore();
    expect(getAppCredentials()?.secretAccessKey).toBe(SECRET);
    expect(getCredentialSummary().remembered).toBe(true);

    resetCredentialStore();
    process.env.APP_ADMIN_PASSWORD = 'a-different-passphrase-456';
    expect(getAppCredentials()).toBeNull();
    process.env.APP_ADMIN_PASSWORD = 'test-admin-passphrase-123';
    resetCredentialStore();
    clearAppCredentials();
    expect(fs.existsSync(storeFile)).toBe(false);
  });

  it('summary never contains the secret', async () => {
    await setAppCredentials({ accessKeyId: KEY_ID, secretAccessKey: SECRET }, false);
    const s = JSON.stringify(getCredentialSummary());
    expect(s).not.toContain(SECRET);
    expect(s).not.toContain(KEY_ID);
    expect(getCredentialSummary().accessKeyIdMasked).toBe('AKIA…MPLE');
    clearAppCredentials();
  });
});

describe('credentials API', () => {
  const authHeaders = () => {
    const { token } = authenticateUser('admin', 'test-admin-passphrase-123');
    return { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  };

  it('requires login', async () => {
    const r = await fetch(`${base}/api/auth/credentials`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessKeyId: KEY_ID, secretAccessKey: SECRET })
    });
    expect(r.status).toBe(401);
  });

  it('connects, returns only a masked key, then removes it', async () => {
    const headers = authHeaders();
    const r = await fetch(`${base}/api/auth/credentials`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ accessKeyId: KEY_ID, secretAccessKey: SECRET, region: 'ap-south-1', remember: false })
    });
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text).credentials.accountId).toBe('111122223333');

    const g = await (await fetch(`${base}/api/auth/credentials`, { headers })).json();
    expect(g.configured).toBe(true);
    expect(g.accessKeyIdMasked).toBe('AKIA…MPLE');

    const d = await fetch(`${base}/api/auth/credentials`, { method: 'DELETE', headers });
    expect(d.status).toBe(200);
    expect(getAppCredentials()).toBeNull();
  });

  it('returns a clear 400 when AWS rejects the key', async () => {
    const r = await fetch(`${base}/api/auth/credentials`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ accessKeyId: KEY_ID, secretAccessKey: 'bad' + SECRET.slice(3) })
    });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/InvalidClientTokenId/);
    expect(getAppCredentials()).toBeNull();
  });

  it('refuses keys sent from another machine over plain HTTP', async () => {
    const lanIp = Object.values(os.networkInterfaces())
      .flat()
      .find(n => n && n.family === 'IPv4' && !n.internal)?.address;
    if (!lanIp) return; // no non-loopback interface in this environment
    const port = (server.address() as AddressInfo).port;
    const r = await fetch(`http://${lanIp}:${port}/api/auth/credentials`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ accessKeyId: KEY_ID, secretAccessKey: SECRET })
    });
    expect(r.status).toBe(403);
    expect(getAppCredentials()).toBeNull();
  });
});
