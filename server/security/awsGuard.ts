import fs from 'node:fs';
import path from 'node:path';
/**
 * CRITICAL SAFETY LAYER: AWS READ-ONLY SECURITY GUARD
 * 
 * Enforces strict application-wide read-only boundaries.
 * Guarantees that even if credentials possess AdministratorAccess or write permissions,
 * the application is physically incapable of calling any write, mutate, start, stop, or delete APIs.
 */

export class BlockedOperationError extends Error {
  public readonly operation: string;
  public readonly reason: string;
  public readonly blockedAt: string;

  constructor(operation: string, reason: string) {
    super(`BLOCKED: AWS write operation is strictly forbidden. Operation '${operation}' is not allowlisted as read-only.`);
    this.name = 'BlockedOperationError';
    this.operation = operation;
    this.reason = reason;
    this.blockedAt = new Date().toISOString();
  }
}

/**
 * Explicit allowlist of permissible, non-mutating AWS read operations.
 * ANY operation not in this Set will be immediately blocked and throw an error.
 */
export const APPROVED_READ_ONLY_OPERATIONS = new Set<string>([
  // AWS Cost Explorer (Purely Read-Only Billing & Cost queries)
  'GetCostAndUsage',
  'GetCostForecast',
  'GetDimensionValues',
  'GetTags',
  'GetReservationUtilization',
  'GetReservationCoverage',
  'GetSavingsPlansUtilization',
  'GetSavingsPlansCoverage',
  'GetCostCategories',

  // AWS STS (Caller Identity / Account ID check)
  'GetCallerIdentity',
  // v3.2.1: temporary credentials for a read-only role in another account (no resource is changed;
  // calls made with those credentials still go through this guard)
  'AssumeRole',

  // AWS EC2 (Strictly metadata read-only)
  'DescribeInstances',
  'DescribeVolumes',
  'DescribeAddresses',
  'DescribeRegions',

  // AWS RDS (Strictly metadata read-only)
  'DescribeDBInstances',

  // AWS S3 (Strictly metadata read-only)
  'ListBuckets',
  'GetBucketLocation',
  'GetBucketTagging',

  // AWS CloudTrail (Strictly read-only activity audit trail)
  'LookupEvents',

  // AWS Invoicing (v3.2: read-only official invoice summaries for reconciliation)
  'ListInvoiceSummaries',

  // Amazon CloudWatch (v3.2.1: S3 bucket sizes - BucketSizeBytes - for per-bucket cost shares)
  'ListMetrics',
  'GetMetricData'
]);

/**
 * Forbidden mutation prefixes. Even if someone accidentally adds one to the allowlist,
 * this secondary defense regex will catch it.
 */
const FORBIDDEN_MUTATION_REGEX = /^(Create|Delete|Put|Update|Modify|Start|Stop|Reboot|Terminate|Attach|Detach|Authorize|Revoke|Set|Copy|Import|Export|Register|Deregister|Purchase|Accept|Reject|Associate|Disassociate|Enable|Disable|BatchDelete|BatchModify)/i;

/**
 * Verifies if an AWS operation name is approved as read-only.
 */
export function isOperationApproved(operationName: string): boolean {
  if (!operationName || typeof operationName !== 'string') {
    return false;
  }

  // Check forbidden pattern first
  if (FORBIDDEN_MUTATION_REGEX.test(operationName)) {
    return false;
  }

  // Check explicit allowlist
  return APPROVED_READ_ONLY_OPERATIONS.has(operationName);
}

/**
 * Central AWS operation executor guard.
 * All backend AWS SDK calls MUST pass through this wrapper function.
 * 
 * @param operationName The AWS SDK command or operation name (e.g. 'GetCostAndUsage')
 * @param executor A callback that performs the read-only SDK call
 */
// v3.2.1: Cost Explorer API requests cost $0.01 each. Count them per month so the app's own cost
// is visible (Settings / Safety & Permissions).
const CE_BILLED = new Set(['GetCostAndUsage', 'GetCostForecast', 'GetDimensionValues', 'GetTags', 'GetReservationUtilization', 'GetReservationCoverage', 'GetSavingsPlansUtilization', 'GetSavingsPlansCoverage', 'GetCostCategories']);
let usageCache: Record<string, number> | null = null;
function usagePath(): string {
  return path.resolve(process.cwd(), process.env.CE_USAGE_PATH || './data/ce-api-usage.json');
}
function loadUsage(): Record<string, number> {
  if (usageCache) return usageCache;
  try {
    const parsed = fs.existsSync(usagePath()) ? JSON.parse(fs.readFileSync(usagePath(), 'utf-8')) : {};
    // v3.2.6: ignore a hand-edited or corrupted file instead of failing every Cost Explorer call
    usageCache = {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (/^\d{4}-\d{2}$/.test(k) && Number.isFinite(v)) usageCache[k] = Number(v);
      }
    }
  } catch {
    usageCache = {};
  }
  return usageCache!;
}
// v3.2.6: one short, asynchronous write per burst of calls (a page load makes dozens), instead of a
// blocking synchronous file write for every single request.
let usageSaveTimer: ReturnType<typeof setTimeout> | null = null;
function saveUsageSoon() {
  if (usageSaveTimer) return;
  usageSaveTimer = setTimeout(() => {
    usageSaveTimer = null;
    const snapshot = JSON.stringify(loadUsage(), null, 2);
    fs.promises
      .mkdir(path.dirname(usagePath()), { recursive: true })
      .then(() => fs.promises.writeFile(usagePath(), snapshot))
      .catch(() => {
        // counting is best effort
      });
  }, 1000);
  if (typeof usageSaveTimer.unref === 'function') usageSaveTimer.unref();
}
function countBilledCall(op: string) {
  if (!CE_BILLED.has(op) || process.env.NODE_ENV === 'test') return;
  const u = loadUsage();
  const key = new Date().toISOString().slice(0, 7);
  u[key] = (u[key] || 0) + 1;
  saveUsageSoon();
}
/** Writes pending usage counts synchronously (graceful shutdown). */
export function flushCostExplorerUsageSync() {
  if (!usageSaveTimer) return;
  clearTimeout(usageSaveTimer);
  usageSaveTimer = null;
  try {
    fs.mkdirSync(path.dirname(usagePath()), { recursive: true });
    fs.writeFileSync(usagePath(), JSON.stringify(loadUsage(), null, 2));
  } catch {
    // best effort
  }
}
/** Cost Explorer API requests made by CostLens, per month (YYYY-MM -> count). */
export function getCostExplorerApiUsage(): { month: string; requests: number; estimatedCostUsd: number }[] {
  return Object.entries(loadUsage())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, requests]) => ({ month, requests, estimatedCostUsd: Math.round(requests) / 100 }));
}

const REGIONAL_SCAN_OPS = new Set(['DescribeInstances', 'DescribeDBInstances', 'DescribeVolumes', 'ListMetrics', 'GetMetricData']);
/** Errors that are normal answers, not problems (used to keep the terminal quiet). */
export function isExpectedAwsError(operationName: string, err: any): boolean {
  const name = String(err?.name || err?.Code || '');
  const msg = String(err?.message || '');
  if (operationName === 'GetBucketTagging' && /NoSuchTagSet|TagSet does not exist/i.test(name + ' ' + msg)) return true;
  if (REGIONAL_SCAN_OPS.has(operationName)) {
    // opt-in regions that are not enabled reject every key; unreachable regions time out
    if (/UnrecognizedClientException|InvalidClientTokenId|AuthFailure|OptInRequired|security token included in the request is invalid/i.test(name + ' ' + msg)) return true;
    if (/ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|TimeoutError|timeout/i.test(name + ' ' + msg)) return true;
  }
  return false;
}

export async function executeSafeReadOnlyOperation<T>(
  operationName: string,
  executor: () => Promise<T>
): Promise<T> {
  // 1. Check if operation is forbidden by pattern
  if (FORBIDDEN_MUTATION_REGEX.test(operationName)) {
    const errorMsg = `BLOCKED: AWS operation '${operationName}' matches forbidden mutation pattern and will never be executed.`;
    console.error(`[AWS READ-ONLY GUARD SECURITY ALERT] ${errorMsg}`);
    throw new BlockedOperationError(operationName, 'Matches forbidden mutation pattern');
  }

  // 2. Check explicit allowlist
  if (!APPROVED_READ_ONLY_OPERATIONS.has(operationName)) {
    const errorMsg = `BLOCKED — operation '${operationName}' is not allowlisted as read-only.`;
    console.error(`[AWS READ-ONLY GUARD SECURITY ALERT] ${errorMsg}`);
    throw new BlockedOperationError(operationName, 'Operation is not in the approved read-only allowlist');
  }

  // 3. Operation is approved. Execute safe read call.
  countBilledCall(operationName);
  try {
    return await executor();
  } catch (err: any) {
    // v3.2.3: answers that are part of normal operation are not printed (a bucket without tags, a
    // region that is not enabled for the account, a region that does not answer during a scan)
    if (!isExpectedAwsError(operationName, err)) {
      // Log friendly read-only error without leaking secrets
      console.warn(`[AWS READ-ONLY OPERATION] '${operationName}' failed with: ${err.message || err.name || 'Unknown AWS error'}`);
    }
    throw err;
  }
}

/**
 * Diagnostic helper: Audit list of approved operations
 */
export function getApprovedOperationsList(): string[] {
  return Array.from(APPROVED_READ_ONLY_OPERATIONS);
}
