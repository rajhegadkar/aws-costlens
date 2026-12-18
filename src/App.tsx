import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Navbar } from './components/layout/Navbar.js';
import { Sidebar } from './components/layout/Sidebar.js';
import { LoginPage } from './pages/LoginPage.js';
import { OverviewPage } from './pages/OverviewPage.js';
import { FloatingAskButton } from './components/common/FloatingAskButton.js';
import { ErrorBoundary } from './components/common/ErrorBoundary.js';
import { ChangePasswordDialog } from './components/common/ChangePasswordDialog.js';
import { CurrencyProvider } from './context/CurrencyContext.js';
import { RoleProvider } from './context/RoleContext.js';
import {
  fetchDashboardOverview,
  fetchCostTimeline,
  fetchServices,
  fetchRegions,
  fetchDailySummary,
  fetchAuthStatus,
  fetchAvailableMonths,
  refreshBillingData,
  switchProfile,
  verifyUserSession,
  logoutUser,
  fetchMe
} from './api/client.js';
import {
  DashboardOverview,
  CostTimelinePoint,
  ServiceCostItem,
  RegionCostItem,
  DailyCostSummary,
  AuthStatus,
  MonthOption,
  DeepDiveCategory,
  UserRole
} from '../shared/types.js';
import { isPageAllowed } from '../shared/roles.js';
import { useLatestRequest } from './utils/useLatestRequest.js';
import { readPref, writePref } from './utils/storage.js';

// v3.1: pages are code-split so the first load only ships the overview and shell.
const ServicesPage = lazy(() => import('./pages/ServicesPage.js').then(m => ({ default: m.ServicesPage })));
const ServiceDetailPage = lazy(() => import('./pages/ServiceDetailPage.js').then(m => ({ default: m.ServiceDetailPage })));
const DrillDownPage = lazy(() => import('./pages/DrillDownPage.js').then(m => ({ default: m.DrillDownPage })));
const RegionsPage = lazy(() => import('./pages/RegionsPage.js').then(m => ({ default: m.RegionsPage })));
const DailyCostsPage = lazy(() => import('./pages/DailyCostsPage.js').then(m => ({ default: m.DailyCostsPage })));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage.js').then(m => ({ default: m.CategoriesPage })));
const TagsPage = lazy(() => import('./pages/TagsPage.js').then(m => ({ default: m.TagsPage })));
const AccountsPage = lazy(() => import('./pages/AccountsPage.js').then(m => ({ default: m.AccountsPage })));
const AnomaliesPage = lazy(() => import('./pages/AnomaliesPage.js').then(m => ({ default: m.AnomaliesPage })));
const GlossaryPage = lazy(() => import('./pages/GlossaryPage.js').then(m => ({ default: m.GlossaryPage })));
const ExportPage = lazy(() => import('./pages/ExportPage.js').then(m => ({ default: m.ExportPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage.js').then(m => ({ default: m.SettingsPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage.js').then(m => ({ default: m.InventoryPage })));
const ActivityPage = lazy(() => import('./pages/ActivityPage.js').then(m => ({ default: m.ActivityPage })));
const InvoiceReconciliationPage = lazy(() => import('./pages/InvoiceReconciliationPage.js').then(m => ({ default: m.InvoiceReconciliationPage })));
const DepartmentBifurcationPage = lazy(() => import('./pages/DepartmentBifurcationPage.js').then(m => ({ default: m.DepartmentBifurcationPage })));
const WasteHunterPage = lazy(() => import('./pages/WasteHunterPage.js').then(m => ({ default: m.WasteHunterPage })));
const ForecastPage = lazy(() => import('./pages/ForecastPage.js').then(m => ({ default: m.ForecastPage })));
const ExecutiveReportPage = lazy(() => import('./pages/ExecutiveReportPage.js').then(m => ({ default: m.ExecutiveReportPage })));
const AskQuestionPage = lazy(() => import('./pages/AskQuestionPage.js').then(m => ({ default: m.AskQuestionPage })));

const KNOWN_PAGES = new Set([
  'overview', 'invoice', 'inventory', 'activity', 'services', 'serviceDetail', 'drilldown', 'regions',
  'daily', 'ask', 'categories', 'compute', 'storage', 'databases', 'datatransfer', 'ai', 'departments',
  'bifurcation', 'waste', 'forecast', 'executive', 'tags', 'accounts', 'anomalies', 'glossary', 'export',
  'settings'
]);

function getInitialPageFromHash(): string {
  if (typeof window === 'undefined') return 'overview';
  const rawHash = decodeURIComponent(window.location.hash.replace(/^#\/?/, '')).trim();
  // An unknown or mistyped link (#Overview, #foo) used to show the overview with no menu item
  // highlighted; treat it as the overview explicitly.
  return KNOWN_PAGES.has(rawHash) ? rawHash : 'overview';
}

function categoryForPage(page: string): DeepDiveCategory | null {
  switch (page) {
    case 'compute':
    case 'categories':
      return 'Compute';
    case 'storage':
      return 'Storage';
    case 'databases':
      return 'Database';
    case 'datatransfer':
      return 'Networking';
    case 'ai':
      return 'AI & ML';
    default:
      return null;
  }
}

export function App() {
  // Session & Authentication
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<string>('admin');
  const [accountRole, setAccountRole] = useState<UserRole>('admin');
  const [canChangePassword, setCanChangePassword] = useState<boolean>(false);
  const [showPasswordDialog, setShowPasswordDialog] = useState<boolean>(false);
  const [authChecking, setAuthChecking] = useState<boolean>(true);

  // Navigation & UI state
  const [currentPage, setCurrentPage] = useState<string>(getInitialPageFromHash);
  const [selectedService, setSelectedService] = useState<string>('Amazon Elastic Compute Cloud - Compute');
  // A deep link such as #storage must highlight Storage, not Compute, on first load
  const [selectedCategory, setSelectedCategory] = useState<DeepDiveCategory>(
    () => categoryForPage(getInitialPageFromHash()) || 'Compute'
  );
  const [timelinePeriod, setTimelinePeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);

  // Month filtering
  const [availableMonths, setAvailableMonths] = useState<MonthOption[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>('current');
  // Billing data waits for the month list, so the first load is not done twice ('current', then
  // the same month by its YYYY-MM name).
  const [monthsReady, setMonthsReady] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  // Billing Data States
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [timeline, setTimeline] = useState<CostTimelinePoint[]>([]);
  const [services, setServices] = useState<ServiceCostItem[]>([]);
  const [regions, setRegions] = useState<RegionCostItem[]>([]);
  const [dailySummary, setDailySummary] = useState<DailyCostSummary | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = readPref('costlens_dark_mode');
    if (saved !== null) return saved === 'true';
    // First visit: follow the device's light/dark setting
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  // 1. Check local session token on mount & listen for 401 unauthorized events
  useEffect(() => {
    verifyUserSession()
      .then((res) => {
        if (res.valid && res.username) {
          setIsAuthenticated(true);
          setCurrentUser(res.username);
          setAccountRole(res.role || 'admin');
        } else {
          setIsAuthenticated(false);
        }
      })
      .catch(() => {
        setIsAuthenticated(false);
      })
      .finally(() => {
        setAuthChecking(false);
      });

    const handleUnauthorized = () => {
      setIsAuthenticated(false);
      setOverview(null);
      setMonthsReady(false);
    };
    window.addEventListener('costlens:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('costlens:unauthorized', handleUnauthorized);
  }, []);

  // Sync browser back/forward hash changes
  useEffect(() => {
    const handleHashChange = () => {
      const next = getInitialPageFromHash();
      const cat = categoryForPage(next);
      if (cat) setSelectedCategory(cat);
      setCurrentPage(next);
      setIsMobileMenuOpen(false);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // 2. Initialize & Persist Theme
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.style.colorScheme = darkMode ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', darkMode ? '#0f172a' : '#f8fafc');
    writePref('costlens_dark_mode', String(darkMode));
  }, [darkMode]);

  // 3. Load available months once authenticated
  useEffect(() => {
    if (!isAuthenticated) return;

    // Account details: the current role (it may have been changed by an administrator) and
    // whether this account can change its own password (.env admin: no)
    fetchMe()
      .then((me) => {
        setAccountRole(me.role);
        setCanChangePassword(me.canChangePassword);
      })
      .catch(() => setCanChangePassword(false));

    fetchAvailableMonths()
      .then((months) => {
        setAvailableMonths(months);
        if (months.length > 0 && selectedMonth === 'current') {
          setSelectedMonth(months[0].value);
        }
      })
      .catch(console.error)
      .finally(() => setMonthsReady(true));
  }, [isAuthenticated]);

  // 4. Load billing data based on selected month
  const latestData = useLatestRequest();
  const latestTimeline = useLatestRequest();
  const loadData = async (monthToLoad?: string) => {
    if (!isAuthenticated) return;

    setLoading(true);
    setError(null);
    const month = monthToLoad || selectedMonth;
    try {
      // v3.2.6: only the newest month's answer is shown (a slow earlier request can no longer win)
      const [ov, tl, sv, rg, dl, auth] = await latestData(Promise.all([
        fetchDashboardOverview(month),
        fetchCostTimeline(timelinePeriod),
        fetchServices(month),
        fetchRegions(month),
        fetchDailySummary(month),
        fetchAuthStatus()
      ]));

      setOverview(ov);
      setTimeline(tl);
      setServices(sv);
      setRegions(rg);
      setDailySummary(dl);
      setAuthStatus(auth);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to load billing data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated && monthsReady && selectedMonth) {
      loadData(selectedMonth);
    }
  }, [isAuthenticated, monthsReady, selectedMonth]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Reload timeline when period changes
  useEffect(() => {
    if (!isAuthenticated) return;
    latestTimeline(fetchCostTimeline(timelinePeriod))
      .then(setTimeline)
      .catch(console.error);
  }, [timelinePeriod, isAuthenticated]);

  const handleRefresh = async () => {
    try {
      const [updatedOverview, tl, sv, rg, dl] = await latestData(
        refreshBillingData(selectedMonth).then(ov =>
          Promise.all([
            ov,
            fetchCostTimeline(timelinePeriod),
            fetchServices(selectedMonth),
            fetchRegions(selectedMonth),
            fetchDailySummary(selectedMonth)
          ])
        )
      );
      setOverview(updatedOverview);
      setTimeline(tl);
      setServices(sv);
      setRegions(rg);
      setDailySummary(dl);
      setError(null);
    } catch (err: any) {
      // e.g. the refresh rate limit (429) or AWS being unreachable: say so instead of failing silently
      console.error('Refresh error:', err);
      setNotice({ tone: 'error', text: err?.message || 'Refresh failed. The data shown is unchanged.' });
    }
  };

  const handleMonthChange = (month: string) => {
    setSelectedMonth(month);
  };

  const handleProfileChange = async (profile: string, demoMode?: boolean) => {
    try {
      setLoading(true);
      await switchProfile(profile, demoMode);
      await loadData();
    } catch (err: any) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSuccess = (username: string, role?: UserRole) => {
    setCurrentUser(username);
    setAccountRole(role || 'admin');
    setIsAuthenticated(true);
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } finally {
      setIsAuthenticated(false);
      setOverview(null);
      setMonthsReady(false);
      setIsMobileMenuOpen(false);
    }
  };

  const setPageAndHash = (page: string) => {
    setCurrentPage(page);
    // pushState (was replaceState): the browser / phone Back button now returns to the previous
    // page instead of leaving the app. Going back fires 'hashchange', handled above.
    if (typeof window !== 'undefined' && window.location.hash !== `#${page}`) {
      window.history.pushState(null, '', `#${page}`);
    }
  };

  const handleCategoryTabSelect = (cat: DeepDiveCategory) => {
    setSelectedCategory(cat);
    if (cat === 'Compute') setPageAndHash('compute');
    else if (cat === 'Storage') setPageAndHash('storage');
    else if (cat === 'Database') setPageAndHash('databases');
    else if (cat === 'Networking') setPageAndHash('datatransfer');
    else if (cat === 'AI & ML') setPageAndHash('ai');
  };

  const handleNavigate = (page: string, params?: Record<string, string>) => {
    setIsMobileMenuOpen(false);
    if (params?.service) {
      setSelectedService(params.service);
      setPageAndHash('serviceDetail');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (page === 'categories') {
      if (params?.category) {
        const cat = params.category.toLowerCase();
        if (cat.includes('storage')) {
          handleCategoryTabSelect('Storage');
        } else if (cat.includes('database') || cat.includes('db')) {
          handleCategoryTabSelect('Database');
        } else if (cat.includes('transfer') || cat.includes('network')) {
          handleCategoryTabSelect('Networking');
        } else if (cat.includes('ai') || cat.includes('bedrock') || cat.includes('ml')) {
          handleCategoryTabSelect('AI & ML');
        } else {
          handleCategoryTabSelect('Compute');
        }
      } else {
        handleCategoryTabSelect('Compute');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const cat = categoryForPage(page);
    if (cat) setSelectedCategory(cat);
    setPageAndHash(KNOWN_PAGES.has(page) ? page : 'overview');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // If verifying session, show clean loading state
  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center p-6 text-slate-300 space-y-4">
        <div className="w-12 h-12 rounded-full border-4 border-orange-500 border-t-transparent animate-spin" />
        <div className="text-sm font-semibold tracking-wide text-slate-400">
          Initializing AWS CostLens session...
        </div>
      </div>
    );
  }

  // If not logged in, render the secure Login Page
  if (!isAuthenticated) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  const renderContent = () => {
    if (loading && !overview) {
      return (
        <div className="flex flex-col items-center justify-center p-24 text-slate-400 space-y-4">
          <div className="w-12 h-12 rounded-full border-4 border-orange-500 border-t-transparent animate-spin" />
          <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            Analyzing AWS Cost Explorer records & live resources safely...
          </div>
        </div>
      );
    }

    if (error && !overview) {
      return (
        <div className="p-8 rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 text-rose-900 dark:text-rose-200 max-w-lg mx-auto text-center space-y-3">
          <div className="text-xl font-bold">Failed to Connect to AWS</div>
          <p className="text-sm break-words">{error}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={() => loadData()}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-bold text-xs shadow-sm"
            >
              Try Again
            </button>
            <button
              onClick={() => handleProfileChange('default', true)}
              className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs shadow-md"
            >
              Switch to Demo Mode
            </button>
          </div>
        </div>
      );
    }

    if (!overview) return null;

    // The server refuses the data anyway (403); this explains it instead of showing an error
    if (!isPageAllowed(accountRole, currentPage)) {
      return (
        <div className="p-8 rounded-3xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 max-w-lg mx-auto text-center space-y-3">
          <div className="text-lg font-black text-slate-900 dark:text-white">This page isn't part of your role</div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Ask an administrator if you need access. Your menu shows the pages you can open.
          </p>
          <button
            onClick={() => handleNavigate('overview')}
            className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs shadow-md"
          >
            Go to Overview
          </button>
        </div>
      );
    }

    switch (currentPage) {
      case 'overview':
        return (
          <OverviewPage
            overview={overview}
            timeline={timeline}
            services={services}
            timelinePeriod={timelinePeriod}
            onPeriodChange={setTimelinePeriod}
            onNavigate={handleNavigate}
          />
        );

      case 'invoice':
        return <InvoiceReconciliationPage selectedMonth={selectedMonth} />;

      case 'inventory':
        return <InventoryPage selectedMonth={selectedMonth} onNavigate={handleNavigate} />;

      case 'activity':
        return <ActivityPage />;

      case 'services':
        return (
          <ServicesPage
            services={services}
            onSelectService={(sName) => {
              setSelectedService(sName);
              setPageAndHash('serviceDetail');
            }}
          />
        );

      case 'serviceDetail':
        return (
          <ServiceDetailPage
            serviceName={selectedService}
            selectedMonth={selectedMonth}
            onBack={() => setPageAndHash('services')}
          />
        );

      case 'drilldown':
        return <DrillDownPage selectedMonth={selectedMonth} />;

      case 'regions':
        return <RegionsPage regions={regions} />;

      case 'daily':
        return dailySummary ? <DailyCostsPage dailySummary={dailySummary} selectedMonth={selectedMonth} /> : null;

      case 'ask':
        return (
          <AskQuestionPage
            onNavigate={handleNavigate}
            selectedMonth={selectedMonth}
            overview={overview}
            services={services}
          />
        );

      case 'categories':
      case 'compute':
        return (
          <CategoriesPage
            key="Compute"
            initialCategory="Compute"
            selectedMonth={selectedMonth}
            onSelectCategory={handleCategoryTabSelect}
          />
        );

      case 'storage':
        return (
          <CategoriesPage
            key="Storage"
            initialCategory="Storage"
            selectedMonth={selectedMonth}
            onSelectCategory={handleCategoryTabSelect}
          />
        );

      case 'databases':
        return (
          <CategoriesPage
            key="Database"
            initialCategory="Database"
            selectedMonth={selectedMonth}
            onSelectCategory={handleCategoryTabSelect}
          />
        );

      case 'datatransfer':
        return (
          <CategoriesPage
            key="Networking"
            initialCategory="Networking"
            selectedMonth={selectedMonth}
            onSelectCategory={handleCategoryTabSelect}
          />
        );

      case 'ai':
        return (
          <CategoriesPage
            key="AI & ML"
            initialCategory="AI & ML"
            selectedMonth={selectedMonth}
            onSelectCategory={handleCategoryTabSelect}
          />
        );

      case 'departments':
      case 'bifurcation':
        return <DepartmentBifurcationPage selectedMonth={selectedMonth} />;

      case 'waste':
        return <WasteHunterPage />;

      case 'forecast':
        return <ForecastPage />;

      case 'executive':
        return <ExecutiveReportPage selectedMonth={selectedMonth} />;

      case 'tags':
        return <TagsPage selectedMonth={selectedMonth} />;

      case 'accounts':
        return <AccountsPage selectedMonth={selectedMonth} />;

      case 'anomalies':
        return (
          <AnomaliesPage
            selectedMonth={selectedMonth}
            onSelectService={(sName) => {
              setSelectedService(sName);
              setPageAndHash('serviceDetail');
            }}
          />
        );

      case 'glossary':
        return <GlossaryPage />;

      case 'export':
        return (
          <ExportPage
            overview={overview}
            services={services}
            selectedMonth={selectedMonth}
          />
        );

      case 'settings':
        return (
          <SettingsPage
            authStatus={authStatus}
            onProfileChange={handleProfileChange}
            onRefreshAuth={(newStatus) => setAuthStatus(newStatus)}
            currentUser={currentUser}
            onCredentialsChanged={async () => {
              setLoading(true);
              try {
                await loadData();
              } finally {
                setLoading(false);
              }
            }}
          />
        );

      default:
        return (
          <OverviewPage
            overview={overview}
            timeline={timeline}
            services={services}
            timelinePeriod={timelinePeriod}
            onPeriodChange={setTimelinePeriod}
            onNavigate={handleNavigate}
          />
        );
    }
  };

  return (
    <CurrencyProvider>
      <RoleProvider accountRole={accountRole}>
        <div className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 flex flex-col font-sans transition-colors print:min-h-0 print:bg-transparent">
          <a
            href="#main-content"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById('main-content')?.focus();
            }}
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-orange-600 focus:text-white focus:text-xs focus:font-bold"
          >
            Skip to content
          </a>
          <div className="print:hidden">
            <Navbar
              authStatus={authStatus}
              lastUpdated={overview?.lastUpdated || ''}
              availableMonths={availableMonths}
              selectedMonth={selectedMonth}
              onMonthChange={handleMonthChange}
              onRefresh={handleRefresh}
              onProfileChange={handleProfileChange}
              onNavigate={handleNavigate}
              darkMode={darkMode}
              setDarkMode={setDarkMode}
              currentUser={currentUser}
              onLogout={handleLogout}
              onToggleMobileMenu={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              isMobileMenuOpen={isMobileMenuOpen}
              onChangePassword={canChangePassword ? () => setShowPasswordDialog(true) : undefined}
            />
          </div>

          <div className="flex-1 flex max-w-[1700px] w-full mx-auto print:max-w-none print:w-full print:block">
            <div className="print:hidden">
              <Sidebar
                currentPage={currentPage}
                selectedCategory={selectedCategory}
                onNavigate={handleNavigate}
                isMobileOpen={isMobileMenuOpen}
                onCloseMobile={() => setIsMobileMenuOpen(false)}
              />
            </div>
            {/* pb-28 keeps the last content clear of the floating Ask button */}
            <main
              id="main-content"
              tabIndex={-1}
              className="flex-1 px-3 pt-4 pb-28 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8 min-w-0 max-w-7xl mx-auto w-full focus:outline-none print:p-0 print:m-0 print:max-w-none print:w-full"
            >
              {authStatus?.isDemoMode && selectedMonth && selectedMonth !== 'current' && availableMonths[0] && selectedMonth !== availableMonths[0].value && (
                <div className="mb-4 p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-100 print:hidden">
                  Demo mode shows the same sample month whichever month you pick. Connect an AWS account to see real history.
                </div>
              )}
              <ErrorBoundary key={currentPage} onResetPage={() => handleNavigate('overview')}>
                <Suspense fallback={<div className="p-12 text-center text-slate-400 text-sm">Loading...</div>}>
                  {renderContent()}
                </Suspense>
              </ErrorBoundary>
            </main>
          </div>

          <div className="print:hidden">
            <FloatingAskButton currentPage={currentPage} onNavigate={handleNavigate} />
          </div>

          <ChangePasswordDialog open={showPasswordDialog} onClose={() => setShowPasswordDialog(false)} />

          {notice && (
            <div
              role={notice.tone === 'error' ? 'alert' : 'status'}
              className={`fixed z-50 left-3 right-3 sm:left-auto sm:right-6 sm:max-w-sm top-[4.75rem] px-4 py-3 rounded-2xl shadow-xl border text-xs font-semibold flex items-start gap-3 print:hidden ${
                notice.tone === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
              }`}
            >
              <span className="flex-1 break-words">{notice.text}</span>
              <button onClick={() => setNotice(null)} aria-label="Dismiss message" className="-m-1 p-1 rounded-lg opacity-70 hover:opacity-100">
                ✕
              </button>
            </div>
          )}
        </div>
      </RoleProvider>
    </CurrencyProvider>
  );
}

