import type { RoleDefinition, UserRole } from './types.js';

/**
 * Roles: which pages each role sees, and (enforced on the server) which API calls it may make.
 * Shared by the browser (menus) and the server (access control), so the two cannot drift apart.
 */
export const ROLE_DEFINITIONS: Record<UserRole, RoleDefinition> = {
  admin: {
    id: 'admin',
    label: 'Administrator',
    description: 'Everything, including AWS connection settings, user accounts and department rules.',
    badgeColor: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    allowedNavItems: ['*']
  },
  finance: {
    id: 'finance',
    label: 'Finance & Accounting',
    description: 'Department cost allocation (can edit departments), bill reconciliation, executive reports and forecasts.',
    badgeColor: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    allowedNavItems: [
      'overview',
      'executive',
      'forecast',
      'departments',
      'invoice',
      'services',
      'serviceDetail',
      'drilldown',
      'anomalies',
      'tags',
      'accounts',
      'export',
      'glossary',
      'ask'
    ]
  },
  devops: {
    id: 'devops',
    label: 'DevOps & Cloud Arch',
    description: 'Infrastructure, per-resource costs, Waste Hunter and CloudTrail activity. Settings are view-only.',
    badgeColor: 'bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 border-purple-200 dark:border-purple-800',
    allowedNavItems: [
      'overview',
      'waste',
      'inventory',
      'activity',
      'services',
      'serviceDetail',
      'daily',
      'regions',
      'compute',
      'storage',
      'databases',
      'datatransfer',
      'ai',
      'anomalies',
      'settings',
      'ask'
    ]
  },
  viewer: {
    id: 'viewer',
    label: 'Executive Viewer',
    description: 'High-level overview, department totals, the executive report and plain-English answers. Read-only.',
    badgeColor: 'bg-slate-50 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    allowedNavItems: ['overview', 'executive', 'departments', 'ask', 'glossary']
  }
};

export const ALL_ROLES = Object.keys(ROLE_DEFINITIONS) as UserRole[];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_DEFINITIONS, value);
}

/** Pages that stand for the same screen (alternate names and the deep-dive tabs). */
const PAGE_ALIASES: Record<string, string> = {
  bifurcation: 'departments',
  categories: 'compute'
};

export function isPageAllowed(role: UserRole, page: string): boolean {
  const allowed = ROLE_DEFINITIONS[role]?.allowedNavItems || [];
  if (allowed.includes('*')) return true;
  return allowed.includes(PAGE_ALIASES[page] || page);
}

type Rule = {
  /** HTTP methods this rule applies to (default: any). */
  methods?: string[];
  /** Matched against the path relative to /api, lower-cased, without a trailing slash. */
  pattern: RegExp;
  /**
   * 'all': every signed-in user (the app shell needs these on every page).
   * string[]: allowed when the role may open any of these pages.
   */
  pages: 'all' | string[];
  /** Roles allowed regardless of pages (for changes, e.g. department rules for finance). */
  roles?: UserRole[];
};

const READ = ['GET', 'HEAD'];
const CATEGORY_PAGES = ['compute', 'storage', 'databases', 'datatransfer', 'ai'];

/**
 * First match wins. Anything not listed is administrator-only (deny by default), so a new
 * endpoint is never exposed to other roles by accident.
 */
const API_RULES: Rule[] = [
  // Session & the data every page's header/overview uses
  { pattern: /^\/auth\/(verify|logout|me|password)$/, pages: 'all' },
  { methods: READ, pattern: /^\/auth\/status$/, pages: 'all' },
  { methods: READ, pattern: /^\/(health|config\/fx|cost\/months|cost\/overview|cost\/timeline|cost\/services(\/[^/]+)?|cost\/regions|cost\/daily|cost\/dictionary|cost\/search)$/, pages: 'all' },
  { methods: ['POST'], pattern: /^\/cost\/refresh$/, pages: 'all' },

  // Page data
  { methods: READ, pattern: /^\/cost\/invoice$/, pages: ['invoice'] },
  { methods: READ, pattern: /^\/reports\/(executive-summary-pdf|boardroom-pdf)$/, pages: ['invoice', 'executive'] },
  { methods: READ, pattern: /^\/inventory\/resources$/, pages: ['inventory'] },
  { methods: READ, pattern: /^\/inventory\/activity$/, pages: ['activity'] },
  { methods: READ, pattern: /^\/cost\/drilldown$/, pages: ['drilldown'] },
  { methods: READ, pattern: /^\/cost\/categor(y|ies)\/[^/]+$/, pages: CATEGORY_PAGES },
  { methods: READ, pattern: /^\/cost\/departments(\/config|\/export)?$/, pages: ['departments', 'executive'] },
  { methods: READ, pattern: /^\/cost\/waste$/, pages: ['waste', 'executive'] },
  { methods: READ, pattern: /^\/cost\/forecast$/, pages: ['forecast', 'executive'] },
  { methods: READ, pattern: /^\/cost\/tags$/, pages: ['tags'] },
  { methods: READ, pattern: /^\/cost\/accounts$/, pages: ['accounts'] },
  { methods: READ, pattern: /^\/cost\/(anomalies|savings)$/, pages: ['anomalies'] },
  { methods: ['POST'], pattern: /^\/cost\/alerts\/test-webhook$/, pages: ['anomalies'] },
  { methods: READ, pattern: /^\/cost\/export$/, pages: ['export'] },
  { methods: READ, pattern: /^\/(security\/audit|auth\/credentials|auth\/linked-roles|auth\/profiles)$/, pages: ['settings'] },
  { methods: ['POST'], pattern: /^\/auth\/refresh-permissions$/, pages: ['settings'] },

  // Changes: department rules belong to finance as well as administrators
  { methods: ['POST', 'DELETE'], pattern: /^\/cost\/departments(\/config|\/assign|\/[^/]+)$/, pages: [], roles: ['finance'] }
];

/** Server-side access check for one API request (path relative to /api). */
export function isApiAllowed(role: UserRole, method: string, relPath: string): boolean {
  if (role === 'admin') return true;
  const m = method.toUpperCase();
  const p = (relPath || '/').toLowerCase().replace(/\/+$/, '') || '/';
  for (const rule of API_RULES) {
    if (rule.methods && !rule.methods.includes(m)) continue;
    if (!rule.pattern.test(p)) continue;
    if (rule.roles?.includes(role)) return true;
    if (rule.pages === 'all') return true;
    return rule.pages.some(page => isPageAllowed(role, page));
  }
  return false;
}
