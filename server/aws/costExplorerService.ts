import {
  GetCostAndUsageCommand,
  GetTagsCommand
} from '@aws-sdk/client-cost-explorer';
import { getCostExplorerClient } from './awsClients.js';
import { executeSafeReadOnlyOperation } from '../security/awsGuard.js';
import { globalCache } from '../cache/fileCache.js';
import { MockDataService } from './mockDataService.js';
import { DemoLedger, normalizeDemoServiceDetail, normalizeDemoTags } from './demoLedger.js';
import { checkAwsPermissions } from './permissionChecker.js';
import { LiveDataUnavailableError } from '../http.js';
import {
  fetchRecordTypeSummary,
  summarizeRecordTypes,
  fetchOfficialInvoices,
  toInvoiceDocument,
  compareWithInvoices,
  describeInvoicingError
} from './invoiceService.js';
import {
  DashboardOverview,
  ServiceCostItem,
  ServiceDetailBreakdown,
  CostTimelinePoint,
  RegionCostItem,
  DailyCostSummary,
  CostAnomaly,
  CostSavings,
  TagSpendingItem,
  AccountSpendingItem,
  CategoryBreakdown,
  DeepDiveCategory,
  DrillDownNode,
  SearchQueryResult,
  AuthStatus,
  CostInsight,
  MonthOption,
  InvoiceReconciliation,
  CostExplorerRecordTypeSummary,
  OfficialInvoiceSummary,
  OfficialInvoiceDocument,
  InvoiceComparisonRow
} from '../../shared/types.js';
import {
  explainService,
  explainUsageType,
  AWS_REGIONS_DIRECTORY,
  getFriendlyRegionName
} from '../../shared/explanationDictionary.js';

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

/**
 * v3.2: percent change that behaves with credits (negative values) and new services:
 * relative to |previous|; 100% for something new; 0% when nothing changed.
 */
export function pctChange(current: number, previous: number): number {
  if (Math.abs(previous) < 0.005) return Math.abs(current) < 0.005 ? 0 : 100;
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

let demoModeOverride: boolean = process.env.DEMO_MODE === 'true';

// v3.2.1: Cost Explorer requests cost $0.01 each and AWS updates its data about three times a day,
// so the app keeps results longer (Refresh still fetches fresh data on demand)
// closed months: 7 days, except in the first 5 days of a month when last month's figures still settle
/** v3.2.1: rounds each value to the cent so that the rounded values add up to the rounded total. */
export function roundToTotal(values: number[]): number[] {
  const cents = values.map(v => v * 100);
  const target = Math.round(cents.reduce((a, b) => a + b, 0));
  const out = cents.map(c => Math.round(c));
  let diff = target - out.reduce((a, b) => a + b, 0);
  const order = cents
    .map((c, i) => ({ i, err: c - Math.round(c) }))
    .sort((a, b) => (diff > 0 ? b.err - a.err : a.err - b.err));
  for (const { i } of order) {
    if (diff === 0) break;
    out[i] += Math.sign(diff);
    diff -= Math.sign(diff);
  }
  return out.map(c => c / 100);
}

const historicalTtl = () => (new Date().getUTCDate() <= 5 ? 24 : 7 * 24) * 60 * 60 * 1000;
const CURRENT_MONTH_TTL_MS = Number(process.env.CACHE_TTL_MS) || 6 * 60 * 60 * 1000; // current month: 6 hours

const searchRegexCache = new Map<string, RegExp>();
/** Whole-word matcher for search keywords; words of 3+ letters also match as a prefix ("tags", "instances"). */
export function searchWordRegex(word: string): RegExp {
  let re = searchRegexCache.get(word);
  if (!re) {
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(word.length >= 3 && word !== 'who' ? `\\b${esc}` : `\\b${esc}\\b`, 'i');
    searchRegexCache.set(word, re);
  }
  return re;
}

/** Current billing month in UTC as 'YYYY-MM'. */
export function currentUtcMonthKey(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * v3.2.6: cache keys use the real month ('YYYY-MM'), never the word 'current'.
 * Before, '?month=2026-11' and '?month=current' (or no month) were cached separately, so the same
 * data was fetched twice from the paid Cost Explorer API, Refresh only cleared one of the copies,
 * and on the 1st of a month the 'current' entry still returned the previous month for hours.
 */
export function monthCacheKey(month?: string): string {
  const valid = normalizeMonthParam(month);
  return !valid || valid === 'current' ? currentUtcMonthKey() : valid;
}

/**
 * v3.2.6: cache lifetime for a billing period. A closed month only reuses entries written after the
 * month ended, so month-to-date figures cached on the last day are not shown as the final total.
 */
export function periodTtl(month?: string): number {
  const p = getDatePeriods(month);
  if (p.isCurrentMonth) return CURRENT_MONTH_TTL_MS;
  const closedForMs = Date.now() - Date.parse(`${p.currentEnd}T00:00:00Z`);
  return Math.max(0, Math.min(historicalTtl(), closedForMs));
}

export function isDemoModeEnabled(): boolean {
  return demoModeOverride;
}

export function setDemoMode(enabled: boolean) {
  demoModeOverride = enabled;
  CostExplorerService.clearAuthCache();
}

export function getAvailableMonths(): MonthOption[] {
  const months: MonthOption[] = [];
  const now = new Date();

  const curY = now.getUTCFullYear();
  const curM = now.getUTCMonth();
  const curMonthVal = `${curY}-${String(curM + 1).padStart(2, '0')}`;
  const curMonthName = now.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  months.push({
    value: curMonthVal,
    label: `${curMonthName} (Month-to-Date)`,
    isCurrent: true
  });

  for (let i = 1; i <= 11; i++) {
    const d = new Date(Date.UTC(curY, curM - i, 1));
    const val = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    months.push({ value: val, label, isCurrent: false });
  }

  return months;
}

/**
 * Validates and normalizes a month query parameter ('current' or 'YYYY-MM').
 */
export function normalizeMonthParam(monthStr?: string): string | undefined {
  if (!monthStr) return undefined;
  const trimmed = monthStr.trim();
  if (trimmed === 'current') return 'current';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

/**
 * Returns date ranges for selected month and previous month comparison using strict UTC arithmetic.
 */
export function getDatePeriods(monthStr?: string) {
  const validMonth = normalizeMonthParam(monthStr);
  const now = new Date();
  // v3.1: AWS bills in UTC; use UTC consistently so the month never flips early in IST (UTC+5:30).
  const curY = now.getUTCFullYear();
  const curM = now.getUTCMonth();
  const currentMonthPrefix = `${curY}-${String(curM + 1).padStart(2, '0')}`;

  if (!validMonth || validMonth === 'current' || validMonth === currentMonthPrefix) {
    // Current month-to-date
    const currentStart = new Date(Date.UTC(curY, curM, 1)).toISOString().split('T')[0];
    const currentEnd = new Date(Date.UTC(curY, curM, Math.max(2, now.getUTCDate()))).toISOString().split('T')[0];

    const prevMonthDate = new Date(Date.UTC(curY, curM - 1, 1));
    const prevYear = prevMonthDate.getUTCFullYear();
    const prevMonth = prevMonthDate.getUTCMonth();
    const prevStart = new Date(Date.UTC(prevYear, prevMonth, 1)).toISOString().split('T')[0];

    const lastDayOfPrevMonth = new Date(Date.UTC(prevYear, prevMonth + 1, 0)).getUTCDate();
    const prevEndDay = Math.min(now.getUTCDate(), lastDayOfPrevMonth);
    const prevEnd = new Date(Date.UTC(prevYear, prevMonth, Math.max(2, prevEndDay))).toISOString().split('T')[0];

    return {
      currentStart,
      currentEnd,
      prevStart,
      prevEnd,
      isCurrentMonth: true,
      billingPeriodName: now.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    };
  }

  // Selected historical month (e.g. '2026-09')
  const [yStr, mStr] = validMonth.split('-');
  const selYear = parseInt(yStr, 10);
  const selMonth = parseInt(mStr, 10) - 1; // 0-indexed

  const currentStart = new Date(Date.UTC(selYear, selMonth, 1)).toISOString().split('T')[0];
  const nextMonthDate = new Date(Date.UTC(selYear, selMonth + 1, 1));
  const currentEnd = nextMonthDate.toISOString().split('T')[0];

  const prevMonthDate = new Date(Date.UTC(selYear, selMonth - 1, 1));
  const prevStart = prevMonthDate.toISOString().split('T')[0];
  const prevEnd = currentStart;

  const d = new Date(Date.UTC(selYear, selMonth, 1));
  const billingPeriodName = d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return {
    currentStart,
    currentEnd,
    prevStart,
    prevEnd,
    isCurrentMonth: false,
    billingPeriodName
  };
}

/**
 * Loops through NextPageToken so 100% of all billing groups/services are retrieved
 */
async function fetchAllCostGroups(params: any): Promise<any[]> {
  const ceClient = getCostExplorerClient();
  const allGroups: any[] = [];
  let token: string | undefined = undefined;

  do {
    const queryParams: any = { ...params };
    if (token) {
      queryParams.NextPageToken = token;
    }
    const res = await executeSafeReadOnlyOperation('GetCostAndUsage', async () => {
      return await ceClient.send(new GetCostAndUsageCommand(queryParams));
    });

    if (res.ResultsByTime?.[0]?.Groups) {
      allGroups.push(...res.ResultsByTime[0].Groups);
    }
    token = res.NextPageToken;
  } while (token);

  return allGroups;
}

/**
 * Loops through NextPageToken and merges ResultsByTime across pages
 */
async function fetchAllCostResultsByTime(params: any): Promise<any[]> {
  const ceClient = getCostExplorerClient();
  const byStart = new Map<string, any>();
  let token: string | undefined = undefined;

  do {
    const queryParams: any = { ...params };
    if (token) {
      queryParams.NextPageToken = token;
    }
    const res = await executeSafeReadOnlyOperation('GetCostAndUsage', async () => {
      return await ceClient.send(new GetCostAndUsageCommand(queryParams));
    });

    for (const item of res.ResultsByTime || []) {
      const start = item.TimePeriod?.Start || 'Unknown';
      if (!byStart.has(start)) {
        byStart.set(start, {
          TimePeriod: item.TimePeriod,
          Groups: [...(item.Groups || [])]
        });
      } else {
        byStart.get(start)!.Groups.push(...(item.Groups || []));
      }
    }
    token = res.NextPageToken;
  } while (token);

  return Array.from(byStart.values());
}

function enrichServiceItems(items: ServiceCostItem[]): ServiceCostItem[] {
  return items.map(s => {
    const exp = explainService(s.serviceName);
    return {
      ...s,
      currentMonth: Number(s.currentMonth.toFixed(2)),
      previousMonth: Number(s.previousMonth.toFixed(2)),
      changeAmount: Number(s.changeAmount.toFixed(2)),
      category: exp.category,
      description: exp.shortSummary,
      plainEnglishExplanation: exp.detailedExplanation
    };
  });
}

function sanitizeOverviewNumbers(ov: DashboardOverview, auth: AuthStatus): DashboardOverview {
  return {
    ...ov,
    currentMonthSpend: Number(ov.currentMonthSpend.toFixed(2)),
    previousMonthSpend: Number(ov.previousMonthSpend.toFixed(2)),
    spendChangePercent: Number(ov.spendChangePercent.toFixed(1)),
    todayEstimated: Number(ov.todayEstimated.toFixed(2)),
    avgDailySpend: Number(ov.avgDailySpend.toFixed(2)),
    projectedMonthEnd: Number(ov.projectedMonthEnd.toFixed(2)),
    projectedRange: {
      min: Number(ov.projectedRange.min.toFixed(2)),
      max: Number(ov.projectedRange.max.toFixed(2))
    },
    topService: {
      ...ov.topService,
      amount: Number(ov.topService.amount.toFixed(2)),
      percentage: Number(ov.topService.percentage.toFixed(1))
    },
    topRegion: {
      ...ov.topRegion,
      amount: Number(ov.topRegion.amount.toFixed(2)),
      percentage: Number(ov.topRegion.percentage.toFixed(1))
    },
    insights: (ov.insights || []).map(ins => ({
      ...ins,
      amountChange: ins.amountChange !== undefined ? Number(ins.amountChange.toFixed(2)) : undefined
    })),
    authStatus: auth
  };
}

export class CostExplorerService {
  private static authStatusCache: AuthStatus | null = null;
  private static authCacheTimestamp: number = 0;

  public static clearAuthCache() {
    this.authStatusCache = null;
    this.authCacheTimestamp = 0;
  }

  public static async getAuthStatus(forceRefresh = false): Promise<AuthStatus> {
    if (this.authStatusCache && !forceRefresh && Date.now() - this.authCacheTimestamp < 5 * 60 * 1000) {
      this.authStatusCache.isDemoMode =
        demoModeOverride ||
        !this.authStatusCache.isAuthenticated ||
        this.authStatusCache.permissions.costExplorer !== 'accessible';
      return this.authStatusCache;
    }

    if (demoModeOverride && !forceRefresh) {
      const demoStatus: AuthStatus = {
        isAuthenticated: false,
        region: process.env.AWS_REGION || 'us-east-1',
        profile: process.env.AWS_PROFILE || 'default',
        readOnlyMode: true,
        isDemoMode: true,
        permissions: {
          costExplorer: 'untested',
          sts: 'untested',
          ec2Read: 'untested',
          rdsRead: 'untested',
          s3Read: 'untested'
        },
        availableProfiles: ['default'],
        message: 'Demo Mode Active (Sample AWS billing data loaded). Switch to Live AWS Credentials to query your account.'
      };
      this.authStatusCache = demoStatus;
      this.authCacheTimestamp = Date.now();
      return demoStatus;
    }

    try {
      const status = await checkAwsPermissions();
      status.isDemoMode = demoModeOverride || !status.isAuthenticated || status.permissions.costExplorer !== 'accessible';
      this.authStatusCache = status;
      this.authCacheTimestamp = Date.now();
      return status;
    } catch {
      const fallback: AuthStatus = {
        isAuthenticated: false,
        region: 'us-east-1',
        readOnlyMode: true,
        isDemoMode: true,
        permissions: {
          costExplorer: 'denied',
          sts: 'denied',
          ec2Read: 'untested',
          rdsRead: 'untested',
          s3Read: 'untested'
        },
        availableProfiles: ['default'],
        message: 'Could not connect to AWS. Running in read-only Demo Mode.'
      };
      this.authStatusCache = fallback;
      this.authCacheTimestamp = Date.now();
      return fallback;
    }
  }

  public static async getDashboardOverview(month?: string): Promise<DashboardOverview> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();

    if (auth.isDemoMode) {
      const overview = DemoLedger.overview(MockDataService.getDashboardOverview());
      overview.authStatus = auth;
      overview.lastUpdated = globalCache.getLastUpdated();
      return overview;
    }

    const { currentStart, currentEnd, prevStart, prevEnd, isCurrentMonth, billingPeriodName } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `overview_${monthCacheKey(validMonth)}_${auth.accountId}_${auth.region}`;
    const cached = globalCache.get<DashboardOverview>(cacheKey, ttl);
    if (cached) {
      return sanitizeOverviewNumbers(cached, auth);
    }

    try {
      const [currentGroups, prevGroups, regionGroups] = await Promise.all([
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }]
        }),
        fetchAllCostGroups({
          TimePeriod: { Start: prevStart, End: prevEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }]
        }),
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'REGION' }]
        })
      ]);

      let currentTotal = 0;
      let topService = { name: 'None', amount: 0, percentage: 0 };
      const activeServices = new Set<string>();

      for (const g of currentGroups) {
        const sName = g.Keys?.[0] || 'Unknown';
        const amount = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        // v3.2: include credits/refunds (negative amounts) so the total equals the net bill
        currentTotal += amount;
        if (amount >= 0.005) {
          activeServices.add(sName);
          if (amount > topService.amount && sName !== 'Tax') {
            topService = { name: sName, amount: Number(amount.toFixed(2)), percentage: 0 };
          }
        }
      }

      if (currentTotal > 0 && topService.amount > 0) {
        topService.percentage = Number(((topService.amount / currentTotal) * 100).toFixed(1));
      }

      let prevTotal = 0;
      for (const g of prevGroups) {
        prevTotal += parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
      }

      let topRegion = { name: 'Unknown', amount: 0, percentage: 0 };
      for (const g of regionGroups) {
        const reg = g.Keys?.[0] || 'Unknown';
        const amount = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        if (amount > topRegion.amount && reg !== 'NoRegion') {
          topRegion = { name: getFriendlyRegionName(reg), amount: Number(amount.toFixed(2)), percentage: 0 };
        }
      }

      if (currentTotal > 0 && topRegion.amount > 0) {
        topRegion.percentage = Number(((topRegion.amount / currentTotal) * 100).toFixed(1));
      }

      let avgDaily = 0;
      let projectedTotal = currentTotal;

      if (isCurrentMonth) {
        const daysPassed = Math.max(1, new Date().getUTCDate() - 1);
        avgDaily = currentTotal / daysPassed;
        const daysInMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)).getUTCDate();
        projectedTotal = avgDaily * daysInMonth;
      } else {
        const [y, m] = currentStart.split('-').map(Number);
        const daysInSelMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
        avgDaily = currentTotal / daysInSelMonth;
      }

      const spendChange = prevTotal > 0 ? ((currentTotal - prevTotal) / prevTotal) * 100 : 0;

      const insights: CostInsight[] = [];
      insights.push({
        id: 'live-ins-1',
        type: spendChange > 5 ? 'warning' : spendChange < -5 ? 'savings' : 'neutral',
        title: `${billingPeriodName} Total: $${currentTotal.toFixed(2)}`,
        message: isCurrentMonth
          ? `Current run-rate for ${billingPeriodName} is $${currentTotal.toFixed(2)}, pacing towards $${projectedTotal.toFixed(2)} month-end.`
          : `AWS Cost Explorer total for ${billingPeriodName} was $${currentTotal.toFixed(2)} (${spendChange >= 0 ? '+' : ''}${spendChange.toFixed(1)}% vs the previous month). See Bill & Reconciliation for the official invoice.`,
        amountChange: Number((currentTotal - prevTotal).toFixed(2))
      });

      if (topService.name !== 'None') {
        insights.push({
          id: 'live-ins-2',
          type: 'neutral',
          title: `Largest Cost: ${topService.name}`,
          message: `${topService.name} accounts for $${topService.amount.toFixed(2)} (${topService.percentage}% of charges).`,
          service: topService.name,
          amountChange: Number(topService.amount.toFixed(2))
        });
      }

      const overview: DashboardOverview = {
        currentMonthSpend: Number(currentTotal.toFixed(2)),
        previousMonthSpend: Number(prevTotal.toFixed(2)),
        spendChangePercent: Number(spendChange.toFixed(1)),
        todayEstimated: Number(avgDaily.toFixed(2)),
        avgDailySpend: Number(avgDaily.toFixed(2)),
        projectedMonthEnd: Number(projectedTotal.toFixed(2)),
        projectedRange: {
          min: Number((projectedTotal * 0.95).toFixed(2)),
          max: Number((projectedTotal * 1.05).toFixed(2))
        },
        topService,
        topRegion,
        activeServicesCount: activeServices.size,
        currency: 'USD',
        lastUpdated: globalCache.getLastUpdated(),
        isDemoMode: false,
        isCurrentMonth,
        periodName: billingPeriodName,
        authStatus: auth,
        insights
      };

      globalCache.set(cacheKey, overview);
      return overview;
    } catch (err: any) {
      console.warn('[COST EXPLORER] Failed to fetch live overview, checking stale cache:', err.message);
      const stale = globalCache.getStale<DashboardOverview>(cacheKey);
      if (stale) {
        return sanitizeOverviewNumbers(stale, auth);
      }
      throw new LiveDataUnavailableError('the cost overview');
    }
  }

  public static async getServices(month?: string): Promise<ServiceCostItem[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return enrichServiceItems(MockDataService.getServices());
    }

    const { currentStart, currentEnd, prevStart, prevEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `services_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<ServiceCostItem[]>(cacheKey, ttl);
    if (cached) {
      return enrichServiceItems(cached);
    }

    try {
      const [currentGroups, prevGroups] = await Promise.all([
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }]
        }),
        fetchAllCostGroups({
          TimePeriod: { Start: prevStart, End: prevEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }]
        })
      ]);

      const prevMap = new Map<string, number>();
      for (const g of prevGroups) {
        const name = g.Keys?.[0] || 'Unknown';
        prevMap.set(name, parseFloat(g.Metrics?.UnblendedCost?.Amount || '0'));
      }

      let total = 0;
      const rawList: { name: string; current: number; prev: number }[] = [];
      for (const g of currentGroups) {
        const name = g.Keys?.[0] || 'Unknown';
        const current = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        // v3.2: keep negative (credit) rows so services sum to the net bill
        if (Math.abs(current) >= 0.005) {
          total += current;
          const prev = prevMap.get(name) || 0;
          rawList.push({ name, current, prev });
        }
      }

      const roundedCurrent = roundToTotal(rawList.map(s => s.current));
      const items: ServiceCostItem[] = rawList.map((s, idx) => {
        const changeAmount = s.current - s.prev;
        const changePercent = pctChange(s.current, s.prev);
        const percentOfTotal = total > 0 ? Number(((s.current / total) * 100).toFixed(1)) : 0;
        const exp = explainService(s.name);

        return {
          serviceName: s.name,
          currentMonth: roundedCurrent[idx],
          previousMonth: Number(s.prev.toFixed(2)),
          changeAmount: Number(changeAmount.toFixed(2)),
          changePercent,
          percentOfTotal,
          category: exp.category,
          description: exp.shortSummary,
          plainEnglishExplanation: exp.detailedExplanation
        };
      }).sort((a, b) => b.currentMonth - a.currentMonth);

      globalCache.set(cacheKey, items);
      return items;
    } catch {
      const stale = globalCache.getStale<ServiceCostItem[]>(cacheKey);
      if (stale) {
        return enrichServiceItems(stale);
      }
      throw new LiveDataUnavailableError('services');
    }
  }

  public static async getServiceDetail(serviceName: string, month?: string): Promise<ServiceDetailBreakdown> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      const svc = DemoLedger.services().find(s => s.serviceName.toLowerCase() === serviceName.toLowerCase());
      return normalizeDemoServiceDetail(MockDataService.getServiceDetail(serviceName), svc);
    }

    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const safeKeyName = encodeURIComponent(serviceName);
    const cacheKey = `service_detail_${safeKeyName}_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<ServiceDetailBreakdown>(cacheKey, ttl);
    if (cached) return cached;

    try {
      const [servicesList, usageOpGroups, regionGroups] = await Promise.all([
        this.getServices(validMonth),
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          Filter: { Dimensions: { Key: 'SERVICE', Values: [serviceName] } },
          GroupBy: [
            { Type: 'DIMENSION', Key: 'USAGE_TYPE' },
            { Type: 'DIMENSION', Key: 'OPERATION' }
          ]
        }),
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          Filter: { Dimensions: { Key: 'SERVICE', Values: [serviceName] } },
          GroupBy: [{ Type: 'DIMENSION', Key: 'REGION' }]
        })
      ]);

      const matchedService = servicesList.find(
        s => s.serviceName.toLowerCase() === serviceName.toLowerCase()
      );

      let total = 0;
      const usageMap = new Map<string, number>();
      const opMap = new Map<string, number>();

      for (const g of usageOpGroups) {
        const ut = g.Keys?.[0] || 'Unknown';
        const op = g.Keys?.[1] || 'Standard Operation';
        const cost = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        if (Math.abs(cost) >= 0.005) {
          total += cost;
          usageMap.set(ut, (usageMap.get(ut) || 0) + cost);
          opMap.set(op, (opMap.get(op) || 0) + cost);
        }
      }

      if (total === 0 && matchedService) {
        total = matchedService.currentMonth;
      }

      const rawUsage = Array.from(usageMap.entries())
        .map(([usageType, cost]) => ({ usageType, cost }))
        .sort((a, b) => Math.abs(b.cost) - Math.abs(a.cost));

      const usageTypes = rawUsage.slice(0, 12).map(u => {
        const exp = explainUsageType(u.usageType);
        return {
          usageType: u.usageType,
          cost: Number(u.cost.toFixed(2)),
          percent: total > 0 ? Number(((u.cost / total) * 100).toFixed(1)) : 0,
          explanation: exp.simpleExplanation
        };
      });

      const rawOps = Array.from(opMap.entries())
        .map(([operation, cost]) => ({ operation, cost }))
        .sort((a, b) => Math.abs(b.cost) - Math.abs(a.cost));

      const operations = rawOps.length > 0
        ? rawOps.slice(0, 10).map(o => ({
            operation: o.operation,
            cost: Number(o.cost.toFixed(2)),
            percent: total > 0 ? Number(((o.cost / total) * 100).toFixed(1)) : 0,
            explanation: `AWS API / billing operation '${o.operation}' for ${serviceName}.`
          }))
        : [
            {
              operation: 'Standard Operations',
              cost: Number(total.toFixed(2)),
              percent: 100,
              explanation: 'Standard runtime and API requests.'
            }
          ];

      const rawRegions: { region: string; regionName: string; cost: number; percent: number }[] = [];
      for (const g of regionGroups) {
        const reg = g.Keys?.[0] || 'global';
        const cost = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        if (Math.abs(cost) >= 0.005) {
          rawRegions.push({
            region: reg,
            regionName: getFriendlyRegionName(reg),
            cost: Number(cost.toFixed(2)),
            percent: total > 0 ? Number(((cost / total) * 100).toFixed(1)) : 100
          });
        }
      }
      rawRegions.sort((a, b) => b.cost - a.cost);

      const exp = explainService(serviceName);
      const previousMonthCost = matchedService ? matchedService.previousMonth : 0;
      const changePercent = matchedService
        ? matchedService.changePercent
        : previousMonthCost > 0
        ? Number((((total - previousMonthCost) / previousMonthCost) * 100).toFixed(1))
        : 0;

      const subcategories = usageTypes.length > 0
        ? usageTypes.slice(0, 5).map(u => {
            const uExp = explainUsageType(u.usageType);
            return {
              name: `${uExp.friendlyTitle} (${u.usageType})`,
              cost: u.cost,
              percent: u.percent,
              explanation: u.explanation
            };
          })
        : [
            {
              name: `${exp.friendlyName} Usage`,
              cost: Number(total.toFixed(2)),
              percent: 100,
              explanation: exp.shortSummary
            }
          ];

      const detail: ServiceDetailBreakdown = {
        serviceName,
        totalCost: Number(total.toFixed(2)),
        previousMonthCost,
        changePercent,
        explanation: exp.detailedExplanation,
        subcategories,
        usageTypes: usageTypes.length > 0 ? usageTypes : [
          {
            usageType: 'StandardUsage',
            cost: Number(total.toFixed(2)),
            percent: 100,
            explanation: exp.shortSummary
          }
        ],
        operations,
        regions: rawRegions.length > 0 ? rawRegions : [
          {
            region: 'not-reported',
            regionName: 'Region not reported by AWS',
            cost: Number(total.toFixed(2)),
            percent: 100
          }
        ]
      };

      globalCache.set(cacheKey, detail);
      return detail;
    } catch {
      const stale = globalCache.getStale<ServiceDetailBreakdown>(cacheKey);
      if (stale) return stale;

      // Synthesize from cached services list if available
      const servicesList = await this.getServices(validMonth);
      const matched = servicesList.find(s => s.serviceName.toLowerCase() === serviceName.toLowerCase());
      if (matched) {
        const exp = explainService(serviceName);
        return {
          serviceName: matched.serviceName,
          totalCost: matched.currentMonth,
          previousMonthCost: matched.previousMonth,
          changePercent: matched.changePercent,
          explanation: exp.detailedExplanation,
          subcategories: [
            {
              name: `${exp.friendlyName} Primary Usage`,
              cost: matched.currentMonth,
              percent: 100,
              explanation: exp.shortSummary
            }
          ],
          usageTypes: [
            {
              usageType: 'ServiceUsage',
              cost: matched.currentMonth,
              percent: 100,
              explanation: exp.shortSummary
            }
          ],
          operations: [
            {
              operation: 'Standard Operations',
              cost: matched.currentMonth,
              percent: 100,
              explanation: exp.whyItCostsMoney
            }
          ],
          regions: [
            {
              region: auth.region || 'ap-south-1',
              regionName: getFriendlyRegionName(auth.region || 'ap-south-1'),
              cost: matched.currentMonth,
              percent: 100
            }
          ]
        };
      }
      throw new LiveDataUnavailableError('this service');
    }
  }

  public static async getCostTimeline(period: 'daily' | 'weekly' | 'monthly' = 'daily'): Promise<CostTimelinePoint[]> {
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return DemoLedger.timeline(period);
    }

    const cacheKey = `timeline_${period}_${auth.accountId}`;
    const cached = globalCache.get<CostTimelinePoint[]>(cacheKey);
    if (cached) return cached;

    try {
      const now = new Date();
      let startStr: string;
      const endStr = now.toISOString().split('T')[0];
      let granularity: 'DAILY' | 'MONTHLY';

      if (period === 'monthly') {
        const sixMonthsAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
        startStr = sixMonthsAgo.toISOString().split('T')[0];
        granularity = 'MONTHLY';
      } else if (period === 'weekly') {
        const eightyFourDaysAgo = new Date(now.getTime() - 84 * 24 * 60 * 60 * 1000);
        startStr = eightyFourDaysAgo.toISOString().split('T')[0];
        granularity = 'DAILY';
      } else {
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        startStr = thirtyDaysAgo.toISOString().split('T')[0];
        granularity = 'DAILY';
      }

      const resultsByTime = await fetchAllCostResultsByTime({
        TimePeriod: { Start: startStr, End: endStr },
        Granularity: granularity,
        Metrics: ['UnblendedCost'],
        GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }]
      });

      const rawPoints: CostTimelinePoint[] = [];

      for (const item of resultsByTime) {
        const date = item.TimePeriod?.Start || 'Unknown';
        let total = 0;
        const services: Record<string, number> = {};

        if (item.Groups) {
          for (const g of item.Groups) {
            const sName = g.Keys?.[0] || 'Unknown';
            const amt = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
            if (Math.abs(amt) >= 0.005) {
              total += amt;
              services[sName] = Number(amt.toFixed(2));
            }
          }
        }

        rawPoints.push({
          date,
          total: Number(total.toFixed(2)),
          services
        });
      }

      if (period === 'weekly' && rawPoints.length > 0) {
        const weeklyPoints: CostTimelinePoint[] = [];
        for (let i = 0; i < rawPoints.length; i += 7) {
          const chunk = rawPoints.slice(i, i + 7);
          let weekTotal = 0;
          const weekServices: Record<string, number> = {};
          for (const pt of chunk) {
            weekTotal += pt.total;
            for (const [sName, sCost] of Object.entries(pt.services)) {
              weekServices[sName] = Number(((weekServices[sName] || 0) + sCost).toFixed(2));
            }
          }
          weeklyPoints.push({
            date: `Wk ${chunk[0].date.slice(5)}`,
            total: Number(weekTotal.toFixed(2)),
            services: weekServices
          });
        }
        globalCache.set(cacheKey, weeklyPoints);
        return weeklyPoints;
      }

      globalCache.set(cacheKey, rawPoints);
      return rawPoints;
    } catch {
      const stale = globalCache.getStale<CostTimelinePoint[]>(cacheKey);
      if (stale) return stale;

      // If weekly is requested and daily cache exists on disk, aggregate from daily cache
      if (period === 'weekly') {
        const dailyStale = globalCache.getStale<CostTimelinePoint[]>(`timeline_daily_${auth.accountId}`);
        if (dailyStale && dailyStale.length > 0) {
          const weeklyPoints: CostTimelinePoint[] = [];
          for (let i = 0; i < dailyStale.length; i += 7) {
            const chunk = dailyStale.slice(i, i + 7);
            let weekTotal = 0;
            const weekServices: Record<string, number> = {};
            for (const pt of chunk) {
              weekTotal += pt.total;
              for (const [sName, sCost] of Object.entries(pt.services)) {
                weekServices[sName] = Number(((weekServices[sName] || 0) + sCost).toFixed(2));
              }
            }
            weeklyPoints.push({
              date: `Wk ${chunk[0].date.slice(5)}`,
              total: Number(weekTotal.toFixed(2)),
              services: weekServices
            });
          }
          return weeklyPoints;
        }
      }

      throw new LiveDataUnavailableError('the cost timeline');
    }
  }

  public static async getRegions(month?: string): Promise<RegionCostItem[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return DemoLedger.regions();
    }

    const { currentStart, currentEnd, prevStart, prevEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `regions_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<RegionCostItem[]>(cacheKey, ttl);
    if (cached) return cached;

    try {
      const [regionGroups, prevRegionGroups] = await Promise.all([
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [
            { Type: 'DIMENSION', Key: 'REGION' },
            { Type: 'DIMENSION', Key: 'SERVICE' }
          ]
        }),
        fetchAllCostGroups({
          TimePeriod: { Start: prevStart, End: prevEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'REGION' }]
        })
      ]);

      const prevMap = new Map<string, number>();
      for (const g of prevRegionGroups) {
        const code = g.Keys?.[0] || 'Unknown';
        prevMap.set(code, parseFloat(g.Metrics?.UnblendedCost?.Amount || '0'));
      }

      let total = 0;
      const currentRegionTotals = new Map<string, number>();
      const regionServiceCounts = new Map<string, Set<string>>();

      for (const g of regionGroups) {
        const code = g.Keys?.[0] || 'Unknown';
        const svc = g.Keys?.[1] || 'Unknown';
        const cost = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        // v3.2.6: every amount counts toward its region's total (sub-cent region x service lines were
        // dropped, so regions summed to $0.01 less than the bill); only the service count skips them
        total += cost;
        currentRegionTotals.set(code, (currentRegionTotals.get(code) || 0) + cost);
        if (Math.abs(cost) >= 0.005) {
          if (!regionServiceCounts.has(code)) {
            regionServiceCounts.set(code, new Set());
          }
          regionServiceCounts.get(code)!.add(svc);
        }
      }

      const roundedRegions = roundToTotal(Array.from(currentRegionTotals.values()));
      const items: RegionCostItem[] = Array.from(currentRegionTotals.entries()).map(([code, cost], ridx) => {
        const prev = prevMap.get(code) || 0;
        const info = AWS_REGIONS_DIRECTORY[code.toLowerCase()] || {
          name: code === 'NoRegion' ? 'Global / Non-Regional (Tax, Route53)' : code,
          country: 'AWS Region / Global',
          flag: '📍'
        };
        const percentOfTotal = total > 0 ? Number(((cost / total) * 100).toFixed(1)) : 0;
        const changeAmount = cost - prev;
        const changePercent = pctChange(cost, prev);
        const activeServices = regionServiceCounts.get(code)?.size || 1;

        return {
          regionCode: code,
          regionName: info.name,
          cost: roundedRegions[ridx],
          previousCost: Number(prev.toFixed(2)),
          percentOfTotal,
          changePercent,
          country: `${info.flag} ${info.country}`,
          activeServices
        };
      })
        // regions whose spend rounds to $0.00 are not listed
        .filter(r => r.cost !== 0)
        .sort((a, b) => b.cost - a.cost);

      globalCache.set(cacheKey, items);
      return items;
    } catch {
      const stale = globalCache.getStale<RegionCostItem[]>(cacheKey);
      if (stale) return stale;
      throw new LiveDataUnavailableError('regions');
    }
  }

  public static async getInvoiceReconciliation(month?: string): Promise<InvoiceReconciliation> {
    const validMonth = normalizeMonthParam(month);
    const { currentStart, currentEnd, isCurrentMonth, billingPeriodName } = getDatePeriods(validMonth);
    const auth = await this.getAuthStatus();
    const services = await this.getServices(validMonth);

    // 1. Cost Explorer split by record type (Usage / Tax / Credit / Refund / Discount ...)
    let ce: CostExplorerRecordTypeSummary;
    if (auth.isDemoMode) {
      ce = summarizeRecordTypes(
        services.map(s => ({
          recordType: s.serviceName.toLowerCase() === 'tax' ? 'Tax' : s.currentMonth < 0 ? 'Credit' : 'Usage',
          amount: s.currentMonth
        }))
      );
    } else {
      const ttl = periodTtl(validMonth);
      try {
        ce = await fetchRecordTypeSummary(currentStart, currentEnd, String(auth.accountId), ttl);
      } catch {
        throw new LiveDataUnavailableError('the bill breakdown');
      }
    }

    // 2. Official AWS invoice(s) for the billing period
    let official: OfficialInvoiceSummary;
    let comparison: InvoiceComparisonRow[] = [];
    if (auth.isDemoMode) {
      official = {
        status: 'demo',
        message: 'Demo mode: connect an AWS account to compare against your real AWS invoice.',
        invoices: []
      };
    } else if (isCurrentMonth) {
      official = {
        status: 'not-issued',
        message: `${billingPeriodName} is still open. AWS issues the invoice after the month closes (usually within the first few days of the next month); the figures below are Cost Explorer estimates.`,
        invoices: []
      };
    } else {
      const [y, m] = currentStart.split('-').map(Number);
      const cacheKey = `official_invoices_${auth.accountId}_${y}_${m}`;
      try {
        let docs = globalCache.get<OfficialInvoiceDocument[]>(cacheKey, historicalTtl());
        if (!docs) {
          const raw = await fetchOfficialInvoices(String(auth.accountId), y, m);
          docs = raw.map(toInvoiceDocument).filter((d): d is OfficialInvoiceDocument => d !== null);
          if (docs.length > 0) globalCache.set(cacheKey, docs);
        }
        const result = compareWithInvoices(ce, docs);
        official = result.official;
        comparison = result.comparison;
        if (official.status === 'not-found') {
          const daysSinceClose = (Date.now() - Date.parse(currentEnd)) / 86_400_000;
          official.message =
            daysSinceClose < 6
              ? `AWS has not issued the ${billingPeriodName} invoice yet (it usually arrives within the first few days of the month). Figures below are Cost Explorer totals.`
              : `No invoice was returned for account ${auth.accountId}. Invoices are issued to the payer (management) account; connect with that account's credentials to compare.`;
        }
      } catch (err: any) {
        official = { status: 'unavailable', message: describeInvoicingError(err), invoices: [] };
      }
    }

    // 3. Line items: every service, net of its credits (sums exactly to the Cost Explorer net total)
    const lineItems = services.map(s => ({
      serviceName: s.serviceName.toLowerCase() === 'tax' ? 'Tax' : s.serviceName,
      amount: s.currentMonth,
      percentage: ce.netTotal !== 0 ? Number(((s.currentMonth / ce.netTotal) * 100).toFixed(1)) : 0,
      ...(s.serviceName.toLowerCase() === 'tax' ? { isTax: true } : {}),
      ...(s.currentMonth < 0 ? { isCredit: true } : {})
    }));

    return {
      billingPeriod: billingPeriodName,
      startDate: currentStart,
      endDate: currentEnd,
      currency: 'USD',
      subtotalUsage: ce.charges,
      taxAmount: ce.tax,
      creditsRefundsAmount: round2(Math.abs(ce.credits + ce.refunds + ce.discounts)),
      totalInvoiceAmount: ce.netTotal,
      isCurrentMonthEstimate: isCurrentMonth,
      lineItems,
      costExplorer: ce,
      officialInvoice: official,
      comparison
    };
  }

  public static async getDailySummary(month?: string): Promise<DailyCostSummary> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return DemoLedger.dailySummary();
    }

    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `daily_summary_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<DailyCostSummary>(cacheKey, ttl);
    if (cached) return cached;

    try {
      const now = new Date();
      let queryStart = currentStart;
      let queryEnd = currentEnd;

      if (isCurrentMonth) {
        // v3.2: last 30 completed days + today's partial figure (End is exclusive, so use tomorrow)
        const thirtyDaysAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 30));
        const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
        queryStart = thirtyDaysAgo.toISOString().split('T')[0];
        queryEnd = tomorrow.toISOString().split('T')[0];
      }

      const resultsByTime = await fetchAllCostResultsByTime({
        TimePeriod: { Start: queryStart, End: queryEnd },
        Granularity: 'DAILY',
        Metrics: ['UnblendedCost'],
        GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }]
      });

      const dailyPoints: {
        date: string;
        dayOfWeek: string;
        amount: number;
        isToday?: boolean;
        isYesterday?: boolean;
        services: Record<string, number>;
      }[] = [];

      const todayStr = now.toISOString().split('T')[0];
      const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const yesterdayStr = yesterdayDate.toISOString().split('T')[0];

      let highestDay = { date: 'N/A', amount: 0 };
      let lowestDay = { date: 'N/A', amount: Number.MAX_VALUE };
      let totalSum = 0;
      const rawDayTotals: number[] = [];

      for (const item of resultsByTime) {
        const dateStr = item.TimePeriod?.Start || 'Unknown';
        let dayTotal = 0;
        const sMap: Record<string, number> = {};

        if (item.Groups) {
          for (const g of item.Groups) {
            const sName = g.Keys?.[0] || 'Unknown';
            const amt = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
            // v3.2.6: fractions of a cent still count toward the day (dropping them lost $0.03 a month
            // on the live account); only the per-service breakdown hides them
            dayTotal += amt;
            if (Math.abs(amt) >= 0.005) {
              sMap[sName] = Number(amt.toFixed(2));
            }
          }
        }

        rawDayTotals.push(dayTotal);
        dayTotal = Number(dayTotal.toFixed(2));
        totalSum += dayTotal;

        const isPartialToday = dateStr === todayStr;
        if (!isPartialToday && dayTotal > highestDay.amount) {
          highestDay = { date: dateStr, amount: dayTotal };
        }
        if (!isPartialToday && dayTotal < lowestDay.amount && dayTotal > 0) {
          lowestDay = { date: dateStr, amount: dayTotal };
        }

        const dayDate = new Date(dateStr);
        const dayOfWeek = dayDate.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

        dailyPoints.push({
          date: dateStr,
          dayOfWeek,
          amount: dayTotal,
          isToday: dateStr === todayStr,
          isYesterday: dateStr === yesterdayStr,
          services: sMap
        });
      }

      // v3.2.1: daily figures add up to the period total to the cent
      // v3.2.6: rounded per calendar month, so the days of each month (the 30-day window spans two)
      // add up to that month's total, not only the window as a whole
      const byMonth = new Map<string, number[]>();
      dailyPoints.forEach((p, i) => {
        const k = p.date.slice(0, 7);
        if (!byMonth.has(k)) byMonth.set(k, []);
        byMonth.get(k)!.push(i);
      });
      for (const idxs of byMonth.values()) {
        const rounded = roundToTotal(idxs.map(i => rawDayTotals[i]));
        idxs.forEach((i, j) => (dailyPoints[i].amount = rounded[j]));
      }

      if (lowestDay.amount === Number.MAX_VALUE) {
        lowestDay = { date: dailyPoints[0]?.date || 'N/A', amount: 0 };
      }

      // Averages use completed days only (today's figure is still accumulating)
      const completedPoints = dailyPoints.filter(p => !p.isToday);
      const completedSum = completedPoints.reduce((acc, p) => acc + p.amount, 0);
      const thirtyDayAverage = completedPoints.length > 0 ? Number((completedSum / completedPoints.length).toFixed(2)) : 0;

      const last7Points = completedPoints.slice(-7);
      const sevenDaySum = last7Points.reduce((acc, p) => acc + p.amount, 0);
      const sevenDayAverage = last7Points.length > 0 ? Number((sevenDaySum / last7Points.length).toFixed(2)) : 0;

      const todayPoint = dailyPoints.find(p => p.isToday);
      const yesterdayPoint = dailyPoints.find(p => p.isYesterday);

      const summary: DailyCostSummary = {
        todayCost: todayPoint?.amount || 0,
        yesterdayCost: yesterdayPoint?.amount || 0,
        sevenDayAverage,
        thirtyDayAverage,
        highestDay,
        lowestDay,
        dailyPoints
      };

      globalCache.set(cacheKey, summary);
      return summary;
    } catch (err: any) {
      console.warn('[COST EXPLORER] getDailySummary live error, checking stale cache:', err.message);
      const stale = globalCache.getStale<DailyCostSummary>(cacheKey);
      if (stale) return stale;
      throw new LiveDataUnavailableError('daily costs');
    }
  }

  public static async getAnomalies(month?: string): Promise<CostAnomaly[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return MockDataService.getAnomalies();
    }

    try {
      const services = await this.getServices(validMonth);
      const anomalies: CostAnomaly[] = [];

      for (const s of services) {
        if (s.serviceName.toLowerCase() === 'tax') continue;

        if (s.previousMonth > 0 && s.changePercent >= 20 && s.changeAmount >= 3) {
          const mult = Number((s.currentMonth / s.previousMonth).toFixed(2));
          const severity: 'high' | 'medium' | 'low' = s.changeAmount >= 50 ? 'high' : s.changeAmount >= 15 ? 'medium' : 'low';
          anomalies.push({
            id: `anom-${s.serviceName.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase()}`,
            service: s.serviceName,
            date: 'Billing Cycle Spike',
            currentCost: s.currentMonth,
            expectedCost: s.previousMonth,
            deviationMultiplier: mult,
            severity,
            title: `${s.serviceName} Increased by +${s.changePercent}%`,
            explanation: `Spending increased from $${s.previousMonth.toFixed(2)} to $${s.currentMonth.toFixed(2)} (+$${s.changeAmount.toFixed(2)}). ${s.description}`,
            drillDownHint: `Inspect ${s.serviceName} in the AWS Services page to see specific usage types and operations driving this cost.`
          });
        } else if (s.previousMonth === 0 && s.currentMonth >= 5) {
          anomalies.push({
            id: `anom-new-${s.serviceName.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase()}`,
            service: s.serviceName,
            date: 'New Service Activated',
            currentCost: s.currentMonth,
            expectedCost: 0,
            deviationMultiplier: 2.0,
            severity: s.currentMonth >= 30 ? 'high' : 'medium',
            title: `New Service Charges: ${s.serviceName}`,
            explanation: `This service generated $${s.currentMonth.toFixed(2)} in charges this month after generating $0.00 last month.`,
            drillDownHint: `Click on ${s.serviceName} to verify which instances or resources were provisioned.`
          });
        }
      }

      anomalies.sort((a, b) => (b.currentCost - b.expectedCost) - (a.currentCost - a.expectedCost));

      if (anomalies.length === 0) {
        anomalies.push({
          id: 'anom-healthy',
          service: 'All Active Services',
          date: 'Current Billing Period',
          currentCost: 0,
          expectedCost: 0,
          deviationMultiplier: 1.0,
          severity: 'low',
          title: 'All Services Operating Within Expected Baselines',
          explanation: 'No unexpected cost spikes or abnormal surges detected across your active AWS services for this billing period.',
          drillDownHint: 'Check the Daily Spending page to track day-to-day burn rate.'
        });
      }

      return anomalies;
    } catch {
      throw new LiveDataUnavailableError('anomalies');
    }
  }

  public static async getSavings(month?: string): Promise<CostSavings[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return MockDataService.getSavings();
    }

    try {
      const services = await this.getServices(validMonth);
      const savings: CostSavings[] = [];

      for (const s of services) {
        if (s.serviceName.toLowerCase() === 'tax') continue;

        if (s.previousMonth > s.currentMonth && s.previousMonth > 0) {
          const savedAmount = Number((s.previousMonth - s.currentMonth).toFixed(2));
          const savedPercent = Number((((s.previousMonth - s.currentMonth) / s.previousMonth) * 100).toFixed(1));

          if (savedAmount >= 0.5) {
            savings.push({
              id: `sav-${s.serviceName.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase()}`,
              service: s.serviceName,
              previousCost: s.previousMonth,
              currentCost: s.currentMonth,
              savedAmount,
              savedPercent,
              explanation: `You spent $${savedAmount.toFixed(2)} less on ${s.serviceName} compared to the previous period (${savedPercent}% reduction). This is from reduced resource runtime, stopped instances, or decreased storage.`
            });
          }
        }
      }

      savings.sort((a, b) => b.savedAmount - a.savedAmount);

      if (savings.length === 0) {
        savings.push({
          id: 'sav-steady',
          service: 'General AWS Infrastructure',
          previousCost: 0,
          currentCost: 0,
          savedAmount: 0,
          savedPercent: 0,
          explanation: 'Spending across active services has remained stable or expanded slightly with current workload demand.'
        });
      }

      return savings;
    } catch {
      throw new LiveDataUnavailableError('savings');
    }
  }

  public static async getAccounts(month?: string): Promise<AccountSpendingItem[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return DemoLedger.accounts();
    }

    const { currentStart, currentEnd, prevStart, prevEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `accounts_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<AccountSpendingItem[]>(cacheKey, ttl);
    if (cached) return cached;

    try {
      const [currentAccts, prevAccts, services] = await Promise.all([
        fetchAllCostGroups({
          TimePeriod: { Start: currentStart, End: currentEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' }]
        }),
        fetchAllCostGroups({
          TimePeriod: { Start: prevStart, End: prevEnd },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' }]
        }),
        this.getServices(validMonth)
      ]);

      const prevMap = new Map<string, number>();
      for (const g of prevAccts) {
        const id = g.Keys?.[0] || 'Unknown';
        prevMap.set(id, parseFloat(g.Metrics?.UnblendedCost?.Amount || '0'));
      }

      const topServices = services.slice(0, 3).map(s => ({ name: s.serviceName, cost: s.currentMonth }));

      let total = 0;
      const rawList: { id: string; current: number; prev: number }[] = [];
      for (const g of currentAccts) {
        const id = g.Keys?.[0] || 'Unknown';
        const current = parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
        if (Math.abs(current) >= 0.005) {
          total += current;
          rawList.push({ id, current, prev: prevMap.get(id) || 0 });
        }
      }

      if (rawList.length === 0) {
        const curSpend = services.reduce((acc, s) => acc + s.currentMonth, 0);
        const prevSpend = services.reduce((acc, s) => acc + s.previousMonth, 0);
        const changePercent = prevSpend > 0 ? Number((((curSpend - prevSpend) / prevSpend) * 100).toFixed(1)) : 0;
        const singleAccount = [
          {
            accountId: auth.accountId || 'unknown',
            accountName: 'Primary AWS Account',
            cost: Number(curSpend.toFixed(2)),
            previousCost: Number(prevSpend.toFixed(2)),
            percentOfTotal: 100,
            changePercent,
            topServices
          }
        ];
        globalCache.set(cacheKey, singleAccount);
        return singleAccount;
      }

      // v3.2.1: each account's own top services (previously every account showed the overall top 3)
      const matrix = await this.getAccountServiceMatrix(validMonth).catch(() => [] as { accountId: string; service: string; amount: number }[]);
      const topFor = (id: string) => {
        const own = matrix.filter(r => r.accountId === id && r.service !== 'Tax').sort((x, y) => y.amount - x.amount);
        return own.length ? own.slice(0, 3).map(r => ({ name: r.service, cost: Number(r.amount.toFixed(2)) })) : topServices;
      };

      // v3.2.6: account figures add up to the bill to the cent (they were rounded one by one)
      const roundedAccounts = roundToTotal(rawList.map(a => a.current));
      const items = rawList.map((a, aidx) => {
        const changeAmount = a.current - a.prev;
        const changePercent = pctChange(a.current, a.prev);
        const percentOfTotal = total > 0 ? Number(((a.current / total) * 100).toFixed(1)) : 100;
        const isCurrentAuth = a.id === auth.accountId;

        return {
          accountId: a.id,
          accountName: isCurrentAuth ? `Primary Account (${a.id})` : `Linked Account (${a.id})`,
          cost: roundedAccounts[aidx],
          previousCost: Number(a.prev.toFixed(2)),
          percentOfTotal,
          changePercent,
          topServices: topFor(a.id)
        };
      }).sort((a, b) => b.cost - a.cost);

      globalCache.set(cacheKey, items);
      return items;
    } catch {
      const stale = globalCache.getStale<AccountSpendingItem[]>(cacheKey);
      if (stale) return stale;

      const services = await this.getServices(validMonth);
      if (services.length > 0) {
        const curSpend = services.reduce((acc, s) => acc + s.currentMonth, 0);
        const prevSpend = services.reduce((acc, s) => acc + s.previousMonth, 0);
        const changePercent = prevSpend > 0 ? Number((((curSpend - prevSpend) / prevSpend) * 100).toFixed(1)) : 0;
        return [
          {
            accountId: auth.accountId || 'unknown',
            accountName: `Primary Account (${auth.accountId || 'unknown'})`,
            cost: Number(curSpend.toFixed(2)),
            previousCost: Number(prevSpend.toFixed(2)),
            percentOfTotal: 100,
            changePercent,
            topServices: services.slice(0, 3).map(s => ({ name: s.serviceName, cost: s.currentMonth }))
          }
        ];
      }
      throw new LiveDataUnavailableError('accounts');
    }
  }

  /**
   * v3.2.1: exact cost per (linked account, service) for a month, tax included as service "Tax".
   * Used for per-account tax rates, account-aware allocation and each account's top services.
   */
  public static async getAccountServiceMatrix(month?: string): Promise<{ accountId: string; service: string; amount: number }[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) return [];
    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `acctsvc_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<{ accountId: string; service: string; amount: number }[]>(cacheKey, ttl);
    if (cached) return cached;
    const groups = await fetchAllCostGroups({
      TimePeriod: { Start: currentStart, End: currentEnd },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
      GroupBy: [
        { Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' },
        { Type: 'DIMENSION', Key: 'SERVICE' }
      ]
    });
    const m = new Map<string, { accountId: string; service: string; amount: number }>();
    for (const g of groups) {
      const accountId = String(g.Keys?.[0] || 'Unknown');
      const service = String(g.Keys?.[1] || 'Unknown');
      const k = `${accountId}||${service}`;
      const e = m.get(k) || { accountId, service, amount: 0 };
      e.amount += parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
      m.set(k, e);
    }
    const rows = Array.from(m.values()).filter(r => Math.abs(r.amount) >= 0.005);
    globalCache.set(cacheKey, rows);
    return rows;
  }

  /**
   * v3.2.1: credits, refunds and discounts per (linked account, service). Resource costs are worked
   * out on usage, and these are then applied to the resources of that account and service.
   */
  public static async getAccountServiceCreditMatrix(month?: string): Promise<{ accountId: string; service: string; amount: number }[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) return [];
    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `acctcredit_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<{ accountId: string; service: string; amount: number }[]>(cacheKey, ttl);
    if (cached) return cached;
    const groups = await fetchAllCostGroups({
      TimePeriod: { Start: currentStart, End: currentEnd },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
      Filter: {
        Dimensions: {
          Key: 'RECORD_TYPE',
          Values: ['Credit', 'Refund', 'BundledDiscount', 'Bundled Discount', 'EdpDiscount', 'PrivateRateDiscount', 'DistributorDiscount', 'Discount']
        }
      },
      GroupBy: [
        { Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' },
        { Type: 'DIMENSION', Key: 'SERVICE' }
      ]
    });
    const m = new Map<string, { accountId: string; service: string; amount: number }>();
    for (const g of groups) {
      const accountId = String(g.Keys?.[0] || 'Unknown');
      const service = String(g.Keys?.[1] || 'Unknown');
      const k = `${accountId}||${service}`;
      const e = m.get(k) || { accountId, service, amount: 0 };
      e.amount += parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
      m.set(k, e);
    }
    const rows = Array.from(m.values()).filter(r => Math.abs(r.amount) >= 0.005);
    globalCache.set(cacheKey, rows);
    return rows;
  }

  /**
   * v3.2.1: cost per (service, usage type) for a month - used to split every line into compute,
   * storage and networking by what AWS actually billed (e.g. data transfer inside S3 or EC2).
   */
  public static async getServiceUsageTypeMatrix(month?: string): Promise<{ service: string; usageType: string; amount: number; quantity: number }[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) return [];
    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `svcusage_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<{ service: string; usageType: string; amount: number; quantity: number }[]>(cacheKey, ttl);
    if (cached) return cached;
    const groups = await fetchAllCostGroups({
      TimePeriod: { Start: currentStart, End: currentEnd },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost', 'UsageQuantity'],
      GroupBy: [
        { Type: 'DIMENSION', Key: 'SERVICE' },
        { Type: 'DIMENSION', Key: 'USAGE_TYPE' }
      ]
    });
    const m = new Map<string, { service: string; usageType: string; amount: number; quantity: number }>();
    for (const g of groups) {
      const service = String(g.Keys?.[0] || 'Unknown');
      const usageType = String(g.Keys?.[1] || 'Unknown');
      const k = `${service}||${usageType}`;
      const e = m.get(k) || { service, usageType, amount: 0, quantity: 0 };
      e.amount += parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
      e.quantity += parseFloat(g.Metrics?.UsageQuantity?.Amount || '0');
      m.set(k, e);
    }
    const rows = Array.from(m.values()).filter(r => Math.abs(r.amount) >= 0.005 || r.quantity > 0);
    globalCache.set(cacheKey, rows);
    return rows;
  }

  /**
   * v3.2.1: effective on-demand price per instance-hour, by "<REGIONPREFIX>:<instance type>", from
   * what AWS actually billed (cost / hours of BoxUsage). Replaces the old hard-coded US price list.
   */
  public static async getEffectiveHourlyRates(month?: string): Promise<Record<string, number>> {
    const rows = await this.getServiceUsageTypeMatrix(month).catch(() => []);
    const out: Record<string, { c: number; q: number }> = {};
    for (const r of rows) {
      const m = r.usageType.match(/^(?:([A-Z0-9]+)-)?BoxUsage:([a-z0-9.]+)$/i);
      if (!m || !(r.quantity > 0) || r.amount <= 0) continue;
      const key = `${(m[1] || 'USE1').toUpperCase()}:${m[2].toLowerCase()}`;
      const e = (out[key] = out[key] || { c: 0, q: 0 });
      e.c += r.amount;
      e.q += r.quantity;
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Math.round((v.c / v.q) * 10000) / 10000]));
  }

  /**
   * v3.2.1: cost per (linked account, usage type) for one service, e.g. which account ran the
   * t4g.xlarge hours. Used to put usage with no listed resource on the right account.
   */
  public static async getServiceUsageAccountMatrix(
    service: string,
    month?: string
  ): Promise<{ accountId: string; usageType: string; amount: number }[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) return [];
    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `acctusage_${encodeURIComponent(service)}_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<{ accountId: string; usageType: string; amount: number }[]>(cacheKey, ttl);
    if (cached) return cached;
    const groups = await fetchAllCostGroups({
      TimePeriod: { Start: currentStart, End: currentEnd },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
      Filter: { Dimensions: { Key: 'SERVICE', Values: [service] } },
      GroupBy: [
        { Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' },
        { Type: 'DIMENSION', Key: 'USAGE_TYPE' }
      ]
    });
    const m = new Map<string, { accountId: string; usageType: string; amount: number }>();
    for (const g of groups) {
      const accountId = String(g.Keys?.[0] || 'Unknown');
      const usageType = String(g.Keys?.[1] || 'Unknown');
      const k = `${accountId}||${usageType}`;
      const e = m.get(k) || { accountId, usageType, amount: 0 };
      e.amount += parseFloat(g.Metrics?.UnblendedCost?.Amount || '0');
      m.set(k, e);
    }
    const rows = Array.from(m.values()).filter(r => Math.abs(r.amount) >= 0.005);
    globalCache.set(cacheKey, rows);
    return rows;
  }

  /**
   * v3.2: exact cost per (tag value, service) for one cost allocation tag key.
   * Returns null when tags are not activated or the key has no data. Untagged spend has tagValue ''.
   */
  public static async getTagServiceMatrix(
    candidateKeys: string[],
    month?: string
  ): Promise<{ tagKey: string; rows: { tagValue: string; service: string; amount: number }[] } | null> {
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode || candidateKeys.length === 0) return null;
    const available = await this.getActiveTagKeys(month);
    const lowerAvail = new Map(available.map(k => [k.toLowerCase(), k]));
    const tagKey = candidateKeys.map(k => lowerAvail.get(k.toLowerCase())).find(Boolean);
    if (!tagKey) return null;
    return this.getTagServiceMatrixForKey(tagKey, month);
  }

  /** v3.2.1: cost allocation tag keys that have data in the month (one cached Cost Explorer call). */
  public static async getActiveTagKeys(month?: string): Promise<string[]> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) return [];
    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const keysKey = `tagkeys_${monthCacheKey(validMonth)}_${auth.accountId}`;
    let available = globalCache.get<string[]>(keysKey, ttl);
    if (!available) {
      const ceClient = getCostExplorerClient();
      const res = await executeSafeReadOnlyOperation('GetTags', () =>
        ceClient.send(new GetTagsCommand({ TimePeriod: { Start: currentStart, End: currentEnd } }))
      );
      available = (res.Tags || []).filter(Boolean) as string[];
      globalCache.set(keysKey, available);
    }
    return available;
  }

  /** Exact cost per (tag value, service) for one tag key. Untagged spend has tagValue ''. */
  public static async getTagServiceMatrixForKey(
    tagKey: string,
    month?: string
  ): Promise<{ tagKey: string; rows: { tagValue: string; service: string; amount: number }[] }> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `tagmatrix_${tagKey}_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<{ tagKey: string; rows: { tagValue: string; service: string; amount: number }[] }>(cacheKey, ttl);
    if (cached) return cached;
    const groups = await fetchAllCostGroups({
      TimePeriod: { Start: currentStart, End: currentEnd },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
      GroupBy: [
        { Type: 'TAG', Key: tagKey },
        { Type: 'DIMENSION', Key: 'SERVICE' }
      ]
    });
    const rows = groups
      .map(g => {
        const raw = String(g.Keys?.[0] || '');
        const value = raw.includes('$') ? raw.split('$').slice(1).join('$') : raw;
        return { tagValue: value.trim(), service: String(g.Keys?.[1] || 'Unknown'), amount: parseFloat(g.Metrics?.UnblendedCost?.Amount || '0') };
      })
      .filter(r => Math.abs(r.amount) >= 0.005);
    const result = { tagKey, rows };
    globalCache.set(cacheKey, result);
    return result;
  }

  public static async getTags(month?: string): Promise<{ tags: TagSpendingItem[]; tagsAvailable: boolean; explanation: string; keySummaries?: { tagKey: string; tagged: number; untagged: number; values: number }[] }> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return normalizeDemoTags(MockDataService.getTags(), DemoLedger.monthToDate());
    }

    const { currentStart, currentEnd, isCurrentMonth } = getDatePeriods(validMonth);
    const ttl = periodTtl(validMonth);
    const cacheKey = `tags_${monthCacheKey(validMonth)}_${auth.accountId}`;
    const cached = globalCache.get<{ tags: TagSpendingItem[]; tagsAvailable: boolean; explanation: string }>(cacheKey, ttl);
    if (cached) return cached;

    try {
      const ceClient = getCostExplorerClient();
      const tagsRes = await executeSafeReadOnlyOperation('GetTags', async () => {
        return await ceClient.send(new GetTagsCommand({
          TimePeriod: { Start: currentStart, End: currentEnd }
        }));
      });

      const tagKeys = (tagsRes.Tags || []).filter(Boolean);
      if (tagKeys.length === 0) {
        const emptyResult = {
          tags: [],
          tagsAvailable: false,
          explanation: 'No AWS Cost Allocation Tags are currently activated in this AWS account. In AWS, resource tags (like Environment, Project, Owner) only appear in Cost Explorer once you explicitly activate them in AWS Billing Console > Cost Allocation Tags. Once activated, AWS publishes tagged billing data within 24 hours.'
        };
        globalCache.set(cacheKey, emptyResult);
        return emptyResult;
      }

      // v3.2.1: every active key (not just the first four); untagged spend is reported per key in
      // keySummaries instead of as a "(untagged)" value that repeats the whole bill for every key
      const services = await this.getServices(validMonth);
      const totalAWS = services.reduce((acc, s) => acc + s.currentMonth, 0);
      const tags: TagSpendingItem[] = [];
      const keySummaries: { tagKey: string; tagged: number; untagged: number; values: number }[] = [];
      for (let i = 0; i < tagKeys.length; i += 4) {
        const batch = await Promise.all(
          tagKeys.slice(i, i + 4).map(k => this.getTagServiceMatrixForKey(k as string, validMonth).catch(() => null))
        );
        for (const m of batch) {
          if (!m) continue;
          const byVal = new Map<string, { cost: number; services: { name: string; cost: number }[] }>();
          let untagged = 0;
          for (const r of m.rows) {
            if (!r.tagValue) {
              untagged += r.amount;
              continue;
            }
            const e = byVal.get(r.tagValue) || { cost: 0, services: [] };
            e.cost += r.amount;
            e.services.push({ name: r.service, cost: Number(r.amount.toFixed(2)) });
            byVal.set(r.tagValue, e);
          }
          let tagged = 0;
          for (const [val, info] of byVal.entries()) {
            tagged += info.cost;
            tags.push({
              tagKey: m.tagKey,
              tagValue: val,
              cost: Number(info.cost.toFixed(2)),
              percentOfTotal: totalAWS > 0 ? Number(((info.cost / totalAWS) * 100).toFixed(1)) : 0,
              services: info.services.sort((a, b) => b.cost - a.cost).slice(0, 4)
            });
          }
          keySummaries.push({ tagKey: m.tagKey, tagged: Number(tagged.toFixed(2)), untagged: Number(untagged.toFixed(2)), values: byVal.size });
        }
      }
      keySummaries.sort((a, b) => b.tagged - a.tagged);

      tags.sort((a, b) => b.cost - a.cost);

      const result = {
        tags,
        keySummaries,
        tagsAvailable: tags.length > 0,
        explanation: tags.length > 0
          ? 'Active AWS Cost Allocation Tags tracked in your account.'
          : 'Cost Allocation Tags are registered, but no tagged spend was recorded in this billing period.'
      };
      globalCache.set(cacheKey, result);
      return result;
    } catch {
      const stale = globalCache.getStale<{ tags: TagSpendingItem[]; tagsAvailable: boolean; explanation: string }>(cacheKey);
      if (stale) return stale;
      return {
        tags: [],
        tagsAvailable: false,
        explanation: 'No AWS Cost Allocation Tags are currently activated in this AWS account. In AWS, resource tags (like Environment, Project, Owner) only appear in Cost Explorer once you explicitly activate them in AWS Billing Console > Cost Allocation Tags. Once activated, AWS publishes tagged billing data within 24 hours.'
      };
    }
  }

  public static async getCategoryDeepDive(
    category: DeepDiveCategory,
    month?: string
  ): Promise<CategoryBreakdown> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    // v3.2: demo mode derives categories from the same service list as every other screen

    try {
      const services = await this.getServices(validMonth);
      const totalAWS = services.reduce((acc, s) => acc + s.currentMonth, 0);

      const matched = services.filter(s => s.category === category);
      // Note: if Storage is selected and EC2 - Other exists (which holds EBS volumes/snapshots), include it as an informative storage component as well
      // v3.2: each service belongs to exactly one category, so the five categories add up to the bill
      const effectiveList = matched;

      const catTotal = effectiveList.reduce((acc, s) => acc + s.currentMonth, 0);
      const percentOfTotalSpend = totalAWS > 0 ? Number(((catTotal / totalAWS) * 100).toFixed(1)) : 0;

      const guides: Record<DeepDiveCategory, { summary: string; guide: string; recs: string[] }> = {
        Compute: {
          summary: `Compute represents your virtual servers (EC2, Lightsail), web app builders (Amplify), containers, and serverless compute runtime. Your total Compute spend for this period is $${catTotal.toFixed(2)} (${percentOfTotalSpend}% of total AWS bill).`,
          guide: 'Compute costs are charged per second or hour while virtual machines and workloads are powered on. Stopping unneeded development or staging instances during nights and weekends can yield immediate 30-50% savings.',
          recs: [
            'Review stopped vs running instances on the Machine Names & Inventory page.',
            'Schedule automated stopping of non-production staging servers during off-hours.',
            'Evaluate Compute Savings Plans or 1-year Reserved Instances for 24/7 baseline production servers to save up to 40%.'
          ]
        },
        Storage: {
          summary: `Storage represents S3 object buckets, EC2 Elastic Block Store (EBS) disk volumes, and snapshot backups. Total Storage & Disk spend is $${catTotal.toFixed(2)} (${percentOfTotalSpend}% of total AWS bill).`,
          guide: 'Storage costs accrue 24/7 regardless of whether attached servers are running or stopped. EBS volumes (billed under EC2 - Other) continue charging for provisioned gigabytes even when an EC2 instance is in stopped state.',
          recs: [
            'Check for unattached EBS volumes from terminated instances that are still incurring storage fees.',
            'Apply S3 Lifecycle policies to automatically transition older backups to Glacier Flexible Retrieval or Deep Archive.',
            'Delete outdated manual EBS snapshots and test database dumps.'
          ]
        },
        Database: {
          summary: `Database represents managed database engines including RDS, Aurora, DynamoDB, and ElastiCache. Total Database spend is $${catTotal.toFixed(2)} (${percentOfTotalSpend}% of total AWS bill).`,
          guide: 'AWS managed databases include underlying compute, multi-AZ high availability mirroring, automated backups, and provisioned storage.',
          recs: [
            'Ensure non-production development databases are paused or stopped when not in active use.',
            'Review database instance sizing (CPU/RAM metrics) to avoid paying for oversized database tiers.',
            'Consider Graviton-based database instances (e.g. db.t4g / db.r6g) for 20% better price-performance.'
          ]
        },
        Networking: {
          summary: `Networking represents Virtual Private Clouds (VPC), public IPv4 addresses, NAT Gateways, Route 53 DNS, CloudFront CDN, and API Gateway. Total Networking spend is $${catTotal.toFixed(2)} (${percentOfTotalSpend}% of total AWS bill).`,
          guide: 'Networking charges cover VPC transit, cross-AZ traffic, Route 53 DNS zones, and AWS hourly charges for public IPv4 addresses ($0.005/hour per IP).',
          recs: [
            'Review assigned Elastic Public IPs on the Inventory page to ensure unattached IPs are released.',
            'Keep high-bandwidth EC2-to-RDS communication in the same Availability Zone to eliminate cross-AZ data transfer fees.',
            'Use VPC Endpoints for S3 traffic to route privately and avoid NAT Gateway data processing charges.'
          ]
        },
        'AI & ML': {
          summary: `AI & ML represents generative AI foundation models on Amazon Bedrock (such as Anthropic Claude Sonnet & Claude Haiku) and machine learning workloads. Total AI & ML spend is $${catTotal.toFixed(2)} (${percentOfTotalSpend}% of total AWS bill).`,
          guide: 'Amazon Bedrock charges strictly per 1,000 input prompt tokens and output completion tokens without fixed hourly server fees when using on-demand inference.',
          recs: [
            'Enable Amazon Bedrock Prompt Caching for repeated system prompts and large document contexts to cut input token costs by up to 90%.',
            'Route lightweight classification, extraction, and routing requests to Claude Haiku instead of Claude Sonnet.',
            'Cap max_tokens on API calls and trim redundant conversation history.'
          ]
        }
      };

      const meta = guides[category] || guides.Compute;

      const catServices = effectiveList.map(s => {
        const percentOfCat = catTotal > 0 ? Number(((s.currentMonth / catTotal) * 100).toFixed(1)) : 0;
        return {
          serviceName: s.serviceName,
          cost: s.currentMonth,
          percentOfCategory: percentOfCat,
          components: [
            {
              name: `${s.serviceName} Usage & Runtime`,
              cost: s.currentMonth,
              explanation: s.plainEnglishExplanation
            }
          ]
        };
      });

      return {
        category,
        totalCost: Number(catTotal.toFixed(2)),
        percentOfTotalSpend,
        summary: meta.summary,
        plainEnglishGuide: meta.guide,
        services: catServices,
        recommendations: meta.recs
      };
    } catch {
      throw new LiveDataUnavailableError(`the ${category} category`);
    }
  }

  public static async getDrillDownTree(month?: string): Promise<DrillDownNode> {
    const validMonth = normalizeMonthParam(month);
    const auth = await this.getAuthStatus();
    // v3.2: demo mode derives the tree from the same service list as every other screen

    try {
      const services = await this.getServices(validMonth);
      const totalAWS = services.reduce((acc, s) => acc + s.currentMonth, 0);

      const categoriesMap = new Map<string, ServiceCostItem[]>();
      for (const s of services) {
        const cat = s.category || 'Other';
        if (!categoriesMap.has(cat)) categoriesMap.set(cat, []);
        categoriesMap.get(cat)!.push(s);
      }

      const catNodes: DrillDownNode[] = [];
      for (const [catName, catServices] of categoriesMap.entries()) {
        const catTotal = catServices.reduce((acc, s) => acc + s.currentMonth, 0);
        const percentOfTotal = totalAWS > 0 ? Number(((catTotal / totalAWS) * 100).toFixed(1)) : 0;

        const serviceNodes: DrillDownNode[] = catServices.map(s => {
          const sPercent = catTotal > 0 ? Number(((s.currentMonth / catTotal) * 100).toFixed(1)) : 0;
          return {
            level: 2,
            levelName: 'Service',
            key: `service-${s.serviceName.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase()}`,
            name: s.serviceName,
            cost: s.currentMonth,
            percentOfParent: sPercent,
            changePercent: s.changePercent,
            explanation: s.plainEnglishExplanation,
            hasChildren: false
          };
        });

        catNodes.push({
          level: 1,
          levelName: 'Category',
          key: `cat-${catName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
          name: `${catName} Services`,
          cost: Number(catTotal.toFixed(2)),
          percentOfParent: percentOfTotal,
          explanation: `All AWS services grouped under ${catName}.`,
          hasChildren: serviceNodes.length > 0,
          children: serviceNodes
        });
      }

      catNodes.sort((a, b) => b.cost - a.cost);

      const { billingPeriodName } = getDatePeriods(validMonth);

      return {
        level: 0,
        levelName: 'Root',
        key: 'root-total',
        name: `Total AWS Spend (${billingPeriodName})`,
        cost: Number(totalAWS.toFixed(2)),
        percentOfParent: 100,
        explanation: 'Grand total AWS expenditure across all regions, accounts, and infrastructure components.',
        hasChildren: true,
        children: catNodes
      };
    } catch {
      throw new LiveDataUnavailableError('the drill-down tree');
    }
  }

  public static async handleSearch(query: string, month?: string): Promise<SearchQueryResult> {
    const validMonth = normalizeMonthParam(month);
    const q = query.toLowerCase().trim();
    if (!q) {
      return {
        query,
        intent: 'general',
        title: 'Search AWS Billing & Infrastructure',
        summary: 'Enter an AWS service, category, region, or resource name to quickly navigate your FinOps dashboard.',
        relevantData: {}
      };
    }

    const auth = await this.getAuthStatus();
    if (auth.isDemoMode) {
      return MockDataService.handleSearch(query);
    }

    const [overview, services] = await Promise.all([
      this.getDashboardOverview(validMonth),
      this.getServices(validMonth)
    ]);
    const { billingPeriodName } = getDatePeriods(validMonth);
    // v3.2.6: match whole words, so "maintenance" or "detail" no longer counts as "ai",
    // "ship" as "ip" (words of 3+ letters also match as a prefix: "tags", "bills", "instances")
    const has = (...words: string[]) => words.some(w => searchWordRegex(w).test(q));

    if (has('increase') || has('change') || has('why') || has('spike') || has('higher')) {
      const diff = Number((overview.currentMonthSpend - overview.previousMonthSpend).toFixed(2));
      const sign = diff >= 0 ? '+' : '-';
      return {
        query,
        intent: 'increase_explanation',
        title: `Billing Change Analysis (${billingPeriodName})`,
        summary: `Total spend for ${billingPeriodName} is $${overview.currentMonthSpend.toFixed(2)} (${sign}$${Math.abs(diff).toFixed(2)} / ${overview.spendChangePercent >= 0 ? '+' : ''}${overview.spendChangePercent}% vs previous period). The largest cost driver is ${overview.topService.name} at $${overview.topService.amount.toFixed(2)} (${overview.topService.percentage}% of total).`,
        highlightNumber: `${sign}$${Math.abs(diff).toFixed(2)} (${overview.spendChangePercent >= 0 ? '+' : ''}${overview.spendChangePercent}%)`,
        relevantData: {
          currentMonthSpend: overview.currentMonthSpend,
          previousMonthSpend: overview.previousMonthSpend,
          topService: overview.topService
        },
        suggestedAction: {
          page: 'anomalies',
          label: 'Inspect Cost Spikes & Savings'
        }
      };
    }

    if (has('bedrock') || has('claude') || has('ai') || has('llm') || has('sonnet') || has('haiku')) {
      const aiServices = services.filter(s => s.category === 'AI & ML');
      const aiTotal = aiServices.reduce((acc, s) => acc + s.currentMonth, 0);
      const breakdownStr = aiServices.length > 0
        ? aiServices.map(s => `${s.serviceName}: $${s.currentMonth.toFixed(2)}`).join(', ')
        : 'No Bedrock AI charges recorded in this period';
      return {
        query,
        intent: 'category_lookup',
        title: `Generative AI & Amazon Bedrock Spend (${billingPeriodName})`,
        summary: `Total AI & ML expenditure for ${billingPeriodName} is $${aiTotal.toFixed(2)} (${breakdownStr}).`,
        highlightNumber: `$${aiTotal.toFixed(2)} (${billingPeriodName})`,
        relevantData: { category: 'AI & ML', total: aiTotal, services: aiServices },
        suggestedAction: {
          page: 'ai',
          label: 'View AI & Bedrock Deep-Dive'
        }
      };
    }

    if (has('ec2') || has('server') || has('compute') || has('instance')) {
      const ec2Compute = services.find(s => s.serviceName.includes('Elastic Compute Cloud'))?.currentMonth || 0;
      const ec2Other = services.find(s => s.serviceName === 'EC2 - Other')?.currentMonth || 0;
      const lightsail = services.find(s => s.serviceName.includes('Lightsail'))?.currentMonth || 0;
      const totalCompute = Number((ec2Compute + ec2Other + lightsail).toFixed(2));
      return {
        query,
        intent: 'service_lookup',
        title: `EC2 & Compute Infrastructure (${billingPeriodName})`,
        summary: `In ${billingPeriodName}, EC2 Compute is $${ec2Compute.toFixed(2)}, EC2-Other (EBS disks/IPs) is $${ec2Other.toFixed(2)}${lightsail > 0 ? `, and Lightsail is $${lightsail.toFixed(2)}` : ''}. Combined compute infrastructure totals $${totalCompute.toFixed(2)}.`,
        highlightNumber: `$${totalCompute.toFixed(2)} Compute`,
        relevantData: { service: 'Amazon Elastic Compute Cloud - Compute', totalCompute },
        suggestedAction: {
          page: 'services',
          label: 'View EC2 Service Details',
          params: { service: 'Amazon Elastic Compute Cloud - Compute' }
        }
      };
    }

    if (has('storage') || has('s3') || has('bucket') || has('ebs') || has('disk')) {
      const s3Cost = services.find(s => s.serviceName.includes('Simple Storage Service'))?.currentMonth || 0;
      const ebsCost = services.find(s => s.serviceName === 'EC2 - Other')?.currentMonth || 0;
      const totalStorage = Number((s3Cost + ebsCost).toFixed(2));
      return {
        query,
        intent: 'category_lookup',
        title: `Storage & S3 Buckets (${billingPeriodName})`,
        summary: `In ${billingPeriodName}, Amazon S3 storage is $${s3Cost.toFixed(2)} and EC2 supporting EBS disk/snapshot infrastructure is $${ebsCost.toFixed(2)} (Total: $${totalStorage.toFixed(2)}).`,
        highlightNumber: `$${totalStorage.toFixed(2)} Storage`,
        relevantData: { category: 'Storage', s3Cost, ebsCost },
        suggestedAction: {
          page: 'storage',
          label: 'View Storage Deep-Dive'
        }
      };
    }

    if (has('database') || has('rds') || has('postgres') || has('mysql') || has('dynamo')) {
      const dbServices = services.filter(s => s.category === 'Database');
      const dbTotal = dbServices.reduce((acc, s) => acc + s.currentMonth, 0);
      return {
        query,
        intent: 'category_lookup',
        title: `Managed Databases (${billingPeriodName})`,
        summary: `Total database expenditure for ${billingPeriodName} is $${dbTotal.toFixed(2)} across ${dbServices.length} database service(s).`,
        highlightNumber: `$${dbTotal.toFixed(2)} Databases`,
        relevantData: { category: 'Database', total: dbTotal },
        suggestedAction: {
          page: 'databases',
          label: 'View Database Deep-Dive'
        }
      };
    }

    if (has('region') || has('mumbai') || has('oregon') || has('location') || has('where')) {
      return {
        query,
        intent: 'region_lookup',
        title: `Regional Spend Distribution (${billingPeriodName})`,
        summary: `Your highest-spending region in ${billingPeriodName} is ${overview.topRegion.name} at $${overview.topRegion.amount.toFixed(2)} (${overview.topRegion.percentage}% of total bill).`,
        highlightNumber: `${overview.topRegion.name}: $${overview.topRegion.amount.toFixed(2)}`,
        relevantData: { topRegion: overview.topRegion },
        suggestedAction: {
          page: 'regions',
          label: 'Explore Regional Analysis'
        }
      };
    }

    if (has('inventory') || has('machine') || has('name') || has('ip') || has('tag') || has('running') || has('stopped')) {
      return {
        query,
        intent: 'general',
        title: 'Cloud Machine Names & Inventory',
        summary: 'See human-readable server names, instance IDs, private/public IPs, RDS databases, and running states without logging into the AWS Console.',
        highlightNumber: 'Live Fleet',
        relevantData: {},
        suggestedAction: {
          page: 'inventory',
          label: 'Open Machine Inventory'
        }
      };
    }

    if (has('activity') || has('user') || has('iam') || has('who') || has('audit')) {
      return {
        query,
        intent: 'general',
        title: 'IAM User Activity & Audit Trail',
        summary: 'Audit recent management API calls and see which IAM users or automation roles are interacting with your infrastructure.',
        highlightNumber: 'CloudTrail Audit',
        relevantData: {},
        suggestedAction: {
          page: 'activity',
          label: 'Open User Activity Logs'
        }
      };
    }

    if (has('invoice') || has('bill') || has('tax') || has('reconcil')) {
      return {
        query,
        intent: 'general',
        title: `Invoice Reconciliation (${billingPeriodName})`,
        summary: `Total invoiced amount for ${billingPeriodName} is $${overview.currentMonthSpend.toFixed(2)} across ${overview.activeServicesCount} active charge categories.`,
        highlightNumber: `$${overview.currentMonthSpend.toFixed(2)} Total`,
        relevantData: {},
        suggestedAction: {
          page: 'invoice',
          label: 'Open Bill Reconciliation'
        }
      };
    }

    return {
      query,
      intent: 'general',
      title: `Search Query: "${query}"`,
      summary: `Total spend in ${billingPeriodName} is $${overview.currentMonthSpend.toFixed(2)} across ${overview.activeServicesCount} active AWS services, led by ${overview.topService.name} ($${overview.topService.amount.toFixed(2)}).`,
      highlightNumber: `$${overview.currentMonthSpend.toFixed(2)}`,
      relevantData: { query },
      suggestedAction: {
        page: 'glossary',
        label: 'Search Plain English Glossary'
      }
    };
  }
}
