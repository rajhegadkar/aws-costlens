/**
 * v3.2 live-mode audit harness.
 *
 * Every AWS API the app calls is replaced by a fake built from ONE known ledger of billing rows
 * (usage, credits, refunds, tax, several services/regions/accounts/tags, two months). The live
 * code paths then run unchanged, and every screen's totals are checked against the ledger and
 * against a fake official invoice. Pagination is forced (5 groups per page) to exercise paging.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { CostExplorerService, setDemoMode } from '../server/aws/costExplorerService.js';
import { DepartmentService } from '../server/aws/departmentService.js';
import { ForecastService } from '../server/aws/forecastService.js';
import { globalCache } from '../server/cache/fileCache.js';
import { classifyRecordType, compareWithInvoices, toInvoiceDocument, markDuplicateTaxDocuments } from '../server/aws/invoiceService.js';
import { ACCOUNT, r2, sumWhere, installFakeAws, uninstallFakeAws, setInvoiceDelta, FAKE_INSTANCES, FAKE_BUCKETS, LINKED_ACCOUNT, LINKED_ROLE_ARN, setLinkedRoleAllowed, setS3Failing } from './fixtures/fakeAws.js';
import { InventoryService } from '../server/aws/inventoryService.js';
import type { ResourceCostItemTCO } from '../shared/types.js';
/** direct cost of a line that was billed under `service` (lines can combine EC2, EBS and public IPv4) */
const partOf = (l: ResourceCostItemTCO, service: string) => (l.components || []).filter(c => c.service === service).reduce((a, c) => a + c.amount, 0);
/** the instance-hours part of a line (before data transfer and credits) */
const hoursOf = (l: ResourceCostItemTCO) => (l.components || []).filter(c => c.label === 'Instance hours').reduce((a, c) => a + c.amount, 0);
import { addLinkedRole, getLinkedRoles, removeLinkedRole, clearLinkedRoleCache } from '../server/aws/linkedAccounts.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-11T10:00:00Z'));
  installFakeAws();
  setDemoMode(false);
  CostExplorerService.clearAuthCache();
  globalCache.invalidate();
});

afterAll(() => {
  uninstallFakeAws();
  vi.useRealTimers();
  setDemoMode(true);
  globalCache.invalidate();
});

const NOV = ['2026-11-01', '2026-11-11'] as const; // month-to-date (completed days)
const OCT = ['2026-10-01', '2026-11-01'] as const;

describe('live mode: every screen adds up to the same Cost Explorer net total', () => {
  it('runs in live mode against the fake account', async () => {
    const auth = await CostExplorerService.getAuthStatus(true);
    expect(auth.isDemoMode).toBe(false);
    expect(auth.accountId).toBe(ACCOUNT);
  });

  it('overview, services, regions, accounts and drill-down all equal the ledger net (credits included)', async () => {
    const net = sumWhere(...NOV);
    const ov = await CostExplorerService.getDashboardOverview();
    const svc = await CostExplorerService.getServices();
    const reg = await CostExplorerService.getRegions();
    const acc = await CostExplorerService.getAccounts();
    const tree = await CostExplorerService.getDrillDownTree();
    expect(ov.currentMonthSpend).toBeCloseTo(net, 2);
    expect(r2(svc.reduce((a, s) => a + s.currentMonth, 0))).toBeCloseTo(net, 1);
    expect(r2(reg.reduce((a, s) => a + s.cost, 0))).toBeCloseTo(net, 2);
    expect(r2(acc.reduce((a, s) => a + s.cost, 0))).toBeCloseTo(net, 2);
    expect(tree.cost).toBeCloseTo(net, 1);
    // the EC2 credit is reflected in the EC2 line
    const ec2 = svc.find(s => s.serviceName === 'Amazon Elastic Compute Cloud - Compute')!;
    expect(ec2.currentMonth).toBeCloseTo(sumWhere(...NOV, r => r.service === ec2.serviceName), 1);
  });

  it('a historical month uses the full calendar month', async () => {
    const ov = await CostExplorerService.getDashboardOverview('2026-10');
    expect(ov.currentMonthSpend).toBeCloseTo(sumWhere(...OCT), 2);
  });

  it('daily: today and yesterday are labelled by their real dates', async () => {
    const d = await CostExplorerService.getDailySummary();
    const y = d.dailyPoints.find(p => p.date === '2026-11-10')!;
    expect(y.isYesterday).toBe(true);
    expect(d.yesterdayCost).toBeCloseTo(y.amount, 2);
    expect(d.yesterdayCost).toBeCloseTo(sumWhere('2026-11-10', '2026-11-11'), 2);
    const mtd = d.dailyPoints.filter(p => p.date >= NOV[0] && p.date < NOV[1]).reduce((a, p) => a + p.amount, 0);
    expect(r2(mtd)).toBeCloseTo(r2(sumWhere(...NOV)), 2);
  });

  it('categories never double count: categories + other = drill-down total', async () => {
    const tree = await CostExplorerService.getDrillDownTree();
    const childSum = r2((tree.children || []).reduce((a, c) => a + c.cost, 0));
    expect(childSum).toBeCloseTo(tree.cost, 1);
    const storage = await CostExplorerService.getCategoryDeepDive('Storage');
    expect(storage.services.some(s => s.serviceName === 'EC2 - Other')).toBe(false);
  });
});

describe('live mode: reconciliation with the official AWS invoice', () => {
  it('splits Cost Explorer by record type exactly', async () => {
    const inv = await CostExplorerService.getInvoiceReconciliation('2026-10');
    const ce = inv.costExplorer!;
    expect(ce.netTotal).toBeCloseTo(sumWhere(...OCT), 2);
    expect(ce.tax).toBeCloseTo(sumWhere(...OCT, r => r.recordType === 'Tax'), 2);
    expect(ce.credits).toBeCloseTo(-55, 2);
    expect(ce.refunds).toBeCloseTo(-2.5, 2);
    expect(ce.discounts).toBeCloseTo(-1.2, 2);
    expect(r2(ce.charges + ce.credits + ce.refunds + ce.discounts + ce.tax)).toBeCloseTo(ce.netTotal, 2);
  });

  it('matches the official invoice when the totals agree', async () => {
    setInvoiceDelta(0);
    globalCache.invalidate('official_invoices_');
    const inv = await CostExplorerService.getInvoiceReconciliation('2026-10');
    const off = inv.officialInvoice!;
    expect(off.status).toBe('matched');
    expect(off.invoices).toHaveLength(1); // payment receipt excluded
    expect(off.paymentCurrency).toBe('INR');
    expect(off.variance).toBeCloseTo(0, 2);
    expect(inv.comparison!.find(r => r.component === 'Tax')!.variance).toBeCloseTo(0, 2);
  });

  it('reports the variance when the invoice differs', async () => {
    setInvoiceDelta(3.17);
    globalCache.invalidate('official_invoices_');
    const inv = await CostExplorerService.getInvoiceReconciliation('2026-10');
    expect(inv.officialInvoice!.status).toBe('variance');
    expect(inv.officialInvoice!.variance).toBeCloseTo(3.17, 2);
    expect(inv.officialInvoice!.message).toMatch(/differs from Cost Explorer by 3\.17 USD/);
    setInvoiceDelta(0);
    globalCache.invalidate('official_invoices_');
  });

  it('the open month says the invoice is not issued yet', async () => {
    const inv = await CostExplorerService.getInvoiceReconciliation();
    expect(inv.officialInvoice!.status).toBe('not-issued');
  });
});

describe('live mode: department allocation from cost allocation tags', () => {
  const EC2 = 'Amazon Elastic Compute Cloud - Compute';
  it('lists every inventory resource, uses exact tag totals and adds up to the bill without a plug', async () => {
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    expect(rep.allocationMethod).toBe('tags');
    expect(rep.allocationTagKey).toBe('Project');
    const bill = sumWhere(...OCT);
    expect(rep.totalOfficialBill).toBeCloseTo(bill, 2);
    expect(r2(rep.totalDirectCost + rep.totalSharedNetworkCost + rep.totalSharedPlatform)).toBeCloseTo(bill, 1);
    expect(Math.abs(rep.balancingAdjustment || 0)).toBeLessThan(0.05);
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const ids = new Set(lines.map(l => l.resourceId));
    // every instance (running or stopped) and every bucket is visible, even with a tag key active
    for (const list of Object.values(FAKE_INSTANCES)) for (const i of list) expect(ids.has(i.InstanceId)).toBe(true);
    for (const b of FAKE_BUCKETS) expect(ids.has(b)).toBe(true);
    expect(ids.size).toBe(lines.length); // no duplicate ids
    // the exact Project=portal EC2 total lands on the instance tagged portal
    const portal = lines.find(l => l.resourceId === 'i-portal0001')!;
    expect(hoursOf(portal)).toBeCloseTo(sumWhere(...OCT, r => r.project === 'portal' && r.service === EC2), 2);
    // the ml instance lives in the linked account: without its role, its usage is a line on that account
    const mlTag = lines.find(l => l.resourceId === `usage:USE1:g5.xlarge:${LINKED_ACCOUNT}`)!;
    expect(hoursOf(mlTag)).toBeCloseTo(sumWhere(...OCT, r => r.project === 'ml' && r.service === EC2), 2);
    // all EC2 lines add up to the EC2 bill
    const ec2Sum = r2(lines.reduce((a, l) => a + partOf(l, EC2), 0));
    expect(ec2Sum).toBeCloseTo(sumWhere(...OCT, r => r.service === EC2), 1);
    // no invented resources
    expect(lines.some(l => /nat-092f|prod-corporate-portal-media/.test(l.resourceId))).toBe(false);
  });

  it('a saved manual assignment moves the resource (and its EBS line) to that department', async () => {
    const cfg = DepartmentService.getDepartmentDefinitions();
    const target = cfg.find(d => d.id !== 'unallocated')!;
    const spy = vi.spyOn(DepartmentService, 'getDepartmentDefinitions').mockReturnValue(
      cfg.map(d => (d.id === target.id ? { ...d, allocationRules: [...d.allocationRules, { id: 't1', targetDepartmentId: d.id, matchType: 'resource_id', pattern: 'i-stopped003', priority: 0, description: 't' }] } : d)) as any
    );
    try {
      const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
      const dept = rep.departments.find(d => d.departmentId === target.id)!;
      expect(dept.resources.some(r => r.resourceId === 'i-stopped003')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('live mode: shared costs traced per resource', () => {
  const EC2 = 'Amazon Elastic Compute Cloud - Compute';
  const storeFile = path.join(os.tmpdir(), `costlens-linked-${process.pid}.json`);
  beforeAll(() => {
    process.env.LINKED_ACCOUNTS_PATH = storeFile;
    fs.rmSync(storeFile, { force: true });
  });
  afterAll(() => {
    fs.rmSync(storeFile, { force: true });
    delete process.env.LINKED_ACCOUNTS_PATH;
    clearLinkedRoleCache();
    globalCache.invalidate();
  });

  it('every line has a fully-loaded cost and all of them add up to the bill', async () => {
    globalCache.invalidate();
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const bill = sumWhere(...OCT);
    expect(r2(lines.reduce((a, l) => a + (l.fullyLoadedCost ?? l.totalCost), 0))).toBeCloseTo(bill, 1);
    const deptSum = r2(rep.departments.reduce((a, d) => a + d.fullyLoadedWithPlatformCost, 0) + (rep.unallocatedFullyLoadedCost || 0));
    expect(deptSum).toBeCloseTo(bill, 1);
    // every line's own figures are consistent
    for (const l of lines) {
      if (l.fullyLoadedCost === undefined) continue;
      expect(l.fullyLoadedCost).toBeCloseTo(l.totalCost + (l.allocatedSharedNetwork || 0) + (l.allocatedSharedPlatform || 0) + (l.allocatedTax || 0), 2);
    }
  });

  it('tax follows the account: lines of an untaxed account carry no tax, and all tax is placed', async () => {
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const tax = sumWhere(...OCT, r => r.recordType === 'Tax');
    expect(rep.sharedTracing!.taxTracedByAccount).toBe(true);
    expect(r2(lines.reduce((a, l) => a + (l.allocatedTax || 0), 0))).toBeCloseTo(tax, 2);
    // the linked account (444455556666) pays no tax in the ledger: its EC2 line only carries tax on
    // the share of taxed shared services (CloudWatch, VPC ...) it was allocated, never on its own $620
    const rate = rep.sharedTracing!.accountTaxRates.find(a => a.accountId === ACCOUNT)!.rate;
    const mlTag = lines.find(l => l.resourceId === `usage:USE1:g5.xlarge:${LINKED_ACCOUNT}`)!;
    expect(hoursOf(mlTag)).toBeGreaterThan(600);
    expect(mlTag.allocatedTax || 0).toBeLessThanOrEqual(rate * ((mlTag.allocatedSharedNetwork || 0) + (mlTag.allocatedSharedPlatform || 0)) + 0.05);
    const portal = lines.find(l => l.resourceId === 'i-portal0001')!;
    expect(portal.allocatedTax!).toBeGreaterThan(0);
    expect(rep.sharedTracing!.accountsWithoutInventory).toContain(LINKED_ACCOUNT);
  });

  it('keeps each account\'s resources inside that account\'s spend and puts unlisted usage on its account', async () => {
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const ec2Lines = lines.filter(l => partOf(l, EC2) !== 0);
    // the connected account's EC2 lines never exceed that account's EC2 spend
    const primaryEc2 = r2(ec2Lines.filter(l => l.accountId === ACCOUNT).reduce((a, l) => a + partOf(l, EC2), 0));
    expect(primaryEc2).toBeCloseTo(sumWhere(...OCT, r => r.service === EC2 && r.account === ACCOUNT), 1);
    // the linked account's g5.xlarge usage is recognised as that account's
    expect(lines.find(l => l.resourceId === `usage:USE1:g5.xlarge:${LINKED_ACCOUNT}`)!.accountId).toBe(LINKED_ACCOUNT);
    // the t3.xlarge in the linked account shows up as its own line, on that account, at its exact cost
    const t3x = ec2Lines.find(l => /t3\.xlarge/.test(l.resourceName))!;
    expect(t3x.accountId).toBe(LINKED_ACCOUNT);
    expect(hoursOf(t3x)).toBeCloseTo(sumWhere(...OCT, r => r.usageType === 'EUN1-BoxUsage:t3.xlarge'), 2);
    // the linked account's $50 credit is applied to that account's EC2 lines only
    const credits = r2(lines.reduce((a, l) => a + (l.components || []).filter(c => c.label === 'Credits & discounts' && c.service === EC2).reduce((x, c) => x + c.amount, 0), 0));
    expect(credits).toBeCloseTo(-50, 2);
    expect(lines.filter(l => l.accountId === ACCOUNT).some(l => (l.components || []).some(c => c.label === 'Credits & discounts' && c.service === EC2))).toBe(false);
    expect(t3x.resourceName).toMatch(/resources not listed/);
    expect(t3x.allocatedTax || 0).toBeLessThanOrEqual(0.5); // its account pays no tax
    // EC2 lines still add up to the EC2 bill
    expect(r2(ec2Lines.reduce((a, l) => a + partOf(l, EC2), 0))).toBeCloseTo(sumWhere(...OCT, r => r.service === EC2), 2);
  });

  it('one row per machine: instance hours, its EBS volumes, its public IP and its data transfer, split by category', async () => {
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    expect(lines.some(l => l.resourceId.endsWith(':ebs'))).toBe(false); // folded into the instance rows
    const misc = lines.find(l => l.resourceId === 'i-misc00002')!;
    const labels = misc.components!.map(c => c.label);
    expect(labels).toEqual(expect.arrayContaining(['Instance hours', 'EBS volumes & snapshots', 'Public IPv4 address', 'Data transfer']));
    expect(misc.storageCost).toBeGreaterThan(0);
    expect(misc.networkingCost).toBeGreaterThan(3.72); // IPv4 + data transfer
    // EC2 data transfer of the connected account moved onto its instances, never more than billed
    const dt = r2(lines.reduce((a, l) => a + (l.components || []).filter(c => c.label === 'Data transfer').reduce((x, c) => x + c.amount, 0), 0));
    expect(dt).toBeGreaterThan(0);
    expect(dt).toBeLessThanOrEqual(sumWhere(...OCT, r => r.usageType === 'APS3-DataTransfer-Out-Bytes') + 0.01);
    // every row's categories add up to its direct cost, and its parts add up too
    for (const l of lines) {
      expect(r2(l.computeCost + l.storageCost + l.networkingCost + l.otherCost)).toBeCloseTo(l.totalCost, 2);
      expect(r2((l.components || []).reduce((a, c) => a + c.amount, 0))).toBeCloseTo(l.totalCost, 2);
    }
    // EBS (EC2 - Other) all lands somewhere, and the whole report still matches the bill to the cent
    expect(r2(lines.reduce((a, l) => a + partOf(l, 'EC2 - Other'), 0))).toBeCloseTo(sumWhere(...OCT, r => r.service === 'EC2 - Other'), 2);
    expect(rep.balancingAdjustment || 0).toBe(0);
  });

  it('exact per-resource costs from every tag key, real EBS volumes and bucket sizes', async () => {
    globalCache.invalidate();
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const byId = (id: string) => lines.find(l => l.resourceId === id)!;
    expect(rep.sharedTracing!.tagKeysUsed).toEqual(expect.arrayContaining(['Corporate', 'Project']));
    // jump box: tagged Corporate=jump-box, so its instance hours are exact
    const hours = byId('i-misc00002').components!.find(c => c.label === 'Instance hours')!;
    expect(hours.amount).toBeCloseTo(sumWhere(...OCT, r => r.usageType === 'APS3-BoxUsage:t3.micro'), 2);
    expect(hours.exact).toBe(true);
    // portal: its tagged data volume is priced exactly, the untagged EBS is shared by real volume size
    const ebs = byId('i-portal0001').components!.find(c => c.service === 'EC2 - Other')!;
    expect(ebs.basis).toMatch(/Exact: Cost Explorer EC2 - Other where Corporate=portal-web_EBS/);
    expect(ebs.amount).toBeCloseTo(sumWhere(...OCT, r => r.tags?.Corporate === 'portal-web_EBS'), 2);
    expect(ebs.exact).toBe(true);
    // untagged EBS goes to the untagged volumes at most at their list price (20 GB gp2 = $2.00,
    // 50 GB gp3 = $4.00 a month); what is left (snapshots etc.) stays visible as not attributed
    expect(partOf(byId('i-misc00002'), 'EC2 - Other')).toBeCloseTo(2, 2);
    expect(partOf(byId('vol-free'), 'EC2 - Other')).toBeCloseTo(4, 2);
    const untaggedEbs = sumWhere(...OCT, r => r.service === 'EC2 - Other' && !r.tags);
    expect(partOf(lines.find(l => /^unattributed:EC2 - Other/.test(l.resourceId))!, 'EC2 - Other')).toBeCloseTo(untaggedEbs - 6, 2);
    // the unattached volume is a resource of its own
    expect(byId('vol-free').resourceType).toBe('EBS');
    // bucket with a Corporate tag: exact; the rest of S3 split by stored GB x class price
    const ml = byId('ml-datasets');
    const mlExact = ml.components!.find(c => c.exact)!;
    expect(mlExact.amount).toBeCloseTo(sumWhere(...OCT, r => r.tags?.Corporate === 'ml-datasets'), 2);
    // the account's S3 refund is applied across its S3 lines, including this one
    expect(ml.components!.some(c => c.label === 'Credits & discounts' && c.amount < 0)).toBe(true);
    const logs = partOf(byId('logs-archive'), 'Amazon Simple Storage Service');
    const portalAssets = partOf(byId('portal-assets'), 'Amazon Simple Storage Service');
    expect(logs).toBeGreaterThan(portalAssets * 3); // 500 GB Deep Archive vs 10 GB Standard
    // still exact to the bill
    expect(rep.balancingAdjustment || 0).toBe(0);
    expect(r2(lines.reduce((a, l) => a + (l.fullyLoadedCost ?? l.totalCost), 0))).toBeCloseTo(sumWhere(...OCT), 2);
  });

  it('a failed S3 listing is reported and keeps the last known buckets instead of an empty list', async () => {
    await InventoryService.getInventory(true); // good scan
    setS3Failing(true);
    try {
      const inv = await InventoryService.getInventory(true);
      expect(inv.scanErrors?.[0].part).toBe('s3');
      expect(inv.s3Buckets.map(b => b.name).sort()).toEqual([...FAKE_BUCKETS].sort());
      globalCache.invalidate('department_');
      const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
      expect(rep.sharedTracing!.scanErrors?.[0].reason).toMatch(/TimeoutError/);
    } finally {
      setS3Failing(false);
      await InventoryService.getInventory(true);
    }
  });

  it('the report adds up to the bill to the cent (service totals rounded together)', async () => {
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    expect(rep.balancingAdjustment || 0).toBe(0);
  });

  it('public IPv4 is traced to the running instances that hold an address', async () => {
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const ipv4 = (id: string) => (lines.find(l => l.resourceId === id)!.components || []).filter(c => c.label === 'Public IPv4 address');
    // 31 days x 24 h x $0.005 = $3.72 each, plus a proportional share of the rest of the VPC pool
    expect(rep.sharedTracing!.publicIpv4Traced).toBeCloseTo(7.44, 2);
    // the address is a direct, exact part of the instance's own cost
    expect(ipv4('i-portal0001')[0].amount).toBeCloseTo(3.72, 2);
    expect(ipv4('i-portal0001')[0].exact).toBe(true);
    expect(ipv4('i-misc00002')[0].amount).toBeCloseTo(3.72, 2);
    expect(ipv4('i-stopped003')).toHaveLength(0);
    const vpc = rep.sharedNetworkTraceability.find(n => /virtual private cloud/i.test(n.resourceName))!;
    expect(r2(vpc.departmentAllocations.reduce((a, d) => a + d.allocatedCost, 0))).toBeCloseTo(vpc.totalCost, 2);
  });

  it('a linked read-only role adds the other account\'s resources, tagged with their account', async () => {
    setLinkedRoleAllowed(false);
    await expect(addLinkedRole({ roleArn: LINKED_ROLE_ARN }, ACCOUNT)).rejects.toThrow(/AccessDenied/);
    await expect(addLinkedRole({ roleArn: 'arn:aws:iam::111122223333:role/x' }, ACCOUNT)).rejects.toThrow(/already connected/);
    await expect(addLinkedRole({ roleArn: 'not-an-arn' }, ACCOUNT)).rejects.toThrow(/Role ARN/);
    setLinkedRoleAllowed(true);
    await addLinkedRole({ roleArn: LINKED_ROLE_ARN }, ACCOUNT);
    expect(getLinkedRoles().map(r => r.accountId)).toEqual([LINKED_ACCOUNT]);
    expect(JSON.parse(fs.readFileSync(storeFile, 'utf-8'))[0].roleArn).toBe(LINKED_ROLE_ARN); // only the ARN is stored
    globalCache.invalidate();
    const rep = await DepartmentService.getDepartmentBifurcationReport('2026-10');
    const lines = [...rep.departments.flatMap(d => d.resources), ...rep.unallocatedResources];
    const ml = lines.find(l => l.resourceId === 'i-mlgpu0004')!;
    expect(ml.accountId).toBe(LINKED_ACCOUNT);
    expect(hoursOf(ml)).toBeCloseTo(sumWhere(...OCT, r => r.project === 'ml' && r.service === EC2), 2);
    const rate = rep.sharedTracing!.accountTaxRates.find(a => a.accountId === ACCOUNT)!.rate;
    expect(ml.allocatedTax || 0).toBeLessThanOrEqual(rate * ((ml.allocatedSharedNetwork || 0) + (ml.allocatedSharedPlatform || 0)) + 0.05); // its own account is not taxed
    expect(rep.sharedTracing!.accountsWithoutInventory).not.toContain(LINKED_ACCOUNT);
    removeLinkedRole(LINKED_ACCOUNT);
    expect(getLinkedRoles()).toHaveLength(0);
  });

  it('linked accounts page shows each account\'s own top services', async () => {
    const acc = await CostExplorerService.getAccounts('2026-10');
    const linked = acc.find(a => a.accountId === LINKED_ACCOUNT)!;
    const primary = acc.find(a => a.accountId === ACCOUNT)!;
    expect(linked.topServices.map(t => t.name)).toContain('AWS Lambda');
    expect(primary.topServices.map(t => t.name)).not.toContain('AWS Lambda');
  });
});

describe('live mode: forecast', () => {
  it('uses completed days only and the same projection on every screen', async () => {
    const f = await ForecastService.getForecast();
    expect(f.daysElapsed).toBe(10);
    expect(f.daysInMonth).toBe(30);
    expect(f.currentMonthSpend).toBeCloseTo(sumWhere(...NOV), 2);
    expect(f.previousMonthSpend).toBeCloseTo(sumWhere(...OCT), 1);
    expect(f.projectedMonthEnd).toBeGreaterThan(f.currentMonthSpend);
  });
});

describe('invoice helpers', () => {
  it('classifies AWS record types', () => {
    expect(classifyRecordType('Usage')).toBe('charges');
    expect(classifyRecordType('DiscountedUsage')).toBe('charges');
    expect(classifyRecordType('SavingsPlanNegation')).toBe('charges');
    expect(classifyRecordType('Credit')).toBe('credits');
    expect(classifyRecordType('BundledDiscount')).toBe('discounts');
    expect(classifyRecordType('Tax')).toBe('tax');
  });

  it('treats credit memos as negative and converts with the invoice rate for non-USD invoices', () => {
    const memo = toInvoiceDocument({ InvoiceId: 'CM1', InvoiceType: 'CREDIT_MEMO', BaseCurrencyAmount: { CurrencyCode: 'USD', TotalAmount: '10.00', TotalAmountBeforeTax: '10.00' } } as any)!;
    expect(memo.total).toBe(-10);
    const ce = { currency: 'USD' as const, charges: 100, credits: 0, refunds: 0, discounts: 0, tax: 18, netTotal: 118, recordTypes: [] };
    const doc = { invoiceId: 'X', invoiceType: 'INVOICE', billingEntity: 'AWS', currency: 'INR', totalBeforeTax: 8425, tax: 1516.5, total: 9941.5, discounts: 0, exchangeRate: 84.25 };
    const res = compareWithInvoices(ce, [doc]);
    expect(res.official.status).toBe('matched');
    expect(res.comparison[2].costExplorer).toBeCloseTo(9941.5, 2);
  });

  it('does not count AISPL / Marketplace tax-invoice copies twice (real October 2026 bill shape)', () => {
    const base = { invoiceType: 'INVOICE', currency: 'USD', discounts: 0, issuedDate: '2026-11-01' };
    const aispl = { ...base, billingEntity: 'AWS', invoicingEntity: 'Amazon Web Services India Private Limited' };
    const mp = { ...base, billingEntity: 'AWS_MARKETPLACE', invoicingEntity: 'Amazon Web Services, Inc.' };
    const docs = [
      { ...aispl, invoiceId: 'AIN-A', totalBeforeTax: 278.73, tax: 50.17, total: 328.9, paymentCurrency: 'INR', paymentTotal: 31224.57, exchangeRate: 94.93592 },
      { ...mp, invoiceId: 'IININ-1', totalBeforeTax: 151.62, tax: 27.27, total: 178.89, paymentCurrency: 'INR', paymentTotal: 0, exchangeRate: 94.93592 },
      { ...aispl, invoiceId: '2890419401', dueDate: '2026-11-01', totalBeforeTax: 1132.69, tax: 50.18, total: 1182.87, paymentCurrency: 'INR', paymentTotal: 112296.85, exchangeRate: 94.93592 },
      { ...mp, invoiceId: '2890413421', dueDate: '2026-11-01', totalBeforeTax: 151.62, tax: 27.27, total: 178.89 },
      { ...aispl, invoiceId: 'AIN-B', totalBeforeTax: 853.95, tax: 0, total: 853.95, paymentCurrency: 'INR', paymentTotal: 81070.53, exchangeRate: 94.93592 }
    ];
    const marked = markDuplicateTaxDocuments(docs);
    expect(marked.filter(d => d.counted !== false).map(d => d.invoiceId).sort()).toEqual(['2890413421', '2890419401']);
    const ce = { currency: 'USD' as const, charges: 1284.43, credits: 0, refunds: 0, discounts: -0.13, tax: 77.45, netTotal: 1361.76, recordTypes: [] };
    const res = compareWithInvoices(ce, docs);
    expect(res.official.total).toBeCloseTo(1361.76, 2);
    expect(res.official.tax).toBeCloseTo(77.45, 2);
    expect(res.official.status).toBe('matched');
    expect(res.official.invoices).toHaveLength(5); // still listed, marked not counted
    expect(res.official.paymentCurrency).toBeUndefined(); // INR + USD invoices: no single "you pay"
  });

  it('keeps every document when there is no payable/tax-copy pair', () => {
    const d = (id: string, total: number) => ({ invoiceId: id, invoiceType: 'INVOICE', billingEntity: 'AWS', currency: 'USD', totalBeforeTax: total, tax: 0, total, discounts: 0 });
    expect(markDuplicateTaxDocuments([d('A', 10), d('B', 20)]).every(x => x.counted !== false)).toBe(true);
  });
});

describe('rounding', () => {
  it('rounded parts add up to the rounded total', async () => {
    const { roundToTotal } = await import('../server/aws/costExplorerService.js');
    const vals = [0.334, 0.333, 0.333, 10.005, 2.4449];
    const out = roundToTotal(vals);
    expect(Math.round(out.reduce((a, b) => a + b, 0) * 100)).toBe(Math.round(vals.reduce((a, b) => a + b, 0) * 100));
    out.forEach((v, i) => expect(Math.abs(v - vals[i])).toBeLessThan(0.01 + 1e-9));
  });
});
