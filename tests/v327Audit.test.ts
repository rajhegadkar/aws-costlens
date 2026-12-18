/**
 * Regression tests for the December 2026 audit fixes.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { LookupEventsCommand } from '@aws-sdk/client-cloudtrail';
import { app } from '../server/index.js';
import { CostExplorerService, setDemoMode } from '../server/aws/costExplorerService.js';
import { InventoryService } from '../server/aws/inventoryService.js';
import { globalCache } from '../server/cache/fileCache.js';
import { authenticateUser } from '../server/security/auth.js';
import { resetAllRateLimiters } from '../server/security/rateLimiter.js';
import { installFakeAws, uninstallFakeAws, mocks } from './fixtures/fakeAws.js';

let server: Server;
let base = '';
let token = '';

beforeAll(async () => {
  setDemoMode(true);
  resetAllRateLimiters();
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const prevPw = process.env.APP_ADMIN_PASSWORD;
  process.env.APP_ADMIN_PASSWORD = 'audit-test-password';
  token = authenticateUser(process.env.APP_ADMIN_USER || 'admin', 'audit-test-password').token!;
  process.env.APP_ADMIN_PASSWORD = prevPw;
});

afterAll(() => {
  server?.close();
});

const get = (path: string) => fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });

describe('route parameters are decoded once', () => {
  it('a literal % in a service name is a clean 404, not a 500', async () => {
    const res = await get('/api/cost/services/100%25');
    expect(res.status).toBe(404);
  });

  it('a literal % in a category is a clean 400, not a 500', async () => {
    const res = await get('/api/cost/categories/100%25');
    expect(res.status).toBe(400);
  });

  it('normal encoded names still work', async () => {
    const res = await get(`/api/cost/services/${encodeURIComponent('Amazon Elastic Compute Cloud - Compute')}`);
    expect(res.status).toBe(200);
    const cat = await get(`/api/cost/categories/${encodeURIComponent('AI & ML')}`);
    expect(cat.status).toBe(200);
  });
});

describe('API responses are never cached', () => {
  it('sends Cache-Control: no-store on API responses, including login', async () => {
    const data = await get('/api/cost/overview');
    expect(data.headers.get('cache-control')).toBe('no-store');
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nobody', password: 'wrong' })
    });
    expect(login.headers.get('cache-control')).toBe('no-store');
  });
});

describe('activity limit', () => {
  it('demo activity honours ?limit=', async () => {
    const res = await get('/api/inventory/activity?limit=1');
    const body = await res.json();
    expect(body.events.length).toBe(1);
  });
});

describe('CloudTrail lookups stay within the AWS limit of 50 events per call', () => {
  beforeAll(() => {
    installFakeAws();
    setDemoMode(false);
    CostExplorerService.clearAuthCache();
    globalCache.invalidate();
  });
  afterAll(() => {
    uninstallFakeAws();
    setDemoMode(true);
    CostExplorerService.clearAuthCache();
    globalCache.invalidate();
  });

  it('pages through NextToken instead of asking for more than 50 at once', async () => {
    const ct = mocks[5];
    const seen: number[] = [];
    let call = 0;
    ct.on(LookupEventsCommand).callsFake((input: any) => {
      seen.push(input.MaxResults);
      if (input.MaxResults > 50) {
        const e: any = new Error('MaxResults must be between 1 and 50');
        e.name = 'InvalidMaxResultsException';
        throw e;
      }
      call++;
      const events = Array.from({ length: input.MaxResults }, (_, i) => ({
        EventId: `e${call}-${i}`,
        EventName: 'DescribeInstances',
        Username: 'tester',
        EventTime: new Date('2026-12-01T00:00:00Z')
      }));
      return { Events: events, NextToken: call < 5 ? `t${call}` : undefined };
    });

    const result = await InventoryService.getCloudTrailActivity(60);
    expect(result.events.length).toBe(60);
    expect(Math.max(...seen)).toBeLessThanOrEqual(50);
    expect(seen).toEqual([50, 10]);
  });
});
