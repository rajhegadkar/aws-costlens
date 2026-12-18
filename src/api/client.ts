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
  DrillDownNode,
  SearchQueryResult,
  AuthStatus,
  MonthOption,
  InvoiceReconciliation,
  ResourceInventorySummary,
  CloudTrailActivityItem,
  DeepDiveCategory,
  DepartmentBifurcationReport,
  DepartmentDefinition,
  WasteHunterReport,
  CostForecastReport,
  AppCredentialSummary,
  UserRole
} from '../../shared/types.js';

const API_BASE = '/api';

// Browsers with storage blocked (Safari private mode, strict privacy settings, some embedded
// webviews) throw on any localStorage access. Fall back to memory so sign-in still works for the tab.
let memoryToken: string | null = null;

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem('costlens_auth_token') ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

export function setAuthToken(token: string | null) {
  memoryToken = token;
  try {
    if (token) {
      localStorage.setItem('costlens_auth_token', token);
    } else {
      localStorage.removeItem('costlens_auth_token');
    }
  } catch {
    // storage unavailable: the in-memory copy is used
  }
}

async function apiFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(url, { ...options, headers });
  // v3.2.6: only the public auth endpoints are excluded. Protected ones under /auth/ (status,
  // credentials, linked roles, profile) used to swallow an expired session and keep failing.
  if (response.status === 401 && !/\/auth\/(login|verify|logout)\b/.test(url)) {
    setAuthToken(null);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('costlens:unauthorized'));
    }
  }
  return response;
}

// ==========================================
// AUTHENTICATION CLIENT METHODS
// ==========================================

/**
 * v3.1: surface the server's user-facing message (e.g. "Live AWS data ... unavailable") instead of
 * a generic one, so users can tell a credentials problem from a bug.
 */
async function apiError(res: Response, fallback: string): Promise<Error> {
  try {
    const body = await res.clone().json();
    if (body && typeof body.error === 'string' && body.error.trim()) {
      return new Error(body.error);
    }
  } catch {
    // non-JSON body
  }
  return new Error(fallback);
}

export async function loginUser(
  username: string,
  password: string
): Promise<{ success: boolean; token?: string; user?: { username: string; role?: UserRole }; error?: string }> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  // v3.2.6: a proxy error page or an empty body is not JSON; show a clear message instead of crashing
  let data: any = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (res.ok && data.token) {
    setAuthToken(data.token);
    return data;
  }
  return {
    success: false,
    error: data.error || (res.status >= 500 ? 'The CostLens server is not responding. Is it running?' : 'Login failed')
  };
}

export async function verifyUserSession(): Promise<{ valid: boolean; username?: string; role?: UserRole }> {
  const token = getAuthToken();
  if (!token) return { valid: false };

  try {
    const res = await apiFetch(`${API_BASE}/auth/verify`);
    if (!res.ok) {
      // v3.2.6: only a rejected session signs the user out; a server restart or proxy error (5xx)
      // keeps the token so the user is not logged out by a temporary outage
      if (res.status === 401) setAuthToken(null);
      return { valid: false };
    }
    return await res.json();
  } catch {
    return { valid: false };
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await apiFetch(`${API_BASE}/auth/logout`, { method: 'POST' });
  } catch {
    // Offline or server stopped: still sign out locally (the token is forgotten below)
  } finally {
    setAuthToken(null);
  }
}

// ==========================================
// ACCOUNTS & ROLES
// ==========================================

export interface AccountInfo {
  username: string;
  role: UserRole;
  source: 'env' | 'file';
  createdAt?: string;
  updatedAt?: string;
}

export async function fetchMe(): Promise<AccountInfo & { canChangePassword: boolean }> {
  const res = await apiFetch(`${API_BASE}/auth/me`);
  if (!res.ok) throw await apiError(res, 'Failed to load your account');
  return res.json();
}

export async function changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/auth/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword })
  });
  if (!res.ok) throw await apiError(res, 'Failed to change the password');
}

export async function fetchUsers(): Promise<AccountInfo[]> {
  const res = await apiFetch(`${API_BASE}/auth/users`);
  if (!res.ok) throw await apiError(res, 'Failed to load users');
  return (await res.json()).users;
}

export async function createUserApi(username: string, password: string, role: UserRole): Promise<AccountInfo[]> {
  const res = await apiFetch(`${API_BASE}/auth/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, role })
  });
  if (!res.ok) throw await apiError(res, 'Failed to add the user');
  return (await res.json()).users;
}

export async function updateUserApi(username: string, changes: { role?: UserRole; password?: string }): Promise<AccountInfo[]> {
  const res = await apiFetch(`${API_BASE}/auth/users/${encodeURIComponent(username)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes)
  });
  if (!res.ok) throw await apiError(res, 'Failed to update the user');
  return (await res.json()).users;
}

export async function deleteUserApi(username: string): Promise<AccountInfo[]> {
  const res = await apiFetch(`${API_BASE}/auth/users/${encodeURIComponent(username)}`, { method: 'DELETE' });
  if (!res.ok) throw await apiError(res, 'Failed to delete the user');
  return (await res.json()).users;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await apiFetch(`${API_BASE}/auth/status`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch auth status');
  return res.json();
}

export async function refreshPermissions(): Promise<AuthStatus> {
  const res = await apiFetch(`${API_BASE}/auth/refresh-permissions`, { method: 'POST' });
  if (!res.ok) throw await apiError(res, 'Failed to refresh permissions');
  return res.json();
}

export async function switchProfile(profile: string, demoMode?: boolean): Promise<{ success: boolean; status: AuthStatus }> {
  const res = await apiFetch(`${API_BASE}/auth/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile, demoMode })
  });
  if (!res.ok) throw await apiError(res, 'Failed to update profile settings');
  return res.json();
}

// v3.1: access key entered in the app. The secret is sent once and never returned.
export async function fetchAppCredentials(): Promise<AppCredentialSummary> {
  const res = await apiFetch(`${API_BASE}/auth/credentials`);
  if (!res.ok) throw await apiError(res, 'Failed to read credential settings');
  return res.json();
}

export async function saveAppCredentials(input: {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region?: string;
  remember: boolean;
}): Promise<{ success: boolean; credentials: AppCredentialSummary; status: AuthStatus }> {
  const res = await apiFetch(`${API_BASE}/auth/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input)
  });
  if (!res.ok) throw await apiError(res, 'Could not connect with these credentials');
  return res.json();
}

export async function removeAppCredentials(): Promise<{ success: boolean; credentials: AppCredentialSummary; status: AuthStatus }> {
  const res = await apiFetch(`${API_BASE}/auth/credentials`, { method: 'DELETE' });
  if (!res.ok) throw await apiError(res, 'Could not remove the access key');
  return res.json();
}

// v3.2.1: Cost Explorer API requests made by CostLens (each costs $0.01)
export async function fetchCostExplorerApiUsage(): Promise<{ month: string; requests: number; estimatedCostUsd: number }[]> {
  const res = await apiFetch(`${API_BASE}/security/audit`);
  if (!res.ok) throw await apiError(res, 'Could not read API usage');
  return (await res.json()).costExplorerApiUsage || [];
}

// v3.2.1: read-only roles in other AWS accounts
export interface LinkedRoleStatus {
  roleArn: string;
  externalId?: string;
  accountId: string;
  addedAt?: string;
  source: 'app' | 'env';
  ok: boolean;
  error?: string;
}

export async function fetchLinkedRoles(): Promise<LinkedRoleStatus[]> {
  const res = await apiFetch(`${API_BASE}/auth/linked-roles`);
  if (!res.ok) throw await apiError(res, 'Could not read linked accounts');
  return (await res.json()).roles;
}

export async function addLinkedRoleApi(roleArn: string, externalId?: string): Promise<LinkedRoleStatus[]> {
  const res = await apiFetch(`${API_BASE}/auth/linked-roles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roleArn, ...(externalId ? { externalId } : {}) })
  });
  if (!res.ok) throw await apiError(res, 'Could not use this role');
  return (await res.json()).roles;
}

export async function removeLinkedRoleApi(accountId: string): Promise<LinkedRoleStatus[]> {
  const res = await apiFetch(`${API_BASE}/auth/linked-roles/${encodeURIComponent(accountId)}`, { method: 'DELETE' });
  if (!res.ok) throw await apiError(res, 'Could not remove the linked account');
  return (await res.json()).roles;
}

// ==========================================
// CORE BILLING & INVOICE METHODS
// ==========================================

export async function fetchAvailableMonths(): Promise<MonthOption[]> {
  const res = await apiFetch(`${API_BASE}/cost/months`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch available months');
  return res.json();
}

export async function fetchDashboardOverview(month?: string): Promise<DashboardOverview> {
  const url = month ? `${API_BASE}/cost/overview?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/overview`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch dashboard overview');
  return res.json();
}

export async function fetchCostTimeline(period: 'daily' | 'weekly' | 'monthly'): Promise<CostTimelinePoint[]> {
  const res = await apiFetch(`${API_BASE}/cost/timeline?period=${period}`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch timeline data');
  return res.json();
}

export async function fetchServices(month?: string): Promise<ServiceCostItem[]> {
  const url = month ? `${API_BASE}/cost/services?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/services`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch services');
  return res.json();
}

export async function fetchServiceDetail(serviceName: string, month?: string): Promise<ServiceDetailBreakdown> {
  const base = `${API_BASE}/cost/services/${encodeURIComponent(serviceName)}`;
  const url = month ? `${base}?month=${encodeURIComponent(month)}` : base;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, `Failed to fetch details for ${serviceName}`);
  return res.json();
}

export async function fetchRegions(month?: string): Promise<RegionCostItem[]> {
  const url = month ? `${API_BASE}/cost/regions?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/regions`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch regions');
  return res.json();
}

export async function fetchInvoiceReconciliation(month?: string): Promise<InvoiceReconciliation> {
  const url = month ? `${API_BASE}/cost/invoice?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/invoice`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch invoice reconciliation');
  return res.json();
}

export async function fetchResourceInventory(refresh = false, month?: string): Promise<ResourceInventorySummary> {
  const base = `${API_BASE}/inventory/resources?refresh=${refresh}`;
  const url = month ? `${base}&month=${encodeURIComponent(month)}` : base;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to scan machine inventory');
  return res.json();
}

export async function fetchCloudTrailActivity(limit = 60): Promise<{
  events: CloudTrailActivityItem[];
  topUsers: { username: string; count: number }[];
  topActions: { action: string; count: number }[];
}> {
  const res = await apiFetch(`${API_BASE}/inventory/activity?limit=${limit}`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch user activity logs');
  return res.json();
}

export async function fetchDailySummary(month?: string): Promise<DailyCostSummary> {
  const url = month ? `${API_BASE}/cost/daily?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/daily`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch daily summary');
  return res.json();
}

export async function fetchAnomalies(month?: string): Promise<CostAnomaly[]> {
  const url = month ? `${API_BASE}/cost/anomalies?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/anomalies`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch anomalies');
  return res.json();
}

export async function fetchSavings(month?: string): Promise<CostSavings[]> {
  const url = month ? `${API_BASE}/cost/savings?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/savings`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch savings data');
  return res.json();
}

export async function fetchAccounts(month?: string): Promise<AccountSpendingItem[]> {
  const url = month ? `${API_BASE}/cost/accounts?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/accounts`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch accounts data');
  return res.json();
}

export async function fetchTags(month?: string): Promise<{ tags: TagSpendingItem[]; tagsAvailable: boolean; explanation: string }> {
  const url = month ? `${API_BASE}/cost/tags?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/tags`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch tags data');
  return res.json();
}

export async function fetchCategory(category: DeepDiveCategory, month?: string): Promise<CategoryBreakdown> {
  const encodedCat = encodeURIComponent(category);
  const url = month
    ? `${API_BASE}/cost/categories/${encodedCat}?month=${encodeURIComponent(month)}`
    : `${API_BASE}/cost/categories/${encodedCat}`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, `Failed to fetch ${category} breakdown`);
  return res.json();
}

export async function fetchDrillDown(month?: string): Promise<DrillDownNode> {
  const url = month ? `${API_BASE}/cost/drilldown?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/drilldown`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to drill down');
  return res.json();
}

export async function executeSearch(query: string, month?: string): Promise<SearchQueryResult> {
  const base = `${API_BASE}/cost/search?q=${encodeURIComponent(query)}`;
  const url = month ? `${base}&month=${encodeURIComponent(month)}` : base;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to search');
  return res.json();
}

export async function refreshBillingData(month?: string): Promise<DashboardOverview> {
  const url = month ? `${API_BASE}/cost/refresh?month=${encodeURIComponent(month)}` : `${API_BASE}/cost/refresh`;
  const res = await apiFetch(url, { method: 'POST' });
  if (!res.ok) throw await apiError(res, 'Failed to refresh data');
  const data = await res.json();
  return data.overview;
}

export async function fetchDictionary(): Promise<any> {
  const res = await apiFetch(`${API_BASE}/cost/dictionary`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch glossary dictionary');
  return res.json();
}

// ==========================================
// VERSION 2.0: DEPARTMENT BIFURCATION & TCO
// ==========================================

export async function fetchDepartmentBifurcation(month?: string): Promise<DepartmentBifurcationReport> {
  const url = month
    ? `${API_BASE}/cost/departments?month=${encodeURIComponent(month)}`
    : `${API_BASE}/cost/departments`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to fetch department bifurcation report');
  return res.json();
}

export async function fetchDepartmentConfig(): Promise<DepartmentDefinition[]> {
  const res = await apiFetch(`${API_BASE}/cost/departments/config`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch department configuration');
  return res.json();
}

export async function saveDepartmentConfig(departments: DepartmentDefinition[]): Promise<DepartmentDefinition[]> {
  const res = await apiFetch(`${API_BASE}/cost/departments/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ departments })
  });
  if (!res.ok) throw await apiError(res, 'Failed to save department configuration');
  const data = await res.json();
  return data.departments;
}

export async function assignResourceDepartment(
  resourceId: string,
  departmentId: string,
  description?: string
): Promise<DepartmentDefinition[]> {
  const res = await apiFetch(`${API_BASE}/cost/departments/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resourceId, departmentId, description })
  });
  if (!res.ok) throw await apiError(res, 'Failed to assign resource to department');
  const data = await res.json();
  return data.departments;
}

export async function deleteDepartment(departmentId: string): Promise<DepartmentDefinition[]> {
  const res = await apiFetch(`${API_BASE}/cost/departments/${encodeURIComponent(departmentId)}`, {
    method: 'DELETE'
  });
  if (!res.ok) throw await apiError(res, 'Failed to delete department');
  const data = await res.json();
  return data.departments;
}

export async function downloadDepartmentCsvBlob(month?: string): Promise<Blob> {
  const url = month && month !== 'current'
    ? `${API_BASE}/cost/departments/export?month=${encodeURIComponent(month)}`
    : `${API_BASE}/cost/departments/export`;
  const res = await apiFetch(url);
  if (!res.ok) {
    let errMsg = `CSV download failed (${res.status})`;
    try {
      const err = await res.json();
      if (err.error) errMsg = err.error;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }
  return res.blob();
}

export async function downloadExecutiveSummaryPdfBlob(month?: string): Promise<Blob> {
  const url = month && month !== 'current'
    ? `${API_BASE}/reports/executive-summary-pdf?month=${encodeURIComponent(month)}`
    : `${API_BASE}/reports/executive-summary-pdf`;
  const res = await apiFetch(url);
  if (!res.ok) {
    let errMsg = `Executive Summary PDF generation failed (${res.status})`;
    try {
      const err = await res.json();
      if (err.error) errMsg = err.error;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }
  return res.blob();
}

// Retain alias for backward compatibility
export const downloadBoardroomPdfBlob = downloadExecutiveSummaryPdfBlob;

// ==========================================
// VERSION 3.0: FINOPS WASTE HUNTER & FORECASTING
// ==========================================

export async function fetchWasteHunterReport(force = false): Promise<WasteHunterReport> {
  const url = force ? `${API_BASE}/cost/waste?refresh=true` : `${API_BASE}/cost/waste`;
  const res = await apiFetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to scan for cloud waste');
  return res.json();
}

export async function fetchCostForecast(): Promise<CostForecastReport> {
  const res = await apiFetch(`${API_BASE}/cost/forecast`);
  if (!res.ok) throw await apiError(res, 'Failed to fetch cost forecast');
  return res.json();
}

export async function sendTestWebhookAlert(params: {
  webhookUrl?: string;
  departmentName?: string;
  amount?: number;
  threshold?: number;
}): Promise<any> {
  const res = await apiFetch(`${API_BASE}/cost/alerts/test-webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  if (!res.ok) throw await apiError(res, 'Failed to dispatch webhook alert');
  return res.json();
}

