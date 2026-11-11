import { MockDataService } from './mockDataService.js';
import type {
  ServiceCostItem,
  DashboardOverview,
  DailyCostSummary,
  CostTimelinePoint,
  RegionCostItem,
  AccountSpendingItem,
  CostInsight
} from '../../shared/types.js';
import { getFriendlyRegionName } from '../../shared/explanationDictionary.js';

/**
 * v3.2: ONE sample ledger for demo mode. Every demo screen (overview, daily, timeline, regions,
 * accounts, categories, drill-down, invoice, departments) is derived from the sample service
 * totals here, so they always add up to the same bill - exactly as the live screens do from
 * Cost Explorer. The month-to-date amounts are spread over completed UTC days with a weekday/
 * weekend shape so charts look natural but totals are exact.
 */

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const dayMs = 86_400_000;

function utcDate(y: number, m: number, d: number) {
  return new Date(Date.UTC(y, m, d));
}
function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}
function daysIn(y: number, m: number) {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}
function weight(d: Date): number {
  const dow = d.getUTCDay();
  const base = dow === 0 || dow === 6 ? 0.75 : 1;
  // one visible spike per month on the 12th for the anomaly demo
  return d.getUTCDate() === 12 ? base * 1.6 : base;
}

/** Spreads `total` over the given days by weight, exact to the cent. */
function spread(total: number, days: Date[]): Map<string, number> {
  const out = new Map<string, number>();
  if (days.length === 0) return out;
  const ws = days.map(weight);
  const sum = ws.reduce((a, b) => a + b, 0);
  const cents = Math.round(total * 100);
  let used = 0;
  days.forEach((d, i) => {
    const c = i === days.length - 1 ? cents - used : Math.round((cents * ws[i]) / sum);
    used += c;
    out.set(iso(d), c / 100);
  });
  return out;
}

export class DemoLedger {
  static services(): ServiceCostItem[] {
    return MockDataService.getServices();
  }

  static now() {
    return new Date();
  }

  /** Completed UTC days this month (at least 1 so the demo never looks empty on the 1st). */
  static completedDays(now = this.now()): number {
    return Math.max(1, now.getUTCDate() - 1);
  }

  static monthToDate(): number {
    return round2(this.services().reduce((a, s) => a + s.currentMonth, 0));
  }

  static previousMonthToDate(): number {
    return round2(this.services().reduce((a, s) => a + s.previousMonth, 0));
  }

  /** Full-month total for k months before the current one (k >= 1). */
  static fullMonthTotal(k: number, now = this.now()): number {
    const prev = utcDate(now.getUTCFullYear(), now.getUTCMonth() - 1, 1);
    const fullPrev = (this.previousMonthToDate() / this.completedDays(now)) * daysIn(prev.getUTCFullYear(), prev.getUTCMonth());
    return round2(fullPrev * Math.pow(0.96, k - 1));
  }

  /** Daily totals for a date range [start, end] inclusive (UTC), including today's partial figure. */
  static dailyTotals(start: Date, end: Date, now = this.now()): { date: string; amount: number; partial: boolean }[] {
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const todayIso = iso(utcDate(y, m, now.getUTCDate()));
    const curDays: Date[] = [];
    for (let d = 1; d <= this.completedDays(now); d++) curDays.push(utcDate(y, m, d));
    const cur = spread(this.monthToDate(), curDays);
    const avgDay = this.monthToDate() / curDays.length;

    const cache = new Map<string, Map<string, number>>();
    const monthMap = (yy: number, mm: number) => {
      const key = `${yy}-${mm}`;
      if (!cache.has(key)) {
        const k = (y - yy) * 12 + (m - mm);
        const days: Date[] = [];
        for (let d = 1; d <= daysIn(yy, mm); d++) days.push(utcDate(yy, mm, d));
        cache.set(key, spread(this.fullMonthTotal(k, now), days));
      }
      return cache.get(key)!;
    };

    const out: { date: string; amount: number; partial: boolean }[] = [];
    for (let t = start.getTime(); t <= end.getTime(); t += dayMs) {
      const d = new Date(t);
      const key = iso(d);
      if (key === todayIso) {
        out.push({ date: key, amount: round2(avgDay * 0.4 * weight(d)), partial: true });
      } else if (d.getUTCFullYear() === y && d.getUTCMonth() === m) {
        out.push({ date: key, amount: cur.get(key) ?? 0, partial: false });
      } else if (d.getTime() < utcDate(y, m, 1).getTime()) {
        out.push({ date: key, amount: monthMap(d.getUTCFullYear(), d.getUTCMonth()).get(key) ?? 0, partial: false });
      }
    }
    return out;
  }

  /** Splits a day total across services in proportion to their month-to-date share. */
  static serviceSplit(amount: number): Record<string, number> {
    const svcs = this.services();
    const total = this.monthToDate();
    const out: Record<string, number> = {};
    for (const s of svcs.slice(0, 6)) out[s.serviceName] = round2((amount * s.currentMonth) / total);
    const rest = round2(amount - Object.values(out).reduce((a, b) => a + b, 0));
    if (Math.abs(rest) >= 0.01) out['Other services'] = rest;
    return out;
  }

  static regions(): RegionCostItem[] {
    const raw = MockDataService.getRegions();
    return scaleList(raw, 'cost', this.monthToDate(), r => r.previousCost, this.previousMonthToDate());
  }

  static accounts(): AccountSpendingItem[] {
    const raw = MockDataService.getAccounts();
    return scaleList(raw, 'cost', this.monthToDate(), a => a.previousCost, this.previousMonthToDate());
  }

  static overview(base: DashboardOverview): DashboardOverview {
    const services = this.services();
    const current = this.monthToDate();
    const prev = this.previousMonthToDate();
    const regions = this.regions();
    const top = services.filter(s => s.serviceName.toLowerCase() !== 'tax').sort((a, b) => b.currentMonth - a.currentMonth)[0];
    const topRegion = regions[0];
    const completed = this.completedDays();
    const change = prev > 0 ? ((current - prev) / prev) * 100 : 0;
    const movers = [...services].sort((a, b) => b.changeAmount - a.changeAmount);
    const up = movers[0];
    const down = movers[movers.length - 1];
    const insights: CostInsight[] = [
      {
        id: 'demo-1',
        type: up.changeAmount > 0 ? 'warning' : 'neutral',
        title: `${up.serviceName} grew the most`,
        message: `${up.serviceName} is $${up.changeAmount.toFixed(2)} (${up.changePercent}%) higher than the same days last month.`,
        service: up.serviceName,
        amountChange: up.changeAmount
      },
      {
        id: 'demo-2',
        type: down.changeAmount < 0 ? 'savings' : 'neutral',
        title: `${down.serviceName} fell the most`,
        message: `${down.serviceName} is $${Math.abs(down.changeAmount).toFixed(2)} (${Math.abs(down.changePercent)}%) lower than the same days last month.`,
        service: down.serviceName,
        amountChange: down.changeAmount
      },
      {
        id: 'demo-3',
        type: 'neutral',
        title: 'Region concentration',
        message: `${topRegion.regionName} accounts for ${topRegion.percentOfTotal}% ($${topRegion.cost.toFixed(2)}) of the bill so far.`,
        amountChange: 0
      }
    ];
    const todayPartial = this.dailyTotals(this.now(), this.now()).find(p => p.partial)?.amount ?? 0;
    return {
      ...base,
      currentMonthSpend: current,
      previousMonthSpend: prev,
      spendChangePercent: round2(change),
      todayEstimated: todayPartial,
      avgDailySpend: round2(current / completed),
      projectedMonthEnd: current,
      projectedRange: { min: current, max: current },
      topService: { name: top.serviceName, amount: top.currentMonth, percentage: round2((top.currentMonth / current) * 100) },
      topRegion: { name: topRegion.regionName || getFriendlyRegionName(topRegion.regionCode), amount: topRegion.cost, percentage: topRegion.percentOfTotal },
      activeServicesCount: services.filter(s => s.currentMonth > 0).length,
      insights
    };
  }

  static dailySummary(): DailyCostSummary {
    const now = this.now();
    const end = utcDate(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const start = new Date(end.getTime() - 30 * dayMs);
    const pts = this.dailyTotals(start, end, now);
    const todayIso = iso(end);
    const yIso = iso(new Date(end.getTime() - dayMs));
    const completed = pts.filter(p => !p.partial);
    const avg = (xs: { amount: number }[]) => (xs.length ? round2(xs.reduce((a, p) => a + p.amount, 0) / xs.length) : 0);
    const hi = completed.reduce((a, p) => (p.amount > a.amount ? p : a), completed[0] || { date: 'N/A', amount: 0 });
    const lo = completed.filter(p => p.amount > 0).reduce((a, p) => (p.amount < a.amount ? p : a), completed[0] || { date: 'N/A', amount: 0 });
    return {
      todayCost: pts.find(p => p.date === todayIso)?.amount ?? 0,
      yesterdayCost: pts.find(p => p.date === yIso)?.amount ?? 0,
      sevenDayAverage: avg(completed.slice(-7)),
      thirtyDayAverage: avg(completed),
      highestDay: { date: hi.date, amount: hi.amount },
      lowestDay: { date: lo.date, amount: lo.amount },
      dailyPoints: pts.map(p => ({
        date: p.date,
        dayOfWeek: new Date(p.date).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
        amount: p.amount,
        isToday: p.date === todayIso,
        isYesterday: p.date === yIso,
        services: this.serviceSplit(p.amount)
      }))
    };
  }

  static timeline(period: 'daily' | 'weekly' | 'monthly'): CostTimelinePoint[] {
    const now = this.now();
    const end = utcDate(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (period === 'monthly') {
      const out: CostTimelinePoint[] = [];
      for (let k = 5; k >= 0; k--) {
        const d = utcDate(now.getUTCFullYear(), now.getUTCMonth() - k, 1);
        const total = k === 0 ? this.monthToDate() : this.fullMonthTotal(k, now);
        out.push({
          date: d.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) + (k === 0 ? ' (to date)' : ''),
          total,
          services: this.serviceSplit(total)
        });
      }
      return out;
    }
    const days = period === 'weekly' ? 84 : 30;
    // completed days only (Cost Explorer timeline excludes today)
    const pts = this.dailyTotals(new Date(end.getTime() - days * dayMs), new Date(end.getTime() - dayMs), now);
    if (period === 'daily') {
      return pts.map(p => ({ date: p.date, total: p.amount, services: this.serviceSplit(p.amount) }));
    }
    const weeks: CostTimelinePoint[] = [];
    for (let i = 0; i < pts.length; i += 7) {
      const chunk = pts.slice(i, i + 7);
      const total = round2(chunk.reduce((a, p) => a + p.amount, 0));
      weeks.push({ date: `Week of ${chunk[0].date}`, total, services: this.serviceSplit(total) });
    }
    return weeks;
  }
}

/** Scales `field` across items so it sums exactly to `target` (largest item absorbs cent rounding). */
function scaleList<T extends Record<string, any>>(
  items: T[],
  field: keyof T & string,
  target: number,
  prevOf: (x: T) => number,
  prevTarget: number
): T[] {
  const sum = items.reduce((a, x) => a + Number(x[field] || 0), 0);
  const prevSum = items.reduce((a, x) => a + prevOf(x), 0);
  const f = sum > 0 ? target / sum : 0;
  const pf = prevSum > 0 ? prevTarget / prevSum : 0;
  const scaled = items.map(x => {
    const cost = round2(Number(x[field] || 0) * f);
    const prev = round2(prevOf(x) * pf);
    return { ...x, [field]: cost, previousCost: prev } as T;
  });
  const diff = round2(target - scaled.reduce((a, x) => a + Number(x[field]), 0));
  if (scaled.length && Math.abs(diff) >= 0.01) {
    const i = scaled.reduce((bi, x, idx, arr) => (Number(x[field]) > Number(arr[bi][field]) ? idx : bi), 0);
    (scaled[i] as any)[field] = round2(Number(scaled[i][field]) + diff);
  }
  return scaled.map(x => {
    const cost = Number(x[field]);
    const prev = Number((x as any).previousCost || 0);
    return {
      ...x,
      percentOfTotal: target > 0 ? round2((cost / target) * 100) : 0,
      changePercent: prev > 0 ? round2(((cost - prev) / prev) * 100) : 0
    };
  });
}

/** Scales every cost list inside a sample service detail so it matches that service's ledger total. */
export function normalizeDemoServiceDetail<T extends { serviceName: string; totalCost: number; previousMonthCost: number; changePercent: number; [k: string]: any }>(
  detail: T,
  svc?: ServiceCostItem
): T {
  if (!svc) return detail;
  const target = svc.currentMonth;
  const fix = (list?: { cost: number; percent: number }[]) => {
    if (!Array.isArray(list) || list.length === 0) return list;
    const sum = list.reduce((a, x) => a + x.cost, 0);
    if (sum <= 0) return list;
    const scaled = list.map(x => ({ ...x, cost: round2((x.cost * target) / sum) }));
    const diff = round2(target - scaled.reduce((a, x) => a + x.cost, 0));
    scaled[0].cost = round2(scaled[0].cost + diff);
    return scaled.map(x => ({ ...x, percent: target > 0 ? round2((x.cost / target) * 100) : 0 }));
  };
  return {
    ...detail,
    serviceName: svc.serviceName,
    totalCost: target,
    previousMonthCost: svc.previousMonth,
    changePercent: svc.changePercent,
    subcategories: fix(detail.subcategories),
    usageTypes: fix(detail.usageTypes),
    operations: fix(detail.operations),
    regions: fix(detail.regions)
  };
}

/** Scales each tag key's values so no tag key adds up to more than the bill. */
export function normalizeDemoTags<T extends { tags: { tagKey: string; cost: number; percentOfTotal: number; services: { name: string; cost: number }[] }[] }>(
  data: T,
  total: number
): T {
  const byKey = new Map<string, number>();
  for (const t of data.tags) byKey.set(t.tagKey, (byKey.get(t.tagKey) || 0) + t.cost);
  return {
    ...data,
    tags: data.tags.map(t => {
      const keySum = byKey.get(t.tagKey) || 0;
      const f = keySum > total ? total / keySum : 1;
      const cost = round2(t.cost * f);
      return {
        ...t,
        cost,
        percentOfTotal: total > 0 ? round2((cost / total) * 100) : 0,
        services: t.services.map(s => ({ ...s, cost: round2(s.cost * f) }))
      };
    })
  };
}
