import { applyResourceCosts } from '../aws/resourceCosts.js';
import { addLinkedRole, getLinkedRoleStatuses, removeLinkedRole } from '../aws/linkedAccounts.js';
import { Router, Request, Response } from 'express';
import {
  CostExplorerService,
  setDemoMode,
  isDemoModeEnabled,
  getAvailableMonths,
  monthCacheKey,
  currentUtcMonthKey
} from '../aws/costExplorerService.js';
import { InventoryService, REGION_USAGE_PREFIX } from '../aws/inventoryService.js';
import { DepartmentService } from '../aws/departmentService.js';
import { WasteHunterService } from '../aws/wasteHunterService.js';
import { ForecastService } from '../aws/forecastService.js';
import { BoardroomPdfService } from '../reports/boardroomPdfService.js';
import { HttpError } from '../http.js';
import { APP_VERSION } from '../version.js';
import { getFxRates } from '../fxRates.js';
import {
  setCurrentProfile,
  getCurrentProfile,
  getAvailableAwsProfiles
} from '../aws/awsClients.js';
import { globalCache } from '../cache/fileCache.js';
import { getApprovedOperationsList, getCostExplorerApiUsage } from '../security/awsGuard.js';
import {
  AWS_TERMINOLOGY_MAP,
  SERVICE_EXPLANATIONS,
  COMMON_USAGE_TYPES,
  AWS_REGIONS_DIRECTORY
} from '../../shared/explanationDictionary.js';
import {
  authenticateUser,
  verifyToken,
  invalidateToken,
  invalidateUserSessions,
  isUsingDefaultCredentials,
  getBearerToken
} from '../security/auth.js';
import { addUser, deleteUser, listUsers, updateUser, verifyFileUser, envAdminUsername } from '../security/userStore.js';
import { loginRateLimiter, refreshRateLimiter, credentialRateLimiter } from '../security/rateLimiter.js';
import { setAppCredentials, clearAppCredentials, getCredentialSummary } from '../aws/credentialStore.js';
import type { DeepDiveCategory } from '../../shared/types.js';
import { escapeCsvCell } from '../../shared/csv.js';

export const apiRouter = Router({ caseSensitive: true });

/**
 * v3.2.6: one check for the ?month= parameter on every route. Accepts 'current' or 'YYYY-MM' up to
 * the current UTC month. Previously an invalid value silently fell back to the current month, a
 * repeated parameter (?month=a&month=b) caused a 500, and a future month sent a doomed (paid)
 * request to Cost Explorer.
 */
apiRouter.use((req: Request, res: Response, next) => {
  const raw = req.query.month;
  if (raw === undefined || raw === '') return next();
  if (typeof raw !== 'string') {
    return res.status(400).json({ error: 'month must be given once, as YYYY-MM or "current".' });
  }
  const m = raw.trim();
  if (m === 'current') return next();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) {
    return res.status(400).json({ error: 'month must be YYYY-MM (for example 2026-10) or "current".' });
  }
  if (m > currentUtcMonthKey()) {
    return res.status(400).json({ error: 'That month has not started yet.' });
  }
  next();
});

/**
 * v3.2: the Overview shows the same month-end projection as the Forecast and Executive pages.
 * Historical months are final, so their "projection" is simply the month total.
 */
async function withUnifiedProjection(overview: any, month?: string) {
  const isCurrent = monthCacheKey(month) === currentUtcMonthKey();
  if (!isCurrent) {
    return { ...overview, projectedMonthEnd: overview.currentMonthSpend, projectedRange: { min: overview.currentMonthSpend, max: overview.currentMonthSpend } };
  }
  try {
    const f = await ForecastService.getForecast();
    return { ...overview, projectedMonthEnd: f.projectedMonthEnd, projectedRange: { min: f.confidenceInterval.min, max: f.confidenceInterval.max } };
  } catch {
    return overview;
  }
}

/**
 * v3.1: send a safe error to the client. HttpError messages are user-facing by design;
 * anything else (AWS SDK errors can contain account IDs / ARNs) is logged server-side only.
 */
function fail(res: Response, err: any, fallback = 'Request failed. See the server log for details.') {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('[API ERROR]', err?.name || 'Error', err?.message || err);
  return res.status(500).json({ error: fallback });
}

const MAX_SERVICE_NAME_LENGTH = 200;

const VALID_CATEGORIES: DeepDiveCategory[] = [
  'Compute',
  'Storage',
  'Database',
  'Networking',
  'AI & ML'
];

/**
 * Express has already percent-decoded route parameters. Decoding again broke names that contain a
 * literal '%' (URIError -> HTTP 500) and changed names that contain '%20'-like text.
 */
function routeParam(raw: unknown): string {
  return String(Array.isArray(raw) ? raw[0] : (raw ?? ''));
}

function normalizeCategoryParam(raw: string): DeepDiveCategory | null {
  const decoded = (raw || '').trim();
  const match = VALID_CATEGORIES.find(c => c.toLowerCase() === decoded.toLowerCase());
  if (match) return match;
  if (decoded.toLowerCase() === 'ai' || decoded.toLowerCase() === 'ai-ml') {
    return 'AI & ML';
  }
  return null;
}


// ==========================================
// 1. AUTHENTICATION & SESSIONS
// ==========================================

apiRouter.post('/auth/login', loginRateLimiter, (req: Request, res: Response) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const result = authenticateUser(String(username), String(password));
  if (result.success && result.token) {
    return res.json({
      success: true,
      token: result.token,
      user: { username: result.username || String(username).trim(), role: result.role || 'admin' }
    });
  }

  return res.status(401).json({ error: result.error || 'Invalid credentials' });
});

apiRouter.get('/auth/verify', (req: Request, res: Response) => {
  const token = getBearerToken(req);
  const result = verifyToken(token);
  if (result.valid) {
    return res.json({ valid: true, username: result.username, role: result.role });
  }
  return res.status(401).json({ valid: false, error: 'Invalid or expired session' });
});

apiRouter.post('/auth/logout', (req: Request, res: Response) => {
  const token = getBearerToken(req);
  if (token) {
    invalidateToken(token);
  }
  return res.json({ success: true, message: 'Logged out successfully' });
});

// ==========================================
// 1A. ACCOUNTS & ROLES (December 2026)
// ==========================================

apiRouter.get('/auth/me', (req: Request, res: Response) => {
  const username = String((req as any).user || '');
  const isEnvAdmin = username === envAdminUsername();
  res.json({ username, role: (req as any).role, source: isEnvAdmin ? 'env' : 'file', canChangePassword: !isEnvAdmin });
});

/** Any signed-in account from users.json can change its own password. */
apiRouter.post('/auth/password', loginRateLimiter, (req: Request, res: Response) => {
  try {
    const username = String((req as any).user || '');
    if (username === envAdminUsername()) {
      throw new HttpError(400, 'The administrator password is set in the .env file (APP_ADMIN_PASSWORD).');
    }
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' || !verifyFileUser(username, currentPassword)) {
      throw new HttpError(400, 'Your current password is not correct.');
    }
    updateUser(username, { password: newPassword });
    // Sign out the account's other devices; this one stays signed in
    invalidateUserSessions(username, getBearerToken(req));
    res.json({ success: true });
  } catch (err: any) {
    fail(res, err);
  }
});

// Administrator only (shared/roles.ts denies these to every other role)
apiRouter.get('/auth/users', (_req: Request, res: Response) => {
  res.json({ users: listUsers() });
});

apiRouter.post('/auth/users', (req: Request, res: Response) => {
  try {
    const { username, password, role } = req.body || {};
    res.json({ success: true, users: addUser({ username, password, role }) });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.patch('/auth/users/:username', (req: Request, res: Response) => {
  try {
    const target = routeParam(req.params.username);
    const { role, password } = req.body || {};
    const users = updateUser(target, { role, password });
    if (password !== undefined) invalidateUserSessions(target);
    res.json({ success: true, users });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.delete('/auth/users/:username', (req: Request, res: Response) => {
  try {
    const target = routeParam(req.params.username);
    const users = deleteUser(target);
    invalidateUserSessions(target);
    res.json({ success: true, users });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/auth/status', async (req: Request, res: Response) => {
  try {
    const status = await CostExplorerService.getAuthStatus();
    res.json(status);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.post('/auth/refresh-permissions', async (req: Request, res: Response) => {
  try {
    const status = await CostExplorerService.getAuthStatus(true);
    res.json(status);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.post('/auth/profile', async (req: Request, res: Response) => {
  try {
    const { profile, demoMode } = req.body || {};
    if (typeof demoMode === 'boolean') {
      setDemoMode(demoMode);
    }
    if (typeof profile === 'string') {
      if (profile !== 'default' && !getAvailableAwsProfiles().includes(profile)) {
        throw new HttpError(400, 'Unknown AWS profile. Choose one listed in your ~/.aws config.');
      }
      const normalizedNext = profile === 'default' ? undefined : profile;
      const current = getCurrentProfile();
      if (normalizedNext !== current) {
        setCurrentProfile(normalizedNext);
        globalCache.invalidate();
      }
    }
    const status = await CostExplorerService.getAuthStatus(true);
    res.json({ success: true, status });
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 1B. ACCESS KEY ENTERED IN THE APP (v3.1)
// ==========================================

/**
 * Secrets may only be submitted over a channel that is not readable on the network:
 * a loopback connection (same computer) or HTTPS (req.secure, via TRUST_PROXY + TLS proxy).
 */
function isPrivateChannel(req: Request): boolean {
  if (req.secure) return true;
  // v3.2.6: req.ip, not the socket address. Behind a reverse proxy on the same computer
  // (TRUST_PROXY set) the socket is always 127.0.0.1, which made every LAN client look local.
  const addr = req.ip || req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

apiRouter.get('/auth/credentials', (_req: Request, res: Response) => {
  res.json(getCredentialSummary());
});

apiRouter.post('/auth/credentials', credentialRateLimiter, async (req: Request, res: Response) => {
  try {
    if (!isPrivateChannel(req)) {
      throw new HttpError(
        403,
        'For safety, access keys can only be entered on the computer running CostLens or over HTTPS. Use the .env file or an AWS profile instead.'
      );
    }
    const { accessKeyId, secretAccessKey, sessionToken, region, remember } = req.body || {};
    const summary = await setAppCredentials({ accessKeyId, secretAccessKey, sessionToken, region }, remember === true);
    // Data from a previous identity must not be shown under the new one
    globalCache.invalidate();
    setDemoMode(false);
    const status = await CostExplorerService.getAuthStatus(true);
    res.json({ success: true, credentials: summary, status });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.delete('/auth/credentials', async (_req: Request, res: Response) => {
  try {
    const summary = clearAppCredentials();
    globalCache.invalidate();
    const status = await CostExplorerService.getAuthStatus(true);
    res.json({ success: true, credentials: summary, status });
  } catch (err: any) {
    fail(res, err);
  }
});

// v3.2.1: read-only IAM roles in other accounts (e.g. AWS Organization member accounts)
apiRouter.get('/auth/linked-roles', async (_req: Request, res: Response) => {
  try {
    res.json({ roles: await getLinkedRoleStatuses() });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.post('/auth/linked-roles', credentialRateLimiter, async (req: Request, res: Response) => {
  try {
    const auth = await CostExplorerService.getAuthStatus();
    if (auth.isDemoMode) throw new HttpError(400, 'Connect an AWS account first; linked accounts are reached through it.');
    const roles = await addLinkedRole({ roleArn: req.body?.roleArn, externalId: req.body?.externalId }, auth.accountId);
    globalCache.invalidate('inventory_summary');
    globalCache.invalidate('department_');
    res.json({ success: true, roles });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.delete('/auth/linked-roles/:accountId', async (req: Request, res: Response) => {
  try {
    removeLinkedRole(String(req.params.accountId || ''));
    globalCache.invalidate('inventory_summary');
    globalCache.invalidate('department_');
    res.json({ success: true, roles: await getLinkedRoleStatuses() });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/auth/profiles', (req: Request, res: Response) => {
  res.json({
    currentProfile: getCurrentProfile() || 'default',
    profiles: getAvailableAwsProfiles(),
    demoMode: isDemoModeEnabled()
  });
});

// ==========================================
// 2. MONTHS, DASHBOARD & TIMELINE
// ==========================================

apiRouter.get('/cost/months', (req: Request, res: Response) => {
  res.json(getAvailableMonths());
});

apiRouter.get('/cost/overview', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const overview = await CostExplorerService.getDashboardOverview(month);
    res.json(await withUnifiedProjection(overview, month));
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/timeline', async (req: Request, res: Response) => {
  try {
    const rawPeriod = (req.query.period as string) || 'daily';
    const period: 'daily' | 'weekly' | 'monthly' =
      rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'daily';
    const timeline = await CostExplorerService.getCostTimeline(period);
    res.json(timeline);
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 3. SERVICES & SERVICE DETAIL
// ==========================================

apiRouter.get('/cost/services', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const services = await CostExplorerService.getServices(month);
    res.json(services);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/services/:serviceName', async (req: Request, res: Response) => {
  try {
    const serviceName = routeParam(req.params.serviceName).trim();
    if (!serviceName || serviceName.length > MAX_SERVICE_NAME_LENGTH) {
      return res.status(400).json({ error: 'A valid service name is required' });
    }
    const month = (req.query.month as string) || undefined;
    // v3.1: only query Cost Explorer (a paid API) for services that actually appear in this month's bill
    const known = await CostExplorerService.getServices(month);
    if (!known.some(s => s.serviceName.toLowerCase() === serviceName.toLowerCase())) {
      return res.status(404).json({ error: `No spend recorded for "${serviceName}" in this period.` });
    }
    const detail = await CostExplorerService.getServiceDetail(serviceName, month);
    res.json(detail);
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 4. REGIONS & BILL/INVOICE RECONCILIATION
// ==========================================

apiRouter.get('/cost/regions', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const regions = await CostExplorerService.getRegions(month);
    res.json(regions);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/invoice', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const invoice = await CostExplorerService.getInvoiceReconciliation(month);
    res.json(invoice);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/daily', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const daily = await CostExplorerService.getDailySummary(month);
    res.json(daily);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/accounts', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const accounts = await CostExplorerService.getAccounts(month);
    res.json(accounts);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/tags', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const tags = await CostExplorerService.getTags(month);
    res.json(tags);
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 4B. VERSION 2.0: DEPARTMENT BIFURCATION & TCO
// ==========================================

apiRouter.get('/cost/departments', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const report = await DepartmentService.getDepartmentBifurcationReport(month);
    res.json(report);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/departments/config', (req: Request, res: Response) => {
  try {
    const depts = DepartmentService.getDepartmentDefinitions();
    res.json(depts);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.post('/cost/departments/config', (req: Request, res: Response) => {
  try {
    const { departments, department } = req.body || {};
    if (Array.isArray(departments)) {
      DepartmentService.saveDepartmentDefinitions(DepartmentService.validateDefinitions(departments));
      return res.json({ success: true, departments: DepartmentService.getDepartmentDefinitions() });
    }
    if (department && typeof department === 'object') {
      const [valid] = DepartmentService.validateDefinitions([department]);
      const updated = DepartmentService.addOrUpdateDepartment(valid);
      return res.json({ success: true, departments: updated });
    }
    return res.status(400).json({ error: 'Valid departments array or department object is required' });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.post('/cost/departments/assign', (req: Request, res: Response) => {
  try {
    const { resourceId, departmentId, description } = req.body || {};
    if (!resourceId || String(resourceId).length > 512 || (description && String(description).length > 500)) {
      return res.status(400).json({ error: 'A valid resourceId is required' });
    }
    if (departmentId && !DepartmentService.getDepartmentDefinitions().some(d => d.id === String(departmentId))) {
      return res.status(400).json({ error: 'Unknown departmentId' });
    }
    const updated = DepartmentService.assignResourceDepartment(
      String(resourceId),
      String(departmentId || 'unallocated'),
      description ? String(description) : undefined
    );
    res.json({ success: true, departments: updated });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.delete('/cost/departments/:deptId', (req: Request, res: Response) => {
  try {
    const rawParam = req.params.deptId;
    const deptId = Array.isArray(rawParam) ? rawParam[0] : (rawParam || '');
    if (!deptId) return res.status(400).json({ error: 'Department ID is required' });
    const updated = DepartmentService.deleteDepartment(deptId);
    res.json({ success: true, departments: updated });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/departments/export', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const report = await DepartmentService.getDepartmentBifurcationReport(month);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="aws-costlens-department-costs-${report.billingPeriod.replace(/[^a-zA-Z0-9-]/g, '_')}.csv"`
    );

    // v3.2.6: negative amounts read -$0.13, not $-0.13
    const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`;
    let csv = `AWS COSTLENS V${APP_VERSION} - DEPARTMENT BIFURCATION & TCO REPORT (SOURCE: AWS COST EXPLORER, USD)\n`;
    csv += `Billing Period,${escapeCsvCell(report.billingPeriod)}\n`;
    csv += `Cost Explorer Net Total (credits and tax included),${usd(report.totalOfficialBill)}\n`;
    csv += `Departments + Unallocated (direct + shared network),${usd(report.totalDepartmentAllocated)}\n`;
    csv += `Shared Platform (tax / support / monitoring / governance),${usd(report.totalSharedPlatform)}\n`;
    csv += `Total Allocated,${usd((report.totalFullyLoadedAllocated || (report.totalDepartmentAllocated + report.totalSharedPlatform)))}\n`;
    csv += `Data Source,${report.isDemoMode ? 'DEMO / SAMPLE DATA - NOT YOUR ACCOUNT' : 'AWS Cost Explorer (UnblendedCost). Compare with the official invoice on the Bill & Reconciliation page.'}\n`;
    csv += `Allocation Method,${report.allocationMethod === 'tags' ? escapeCsvCell(`Exact, by cost allocation tag ${report.allocationTagKey}`) : report.allocationMethod === 'inventory-estimate' ? 'Per-resource estimates from inventory (no allocation tag active)' : 'Sample data'}\n`;
    csv += `Tax (included above),${usd((report.taxAmount ?? 0))}\n`;
    csv += `Credits / Refunds / Discounts (included above),${usd((report.creditsAmount ?? 0))}\n`;
    csv += report.reconciliationVariance === 0
      ? `Difference to Cost Explorer total,$0.00\n\n`
      : report.isReconciled
        ? `Rounding difference,${usd(report.reconciliationVariance)} (cent rounding of service totals)\n\n`
        : `Unexplained Difference,${usd(report.reconciliationVariance)} (CHECK)\n\n`;

    csv += `--- DEPARTMENT SUMMARY (STANDARD TCO & FULLY-LOADED TCO) ---\n`;
    csv += `Department,Direct Spend ($),Allocated Shared Network ($),Standard TCO ($),Allocated Shared Platform ($),Fully-Loaded TCO Total ($),Fully-Loaded % of Bill,Compute ($),Storage ($),Networking ($),Other ($),Resources Count,Budget Limit ($),Budget Status\n`;
    for (const d of report.departments) {
      const directSpend = (d.directCost || (d.totalCost - (d.allocatedSharedNetworkCost || 0))).toFixed(2);
      const sharedNet = (d.allocatedSharedNetworkCost || 0).toFixed(2);
      const stdTco = d.totalCost.toFixed(2);
      const sharedPlat = (d.allocatedSharedPlatformCost || 0).toFixed(2);
      const fullyLoaded = (d.fullyLoadedWithPlatformCost || (d.totalCost + (d.allocatedSharedPlatformCost || 0))).toFixed(2);
      const fullyLoadedPct = report.totalOfficialBill > 0
        ? (((d.fullyLoadedWithPlatformCost || d.totalCost) / report.totalOfficialBill) * 100).toFixed(2)
        : d.percentageOfBill.toFixed(2);
      csv += `${escapeCsvCell(d.departmentName)},${directSpend},${sharedNet},${stdTco},${sharedPlat},${fullyLoaded},${fullyLoadedPct}%,${d.computeCost.toFixed(2)},${d.storageCost.toFixed(2)},${d.networkingCost.toFixed(2)},${d.otherCost.toFixed(2)},${d.resourceCount},${d.budget || ''},${escapeCsvCell(d.budgetStatus || '')}\n`;
    }
    if (report.unallocatedResources.length > 0) {
      const unallocTotal = report.unallocatedResources.reduce((acc, r) => acc + r.totalCost, 0);
      const uNet = report.unallocatedSharedNetworkCost || 0;
      const uPlat = report.unallocatedSharedPlatformCost || 0;
      const uFull = unallocTotal + uNet + uPlat;
      csv += `"Unallocated / Needs Assignment",${unallocTotal.toFixed(2)},${uNet.toFixed(2)},${(unallocTotal + uNet).toFixed(2)},${uPlat.toFixed(2)},${uFull.toFixed(2)},${((uFull / (report.totalOfficialBill || 1)) * 100).toFixed(2)}%,-,-,-,-,${report.unallocatedResources.length},,\n`;
    }

    csv += `\n--- ITEMIZED RESOURCE TOTAL COST OF OWNERSHIP (TCO) ---\n`;
    csv += `Department,Resource Name,Resource ID,AWS Account,Type,State,Region,Compute ($),Storage ($),Networking ($),Other ($),Direct Cost ($),Shared Network ($),Shared Platform ($),Tax ($),Fully-Loaded Cost ($),Monthly Run-Rate ($),Cost Formula,Direct Cost Parts,Shared Cost Trace,Non-Technical Summary\n`;

    const allResources = [
      ...report.departments.flatMap(d => d.resources),
      ...report.unallocatedResources
    ];

    for (const r of allResources) {
      csv += [
        escapeCsvCell(r.departmentName),
        escapeCsvCell(r.resourceName),
        escapeCsvCell(r.resourceId),
        escapeCsvCell(r.accountId || ''),
        escapeCsvCell(r.resourceType),
        escapeCsvCell(r.state || 'active'),
        escapeCsvCell(r.regionName),
        r.computeCost.toFixed(2),
        r.storageCost.toFixed(2),
        r.networkingCost.toFixed(2),
        r.otherCost.toFixed(2),
        r.totalCost.toFixed(2),
        (r.allocatedSharedNetwork || 0).toFixed(2),
        (r.allocatedSharedPlatform || 0).toFixed(2),
        (r.allocatedTax || 0).toFixed(2),
        (r.fullyLoadedCost ?? r.totalCost).toFixed(2),
        r.monthlyRunRate.toFixed(2),
        escapeCsvCell(r.costFormula),
        escapeCsvCell((r.components || []).map(c => `${c.label} ${c.amount.toFixed(2)} (${c.exact ? 'exact' : 'estimate'})`).join('; ')),
        escapeCsvCell((r.sharedBreakdown || []).map(b => `${b.pool} ${b.amount.toFixed(2)} (${b.basis})`).join('; ')),
        escapeCsvCell(r.nonTechnicalSummary)
      ].join(',') + '\n';
    }

    csv += `\n--- SHARED CLOUD PLATFORM & FOUNDATION BASELINE ---\n`;
    csv += `Service Name,Category,Cost ($),% of Bill,Allocation Basis,Non-Technical Purpose\n`;
    for (const s of report.sharedPlatformServices) {
      const basis = s.departmentAllocations?.[0]?.allocationBasis || 'Proportional to direct spend';
      csv += `${escapeCsvCell(s.serviceName)},${escapeCsvCell(s.category)},${s.cost.toFixed(2)},${s.percentage.toFixed(2)}%,${escapeCsvCell(basis)},${escapeCsvCell(s.explanation)}\n`;
    }

    csv += `\n--- SHARED FOUNDATION ALLOCATION MATRIX BY DEPARTMENT ---\n`;
    const deptHeaders = report.departments.map(d => escapeCsvCell(`${d.departmentName} ($)`)).join(',');
    csv += `Service Name,Total Cost ($),${deptHeaders},Unallocated ($),FinOps Allocation Key\n`;
    for (const s of report.sharedPlatformServices) {
      const deptCells = report.departments.map(d => {
        const alloc = s.departmentAllocations?.find(a => a.departmentId === d.departmentId);
        return alloc ? alloc.allocatedCost.toFixed(2) : '0.00';
      }).join(',');
      const unalloc = (s.departmentAllocations?.find(a => a.departmentId === 'unallocated')?.allocatedCost || 0).toFixed(2);
      const basis = s.departmentAllocations?.[0]?.allocationBasis || 'Proportional to direct spend';
      csv += `${escapeCsvCell(s.serviceName)},${s.cost.toFixed(2)},${deptCells},${unalloc},${escapeCsvCell(basis)}\n`;
    }
    const deptTotals = report.departments.map(d => (d.allocatedSharedPlatformCost || 0).toFixed(2)).join(',');
    csv += `TOTAL SHARED FOUNDATION,${report.totalSharedPlatform.toFixed(2)},${deptTotals},${(report.unallocatedSharedPlatformCost || 0).toFixed(2)},Reconciliation variance $${report.reconciliationVariance.toFixed(2)}\n`;

    res.send(csv);
  } catch (err: any) {
    fail(res, err);
  }
});

// v3.2.6: each PDF starts a headless Chrome (~150 MB). Cap parallel exports so repeated clicks or
// scripted requests cannot exhaust the server's memory.
const MAX_PARALLEL_PDF = 2;
let pdfInFlight = 0;

const handleExecutiveSummaryPdf = async (req: Request, res: Response) => {
  if (pdfInFlight >= MAX_PARALLEL_PDF) {
    res.setHeader('Retry-After', '15');
    return res.status(429).json({ error: 'A PDF is already being generated. Please try again in a few seconds.' });
  }
  pdfInFlight++;
  try {
    const month = (req.query.month as string) || undefined;
    const pdfBuffer = await BoardroomPdfService.generateBoardroomPdf(month);
    const cleanMonth = (month && month !== 'current' ? month : 'current_period').replace(/[^a-zA-Z0-9-]/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="AWS_Executive_Cost_Summary_${cleanMonth}.pdf"`
    );
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err: any) {
    fail(res, err, 'Failed to generate the Executive Summary PDF. See the server log for details.');
  } finally {
    pdfInFlight--;
  }
};

apiRouter.get('/reports/executive-summary-pdf', handleExecutiveSummaryPdf);
apiRouter.get('/reports/boardroom-pdf', handleExecutiveSummaryPdf);

// ==========================================
// 5. LIVE CLOUD INVENTORY & USER ACTIVITY
// ==========================================

apiRouter.get('/inventory/resources', async (req: Request, res: Response) => {
  try {
    const force = req.query.refresh === 'true';
    const month = (req.query.month as string) || undefined;
    const inventory = await InventoryService.getInventory(force, month);
    const auth = await CostExplorerService.getAuthStatus();
    if (auth.isDemoMode) return res.json(inventory);
    // v3.2.1: the same per-resource figures as Department Bifurcation
    try {
      const [report, rates, invoice] = await Promise.all([
        DepartmentService.getDepartmentBifurcationReport(month),
        CostExplorerService.getEffectiveHourlyRates(month),
        CostExplorerService.getInvoiceReconciliation(month)
      ]);
      res.json(applyResourceCosts(inventory, report, rates, { startDate: invoice.startDate, endDate: invoice.endDate, isCurrentMonth: !!invoice.isCurrentMonthEstimate }));
    } catch {
      res.json(inventory);
    }
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/inventory/activity', async (req: Request, res: Response) => {
  try {
    const parsedLimit = parseInt(req.query.limit as string, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 60;
    const activity = await InventoryService.getCloudTrailActivity(limit);
    res.json(activity);
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 6. ANOMALIES & SAVINGS
// ==========================================

apiRouter.get('/cost/anomalies', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const anomalies = await CostExplorerService.getAnomalies(month);
    res.json(anomalies);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/savings', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const savings = await CostExplorerService.getSavings(month);
    res.json(savings);
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 6B. VERSION 3.0: FINOPS WASTE HUNTER & FORECASTING
// ==========================================

apiRouter.get('/cost/waste', async (req: Request, res: Response) => {
  try {
    const force = req.query.refresh === 'true';
    const report = await WasteHunterService.scanWaste(force);
    res.json(report);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/forecast', async (_req: Request, res: Response) => {
  try {
    const forecast = await ForecastService.getForecast();
    const auth = await CostExplorerService.getAuthStatus();
    if (auth.isDemoMode) return res.json({ ...forecast, whatIf: { t3LargeMonthly: 60.74, t3LargeRateSource: 'sample price', weekendSavingsMonthly: 28.5, weekendInstances: [] } });
    // v3.2.1: What-If figures from the prices AWS actually billed (last closed month) and your own
    // staging / QA / dev machines, instead of fixed sample numbers
    try {
      const now = new Date();
      const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const prevKey = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
      const [rates, inv] = await Promise.all([CostExplorerService.getEffectiveHourlyRates(prevKey), InventoryService.getInventory(false)]);
      const main = Object.entries(rates).filter(([k]) => k.endsWith(':t3.large'));
      const homePrefix = (REGION_USAGE_PREFIX[auth.region || ''] || 'USE1').toUpperCase();
      const t3 = main.find(([k]) => k.startsWith(homePrefix + ':')) || main[0];
      const t3Rate = t3 ? t3[1] : 0.0832;
      const weekend = (inv.ec2Instances || []).filter(
        i => i.state === 'running' && /stag|qa|test|dev|uat|sandbox/i.test(`${i.name} ${Object.values(i.tags || {}).join(' ')}`)
      );
      const rateOf = (i: (typeof weekend)[number]) => rates[`${(REGION_USAGE_PREFIX[i.region] || '').toUpperCase()}:${i.instanceType.toLowerCase()}`] ?? i.hourlyRate ?? 0;
      // Friday 20:00 to Monday 08:00 = 60 hours, about 4.35 weekends a month
      const weekendSavingsMonthly = Math.round(weekend.reduce((a, i) => a + rateOf(i) * 60 * 4.35, 0) * 100) / 100;
      res.json({
        ...forecast,
        whatIf: {
          t3LargeMonthly: Math.round(t3Rate * 730 * 100) / 100,
          t3LargeRateSource: t3 ? `billed ${t3[0].replace(':', ' ')} rate ${t3Rate}/h` : 'list price (no t3.large on your bill)',
          weekendSavingsMonthly,
          weekendInstances: weekend.map(i => i.name)
        }
      });
    } catch {
      res.json(forecast);
    }
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.post('/cost/alerts/test-webhook', (req: Request, res: Response) => {
  try {
    const { alertType, departmentName, amount, threshold } = req.body || {};
    const dept = typeof departmentName === 'string' && departmentName.trim()
      ? departmentName.trim().slice(0, 120)
      : 'Engineering & Backend';
    const spend = Number.isFinite(Number(amount)) && Number(amount) >= 0 ? Number(amount) : 72.45;
    const budget = Number.isFinite(Number(threshold)) && Number(threshold) > 0 ? Number(threshold) : 85.0;
    const percent = Math.round((spend / budget) * 100);

    // v3.1: this endpoint only PREVIEWS the payload. Nothing is sent anywhere (sending to arbitrary
    // URLs from the server would be an SSRF risk), and the response now says so explicitly.
    res.json({
      success: true,
      simulated: true,
      delivered: false,
      note: 'Preview only. Webhook delivery is not implemented in this read-only build; no request was sent.',
      payload: {
        app: `AWS CostLens v${APP_VERSION}`,
        timestamp: new Date().toISOString(),
        alertType: typeof alertType === 'string' ? alertType.slice(0, 64) : 'BUDGET_OVERRUN_WARNING',
        severity: percent >= 100 ? 'CRITICAL' : 'WARNING',
        title: `FinOps Alert: ${dept} reached ${percent}% of monthly budget`,
        department: dept,
        currentSpend: `$${spend.toFixed(2)}`,
        budgetThreshold: `$${budget.toFixed(2)}`,
        percentageUsed: `${percent}%`,
        recommendedAction: 'Inspect recent resource provisioning in the AWS CostLens Waste Hunter tab.'
      }
    });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/config/fx', (_req: Request, res: Response) => {
  res.json(getFxRates());
});

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'healthy', version: APP_VERSION, mode: 'READ_ONLY' });
});

// ==========================================
// 7. CATEGORY DEEP-DIVES & DRILLDOWN
// ==========================================

apiRouter.get(['/cost/categories/:category', '/cost/category/:category'], async (req: Request, res: Response) => {
  try {
    const rawCat = routeParam(req.params.category);
    const cat = normalizeCategoryParam(rawCat);
    if (!cat) {
      return res.status(400).json({
        error: `Unsupported category "${rawCat.slice(0, 60)}". Valid categories: ${VALID_CATEGORIES.join(', ')}`
      });
    }
    const month = (req.query.month as string) || undefined;
    const breakdown = await CostExplorerService.getCategoryDeepDive(cat, month);
    res.json(breakdown);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/drilldown', async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const tree = await CostExplorerService.getDrillDownTree(month);
    res.json(tree);
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 8. SEARCH & DICTIONARY
// ==========================================

apiRouter.get('/cost/search', async (req: Request, res: Response) => {
  try {
    const q = String(req.query.q || '').slice(0, 300);
    const month = (req.query.month as string) || undefined;
    const result = await CostExplorerService.handleSearch(q, month);
    res.json(result);
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/dictionary', (req: Request, res: Response) => {
  res.json({
    terminology: AWS_TERMINOLOGY_MAP,
    services: SERVICE_EXPLANATIONS,
    usageTypes: COMMON_USAGE_TYPES,
    regions: AWS_REGIONS_DIRECTORY
  });
});

// ==========================================
// 9. DATA REFRESH & EXPORT
// ==========================================

apiRouter.post('/cost/refresh', refreshRateLimiter, async (req: Request, res: Response) => {
  try {
    const month = (req.query.month as string) || undefined;
    const status = await CostExplorerService.getAuthStatus(true);
    if (status.isAuthenticated && !status.isDemoMode) {
      // v3.2.6: same key format as the services use ('YYYY-MM'), so Refresh clears what they cached
      const monthKey = monthCacheKey(month);
      const prefixes = [
        `overview_${monthKey}`,
        `overview:${monthKey}`,
        `services_${monthKey}`,
        `services:${monthKey}`,
        `service_detail_`,
        `service-detail:${monthKey}`,
        `regions_${monthKey}`,
        `regions:${monthKey}`,
        `daily_summary_${monthKey}`,
        `daily:${monthKey}`,
        `accounts_${monthKey}`,
        `accounts:${monthKey}`,
        `tags_${monthKey}`,
        `tags:${monthKey}`,
        `anomalies_${monthKey}`,
        `anomalies:${monthKey}`,
        `savings_${monthKey}`,
        `savings:${monthKey}`,
        `invoice_${monthKey}`,
        `invoice:${monthKey}`,
        `department_${monthKey}`,
        'timeline_',
        'timeline:',
        'waste_hunter_report',
        'cost_forecast_report',
        'recordtypes_',
        'official_invoices_',
        'tagmatrix_',
        'tagkeys_',
        'acctsvc_',
        'acctusage_',
        'svcusage_',
        'acctcredit_',
        'service_detail_',
        'inventory_summary',
        'cloudtrail_activity'
      ];
      for (const prefix of prefixes) {
        globalCache.invalidate(prefix);
      }
    }
    const overview = await withUnifiedProjection(await CostExplorerService.getDashboardOverview(month), month);
    res.json({
      success: true,
      message: status.isAuthenticated && !status.isDemoMode
        ? 'Live AWS billing data refreshed'
        : 'Refreshed using cached / demo dataset',
      overview
    });
  } catch (err: any) {
    fail(res, err);
  }
});

apiRouter.get('/cost/export', async (req: Request, res: Response) => {
  try {
    const format = (req.query.format as string) || 'json';
    const month = (req.query.month as string) || undefined;
    const safeMonthSuffix = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : 'current';
    const services = await CostExplorerService.getServices(month);
    const overview = await CostExplorerService.getDashboardOverview(month);

    if (format === 'csv') {
      let csv = 'Service Name,Cost ($),Previous Month ($),Change ($),Change (%),% of Total,Category\n';
      for (const s of services) {
        csv += [
          escapeCsvCell(s.serviceName),
          escapeCsvCell(s.currentMonth),
          escapeCsvCell(s.previousMonth),
          escapeCsvCell(s.changeAmount),
          escapeCsvCell(`${s.changePercent}%`),
          escapeCsvCell(`${s.percentOfTotal}%`),
          escapeCsvCell(s.category)
        ].join(',') + '\n';
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="aws-cost-report-${safeMonthSuffix}.csv"`);
      return res.send(csv);
    }

    res.json({
      exportedAt: new Date().toISOString(),
      billingPeriod: month || 'Current Month',
      accountSpend: overview.currentMonthSpend,
      previousSpend: overview.previousMonthSpend,
      currency: overview.currency,
      topService: overview.topService,
      topRegion: overview.topRegion,
      services
    });
  } catch (err: any) {
    fail(res, err);
  }
});

// ==========================================
// 10. SECURITY AUDIT & READ-ONLY VERIFICATION
// ==========================================

apiRouter.get('/security/audit', (req: Request, res: Response) => {
  res.json({
    status: 'ENFORCED',
    readOnlyMode: true,
    usingDefaultCredentials: isUsingDefaultCredentials(),
    cacheStats: globalCache.getStats(),
    guarantee: 'This application cannot modify, delete, create, or restart any AWS resources.',
    approvedOperations: getApprovedOperationsList(),
    costExplorerApiUsage: getCostExplorerApiUsage(),
    mutationPolicy: 'All mutations, creates, updates, and deletes are strictly rejected before execution.'
  });
});

