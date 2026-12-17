import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { app } from '../server/index.js';
import {
  setDemoMode,
  monthCacheKey,
  currentUtcMonthKey,
  periodTtl,
  searchWordRegex
} from '../server/aws/costExplorerService.js';
import { resetAllRateLimiters } from '../server/security/rateLimiter.js';
import { authenticateUser } from '../server/security/auth.js';
import { escapeCsvCell } from '../shared/csv.js';

let server: Server;
let base = '';
let token = '';

beforeAll(async () => {
  setDemoMode(true);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const prevPw = process.env.APP_ADMIN_PASSWORD;
  process.env.APP_ADMIN_PASSWORD = 'v326-test-password';
  token = authenticateUser(process.env.APP_ADMIN_USER || 'admin', 'v326-test-password').token!;
  process.env.APP_ADMIN_PASSWORD = prevPw;
});

afterAll(() => {
  server?.close();
});

describe('v3.2.6 CSV cells', () => {
  it('keeps negative amounts and percentages numeric (credits, decreases)', () => {
    expect(escapeCsvCell('-12.50')).toBe('"-12.50"');
    expect(escapeCsvCell('-5.2%')).toBe('"-5.2%"');
    expect(escapeCsvCell('+3')).toBe('"+3"');
    expect(escapeCsvCell(-7.25)).toBe('-7.25');
  });

  it('still neutralises spreadsheet formulas and quotes', () => {
    expect(escapeCsvCell('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(escapeCsvCell('-1+2')).toBe('"\'-1+2"');
    expect(escapeCsvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
    expect(escapeCsvCell('Web, "Marketing"')).toBe('"Web, ""Marketing"""');
  });
});

describe('v3.2.6 search keywords match whole words', () => {
  it('does not treat "maintenance" or "detail" as AI, or "ship" as IP', () => {
    expect(searchWordRegex('ai').test('maintenance cost')).toBe(false);
    expect(searchWordRegex('ai').test('show detail')).toBe(false);
    expect(searchWordRegex('ip').test('ship')).toBe(false);
    expect(searchWordRegex('who').test('whole bill')).toBe(false);
  });

  it('still finds the intended words, including plurals of longer words', () => {
    expect(searchWordRegex('ai').test('bedrock ai spend')).toBe(true);
    expect(searchWordRegex('tag').test('cost by tags')).toBe(true);
    expect(searchWordRegex('instance').test('running instances')).toBe(true);
    expect(searchWordRegex('who').test('who changed it')).toBe(true);
  });
});

describe('v3.2.6 month cache keys and lifetimes', () => {
  it('uses one key for "current", no month and the current YYYY-MM', () => {
    const cur = currentUtcMonthKey();
    expect(monthCacheKey(undefined)).toBe(cur);
    expect(monthCacheKey('current')).toBe(cur);
    expect(monthCacheKey(cur)).toBe(cur);
    expect(monthCacheKey('2025-01')).toBe('2025-01');
  });

  it('never reuses a closed-month entry written before the month ended', () => {
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const prevKey = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    expect(periodTtl(prevKey)).toBeLessThanOrEqual(Date.now() - monthStart + 1000);
    expect(periodTtl(undefined)).toBeGreaterThan(0);
  });
});

describe('v3.2.6 ?month= validation', () => {
  const get = (q: string) => {
    resetAllRateLimiters();
    return fetch(`${base}/api/cost/services${q}`, { headers: { Authorization: `Bearer ${token}` } });
  };

  it('rejects malformed, repeated and future months with 400', async () => {
    expect((await get('?month=banana')).status).toBe(400);
    expect((await get('?month=2026-13')).status).toBe(400);
    expect((await get('?month=2026-01&month=2026-02')).status).toBe(400);
    expect((await get('?month=2999-01')).status).toBe(400);
  });

  it('accepts current, the current month and earlier months', async () => {
    expect((await get('?month=current')).status).toBe(200);
    expect((await get(`?month=${currentUtcMonthKey()}`)).status).toBe(200);
    expect((await get('')).status).toBe(200);
  });
});
