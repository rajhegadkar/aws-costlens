import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, assertSafeToListen } from '../server/index.js';
import { setDemoMode, getDatePeriods } from '../server/aws/costExplorerService.js';
import { resetAllRateLimiters } from '../server/security/rateLimiter.js';
import { authenticateUser, invalidateToken, verifyToken } from '../server/security/auth.js';
import { DepartmentService } from '../server/aws/departmentService.js';
import { BoardroomPdfService } from '../server/reports/boardroomPdfService.js';
import { FileCache } from '../server/cache/fileCache.js';
import { escapeHtml, HttpError, LiveDataUnavailableError } from '../server/http.js';

let server: Server;
let base = '';
let tmpDir = '';
let originalConfigPath = '';

beforeAll(async () => {
  setDemoMode(true);
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'costlens-v31-'));
  originalConfigPath = (DepartmentService as any).configFilePath;
  (DepartmentService as any).configFilePath = path.join(tmpDir, 'department-config.json');
  (DepartmentService as any).cachedDefinitions = null;
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
  (DepartmentService as any).configFilePath = originalConfigPath;
  (DepartmentService as any).cachedDefinitions = null;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('S1: authentication cannot be bypassed by path casing', () => {
  for (const p of ['/api/cost/overview', '/API/cost/overview', '/Api/cost/overview', '/api/COST/overview', '/API/security/audit']) {
    it(`GET ${p} without a token returns 401`, async () => {
      resetAllRateLimiters();
      const r = await fetch(base + p);
      expect([401, 404]).toContain(r.status);
      const body = await r.text();
      expect(body).not.toMatch(/currentMonthSpend|approvedOperations/);
    });
  }

  it('POST /API/cost/departments/config without a token is rejected and writes nothing', async () => {
    const r = await fetch(`${base}/API/cost/departments/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ departments: [{ id: 'x', name: 'x' }] })
    });
    expect([401, 404]).toContain(r.status);
    expect(fs.existsSync(path.join(tmpDir, 'department-config.json'))).toBe(false);
  });

  it('a valid Bearer token still works, a ?token= query does not', async () => {
    resetAllRateLimiters();
    const { token } = authenticateUser('admin', 'admin123');
    const ok = await fetch(`${base}/api/cost/months`, { headers: { authorization: `Bearer ${token}` } });
    expect(ok.status).toBe(200);
    const viaQuery = await fetch(`${base}/api/cost/months?token=${token}`);
    expect(viaQuery.status).toBe(401);
  });

  it('unauthenticated /health exposes no internal stats', async () => {
    const body = await (await fetch(`${base}/health`)).json();
    expect(body.status).toBe('healthy');
    expect(body.cache).toBeUndefined();
  });

  it('sends a Content-Security-Policy header', async () => {
    const r = await fetch(`${base}/health`);
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
  });
});

describe('S3: sessions', () => {
  it('a logged-out token stays invalid', () => {
    const { token } = authenticateUser('admin', 'admin123');
    expect(verifyToken(token!).valid).toBe(true);
    invalidateToken(token!);
    expect(verifyToken(token!).valid).toBe(false);
  });

  it('forged HMAC-style tokens are not accepted', () => {
    const forged = Buffer.from('YWRtaW4:1700000000000:abcd:deadbeef').toString('base64url');
    expect(verifyToken(forged).valid).toBe(false);
  });
});

describe('S4: login rate limit ignores spoofed X-Forwarded-For', () => {
  it('returns 429 after 15 attempts even with rotating headers', async () => {
    resetAllRateLimiters();
    const statuses: number[] = [];
    for (let i = 0; i < 18; i++) {
      const r = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${i}` },
        body: JSON.stringify({ username: 'admin', password: `wrong-${i}` })
      });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 15).every(s => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    resetAllRateLimiters();
  });
});

describe('S2: startup safety gate', () => {
  it('refuses to listen on the network with the default password', () => {
    vi.stubEnv('APP_ADMIN_PASSWORD', 'admin123');
    expect(() => assertSafeToListen('0.0.0.0')).toThrow(/Refusing to start/);
    expect(() => assertSafeToListen('127.0.0.1')).not.toThrow();
    vi.stubEnv('APP_ADMIN_PASSWORD', 'a-long-and-unique-passphrase');
    expect(() => assertSafeToListen('0.0.0.0')).not.toThrow();
    vi.unstubAllEnvs();
  });
});

describe('S6: department config validation', () => {
  it('rejects a department without a name, bad ids, unknown match types and bad budgets', () => {
    expect(() => DepartmentService.validateDefinitions([{ id: 'a' }])).toThrow(HttpError);
    expect(() => DepartmentService.validateDefinitions([{ id: '../x', name: 'X' }])).toThrow(/id may only/);
    expect(() =>
      DepartmentService.validateDefinitions([{ id: 'a', name: 'A', allocationRules: [{ matchType: 'regex', pattern: '.*' }] }])
    ).toThrow(/matchType/);
    expect(() => DepartmentService.validateDefinitions([{ id: 'a', name: 'A', budget: -5 }])).toThrow(/budget/);
    expect(() => DepartmentService.validateDefinitions([{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }])).toThrow(/Duplicate/);
  });

  it('normalises a valid department and fills allocationRules', () => {
    const [d] = DepartmentService.validateDefinitions([{ id: 'dept-1', name: '  Sales  ', color: 'blue' }]);
    expect(d.name).toBe('Sales');
    expect(d.allocationRules).toEqual([]);
  });

  it('API returns 400 for invalid config and the report keeps working', async () => {
    resetAllRateLimiters();
    const { token } = authenticateUser('admin', 'admin123');
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    const bad = await fetch(`${base}/api/cost/departments/config`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ departments: [{ id: 'a', name: 'broken', allocationRules: 'nope' }] })
    });
    expect(bad.status).toBe(400);
    const report = await fetch(`${base}/api/cost/departments`, { headers });
    expect(report.status).toBe(200);
  });

  it('a hand-corrupted config file does not crash the loader', () => {
    fs.writeFileSync((DepartmentService as any).configFilePath, JSON.stringify([{ id: 'a', name: 'A' }, null, 5]));
    (DepartmentService as any).cachedDefinitions = null;
    const defs = DepartmentService.getDepartmentDefinitions();
    expect(defs.every(d => Array.isArray(d.allocationRules))).toBe(true);
    fs.rmSync((DepartmentService as any).configFilePath);
    (DepartmentService as any).cachedDefinitions = null;
  });
});

describe('S5 + Q1: executive PDF HTML is escaped and makes no false claims', () => {
  const build = (overrides: Record<string, unknown> = {}) =>
    (BoardroomPdfService as any).buildHtmlDocument({
      overview: null,
      invoice: null,
      wasteReport: null,
      services: [{ serviceName: '<img src=x>', category: 'Compute', currentMonth: 10, percentOfTotal: 100 }],
      billingPeriod: 'November 2026',
      totalBill: 100,
      generatedDate: 'November 11, 2026',
      generatedTime: '10:00 AM',
      bifurcation: {
        departments: [{ departmentId: 'd1', departmentName: '<iframe src="http://169.254.169.254/"></iframe>', totalCost: 60, budget: 50 }],
        totalOfficialBill: 100,
        totalDepartmentAllocated: 60,
        totalSharedPlatform: 40,
        taxesAndCredits: 0,
        reconciliationVariance: 0,
        isReconciled: true,
        balancingAdjustment: 12.5,
        isDemoMode: false,
        sharedPlatformServices: [],
        unallocatedResources: [],
        ...overrides
      }
    });

  it('escapes department and service names', () => {
    const html: string = build();
    expect(html).not.toContain('<iframe src="http://169.254.169.254/">');
    expect(html).toContain('&lt;iframe');
    expect(html).not.toContain('<img src=x>');
  });

  it('discloses the balancing adjustment instead of claiming 100% reconciliation', () => {
    const html: string = build();
    expect(html).not.toMatch(/CERTIFIED|100% Reconciled|100% MATHEMATICALLY|zero variance/i);
    expect(html).toContain('$12.50');
    expect(html).toContain('AWS Cost Explorer');
  });

  it('watermarks demo data', () => {
    expect(build({ isDemoMode: true })).toContain('DEMO DATA');
    expect(build({ isDemoMode: false })).not.toContain('>DEMO DATA<');
  });
});

describe('Q2 / Q3 / M5 helpers', () => {
  it('LiveDataUnavailableError is a 503 with a user-facing message', () => {
    const e = new LiveDataUnavailableError('services');
    expect(e.status).toBe(503);
    expect(e.message).toMatch(/temporarily unavailable/);
  });

  it('billing month uses UTC (1 Dec 02:00 IST is still November in UTC)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T20:30:00Z')); // = 2026-12-01 02:00 IST
    const p = getDatePeriods('current');
    expect(p.currentStart).toBe('2026-11-01');
    vi.useRealTimers();
  });

  it('FileCache is bounded', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'costlens-cache-'));
    const c = new FileCache(dir, 60_000);
    c.setMaxEntries(3);
    for (let i = 0; i < 10; i++) c.set(`k${i}`, i);
    expect(c.getStats().totalEntries).toBe(3);
    expect(c.get('k9')).toBe(9);
    expect(c.get('k0')).toBeNull();
    c.flushSync();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('escapeHtml covers all HTML metacharacters', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });
});
