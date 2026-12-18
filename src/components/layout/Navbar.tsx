import React, { useState, useRef, useEffect } from 'react';
import { APP_VERSION } from '../../../shared/version.js';
import {
  RefreshCw,
  Sun,
  Moon,
  Clock,
  UserCheck,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Menu,
  X,
  LogOut,
  User,
  ShieldCheck,
  Sparkles,
  HelpCircle
} from 'lucide-react';
import { ReadOnlyBadge } from '../common/ReadOnlyBadge.js';
import { MonthSelector } from '../common/MonthSelector.js';
import { AuthStatus, MonthOption } from '../../../shared/types.js';
import { useCurrency } from '../../context/CurrencyContext.js';
import { useRole } from '../../context/RoleContext.js';
import { DollarSign, Shield, Briefcase, Terminal, Eye } from 'lucide-react';

interface NavbarProps {
  authStatus: AuthStatus | null;
  lastUpdated: string;
  availableMonths: MonthOption[];
  selectedMonth: string;
  onMonthChange: (month: string) => void;
  onRefresh: () => Promise<void>;
  onProfileChange: (profile: string, demoMode?: boolean) => void;
  onNavigate: (page: string, params?: Record<string, string>) => void;
  darkMode: boolean;
  setDarkMode: (val: boolean) => void;
  currentUser?: string | null;
  onLogout?: () => void;
  onToggleMobileMenu?: () => void;
  isMobileMenuOpen?: boolean;
  onChangePassword?: () => void;
}

// Dropdowns: anchored to their button on tablet/desktop; on phones they span the screen width
// under the header so they can never open off-screen.
const MENU_POSITION =
  'fixed inset-x-3 top-[4.25rem] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 max-h-[calc(100dvh-5.5rem)] overflow-y-auto';

export const Navbar: React.FC<NavbarProps> = ({
  authStatus,
  lastUpdated,
  availableMonths,
  selectedMonth,
  onMonthChange,
  onRefresh,
  onProfileChange,
  onNavigate,
  darkMode,
  setDarkMode,
  currentUser = 'admin',
  onLogout,
  onToggleMobileMenu,
  isMobileMenuOpen = false,
  onChangePassword
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showCurrencyMenu, setShowCurrencyMenu] = useState(false);
  const [showRoleMenu, setShowRoleMenu] = useState(false);
  const actionsContainerRef = useRef<HTMLDivElement>(null);

  const { currency, setCurrency, includeTax, setIncludeTax, activeConfig, availableCurrencies, ratesAsOf } = useCurrency();
  const { role, setRole, activeRoleDef, availableRoles, isAdmin, accountRole } = useRole();
  // Settings is part of the admin and DevOps roles only
  const canOpenSettings = accountRole === 'admin' || accountRole === 'devops';

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        actionsContainerRef.current &&
        !actionsContainerRef.current.contains(event.target as Node)
      ) {
        setShowProfileMenu(false);
        setShowUserMenu(false);
        setShowCurrencyMenu(false);
        setShowRoleMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowProfileMenu(false);
        setShowUserMenu(false);
        setShowCurrencyMenu(false);
        setShowRoleMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleRefreshClick = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const formattedTime = lastUpdated
    ? new Date(lastUpdated).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })
    : 'Just now';

  return (
    <header className="sticky top-0 z-40 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 transition-colors">
      <div className="px-2.5 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-1.5 sm:gap-4">
        {/* Left: Mobile Menu Toggle + App Logo & Read-Only Badge */}
        <div className="flex items-center gap-1 sm:gap-3 shrink-0">
          {/* Mobile Hamburger Button */}
          {onToggleMobileMenu && (
            <button
              onClick={onToggleMobileMenu}
              className="p-2 -ml-1 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-150 dark:hover:bg-slate-800 lg:hidden transition-colors"
              title={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-navigation"
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}

          <button
            type="button"
            className="hidden sm:flex items-center space-x-2.5 rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
            onClick={() => onNavigate('overview')}
            aria-label="AWS CostLens home (Overview)"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-tr from-amber-500 to-orange-600 flex items-center justify-center shadow-md shadow-orange-500/20 text-white font-black text-base sm:text-lg shrink-0">
              ☁
            </div>
            <div className="hidden lg:block">
              <div className="flex items-center space-x-1.5">
                <span className="font-extrabold text-slate-900 dark:text-white tracking-tight text-sm sm:text-base">
                  AWS Cost<span className="text-orange-500 font-black">Lens</span>
                </span>
                <span className="px-1.5 py-px rounded-md bg-gradient-to-r from-orange-500 to-amber-500 text-white font-black text-[10px] uppercase tracking-wider">
                  v{APP_VERSION}
                </span>
              </div>
              <span className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400">
                FinOps Analytics & Allocation
              </span>
            </div>
          </button>

          <div className="hidden 2xl:block">
            <ReadOnlyBadge />
          </div>
        </div>

        {/* Center: Clean Month Selector with comfortable breathing room */}
        <div className="flex items-center justify-start sm:justify-center flex-1 min-w-0 sm:px-3">
          <MonthSelector
            availableMonths={availableMonths}
            selectedMonth={selectedMonth}
            onMonthChange={onMonthChange}
          />
        </div>

        {/* Right: Actions, Profile, Refresh, Dark Mode, User */}
        <div ref={actionsContainerRef} className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Connection Status Pill / Profile Dropdown */}
          <div className="relative">
            <button
              onClick={() => {
                setShowProfileMenu(!showProfileMenu);
                setShowUserMenu(false);
                setShowCurrencyMenu(false);
                setShowRoleMenu(false);
              }}
              aria-haspopup="menu"
              aria-expanded={showProfileMenu}
              aria-label={`AWS connection: ${authStatus?.isDemoMode ? 'Demo mode' : authStatus?.isAuthenticated ? 'Connected' : 'Not connected'}`}
              className="flex items-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-3 py-2 sm:py-1.5 min-h-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 transition-all"
            >
              {authStatus?.isDemoMode ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span className="hidden lg:inline">Demo Mode</span>
                </>
              ) : authStatus?.isAuthenticated ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="hidden lg:inline truncate max-w-[130px]">
                    {authStatus.accountId ? `Acct: ${authStatus.accountId}` : authStatus.profile || 'Connected'}
                  </span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  <span className="hidden lg:inline">No AWS Key</span>
                </>
              )}
              <ChevronDown className="hidden sm:block w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>

            {showProfileMenu && (
              <div role="menu" className={`${MENU_POSITION} sm:w-64 p-3 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 z-50 animate-in fade-in zoom-in-95 duration-150`}>
                <div className="pb-2 mb-2 border-b border-slate-100 dark:border-slate-700">
                  <div className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    AWS Connection Settings
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {authStatus?.arn ? authStatus.arn : 'Select AWS profile or toggle demo mode'}
                  </div>
                </div>

                {!isAdmin && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                    Only an administrator can switch between demo and live data.
                  </p>
                )}
                <div className={`space-y-1 ${isAdmin ? '' : 'hidden'}`}>
                  <button
                    onClick={() => {
                      onProfileChange('default', true);
                      setShowProfileMenu(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between ${
                      authStatus?.isDemoMode
                        ? 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 font-bold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-700/60 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span>🎯 Demo Mode (Sample Data)</span>
                    {authStatus?.isDemoMode && <CheckCircle2 className="w-3.5 h-3.5 text-orange-600" />}
                  </button>

                  <button
                    onClick={() => {
                      onProfileChange('default', false);
                      setShowProfileMenu(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between ${
                      !authStatus?.isDemoMode
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-700/60 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span>⚡ Live AWS Credential Chain</span>
                    {!authStatus?.isDemoMode && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                  </button>
                </div>

                <div className={`mt-3 pt-2 border-t border-slate-100 dark:border-slate-700 ${canOpenSettings ? '' : 'hidden'}`}>
                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      onNavigate('settings');
                    }}
                    className="w-full text-center text-xs font-semibold text-orange-600 dark:text-orange-400 hover:underline py-1"
                  >
                    View Permissions & Setup Guide →
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Refresh Button */}
          <button
            onClick={handleRefreshClick}
            disabled={refreshing}
            className="flex items-center justify-center space-x-1 sm:space-x-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200/80 dark:border-slate-700 disabled:opacity-50 transition-all shadow-sm group"
            title="Invalidate cache and retrieve latest read-only data from AWS"
            aria-label={refreshing ? 'Refreshing data' : 'Refresh data'}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200 ${
                refreshing ? 'animate-spin text-orange-500' : ''
              }`}
            />
            <span className="hidden lg:inline">Refresh</span>
          </button>

          {/* Multi-Currency Switcher Dropdown */}
          <div className="relative">
            <button
              onClick={() => {
                setShowCurrencyMenu(!showCurrencyMenu);
                setShowRoleMenu(false);
                setShowProfileMenu(false);
                setShowUserMenu(false);
              }}
              aria-haspopup="menu"
              aria-expanded={showCurrencyMenu}
              aria-label={`Display currency: ${currency}`}
              className="flex items-center justify-center space-x-1 sm:space-x-1.5 px-2.5 py-2 sm:py-1.5 min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200/80 dark:border-slate-700 transition-all"
              title="Change Display Currency"
            >
              <span className="text-orange-500 font-black">{activeConfig.symbol}</span>
              <span className="hidden sm:inline">{currency}</span>
              <ChevronDown className="hidden sm:block w-3 h-3 text-slate-400" />
            </button>

            {showCurrencyMenu && (
              <div role="menu" className={`${MENU_POSITION} sm:w-56 p-2 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 z-50 animate-in fade-in zoom-in-95 duration-150`}>
                <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-700">
                  Select Currency
                </div>
                <div className="py-1 space-y-0.5">
                  {availableCurrencies.map((c) => (
                    <button
                      key={c.code}
                      onClick={() => {
                        setCurrency(c.code);
                        setShowCurrencyMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                        currency === c.code
                          ? 'bg-orange-50 text-orange-600 dark:bg-orange-950/40 dark:text-orange-300 font-bold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span className="flex items-center space-x-2">
                        <span className="w-5 text-center font-bold text-orange-500">{c.symbol}</span>
                        <span>{c.label}</span>
                      </span>
                      {currency === c.code && <CheckCircle2 className="w-3.5 h-3.5 text-orange-500" />}
                    </button>
                  ))}
                </div>

                {currency !== 'USD' && (
                  <div className="px-3 pb-1 text-[10px] text-slate-400">
                    1 USD = {activeConfig.rateToUsd} {activeConfig.code} (rates as of {ratesAsOf}; set FX_RATES in .env)
                  </div>
                )}
                {currency !== 'USD' && (
                  <div className="pt-2 mt-1 border-t border-slate-100 dark:border-slate-700 px-3 py-1">
                    <label className="flex items-center space-x-2 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={includeTax}
                        onChange={(e) => setIncludeTax(e.target.checked)}
                        className="rounded text-orange-500 focus:ring-orange-500"
                      />
                      <span>{activeConfig.taxLabel || 'Include local tax'}</span>
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Non-administrators: their account's role (enforced by the server) */}
          {!isAdmin && (
            <span
              className="hidden xl:inline-flex items-center px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700"
              title={activeRoleDef.description}
            >
              <span className="text-slate-400 font-normal mr-1">Role:</span>
              <span className="font-bold">{activeRoleDef.label.split(' ')[0]}</span>
            </span>
          )}

          {/* Administrators: preview another role's menu (the server still allows everything) */}
          <div className={`relative ${isAdmin ? 'hidden xl:block' : 'hidden'}`}>
            <button
              onClick={() => {
                setShowRoleMenu(!showRoleMenu);
                setShowCurrencyMenu(false);
                setShowProfileMenu(false);
                setShowUserMenu(false);
              }}
              aria-haspopup="menu"
              aria-expanded={showRoleMenu}
              className="flex items-center space-x-1 sm:space-x-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200/80 dark:border-slate-700 transition-all"
              title="Preview another role's menu"
            >
              <span className="hidden lg:inline text-slate-400 font-normal">View as:</span>
              <span className="font-bold truncate max-w-[85px] sm:max-w-[120px]">{activeRoleDef.label.split(' ')[0]}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {showRoleMenu && (
              <div role="menu" className="absolute right-0 top-full mt-2 w-64 p-2 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 z-50 animate-in fade-in zoom-in-95 duration-150">
                <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-700">
                  Preview a role's menu
                  <div className="mt-0.5 normal-case font-normal tracking-normal text-[10px] text-slate-400">
                    You stay an administrator. Give people their own account and role in Settings → Users &amp; roles.
                  </div>
                </div>
                <div className="py-1 space-y-1">
                  {availableRoles.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        setRole(r.id);
                        setShowRoleMenu(false);
                      }}
                      className={`w-full text-left p-2 rounded-xl text-xs transition-colors ${
                        role === r.id
                          ? 'bg-slate-100 dark:bg-slate-700 font-bold text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold">{r.label}</span>
                        {role === r.id && <CheckCircle2 className="w-3.5 h-3.5 text-brand-500" />}
                      </div>
                      <div className="text-[10px] text-slate-400 font-normal mt-0.5 line-clamp-1">
                        {r.description}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Theme Toggle (moves into the user menu on small screens) */}
          <button
            onClick={() => setDarkMode(!darkMode)}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="hidden sm:inline-flex items-center justify-center min-h-[36px] min-w-[36px] p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 transition-colors"
            title="Toggle Dark / Light theme"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
          </button>

          {/* Authenticated User Menu */}
          <div className="relative">
            <button
              onClick={() => {
                setShowUserMenu(!showUserMenu);
                setShowProfileMenu(false);
                setShowCurrencyMenu(false);
                setShowRoleMenu(false);
              }}
              aria-haspopup="menu"
              aria-expanded={showUserMenu}
              aria-label={`Account menu for ${currentUser || 'admin'}`}
              className="flex items-center space-x-1 sm:space-x-1.5 p-1.5 sm:px-2 sm:py-1.5 min-h-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200/80 dark:border-slate-700 transition-all"
              title="User Account"
            >
              <div className="w-6 h-6 rounded-lg bg-orange-500/20 text-orange-600 dark:text-orange-400 flex items-center justify-center font-bold text-xs uppercase">
                {currentUser?.charAt(0) || 'A'}
              </div>
              <span className="hidden lg:inline font-bold max-w-[120px] truncate">{currentUser || 'admin'}</span>
              <ChevronDown className="hidden sm:block w-3 h-3 text-slate-400" />
            </button>

            {showUserMenu && (
              <div role="menu" className={`${MENU_POSITION} sm:w-60 p-2 bg-white dark:bg-slate-850 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 z-50 animate-in fade-in zoom-in-95 duration-150`}>
                <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    Signed in as <span className="text-orange-500">{currentUser}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Role: {availableRoles.find(r => r.id === accountRole)?.label}
                  </div>
                </div>

                <div className="py-1">
                  {/* Small screens: theme + view preset live here because the toolbar has no room */}
                  <button
                    onClick={() => setDarkMode(!darkMode)}
                    className="sm:hidden w-full flex items-center space-x-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-400" />}
                    <span>{darkMode ? 'Light theme' : 'Dark theme'}</span>
                  </button>
                  <div className={`${isAdmin ? 'xl:hidden' : 'hidden'} px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400`}>View as (menu preview)</div>
                  <div className={`${isAdmin ? 'xl:hidden' : 'hidden'} px-1 pb-1 space-y-0.5`}>
                    {availableRoles.map(r => (
                      <button
                        key={r.id}
                        onClick={() => {
                          setRole(r.id);
                          setShowUserMenu(false);
                        }}
                        className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs ${
                          role === r.id ? 'bg-slate-100 dark:bg-slate-800 font-bold text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span>{r.label}</span>
                        {role === r.id && <CheckCircle2 className="w-3.5 h-3.5 text-orange-500" />}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => {
                      setShowUserMenu(false);
                      onNavigate('settings');
                    }}
                    className={`w-full ${canOpenSettings ? 'flex' : 'hidden'} items-center space-x-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors`}
                  >
                    <ShieldCheck className="w-4 h-4 text-slate-400" />
                    <span>Safety & Permissions</span>
                  </button>

                  {onChangePassword && (
                    <button
                      onClick={() => {
                        setShowUserMenu(false);
                        onChangePassword();
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <User className="w-4 h-4 text-slate-400" />
                      <span>Change password</span>
                    </button>
                  )}

                  {onLogout && (
                    <button
                      onClick={() => {
                        setShowUserMenu(false);
                        onLogout();
                      }}
                      className="w-full flex items-center space-x-2 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <LogOut className="w-4 h-4 text-rose-500" />
                      <span>Log Out</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
