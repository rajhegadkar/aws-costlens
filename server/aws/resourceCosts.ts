import type { ResourceInventorySummary, DepartmentBifurcationReport, ResourceCostItemTCO } from '../../shared/types.js';
import { REGION_USAGE_PREFIX } from './inventoryService.js';

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

/**
 * v3.2.1: one source of truth. The inventory page shows the same per-resource figures as Department
 * Bifurcation (exact tags, real volumes, public IPv4, data transfer, credits), and run-rates use the
 * hourly price AWS actually billed for that instance type in that region.
 */
export function applyResourceCosts(
  inv: ResourceInventorySummary,
  report: DepartmentBifurcationReport,
  rates: Record<string, number>,
  period: { startDate: string; endDate: string; isCurrentMonth: boolean }
): ResourceInventorySummary {
  const lines = new Map<string, ResourceCostItemTCO>();
  for (const l of [...report.departments.flatMap(d => d.resources), ...report.unallocatedResources]) lines.set(l.resourceId, l);
  const start = Date.parse(`${period.startDate}T00:00:00Z`);
  const end = Math.min(Date.parse(`${period.endDate}T00:00:00Z`), Date.now());
  const periodHours = Math.max(1, (end - start) / 3_600_000);
  const daysInMonth = new Date(Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth() + 1, 0)).getUTCDate();
  const monthHours = daysInMonth * 24;
  const sumBy = (l: ResourceCostItemTCO, f: (label: string, service: string) => boolean) =>
    round2((l.components || []).filter(c => f(c.label, c.service)).reduce((a, c) => a + c.amount, 0));

  const ec2Instances = (inv.ec2Instances || []).map(i => {
    const l = lines.get(i.instanceId);
    const prefix = (REGION_USAGE_PREFIX[i.region] || '').toUpperCase();
    const billed = rates[`${prefix}:${i.instanceType.toLowerCase()}`];
    const hourlyRate = billed ?? i.hourlyRate;
    if (!l) return { ...i, hourlyRate, hourlyRateIsBilled: billed !== undefined };
    const hours = sumBy(l, label => label === 'Instance hours');
    const ebs = sumBy(l, (_x, s) => s === 'EC2 - Other');
    const ip = sumBy(l, label => label === 'Public IPv4 address');
    const dt = sumBy(l, label => label === 'Data transfer');
    const credits = sumBy(l, label => label === 'Credits & discounts');
    const parts = [
      `Hours $${hours.toFixed(2)}`,
      ebs ? `EBS $${ebs.toFixed(2)}` : '',
      ip ? `Public IP $${ip.toFixed(2)}` : '',
      dt ? `Data transfer $${dt.toFixed(2)}` : '',
      credits ? `Credits $${credits.toFixed(2)}` : ''
    ].filter(Boolean);
    const fixedMonthly = round2((ebs + ip) * (monthHours / periodHours));
    const running = i.state === 'running';
    return {
      ...i,
      hourlyRate,
      hourlyRateIsBilled: billed !== undefined,
      computeCost: hours,
      storageAndIpCost: round2(ebs + ip + dt),
      currentMonthCost: l.totalCost,
      fullyLoadedCost: l.fullyLoadedCost ?? l.totalCost,
      departmentName: l.departmentName,
      costIsExact: (l.components || []).every(c => c.exact),
      estimatedMonthlyCost: round2((running && hourlyRate ? hourlyRate * monthHours : 0) + fixedMonthly),
      costBreakdown: parts.join(' + ')
    };
  });

  const s3Buckets = (inv.s3Buckets || []).map(b => {
    const l = lines.get(b.name);
    if (!l) return b;
    return {
      ...b,
      currentMonthCost: l.totalCost,
      fullyLoadedCost: l.fullyLoadedCost ?? l.totalCost,
      departmentName: l.departmentName,
      costIsExact: (l.components || []).every(c => c.exact),
      estimatedMonthlyCost: round2(period.isCurrentMonth ? l.totalCost * (monthHours / periodHours) : l.totalCost),
      percentOfS3Total: undefined
    };
  });
  const s3Total = round2(s3Buckets.reduce((a, b) => a + (b.currentMonthCost || 0), 0));
  for (const b of s3Buckets) (b as any).percentOfS3Total = s3Total > 0 ? round2(((b.currentMonthCost || 0) / s3Total) * 100) : 0;

  const rdsInstances = (inv.rdsInstances || []).map(r => {
    const l = lines.get(r.dbInstanceIdentifier);
    return l ? { ...r, currentMonthCost: l.totalCost } : r;
  });

  return {
    ...inv,
    costSource: 'department-engine',
    isCurrentMonth: period.isCurrentMonth,
    ec2Instances,
    s3Buckets,
    rdsInstances,
    totalEc2CurrentMonthCost: round2(ec2Instances.reduce((a, i) => a + (i.currentMonthCost || 0), 0)),
    totalEc2EstimatedMonthlyCost: round2(ec2Instances.reduce((a, i) => a + (i.estimatedMonthlyCost || 0), 0)),
    totalS3CurrentMonthCost: s3Total,
    totalS3EstimatedMonthlyCost: round2(s3Buckets.reduce((a, b) => a + (b.estimatedMonthlyCost || 0), 0))
  };
}
