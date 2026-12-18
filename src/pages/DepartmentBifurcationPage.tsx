import React, { useState, useEffect } from 'react';
import type { DepartmentAllocationRule } from '../../shared/types.js';
import { useModal } from '../utils/useModal.js';
import { useRole } from '../context/RoleContext.js';
import { APP_VERSION } from '../../shared/version.js';
import {
  Building2,
  CheckCircle2,
  AlertTriangle,
  Download,
  RefreshCw,
  Search,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Server,
  HardDrive,
  Database,
  ArrowRight,
  ShieldCheck,
  Plus,
  Trash2,
  Edit2,
  Info,
  DollarSign,
  TrendingUp,
  HelpCircle,
  Network,
  Printer
} from 'lucide-react';
import {
  fetchDepartmentBifurcation,
  fetchDepartmentConfig,
  saveDepartmentConfig,
  assignResourceDepartment,
  deleteDepartment,
  downloadDepartmentCsvBlob,
  getAuthToken
} from '../api/client.js';
import {
  DepartmentBifurcationReport,
  DepartmentDefinition,
  ResourceCostItemTCO,
  DepartmentCostSummary
} from '../../shared/types.js';
import { useCurrency } from '../context/CurrencyContext.js';
import { useLatestRequest } from '../utils/useLatestRequest.js';

interface DepartmentBifurcationPageProps {
  selectedMonth?: string;
}

const RULE_LABELS: Record<string, string> = {
  name_contains: 'Name contains',
  name_prefix: 'Name starts with',
  tag: 'Tag',
  resource_id: 'Resource'
};

const COLOR_CLASSES: Record<string, { bg: string; text: string; border: string; badge: string }> = {
  blue: { bg: 'bg-blue-50 dark:bg-blue-950/40', text: 'text-blue-700 dark:text-blue-300', border: 'border-blue-200 dark:border-blue-800', badge: 'bg-blue-500' },
  purple: { bg: 'bg-purple-50 dark:bg-purple-950/40', text: 'text-purple-700 dark:text-purple-300', border: 'border-purple-200 dark:border-purple-800', badge: 'bg-purple-500' },
  emerald: { bg: 'bg-emerald-50 dark:bg-emerald-950/40', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-200 dark:border-emerald-800', badge: 'bg-emerald-500' },
  amber: { bg: 'bg-amber-50 dark:bg-amber-950/40', text: 'text-amber-700 dark:text-amber-300', border: 'border-amber-200 dark:border-amber-800', badge: 'bg-amber-500' },
  rose: { bg: 'bg-rose-50 dark:bg-rose-950/40', text: 'text-rose-700 dark:text-rose-300', border: 'border-rose-200 dark:border-rose-800', badge: 'bg-rose-500' },
  cyan: { bg: 'bg-cyan-50 dark:bg-cyan-950/40', text: 'text-cyan-700 dark:text-cyan-300', border: 'border-cyan-200 dark:border-cyan-800', badge: 'bg-cyan-500' },
  slate: { bg: 'bg-slate-50 dark:bg-slate-800/40', text: 'text-slate-700 dark:text-slate-300', border: 'border-slate-200 dark:border-slate-700', badge: 'bg-slate-500' }
};

export const DepartmentBifurcationPage: React.FC<DepartmentBifurcationPageProps> = ({ selectedMonth }) => {
  const { formatCurrency, activeConfig } = useCurrency();
  const [report, setReport] = useState<DepartmentBifurcationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeDeptFilter, setActiveDeptFilter] = useState<string>('all');
  const [resourceTypeFilter, setResourceTypeFilter] = useState<'all' | 'EC2' | 'S3' | 'RDS' | 'Bedrock' | 'Other'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [showConfigModal, setShowConfigModal] = useState(false);
  // Viewers and DevOps see the report; only administrators and finance change departments
  const { canEditDepartments } = useRole();
  const [configError, setConfigError] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [showSharedDetails, setShowSharedDetails] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tcoViewMode, setTcoViewMode] = useState<'standard' | 'fully_loaded'>('standard');

  // Modal State
  const [departmentsList, setDepartmentsList] = useState<DepartmentDefinition[]>([]);
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptDesc, setNewDeptDesc] = useState('');
  const [newDeptColor, setNewDeptColor] = useState('blue');
  const [newDeptBudget, setNewDeptBudget] = useState<string>('50');
  const [rulePattern, setRulePattern] = useState('');
  // Rules of the department being edited or created; shown in the dialog with remove buttons
  const [editRules, setEditRules] = useState<DepartmentAllocationRule[]>([]);
  const deptFormRef = React.useRef<HTMLFormElement>(null);
  const [ruleType, setRuleType] = useState<DepartmentAllocationRule['matchType']>('name_contains');

  const latest = useLatestRequest();
  const loadData = (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    latest(fetchDepartmentBifurcation(selectedMonth))
      .then((data) => {
        setReport(data);
        setDepartmentsList(data.availableDepartments || []);
        setLoading(false);
        setRefreshing(false);
      })
      .catch((err) => {
        console.error('Failed to load department bifurcation report:', err);
        setError(err.message || 'Failed to calculate department cost bifurcation');
        setLoading(false);
        setRefreshing(false);
      });
  };

  useEffect(() => {
    loadData(false);
  }, [selectedMonth]);

  const handleExportCsv = async () => {
    try {
      setExportingCsv(true);
      const blob = await downloadDepartmentCsvBlob(selectedMonth);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const cleanMonth = selectedMonth && selectedMonth !== 'current' ? selectedMonth : 'current';
      link.download = `aws-costlens-department-costs-${cleanMonth.replace(/[^a-zA-Z0-9-]/g, '_')}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error('Blob CSV download failed, attempting authenticated query URL fallback:', err);
      // v3.1: no ?token= URL fallback (it leaked the session token into logs and history)
      window.alert(`Download failed: ${(err as any)?.message || 'unknown error'}`);
    } finally {
      setExportingCsv(false);
    }
  };

  const handleAssignDepartment = async (resourceId: string, departmentId: string, resourceName?: string) => {
    // 1. Optimistic UI update so dropdown changes immediately
    setReport((prev) => {
      if (!prev) return prev;
      const targetDeptDef = departmentsList.find(d => d.id === departmentId);
      const targetDeptSummary = prev.departments.find(d => d.departmentId === departmentId);
      const targetName = departmentId === 'unallocated'
        ? 'Unallocated'
        : (targetDeptDef?.name || targetDeptSummary?.departmentName || departmentId);
      const targetColor = targetDeptDef?.color || targetDeptSummary?.color || 'slate';

      const updateRes = (r: ResourceCostItemTCO): ResourceCostItemTCO => {
        if (r.resourceId === resourceId) {
          return {
            ...r,
            departmentId,
            departmentName: targetName,
            departmentColor: targetColor,
            departmentSource: 'manual'
          };
        }
        return r;
      };

      return {
        ...prev,
        departments: prev.departments.map(dept => ({
          ...dept,
          resources: dept.resources.map(updateRes)
        })),
        unallocatedResources: prev.unallocatedResources.map(updateRes)
      };
    });

    try {
      await assignResourceDepartment(resourceId, departmentId, resourceName);
      loadData(true);
    } catch (err) {
      console.error('Failed to assign department:', err);
      loadData(true); // Revert to server state on error
    }
  };

  const makeRule = (deptId: string, type: DepartmentAllocationRule['matchType'], pattern: string): DepartmentAllocationRule => ({
    id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    targetDepartmentId: deptId,
    matchType: type,
    pattern: pattern.trim(),
    priority: 5
  });
  const hasRule = (list: DepartmentAllocationRule[], r: DepartmentAllocationRule) =>
    list.some(x => x.matchType === r.matchType && x.pattern.toLowerCase() === r.pattern.toLowerCase());

  const startEditing = (deptId: string | null) => {
    const def = deptId ? departmentsList.find(d => d.id === deptId) : undefined;
    setEditingDeptId(def ? def.id : null);
    setNewDeptName(def?.name || '');
    setNewDeptDesc(def?.description || '');
    setNewDeptColor(def?.color || 'blue');
    setNewDeptBudget(def?.budget !== undefined ? def.budget.toString() : '50');
    setEditRules(def ? [...(def.allocationRules || [])] : []);
    setRulePattern('');
    setConfigError(null);
    // The edit form is below the department list; bring it into view
    if (def) window.requestAnimationFrame(() => deptFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  useModal(showConfigModal, () => {
    setShowConfigModal(false);
    setEditingDeptId(null);
    setConfigError(null);
  });

  const handleCreateOrUpdateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeptName.trim()) return;

    const deptId = editingDeptId || `dept-custom-${Date.now()}`;
    const parsedBudget = parseFloat(newDeptBudget);
    const budgetVal = !isNaN(parsedBudget) && parsedBudget >= 0 ? parsedBudget : 50;

    // The dialog lists the department's rules (add / remove). A rule still typed in the boxes but
    // not added yet is included too, so it is not lost on save.
    const pending = rulePattern.trim() ? makeRule(deptId, ruleType, rulePattern) : null;
    const mergedRules = [...editRules, ...(pending && !hasRule(editRules, pending) ? [pending] : [])].map(r => ({
      ...r,
      targetDepartmentId: deptId
    }));

    const newDept: DepartmentDefinition = {
      id: deptId,
      name: newDeptName.trim(),
      description: newDeptDesc.trim() || 'Custom organizational department',
      color: newDeptColor,
      budget: budgetVal,
      allocationRules: mergedRules
    };

    let updated: DepartmentDefinition[];
    if (editingDeptId) {
      updated = departmentsList.map((d) => (d.id === editingDeptId ? { ...d, ...newDept } : d));
    } else {
      updated = [...departmentsList, newDept];
    }

    setConfigError(null);
    setSavingConfig(true);
    try {
      const saved = await saveDepartmentConfig(updated);
      setDepartmentsList(saved);
      setEditingDeptId(null);
      setNewDeptName('');
      setNewDeptDesc('');
      setNewDeptBudget('50');
      setRulePattern('');
      setEditRules([]);
      loadData(true);
    } catch (err: any) {
      // Previously only logged to the console, so a rejected save looked like a dead button
      console.error('Failed to save department:', err);
      setConfigError(err?.message || 'Could not save the department. Please check the values and try again.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDeleteDept = async (deptId: string) => {
    if (!window.confirm('Delete this department? Its resources will move to Unallocated.')) return;
    try {
      const updated = await deleteDepartment(deptId);
      setDepartmentsList(updated);
      loadData(true);
    } catch (err: any) {
      console.error('Failed to delete department:', err);
      window.alert(err?.message || 'Could not delete the department.');
    }
  };

  if (loading) {
    return (
      <div className="p-16 text-center text-slate-400 space-y-3 animate-pulse">
        <Building2 className="w-10 h-10 mx-auto text-brand-500 animate-bounce" />
        <p className="font-bold text-slate-700 dark:text-slate-300">
          Calculating Unified Resource TCO & Department Bifurcation...
        </p>
        <p className="text-xs text-slate-400">Reconciling every resource against the Amazon bill</p>
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="p-8 text-center rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-3 my-6">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <h3 className="font-bold text-base text-rose-900 dark:text-rose-200">Unable to Calculate Department Bifurcation</h3>
        <p className="text-xs text-rose-700 dark:text-rose-400 max-w-md mx-auto">{error}</p>
        <button
          onClick={() => loadData(true)}
          className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 transition-all shadow-sm"
        >
          Retry Calculation
        </button>
      </div>
    );
  }

  if (!report) return null;

  // Flatten and deduplicate resources for table view
  const allResourcesMap = new Map<string, ResourceCostItemTCO>();
  for (const d of report.departments) {
    for (const r of d.resources) allResourcesMap.set(r.resourceId, r);
  }
  for (const r of report.unallocatedResources) {
    allResourcesMap.set(r.resourceId, r);
  }
  const allResources: ResourceCostItemTCO[] = Array.from(allResourcesMap.values());

  const filteredResources = allResources.filter((r) => {
    const matchesDept = activeDeptFilter === 'all' || r.departmentId === activeDeptFilter;
    const matchesType =
      resourceTypeFilter === 'all'
        ? true
        : resourceTypeFilter === 'Other'
        ? !['EC2', 'S3', 'RDS', 'Bedrock'].includes(r.resourceType)
        : r.resourceType === resourceTypeFilter;
    const matchesSearch =
      searchTerm === '' ||
      r.resourceName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.resourceId.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.departmentName.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesDept && matchesType && matchesSearch;
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Print-Only Corporate Executive Header */}
      <div className="hidden print:block mb-4 pb-3 border-b-2 border-slate-900">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase font-bold tracking-widest text-slate-500">
              AWS Financial Operations & Governance • Enterprise TCO Audit
            </div>
            <h1 className="text-xl font-black text-slate-900 uppercase tracking-tight mt-0.5">
              Department Cost Bifurcation & Unified Resource TCO Report
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Department Attribution vs AWS Cost Explorer Total • Billing Period: {report.billingPeriod}
            </p>
          </div>
          <div className="text-right">
            <div className="text-xs font-semibold text-slate-500 uppercase">Cost Explorer Total</div>
            <div className="text-lg font-black text-slate-900">
              {formatCurrency(report.totalOfficialBill)}
            </div>
            <div className="text-[10px] font-bold text-emerald-700">
              {Math.abs(report.balancingAdjustment || 0) < 0.05 ? 'Attributed costs match the Cost Explorer total' : `Includes ${formatCurrency(Math.abs(report.balancingAdjustment || 0))} balancing adjustment`}
            </div>
          </div>
        </div>
      </div>

      {/* Page Title & Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <span className="px-2.5 py-0.5 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 text-white font-black text-[10px] uppercase tracking-wider">
              v{APP_VERSION}
            </span>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
              {report.billingPeriod}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white mt-1">
            Department Cost Bifurcation & Unified Resource TCO
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Costs per department from AWS Cost Explorer, assigned by cost allocation tags or your rules. Tax and credits are already included in the service amounts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            onClick={() => {
              startEditing(null);
              setShowConfigModal(true);
            }}
            className={`${canEditDepartments ? 'flex' : 'hidden'} items-center space-x-2 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-750 transition-all shadow-sm`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-brand-500" />
            <span>Customize Departments & Rules</span>
          </button>

          <button
            onClick={handleExportCsv}
            disabled={exportingCsv}
            className="flex items-center space-x-2 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold text-xs hover:bg-slate-800 dark:hover:bg-slate-200 transition-all shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
            title="Export Reconciled Department Bifurcation CSV"
          >
            <Download className={`w-3.5 h-3.5 ${exportingCsv ? 'animate-bounce text-orange-400' : ''}`} />
            <span>{exportingCsv ? 'Exporting...' : 'Export CSV'}</span>
          </button>

          <button
            onClick={() => window.print()}
            className="flex items-center space-x-2 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition-all shadow-sm"
            title="Save as PDF or Print"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Report</span>
          </button>

          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white transition-all shadow-sm"
            title="Refresh Reconciled Report"
            aria-label="Refresh department report"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-orange-500' : ''}`} />
          </button>
        </div>
      </div>

      {/* Allocation method & check */}
      <div className="p-5 rounded-3xl bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 dark:from-emerald-950/40 dark:via-teal-950/30 dark:to-blue-950/40 border border-emerald-200/80 dark:border-emerald-800/60 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start space-x-3.5">
            <div className="p-2.5 rounded-2xl bg-emerald-500 text-white shadow-md shadow-emerald-500/20 shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-xs font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Allocation Check vs Cost Explorer Total
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 font-extrabold text-[10px]">
                  Difference to bill: {formatCurrency(Math.abs(report.balancingAdjustment || 0))}
                </span>
              </div>
              <p className="text-xs text-emerald-900/80 dark:text-emerald-200/80 mt-1 max-w-2xl leading-relaxed">
                Every line comes from AWS Cost Explorer and the totals add up to the bill.{' '}
                {report.allocationMethod === 'tags' ? (
                  <>Every EC2 instance, EBS/IP line, S3 bucket and RDS database is listed. Spend carrying your <strong>{report.allocationTagKey}</strong> cost allocation tag uses the exact tagged total; untagged spend is estimated per resource and capped at each service's real total. Usage with no current resource (for example terminated instances) is shown as its own line so you can assign it.</>
                ) : report.allocationMethod === 'inventory-estimate' ? (
                  <>No cost allocation tag is active, so per-resource costs are <strong>estimates</strong> from your inventory, capped at each service's real total; the remainder is listed as "not attributed". Activate a tag such as Department or Project in AWS Billing for exact figures.</>
                ) : (
                  <>Sample data.</>
                )}{' '}
                {report.sharedTracing?.taxTracedByAccount
                  ? <>Shared costs are traced to each resource: tax follows the AWS account the resource belongs to (at that account's own tax rate){(report.sharedTracing.publicIpv4Traced || 0) > 0 ? <>, public IPv4 addresses ({formatCurrency(report.sharedTracing.publicIpv4Traced)}) are charged to the instances holding them</> : null}, and the rest is shared in proportion to each resource's direct spend. Department totals are the sum of their resources.</>
                  : <>Shared services are split in proportion to each resource's direct spend; department totals are the sum of their resources.</>}
              </p>
              {report.sharedTracing?.scanErrors && report.sharedTracing.scanErrors.length > 0 && (
                <p className="text-xs mt-2 max-w-2xl leading-relaxed px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 border border-rose-200 dark:border-rose-900/60">
                  Part of the resource scan failed:{' '}
                  {report.sharedTracing.scanErrors.map(e => `${e.part.toUpperCase()} in account ${e.accountId}: ${e.reason}`).join('; ')}. Press Refresh to try again.
                </p>
              )}
              {report.sharedTracing && report.sharedTracing.accountsWithoutInventory.length > 0 && (
                <p className="text-xs mt-2 max-w-2xl leading-relaxed px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60">
                  Resources of account{report.sharedTracing.accountsWithoutInventory.length > 1 ? 's' : ''}{' '}
                  <strong className="font-mono">{report.sharedTracing.accountsWithoutInventory.join(', ')}</strong> are not listed, so their spend appears as service-level lines.
                  Add a read-only role for {report.sharedTracing.accountsWithoutInventory.length > 1 ? 'them' : 'it'} under <strong>Settings → Linked AWS accounts</strong> to list each machine and bucket.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs bg-white/80 dark:bg-slate-900/80 p-3 rounded-2xl border border-emerald-100 dark:border-emerald-900/60 shrink-0">
            <div>
              <span className="text-slate-400 block text-[10px] font-semibold uppercase">Cost Explorer Total</span>
              <span className="text-base font-black text-slate-900 dark:text-white">
                {formatCurrency(report.totalOfficialBill)}
              </span>
            </div>
            <span className="text-slate-300 dark:text-slate-600 font-black">=</span>
            {tcoViewMode === 'fully_loaded' ? (
              <div>
                <span className="text-slate-400 block text-[10px] font-semibold uppercase">Fully-Loaded Depts (100%)</span>
                <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(report.totalFullyLoadedAllocated || (report.totalDepartmentAllocated + report.totalSharedPlatform))}
                </span>
              </div>
            ) : (
              <>
                <div>
                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Departments</span>
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">
                    {formatCurrency(report.totalDepartmentAllocated)}
                  </span>
                </div>
                <span className="text-slate-300 dark:text-slate-600 font-black">+</span>
                <div>
                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Shared Platform</span>
                  <span className="text-sm font-bold text-amber-600 dark:text-amber-400">
                    {formatCurrency(report.totalSharedPlatform)}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* View Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1 print:hidden">
        <div className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center space-x-2">
          <span>Cost Attribution View:</span>
          <span className="text-[11px] font-normal normal-case text-slate-400 hidden md:inline">
            {tcoViewMode === 'fully_loaded'
              ? 'Showing 100% of bill bifurcated into departments (Direct + Shared Network + Shared Foundation)'
              : 'Showing Direct Resource Spend + Shared Network, with Shared Platform as separate baseline'}
          </span>
        </div>
        <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700 self-start sm:self-auto">
          <button
            onClick={() => setTcoViewMode('standard')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              tcoViewMode === 'standard'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Standard TCO
          </button>
          <button
            onClick={() => setTcoViewMode('fully_loaded')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 ${
              tcoViewMode === 'fully_loaded'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span>⚡ Fully-Loaded TCO (incl. shared platform)</span>
          </button>
        </div>
      </div>

      {/* Department Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 print:grid-cols-3 print:gap-3 gap-3.5 print-break-inside-avoid">
        {report.departments.filter(d => d.departmentId !== 'unallocated').map((dept) => {
          const colors = COLOR_CLASSES[dept.color] || COLOR_CLASSES.blue;
          const isSelected = activeDeptFilter === dept.departmentId;
          const displayCost = tcoViewMode === 'fully_loaded'
            ? (dept.fullyLoadedWithPlatformCost || dept.totalCost)
            : dept.totalCost;
          const displayPct = report.totalOfficialBill > 0
            ? ((displayCost / report.totalOfficialBill) * 100).toFixed(1)
            : '0.0';

          return (
            <div
              key={dept.departmentId}
              onClick={() => setActiveDeptFilter(isSelected ? 'all' : dept.departmentId)}
              className={`p-4 rounded-3xl border transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between ${
                isSelected
                  ? `${colors.bg} ${colors.border} ring-2 ring-orange-500 shadow-md`
                  : 'bg-white dark:bg-slate-800/90 border-slate-200/80 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 shadow-sm'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className={`w-2.5 h-2.5 rounded-full ${colors.badge}`} />
                  <span className="text-[11px] font-bold text-slate-400">
                    {displayPct}% of bill
                  </span>
                </div>

                <div className="mt-2">
                  <h3 className="font-extrabold text-sm text-slate-900 dark:text-white line-clamp-2" title={dept.departmentName}>
                    {dept.departmentName}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                    {dept.description}
                  </p>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-700/60">
                <div className="flex items-baseline justify-between">
                  <div>
                    <div className="text-lg font-black text-slate-900 dark:text-white">
                      {formatCurrency(displayCost)}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {tcoViewMode === 'fully_loaded' ? 'Direct + Net + Platform' : 'Direct + Shared Net'}
                    </div>
                    {dept.allocatedSharedNetworkCost ? (
                      <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold mt-0.5">
                        Direct {formatCurrency(dept.directCost || dept.totalCost)} + Net {formatCurrency(dept.allocatedSharedNetworkCost)}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center space-x-1">
                    {dept.budget ? (
                      <span className="text-[11px] font-semibold text-slate-400">
                        / {formatCurrency(dept.budget, 0)} limit
                      </span>
                    ) : null}
                    {canEditDepartments && <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startEditing(dept.departmentId);
                        setShowConfigModal(true);
                      }}
                      className="p-2 -m-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                      title={`Edit monthly budget limit for ${dept.departmentName}`}
                      aria-label={`Edit ${dept.departmentName}`}
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>}
                  </div>
                </div>

                {dept.budget ? (
                  <div className="mt-1.5 space-y-1">
                    <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          dept.budgetStatus === 'exceeded'
                            ? 'bg-rose-500'
                            : dept.budgetStatus === 'approaching_limit'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(dept.budgetUsedPercent || 0, 100)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400 font-medium">
                        {dept.budgetUsedPercent}% consumed
                      </span>
                      <span className={`font-bold ${
                        dept.budgetStatus === 'exceeded'
                          ? 'text-rose-600 dark:text-rose-400'
                          : dept.budgetStatus === 'approaching_limit'
                          ? 'text-amber-500'
                          : 'text-emerald-500'
                      }`}>
                        {dept.budgetStatus === 'exceeded' ? 'Limit Exceeded' : dept.budgetStatus === 'approaching_limit' ? 'Approaching Limit' : 'On Track'}
                      </span>
                    </div>
                  </div>
                ) : null}

                <div className="text-[10px] text-slate-400 flex items-center justify-between mt-2 pt-1 border-t border-slate-100 dark:border-slate-700/40">
                  <span>{dept.resourceCount} resources</span>
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    C:{formatCurrency(dept.computeCost, 0)} • S:{formatCurrency(dept.storageCost, 0)} • N:{formatCurrency(dept.networkingCost, 0)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}

        {/* Unallocated Queue Card if any exist */}
        {report.unallocatedResources.length > 0 && (
          <div
            onClick={() => setActiveDeptFilter(activeDeptFilter === 'unallocated' ? 'all' : 'unallocated')}
            className={`p-4 rounded-3xl border transition-all cursor-pointer flex flex-col justify-between ${
              activeDeptFilter === 'unallocated'
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 ring-2 ring-rose-500 shadow-md'
                : 'bg-white dark:bg-slate-800/90 border-dashed border-rose-300 dark:border-rose-800/60'
            }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                <span className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">
                  Needs Tagging
                </span>
              </div>
              <div className="mt-2">
                <h3 className="font-extrabold text-sm text-rose-700 dark:text-rose-300">
                  Unallocated
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Resources without tags or rules. Assign with 1 click below.
                </p>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-rose-100 dark:border-rose-900/40">
              <div className="text-lg font-black text-rose-700 dark:text-rose-300">
                {formatCurrency(
                  report.unallocatedResources.reduce((acc, r) => acc + r.totalCost, 0) +
                    (report.unallocatedSharedNetworkCost || 0) +
                    (tcoViewMode === 'fully_loaded' ? report.unallocatedSharedPlatformCost || 0 : 0)
                )}
              </div>
              <div className="text-[10px] text-rose-600 font-semibold mt-0.5">
                {report.unallocatedResources.length} unassigned items{tcoViewMode === 'fully_loaded' ? ' · fully loaded' : ' · direct + shared net'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Shared Network Cost Traceability & Department Attribution Matrix */}
      {report.sharedNetworkTraceability && report.sharedNetworkTraceability.length > 0 && (
        <div className="rounded-3xl bg-white dark:bg-slate-800/90 border border-indigo-200/80 dark:border-indigo-900/50 shadow-sm overflow-hidden print-break-inside-avoid">
          <div className="p-5 border-b border-indigo-100 dark:border-indigo-900/40 bg-gradient-to-r from-indigo-50/50 to-blue-50/30 dark:from-indigo-950/20 dark:to-blue-950/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center space-x-3">
              <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20 shrink-0">
                <Network className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Shared Network Cost Traceability & Department Attribution
                  </h3>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-extrabold text-[10px]">
                    {formatCurrency(report.totalSharedNetworkCost || 80.10)} Traced
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Network services (VPC, data transfer, DNS, load balancing) that are not tagged to one department, split in proportion to each department's direct spend.
                </p>
              </div>
            </div>
            <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 shrink-0">
              Split by direct spend
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[750px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-700">
                <tr>
                  <th className="py-3 px-4 w-[24%]">Network Component</th>
                  <th className="py-3 px-3 w-[15%]">Category & Region</th>
                  <th className="py-3 px-3 w-[25%]">Capacity / Cost Driver</th>
                  <th className="py-3 px-3 text-right w-[12%]">Total Cost</th>
                  <th className="py-3 px-4 w-[24%]">Department Attribution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                {report.sharedNetworkTraceability.map((net) => (
                  <tr key={net.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-750/50 transition-colors">
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white">
                      {net.resourceName}
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
                        💡 {net.recommendation}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/60 font-semibold text-[10px]">
                        {net.networkCategory}
                      </span>
                      <div className="text-[10px] text-slate-400 mt-0.5">{net.regionName}</div>
                    </td>
                    <td className="py-3 px-3 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      {net.costDriver}
                    </td>
                    <td className="py-3 px-3 text-right font-black text-indigo-600 dark:text-indigo-400 text-sm whitespace-nowrap">
                      {formatCurrency(net.totalCost)}
                    </td>
                    <td className="py-3 px-4 text-[10px] space-y-1">
                      {net.departmentAllocations.map((alloc) => (
                        <div key={alloc.departmentId} className="flex items-center justify-between">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            {alloc.departmentName} ({alloc.allocatedPercentage}%):
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white ml-2">
                            {formatCurrency(alloc.allocatedCost)}
                          </span>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto min-w-0">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-750 text-xs font-semibold max-w-full">
            <button
              onClick={() => setActiveDeptFilter('all')}
              className={`px-3 py-1.5 rounded-xl transition-all ${
                activeDeptFilter === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm font-black'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              All Departments ({allResources.length})
            </button>
            {report.departments.filter(d => d.departmentId !== 'unallocated').map((d) => (
              <button
                key={d.departmentId}
                onClick={() => setActiveDeptFilter(d.departmentId)}
                className={`px-3 py-1.5 rounded-xl transition-all hidden sm:inline-block ${
                  activeDeptFilter === d.departmentId
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm font-black'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {d.departmentName.split(' ')[0]} ({d.resourceCount})
              </button>
            ))}
            {report.unallocatedResources && report.unallocatedResources.length > 0 && (
              <button
                onClick={() => setActiveDeptFilter(activeDeptFilter === 'unallocated' ? 'all' : 'unallocated')}
                className={`px-3 py-1.5 rounded-xl transition-all font-bold flex items-center space-x-1.5 ${
                  activeDeptFilter === 'unallocated'
                    ? 'bg-rose-500 text-white shadow-sm font-black ring-2 ring-rose-400'
                    : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                }`}
              >
                <span>⚠️ Unallocated</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 font-bold">
                  {report.unallocatedResources.length}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-750 text-xs font-semibold max-w-full">
            {(['all', 'EC2', 'S3', 'RDS', 'Bedrock', 'Other'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setResourceTypeFilter(t)}
                className={`px-2.5 py-1.5 rounded-xl transition-all ${
                  resourceTypeFilter === t
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm font-black'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t === 'all' ? 'All Types' : t === 'Bedrock' ? 'AI / Bedrock' : t}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full xl:w-72">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Search resource, ID, or department..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-750 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-orange-500 text-slate-800 dark:text-slate-100 placeholder-slate-400"
          />
        </div>
      </div>

      {/* Unified Resource TCO Table */}
      <div className="rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-100 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Itemized Resource Total Cost of Ownership (TCO)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Showing {filteredResources.length} resources. "Shared & tax" is each resource's traced share of shared services and tax; "Fully loaded" is what the resource really costs. Click any row for the breakdown.
            </p>
          </div>
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Filtered: direct <strong className="text-slate-900 dark:text-white">{formatCurrency(filteredResources.reduce((acc, r) => acc + r.totalCost, 0))}</strong>
            {' · '}fully loaded <strong className="text-emerald-700 dark:text-emerald-400">{formatCurrency(filteredResources.reduce((acc, r) => acc + (r.fullyLoadedCost ?? r.totalCost), 0))}</strong>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[1000px]">
            <thead className="bg-slate-50/75 dark:bg-slate-800/60 text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-700">
              <tr>
                <th className="py-3 px-4 w-[24%] print:w-[26%]">Resource & Machine Name</th>
                <th className="py-3 px-4 w-[17%] print:w-[17%]">Assigned Department</th>
                <th className="py-3 px-3 w-[6%] print:w-[6%]">Type</th>
                <th className="py-3 px-3 text-right w-[8%] print:w-[8%]">Compute ({activeConfig.symbol})</th>
                <th className="py-3 px-3 text-right w-[8%] print:w-[8%]">Storage ({activeConfig.symbol})</th>
                <th className="py-3 px-3 text-right w-[8%] print:w-[8%]">Network & IP ({activeConfig.symbol})</th>
                <th className="py-3 px-3 text-right w-[6%] print:w-[6%]">Other ({activeConfig.symbol})</th>
                <th className="py-3 px-3 text-right w-[8%] print:w-[8%]">Direct</th>
                <th className="py-3 px-3 text-right w-[7%] print:w-[7%]">Shared & tax</th>
                <th className="py-3 px-4 text-right w-[9%] print:w-[9%]">Fully loaded</th>
                <th className="py-3 px-3 text-center w-[4%] print:hidden">Breakdown</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
              {filteredResources.map((res) => {
                const isExpanded = expandedRow === res.resourceId;
                const colors = COLOR_CLASSES[res.departmentColor] || COLOR_CLASSES.blue;

                return (
                  <React.Fragment key={res.resourceId}>
                    <tr
                      onClick={(e) => {
                        // The table text promises "click any row for the breakdown"; previously only the
                        // small chevron worked. Clicks on the department picker are ignored here.
                        if ((e.target as HTMLElement).closest('select, button, a, input')) return;
                        setExpandedRow(isExpanded ? null : res.resourceId);
                      }}
                      className={`cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-750/50 transition-colors print-row-avoid ${res.departmentId === 'unallocated' ? 'bg-rose-50/30 dark:bg-rose-950/20' : ''}`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-2.5">
                          <div className="p-2 rounded-xl bg-slate-100 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300 shrink-0">
                            {res.resourceType === 'EC2' && <Server className="w-4 h-4 text-orange-500" />}
                            {res.resourceType === 'S3' && <HardDrive className="w-4 h-4 text-emerald-500" />}
                            {res.resourceType === 'RDS' && <Database className="w-4 h-4 text-blue-500" />}
                            {res.resourceType === 'Bedrock' && <TrendingUp className="w-4 h-4 text-purple-500" />}
                            {res.resourceType === 'Amplify' && <Building2 className="w-4 h-4 text-emerald-500" />}
                            {res.resourceType === 'Lightsail' && <Server className="w-4 h-4 text-cyan-500" />}
                            {!['EC2', 'S3', 'RDS', 'Bedrock', 'Amplify', 'Lightsail'].includes(res.resourceType) && <DollarSign className="w-4 h-4 text-slate-500" />}
                          </div>
                          <div>
                            <div className="font-extrabold text-slate-900 dark:text-white">
                              {res.resourceName}
                            </div>
                            <div className="text-[10px] text-slate-400 flex items-center space-x-1.5 mt-0.5">
                              <span className="font-mono">{res.resourceId}</span>
                              <span>•</span>
                              <span>{res.regionName}</span>
                              {res.state && (
                                <>
                                  <span>•</span>
                                  <span
                                    className={`font-semibold ${
                                      res.state === 'running' || res.state === 'available' || res.state === 'active'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {res.state}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-2">
                          <select
                            value={res.departmentId}
                            disabled={!canEditDepartments}
                            aria-label={`Department for ${res.resourceName}`}
                            title={canEditDepartments ? undefined : 'Only administrators and finance can reassign resources'}
                            onChange={(e) => handleAssignDepartment(res.resourceId, e.target.value, res.resourceName)}
                            className={`text-xs font-bold rounded-xl px-2.5 py-1 border transition-colors cursor-pointer dark:bg-slate-800 print:hidden ${colors.bg} ${colors.text} ${colors.border}`}
                          >
                            {(departmentsList.length > 0
                              ? departmentsList.map(d => ({ id: d.id, name: d.name }))
                              : report.departments.map(d => ({ id: d.departmentId, name: d.departmentName }))
                            )
                              .filter(d => d.id !== 'unallocated')
                              .map((d) => (
                                <option key={d.id} value={d.id} className="bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100">
                                  {d.name}
                                </option>
                              ))}
                            <option value="unallocated" className="bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 font-bold">
                              ⚠️ Unallocated / Review
                            </option>
                          </select>
                          <div className="hidden print:block font-bold text-xs text-slate-900">
                            {res.departmentName}
                          </div>
                          <span
                            className="text-[10px] uppercase font-bold text-slate-400 print:hidden"
                            title={`Assigned by: ${res.departmentSource}`}
                          >
                            [{res.departmentSource}]
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/60 font-mono font-bold text-[10px] text-slate-600 dark:text-slate-300">
                          {res.resourceType}
                        </span>
                      </td>

                      <td className="py-3.5 px-3 text-right font-medium text-slate-700 dark:text-slate-200">
                        {formatCurrency(res.computeCost)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-medium text-slate-700 dark:text-slate-200">
                        {formatCurrency(res.storageCost)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-medium text-slate-700 dark:text-slate-200">
                        {formatCurrency(res.networkingCost)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-medium text-slate-700 dark:text-slate-200">
                        {formatCurrency(res.otherCost)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {formatCurrency(res.totalCost)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-medium text-amber-700 dark:text-amber-400" title={(res.sharedBreakdown || []).map(b => `${b.pool}: ${b.amount.toFixed(2)}`).join('\n')}>
                        {formatCurrency((res.fullyLoadedCost ?? res.totalCost) - res.totalCost)}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="text-sm font-black text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(res.fullyLoadedCost ?? res.totalCost)}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          ~{formatCurrency(res.monthlyRunRate)}/mo direct
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-center print:hidden">
                        <button
                          onClick={(e) => { e.stopPropagation(); setExpandedRow(isExpanded ? null : res.resourceId); }}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Hide cost breakdown for ${res.resourceName}` : `Show cost breakdown for ${res.resourceName}`}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                          title="Show calculation formula and explanation"
                        >
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-50/90 dark:bg-slate-800/80 print:hidden">
                        <td colSpan={11} className="p-4 pl-12 text-xs">
                          <div className="p-4 rounded-2xl bg-white dark:bg-slate-750 border border-slate-200 dark:border-slate-700 space-y-2.5">
                            <div className="flex items-center space-x-2 text-slate-900 dark:text-white font-bold">
                              <Info className="w-4 h-4 text-orange-500" />
                              <span>Plain English Non-Technical Summary:</span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                              {res.nonTechnicalSummary}
                            </p>

                            <div className="pt-2 border-t border-slate-100 dark:border-slate-700">
                              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                                Transparent Calculation Formula:
                              </span>
                              <div className="font-mono text-xs font-bold text-brand-600 dark:text-brand-400 mt-0.5">
                                {res.costFormula}
                              </div>
                            </div>

                            {((res.sharedBreakdown?.length || 0) > 0 || (res.components?.length || 0) > 1) && (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-700">
                                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                  Full cost of this resource{res.accountId ? ` (AWS account ${res.accountId})` : ''}:
                                </span>
                                <table className="w-full text-[11px]">
                                  <tbody>
                                    {(res.components && res.components.length > 0
                                      ? res.components
                                      : [{ label: 'Direct cost', amount: res.totalCost, basis: res.serviceName || '', exact: false, service: res.serviceName || '' }]
                                    ).map((c, i) => (
                                      <tr key={`c${i}`}>
                                        <td className="py-0.5 pr-3 text-slate-700 dark:text-slate-200 font-semibold">
                                          {i === 0 ? '' : '+ '}{c.label}
                                          <span className={`ml-1.5 px-1 rounded text-[10px] font-bold uppercase ${c.exact ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300'}`}>
                                            {c.exact ? 'exact' : 'estimate'}
                                          </span>
                                        </td>
                                        <td className="py-0.5 pr-3 text-right font-mono font-bold text-slate-900 dark:text-white">{formatCurrency(c.amount)}</td>
                                        <td className="py-0.5 text-slate-400">{c.basis}</td>
                                      </tr>
                                    ))}
                                    <tr className="border-b border-slate-100 dark:border-slate-700">
                                      <td className="py-1 pr-3 font-bold text-slate-900 dark:text-white">= Direct cost</td>
                                      <td className="py-1 pr-3 text-right font-mono font-black text-slate-900 dark:text-white">{formatCurrency(res.totalCost)}</td>
                                      <td className="py-1 text-slate-400">
                                        Compute {formatCurrency(res.computeCost)} · Storage {formatCurrency(res.storageCost)} · Network {formatCurrency(res.networkingCost)} · Other {formatCurrency(res.otherCost)}
                                      </td>
                                    </tr>
                                    {res.sharedBreakdown!.map((b, i) => (
                                      <tr key={i}>
                                        <td className="py-0.5 pr-3 text-slate-600 dark:text-slate-300">+ {b.pool}</td>
                                        <td className="py-0.5 pr-3 text-right font-mono text-amber-700 dark:text-amber-400">{formatCurrency(b.amount)}</td>
                                        <td className="py-0.5 text-slate-400">{b.basis}</td>
                                      </tr>
                                    ))}
                                    <tr className="border-t border-slate-100 dark:border-slate-700">
                                      <td className="py-1 pr-3 font-bold text-slate-900 dark:text-white">= Fully loaded</td>
                                      <td className="py-1 pr-3 text-right font-mono font-black text-emerald-700 dark:text-emerald-400">{formatCurrency(res.fullyLoadedCost ?? res.totalCost)}</td>
                                      <td />
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {res.tags && Object.keys(res.tags).length > 0 && (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex flex-wrap gap-1.5 items-center">
                                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
                                  Tags:
                                </span>
                                {Object.entries(res.tags).map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-[10px] text-slate-700 dark:text-slate-200 font-mono"
                                  >
                                    {k}={v}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}

              {filteredResources.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-slate-400">
                    No resources match the selected department or search filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shared Cloud Platform & Foundation Baseline Section */}
      <div className="rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden print-break-inside-avoid">
        <button
          onClick={() => setShowSharedDetails(!showSharedDetails)}
          className="w-full p-5 flex items-center justify-between text-left hover:bg-slate-50/50 dark:hover:bg-slate-750/30 transition-colors"
        >
          <div className="flex items-center space-x-3">
            <div className="p-2.5 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Shared Cloud Platform & Foundation Baseline
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold text-[10px]">
                  {formatCurrency(report.totalSharedPlatform)} Total
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Foundation FinOps governance, Cost Explorer APIs, SES alerts, and account-level snapshot baselines matching your Amazon bill.
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2 text-slate-400 print:hidden">
            <span className="text-xs font-semibold hidden sm:inline-block">
              {showSharedDetails ? 'Hide Itemized Breakdown' : 'Show Itemized Breakdown'}
            </span>
            {showSharedDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        <div className={`${showSharedDetails ? 'block' : 'hidden print:block'} p-5 pt-0 border-t border-slate-100 dark:border-slate-700/80 space-y-3`}>
          <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 print:gap-2.5 gap-3 mt-4">
            {report.sharedPlatformServices.map((svc, idx) => (
              <div
                key={idx}
                className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-750/60 border border-slate-200/60 dark:border-slate-700 space-y-2 print-break-inside-avoid"
              >
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-xs text-slate-900 dark:text-white">
                    {svc.serviceName}
                  </span>
                  <span className="text-xs font-black text-amber-600 dark:text-amber-400">
                    {formatCurrency(svc.cost)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  {svc.explanation}
                </p>
                <div className="text-[10px] text-slate-400 italic">
                  Why it's billed: {svc.nonTechnicalGuide}
                </div>

                {/* Department Bifurcation Attribution Pills */}
                {svc.departmentAllocations && svc.departmentAllocations.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Bifurcated Department Share:</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-extrabold">Sum of each resource's traced share</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {svc.departmentAllocations.filter((a) => a.allocatedCost > 0).map((alloc) => {
                        const colors = COLOR_CLASSES[alloc.departmentColor] || COLOR_CLASSES.blue;
                        return (
                          <span
                            key={alloc.departmentId}
                            title={alloc.allocationBasis}
                            className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-lg text-[10px] font-bold ${colors.bg} ${colors.text} border ${colors.border}`}
                          >
                            <span>{alloc.departmentName.split(' ')[0]}:</span>
                            <span>{formatCurrency(alloc.allocatedCost)} ({alloc.allocatedPercentage}%)</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Foundation Platform Allocation Matrix Table */}
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Shared Foundation Department Allocation Matrix
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Executive cross-tabulation showing how each shared foundation service is attributed to departments with zero unallocated variance.
                </p>
              </div>
              <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800/60">
                Attributed to departments (incl. balancing adj.)
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
              <table className="w-full text-left text-xs min-w-[700px]">
                <thead className="bg-slate-100/70 dark:bg-slate-750/50 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2.5 px-3">Foundation Service</th>
                    <th className="py-2.5 px-3 text-right">Total Cost</th>
                    {report.departments.map((d) => (
                      <th key={d.departmentId} className="py-2.5 px-3 text-right">
                        {d.departmentName.split(' ')[0]}
                      </th>
                    ))}
                    {(report.unallocatedSharedPlatformCost || 0) !== 0 && <th className="py-2.5 px-3 text-right text-rose-500">Unallocated</th>}
                    <th className="py-2.5 px-3">FinOps Allocation Key</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 bg-white dark:bg-slate-800/60">
                  {report.sharedPlatformServices.map((svc, sIdx) => (
                    <tr key={sIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-750/40 transition-colors">
                      <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white">
                        {svc.serviceName}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-amber-600 dark:text-amber-400 font-mono">
                        {formatCurrency(svc.cost)}
                      </td>
                      {report.departments.map((d) => {
                        const alloc = svc.departmentAllocations?.find((a) => a.departmentId === d.departmentId);
                        return (
                          <td key={d.departmentId} className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                            {alloc && alloc.allocatedCost > 0 ? (
                              <div>
                                <span className="font-bold">{formatCurrency(alloc.allocatedCost)}</span>
                                <span className="text-[10px] text-slate-400 block">{alloc.allocatedPercentage}%</span>
                              </div>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">-</span>
                            )}
                          </td>
                        );
                      })}
                      {(report.unallocatedSharedPlatformCost || 0) !== 0 && (
                        <td className="py-2.5 px-3 text-right font-mono text-rose-600 dark:text-rose-400">
                          {formatCurrency(svc.departmentAllocations?.find((a) => a.departmentId === 'unallocated')?.allocatedCost || 0)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400">
                        {svc.departmentAllocations?.[0]?.allocationBasis || 'Proportional to direct spend'}
                      </td>
                    </tr>
                  ))}
                  {/* Totals Row */}
                  <tr className="border-t-2 border-slate-300 dark:border-slate-600 font-black bg-slate-50 dark:bg-slate-750/70">
                    <td className="py-2.5 px-3 uppercase text-slate-900 dark:text-white">
                      Total Shared Foundation
                    </td>
                    <td className="py-2.5 px-3 text-right text-amber-600 dark:text-amber-400 font-mono">
                      {formatCurrency(report.totalSharedPlatform)}
                    </td>
                    {report.departments.map((d) => (
                      <td key={d.departmentId} className="py-2.5 px-3 text-right text-slate-900 dark:text-white font-mono">
                        {formatCurrency(d.allocatedSharedPlatformCost || 0)}
                      </td>
                    ))}
                    {(report.unallocatedSharedPlatformCost || 0) !== 0 && (
                      <td className="py-2.5 px-3 text-right text-rose-600 dark:text-rose-400 font-mono">
                        {formatCurrency(report.unallocatedSharedPlatformCost || 0)}
                      </td>
                    )}
                    <td className="py-2.5 px-3 text-[11px] text-emerald-600 dark:text-emerald-400">
                      Remaining variance {formatCurrency(report.reconciliationVariance || 0)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Modal: Custom Department & Allocation Rules */}
      {showConfigModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Customize departments and allocation rules"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowConfigModal(false);
              setEditingDeptId(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div className="bg-white dark:bg-slate-800 rounded-t-3xl sm:rounded-3xl max-w-2xl w-full p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl border border-slate-200 dark:border-slate-700 max-h-[92dvh] sm:max-h-[90dvh] overflow-y-auto overscroll-contain space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white">
                  Customize Departments & Allocation Rules
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Define custom department names tailored to your organization and set automatic matching rules.
                </p>
              </div>
              <button
                onClick={() => {
                  setShowConfigModal(false);
                  setEditingDeptId(null);
                }}
                aria-label="Close configuration modal"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                ✕
              </button>
            </div>

            {/* Existing Departments List */}
            <div className="space-y-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Active Organization Departments ({departmentsList.length})
              </span>
              <div className="space-y-2">
                {departmentsList.map((dept) => {
                  const colors = COLOR_CLASSES[dept.color] || COLOR_CLASSES.blue;
                  return (
                    <div
                      key={dept.id}
                      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-750/70 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between"
                    >
                      <div className="flex items-center space-x-3">
                        <span className={`w-3 h-3 rounded-full ${colors.badge}`} />
                        <div>
                          <div className="flex items-center space-x-2">
                            <span className="font-extrabold text-xs text-slate-900 dark:text-white">
                              {dept.name}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                              Budget: ${dept.budget !== undefined ? dept.budget : 50}/mo
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {dept.description} • {dept.allocationRules?.length || 0} matching rules
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-1.5">
                        <button
                          onClick={() => startEditing(dept.id)}
                          className="p-2 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          title="Edit department, budget and rules"
                          aria-label={`Edit ${dept.name}`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteDept(dept.id)}
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Delete department"
                          aria-label={`Delete ${dept.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Create or Edit Form */}
            <form ref={deptFormRef} onSubmit={handleCreateOrUpdateDept} className="scroll-mt-4 p-4 rounded-2xl bg-slate-100/70 dark:bg-slate-750 border border-slate-200 dark:border-slate-700 space-y-3">
              <span className="text-xs font-black text-slate-900 dark:text-white block">
                {editingDeptId ? 'Edit Department & Budget' : 'Add New Custom Department & Budget'}
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase">Department Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Mobile Apps & Frontend"
                    value={newDeptName}
                    onChange={(e) => setNewDeptName(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase">Monthly Budget Limit ($)</label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-xs font-bold text-slate-400">
                      $
                    </span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      required
                      placeholder="50"
                      value={newDeptBudget}
                      onChange={(e) => setNewDeptBudget(e.target.value)}
                      className="w-full pl-6 pr-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase">Color Badge</label>
                  <select
                    value={newDeptColor}
                    onChange={(e) => setNewDeptColor(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                  >
                    <option value="blue">Blue</option>
                    <option value="purple">Purple</option>
                    <option value="emerald">Emerald</option>
                    <option value="amber">Amber</option>
                    <option value="rose">Rose</option>
                    <option value="cyan">Cyan</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase">Description (Plain English)</label>
                <input
                  type="text"
                  placeholder="e.g. Workloads dedicated to customer mobile applications"
                  value={newDeptDesc}
                  onChange={(e) => setNewDeptDesc(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="block text-[10px] font-bold text-slate-500 uppercase">
                    Automatic matching rules ({editRules.length})
                  </span>
                  <span className="text-[10px] text-slate-400">A resource goes to the first department whose rule matches</span>
                </div>
                {editRules.length > 0 ? (
                  <ul className="space-y-1.5" aria-label="Allocation rules">
                    {editRules.map((r) => (
                      <li
                        key={r.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                      >
                        <span className="min-w-0 text-xs text-slate-700 dark:text-slate-200">
                          <span className="font-bold text-slate-500 dark:text-slate-400 mr-1.5">{RULE_LABELS[r.matchType] || r.matchType}</span>
                          <code className="font-mono break-all">{r.pattern}</code>
                          {r.matchType === 'resource_id' && r.description ? (
                            <span className="text-slate-400"> ({r.description})</span>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditRules(list => list.filter(x => x.id !== r.id))}
                          aria-label={`Remove rule ${RULE_LABELS[r.matchType] || r.matchType} ${r.pattern}`}
                          title="Remove rule"
                          className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    No rules yet. Resources reach this department through rules or by being assigned in the table.
                  </p>
                )}
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={ruleType}
                    aria-label="Rule type"
                    onChange={(e: any) => setRuleType(e.target.value)}
                    className="px-2.5 py-2 sm:py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                  >
                    <option value="name_contains">Name contains</option>
                    <option value="name_prefix">Name starts with</option>
                    <option value="tag">AWS Tag (Key=Value)</option>
                    <option value="resource_id">Resource ID</option>
                  </select>
                  <input
                    type="text"
                    aria-label="Rule pattern"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="e.g. mobile or Project=ios-app"
                    value={rulePattern}
                    onChange={(e) => setRulePattern(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && rulePattern.trim()) {
                        e.preventDefault();
                        const r = makeRule(editingDeptId || 'new', ruleType, rulePattern);
                        if (!hasRule(editRules, r)) setEditRules(list => [...list, r]);
                        setRulePattern('');
                      }
                    }}
                    className="flex-1 px-3 py-2 sm:py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={!rulePattern.trim()}
                    onClick={() => {
                      const r = makeRule(editingDeptId || 'new', ruleType, rulePattern);
                      if (!hasRule(editRules, r)) setEditRules(list => [...list, r]);
                      setRulePattern('');
                    }}
                    className="px-3 py-2 sm:py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold disabled:opacity-40"
                  >
                    Add rule
                  </button>
                </div>
              </div>

              {configError && (
                <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-800 dark:text-rose-200 break-words">
                  {configError}
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                {editingDeptId && (
                  <button
                    type="button"
                    onClick={() => startEditing(null)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="px-4 py-2 rounded-xl bg-orange-500 text-white font-bold text-xs hover:bg-orange-600 disabled:opacity-60 transition-colors shadow-sm"
                >
                  {savingConfig ? 'Saving…' : editingDeptId ? 'Save Changes' : 'Create Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
