import { CostExplorerService } from './costExplorerService.js';
import { HttpError, LiveDataUnavailableError } from '../http.js';
import { globalCache } from '../cache/fileCache.js';
import { getCurrentRegion } from './awsClients.js';
import { CostForecastReport, ForecastPoint } from '../../shared/types.js';

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export interface MonthProjection {
  completedDays: number;
  daysInMonth: number;
  remainingDays: number;
  runRateDaily: number;
  projectedMonthEnd: number;
  min: number;
  max: number;
}

/**
 * v3.2: the ONE month-end projection used everywhere (Overview, Forecast, Executive report).
 *
 * monthToDate covers completed UTC days only (Cost Explorer data for "today" is partial).
 * Run rate = 70% average of the last 7 completed days + 30% month-to-date average, when at least
 * 7 completed days exist; otherwise the month-to-date average.
 * Range = remaining days at 90% .. 118% of the run rate (spikes are more common than dips).
 */
export function projectMonthEnd(input: {
  monthToDate: number;
  completedDays: number;
  daysInMonth: number;
  recentCompletedDaily?: number[];
}): MonthProjection {
  const daysInMonth = Math.max(1, input.daysInMonth);
  const completedDays = Math.min(Math.max(0, input.completedDays), daysInMonth);
  const remainingDays = daysInMonth - completedDays;
  const mtdAvg = completedDays > 0 ? input.monthToDate / completedDays : 0;
  const recent = (input.recentCompletedDaily || []).filter(a => Number.isFinite(a));
  let runRate = mtdAvg;
  if (recent.length >= 7 && completedDays > 0) {
    const last7 = recent.slice(-7);
    runRate = (last7.reduce((a, b) => a + b, 0) / 7) * 0.7 + mtdAvg * 0.3;
  } else if (completedDays === 0 && recent.length > 0) {
    runRate = recent.slice(-7).reduce((a, b) => a + b, 0) / Math.min(7, recent.length);
  }
  runRate = Math.max(0, runRate);
  return {
    completedDays,
    daysInMonth,
    remainingDays,
    runRateDaily: round2(runRate),
    projectedMonthEnd: round2(input.monthToDate + remainingDays * runRate),
    min: round2(input.monthToDate + remainingDays * runRate * 0.9),
    max: round2(input.monthToDate + remainingDays * runRate * 1.18)
  };
}

/** Completed UTC days in the current month (Cost Explorer month-to-date excludes today). */
export function completedDaysThisMonth(now = new Date()): number {
  return Math.max(0, now.getUTCDate() - 1);
}

function previousMonthKey(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export class ForecastService {
  /** Month-end forecast for the current billing month. */
  public static async getForecast(): Promise<CostForecastReport> {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
    const auth = await CostExplorerService.getAuthStatus();
    const cacheKey = `cost_forecast_report_${monthKey}_${auth.isDemoMode ? 'demo' : auth.accountId}_${getCurrentRegion()}`;
    const cached = globalCache.get<CostForecastReport>(cacheKey, CACHE_TTL_MS);
    if (cached) return cached;

    try {
      const prevKey = previousMonthKey(now);
      const [overview, dailySummary, services, prevServices] = await Promise.all([
        CostExplorerService.getDashboardOverview(),
        CostExplorerService.getDailySummary(),
        CostExplorerService.getServices(),
        CostExplorerService.getServices(prevKey).catch(() => [])
      ]);

      const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const todayStr = now.toISOString().slice(0, 10);
      const monthPrefix = monthKey + '-';
      const completed = (dailySummary.dailyPoints || []).filter(p => p.date < todayStr);
      const p = projectMonthEnd({
        monthToDate: overview.currentMonthSpend || 0,
        completedDays: completedDaysThisMonth(now),
        daysInMonth,
        recentCompletedDaily: completed.map(x => x.amount)
      });

      // Full previous calendar month (not month-to-date) for a like-for-like growth figure
      const previousFullMonth = round2(prevServices.reduce((a, s) => a + s.currentMonth, 0));
      const projectedGrowthPercent = previousFullMonth > 0 ? round2(((p.projectedMonthEnd - previousFullMonth) / previousFullMonth) * 100) : 0;

      const actualByDate = new Map<string, number>();
      for (const pt of completed) if (pt.date.startsWith(monthPrefix)) actualByDate.set(pt.date, pt.amount);

      const dailyPoints: ForecastPoint[] = [];
      const fallbackActual = p.completedDays > 0 ? (overview.currentMonthSpend || 0) / p.completedDays : 0;
      for (let day = 1; day <= daysInMonth; day++) {
        const dateKey = `${monthPrefix}${String(day).padStart(2, '0')}`;
        if (day <= p.completedDays) {
          dailyPoints.push({ date: dateKey, dayOfMonth: day, actualSpend: round2(actualByDate.get(dateKey) ?? fallbackActual), projectedSpend: undefined });
        } else {
          dailyPoints.push({
            date: dateKey,
            dayOfMonth: day,
            projectedSpend: p.runRateDaily,
            minConfidence: round2(p.runRateDaily * 0.9),
            maxConfidence: round2(p.runRateDaily * 1.18)
          });
        }
      }

      const prevByName = new Map(prevServices.map(s => [s.serviceName, s.currentMonth]));
      const factor = p.completedDays > 0 ? daysInMonth / p.completedDays : 1;
      const keyDrivers = services
        .filter(s => s.serviceName.toLowerCase() !== 'tax' && s.currentMonth > 0)
        .map(s => {
          const projectedCost = round2(s.currentMonth * factor);
          const prevFull = prevByName.get(s.serviceName) || 0;
          return {
            serviceName: s.serviceName,
            projectedCost,
            growthPercent: prevFull > 0 ? round2(((projectedCost - prevFull) / prevFull) * 100) : 0,
            delta: projectedCost - prevFull,
            prevFull
          };
        })
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 4)
        .map(d => ({
          serviceName: d.serviceName,
          projectedCost: d.projectedCost,
          growthPercent: d.growthPercent,
          driverSummary:
            d.prevFull > 0
              ? `${d.delta >= 0 ? '+' : '−'}$${Math.abs(round2(d.delta)).toFixed(2)} vs last month's $${round2(d.prevFull).toFixed(2)} at the current pace.`
              : 'New this month (no spend last month).'
        }));

      const report: CostForecastReport = {
        billingPeriod: now.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
        currentMonthSpend: round2(overview.currentMonthSpend || 0),
        daysElapsed: p.completedDays,
        daysInMonth,
        runRateDaily: p.runRateDaily,
        previousMonthSpend: previousFullMonth,
        projectedMonthEnd: p.projectedMonthEnd,
        projectedGrowthPercent,
        confidenceInterval: { min: p.min, expected: p.projectedMonthEnd, max: p.max },
        dailyPoints,
        keyDrivers
      };

      globalCache.set(cacheKey, report);
      return report;
    } catch (err: any) {
      console.warn('[FORECAST] Error generating forecast:', err.message);
      const stale = globalCache.getStale<CostForecastReport>(cacheKey);
      if (stale) return stale;
      if (err instanceof HttpError) throw err;
      throw new LiveDataUnavailableError('the forecast');
    }
  }

  /** Kept for compatibility with older callers/tests: an empty, clearly-zero forecast. */
  public static getMockForecast(): CostForecastReport {
    const now = new Date();
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      billingPeriod: now.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      currentMonthSpend: 0,
      daysElapsed: completedDaysThisMonth(now),
      daysInMonth,
      runRateDaily: 0,
      previousMonthSpend: 0,
      projectedMonthEnd: 0,
      projectedGrowthPercent: 0,
      confidenceInterval: { min: 0, expected: 0, max: 0 },
      dailyPoints: [],
      keyDrivers: []
    };
  }
}
