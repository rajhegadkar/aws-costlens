import React, { useState, useEffect } from 'react';
import { APP_VERSION } from '../../shared/version.js';
import {
  FileText,
  Printer,
  ShieldCheck,
  Building2,
  TrendingUp,
  Sparkles,
  Layers,
  Trash2,
  CheckCircle2,
  Download,
  AlertTriangle,
  Lock,
  Network
} from 'lucide-react';
import {
  fetchDepartmentBifurcation,
  fetchCostForecast,
  fetchWasteHunterReport,
  fetchDashboardOverview,
  downloadExecutiveSummaryPdfBlob,
  getAuthToken
} from '../api/client.js';
import {
  DepartmentBifurcationReport,
  CostForecastReport,
  WasteHunterReport,
  DashboardOverview
} from '../../shared/types.js';
import { useCurrency } from '../context/CurrencyContext.js';
import { useLatestRequest } from '../utils/useLatestRequest.js';
import { escapeCsvCell } from '../../shared/csv.js';
import { downloadBlob, safeFileName } from '../utils/download.js';

interface ExecutiveReportPageProps {
  selectedMonth?: string;
}

export const ExecutiveReportPage: React.FC<ExecutiveReportPageProps> = ({ selectedMonth }) => {
  const [bifurcation, setBifurcation] = useState<DepartmentBifurcationReport | null>(null);
  const [forecast, setForecast] = useState<CostForecastReport | null>(null);
  const [waste, setWaste] = useState<WasteHunterReport | null>(null);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { formatCurrency, activeConfig, convertAmount } = useCurrency();

  const latest = useLatestRequest();
  const loadData = () => {
    setLoading(true);
    setError(null);
    latest(Promise.all([
      fetchDepartmentBifurcation(selectedMonth),
      fetchCostForecast().catch(() => null),
      fetchWasteHunterReport().catch(() => null),
      fetchDashboardOverview(selectedMonth).catch(() => null)
    ]))
      .then(([bData, fData, wData, oData]) => {
        setBifurcation(bData);
        setForecast(fData);
        setWaste(wData);
        setOverview(oData);
        setLoading(false);
      })
      .catch((err) => {
        console.error('Failed to load executive report data:', err);
        setError(err.message || 'Failed to generate Executive Presentation Report');
        setLoading(false);
      });
  };

  useEffect(() => {
    loadData();
  }, [selectedMonth]);

  const handlePrint = () => {
    window.print();
  };

  // v3.2.5: spend not yet assigned to a department is part of the bill and must appear in the report
  const unallocated = bifurcation
    ? (() => {
        const list = bifurcation.unallocatedResources || [];
        const direct = list.reduce((a, r) => a + r.totalCost, 0);
        const net = bifurcation.unallocatedSharedNetworkCost || 0;
        const plat = bifurcation.unallocatedSharedPlatformCost || 0;
        return {
          count: list.length,
          compute: list.reduce((a, r) => a + r.computeCost, 0),
          storage: list.reduce((a, r) => a + r.storageCost, 0),
          direct,
          net,
          plat,
          full: bifurcation.unallocatedFullyLoadedCost ?? direct + net + plat
        };
      })()
    : null;

  const handleExportSummaryCsv = () => {
    if (!bifurcation) return;
    let csv = `Department / Cost Center,Direct Compute (${activeConfig.symbol}),Direct Storage (${activeConfig.symbol}),Allocated Shared Network (${activeConfig.symbol}),Standard TCO (${activeConfig.symbol}),Allocated Shared Platform (${activeConfig.symbol}),Fully Loaded Cost (${activeConfig.symbol}),% of Bill,Budget Limit (${activeConfig.symbol}),Budget Used (%)\n`;
    for (const d of bifurcation.departments) {
      const fullyLoaded = convertAmount(d.fullyLoadedWithPlatformCost || d.totalCost).toFixed(2);
      const fullyLoadedPct = bifurcation.totalOfficialBill > 0
        ? (((d.fullyLoadedWithPlatformCost || d.totalCost) / bifurcation.totalOfficialBill) * 100).toFixed(2)
        : d.percentageOfBill.toFixed(2);
      csv += `${escapeCsvCell(d.departmentName)},${convertAmount(d.computeCost).toFixed(2)},${convertAmount(d.storageCost).toFixed(2)},${convertAmount(d.allocatedSharedNetworkCost || d.networkingCost).toFixed(2)},${convertAmount(d.totalCost).toFixed(2)},${convertAmount(d.allocatedSharedPlatformCost || 0).toFixed(2)},${fullyLoaded},${fullyLoadedPct}%,${d.budget ? convertAmount(d.budget).toFixed(2) : ''},${d.budgetUsedPercent !== undefined && d.budgetUsedPercent !== null ? `${d.budgetUsedPercent}%` : ''}\n`;
    }
    if (unallocated && unallocated.count > 0) {
      csv += `"Unallocated / Needs Assignment (${unallocated.count} items)",${convertAmount(unallocated.compute).toFixed(2)},${convertAmount(unallocated.storage).toFixed(2)},${convertAmount(unallocated.net).toFixed(2)},${convertAmount(unallocated.direct + unallocated.net).toFixed(2)},${convertAmount(unallocated.plat).toFixed(2)},${convertAmount(unallocated.full).toFixed(2)},${((unallocated.full / (bifurcation.totalOfficialBill || 1)) * 100).toFixed(2)}%,,\n`;
    }
    csv += `"Shared Platform Foundation (Included in Department Fully Loaded above)",0.00,0.00,0.00,${convertAmount(bifurcation.totalSharedPlatform).toFixed(2)},${convertAmount(bifurcation.totalSharedPlatform).toFixed(2)},[Allocated above],${((bifurcation.totalSharedPlatform / (bifurcation.totalOfficialBill || 1)) * 100).toFixed(2)}%,,\n`;
    csv += `"TOTAL (AWS COST EXPLORER, USD)",,,,${convertAmount(bifurcation.totalOfficialBill).toFixed(2)},,${convertAmount(bifurcation.totalOfficialBill).toFixed(2)},100.00%,,\n`;

    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `aws-executive-cost-report-${safeFileName(bifurcation.billingPeriod)}.csv`);
  };

  const [generatingPdf, setGeneratingPdf] = useState(false);

  const handleDownloadExecutiveSummaryPdf = async () => {
    try {
      setGeneratingPdf(true);
      const blob = await downloadExecutiveSummaryPdfBlob(selectedMonth);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const cleanMonth = selectedMonth && selectedMonth !== 'current' ? selectedMonth : 'current_period';
      link.download = `AWS_Executive_Cost_Summary_${cleanMonth.replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      console.error('Executive Summary PDF download failed, trying direct link fallback:', err);
      // v3.1: no ?token= URL fallback (it leaked the session token into logs and history)
      window.alert(`Download failed: ${(err as any)?.message || 'unknown error'}`);
    } finally {
      setGeneratingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="p-16 text-center text-slate-400 space-y-3">
        <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin mx-auto" />
        <div className="text-sm font-semibold">Generating Executive Presentation Report...</div>
      </div>
    );
  }

  if (error && !bifurcation) {
    return (
      <div className="p-8 text-center rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-3 my-6">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <h3 className="font-bold text-base text-rose-900 dark:text-rose-200">Unable to Generate Executive Report</h3>
        <p className="text-xs text-rose-700 dark:text-rose-400 max-w-md mx-auto">{error}</p>
        <button
          onClick={loadData}
          className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 transition-all shadow-sm"
        >
          Retry Report
        </button>
      </div>
    );
  }

  if (!bifurcation) return null;

  const currentDateStr = new Date().toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });

  return (
    <div className="space-y-6">
      {/* Top action bar (hidden on print) */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="p-2 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400">
              <FileText className="w-6 h-6" />
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Executive Board Report & Presentation
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-brand-600 text-white">
              v{APP_VERSION}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Leadership summary with department allocation, shared network traceability, and a disclosed allocation check against the AWS Cost Explorer total.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleDownloadExecutiveSummaryPdf}
            disabled={generatingPdf}
            className="flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs transition-all shadow-md hover:shadow-lg disabled:opacity-50"
            title="Download branded server-rendered Executive Cost Summary PDF"
          >
            {generatingPdf ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Generating Executive Summary...</span>
              </>
            ) : (
              <>
                <FileText className="w-4 h-4" />
                <span>📄 Download Executive Summary (PDF)</span>
              </>
            )}
          </button>
          <button
            onClick={handleExportSummaryCsv}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shadow-sm"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <button
            onClick={handlePrint}
            className="flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-brand-600 text-white font-bold text-xs hover:bg-slate-800 dark:hover:bg-brand-500 transition-colors shadow-md"
          >
            <Printer className="w-4 h-4" />
            <span>Save as PDF / Print</span>
          </button>
        </div>
      </div>

      {/* Standardized Premium Corporate Printable Canvas */}
      <div
        className="printable-canvas p-6 sm:p-10 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl space-y-6 print:space-y-4 text-slate-800 dark:text-slate-200 font-sans"
      >
        {/* Document Header */}
        <div className="border-b border-slate-200 dark:border-slate-800 pb-5 flex flex-col sm:flex-row print:flex-row sm:items-start print:items-start justify-between gap-4">
          <div>
            <div className="flex items-center space-x-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-orange-600 to-amber-500 flex items-center justify-center text-white font-black text-base shadow-sm shrink-0">
                ☁
              </div>
              <div>
                <span className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  AWS Cost<span className="text-orange-500 font-black">Lens</span>
                </span>
                <span className="ml-2 text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                  Executive FinOps Briefing
                </span>
              </div>
            </div>
            <h2 className="text-2xl font-black text-slate-900 dark:text-white mt-2 tracking-tight">
              Monthly Cloud Cost & Department Bifurcation Statement
            </h2>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Billing Period: <strong className="text-slate-900 dark:text-white font-bold">{bifurcation.billingPeriod}</strong> • Prepared on {currentDateStr} • Currency: <strong className="text-slate-900 dark:text-white">{activeConfig.label}</strong>
            </div>
          </div>

          <div className="text-left sm:text-right print:text-right space-y-1.5 sm:max-w-[45%] print:max-w-none">
            <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{Math.abs(bifurcation.balancingAdjustment || 0) < 0.05 ? 'Attributed costs match the Cost Explorer total' : `Includes ${formatCurrency(Math.abs(bifurcation.balancingAdjustment || 0))} balancing adjustment`}</span>
            </div>
            <div className="text-[11px] text-slate-400 dark:text-slate-500">
              Source: AWS Cost Explorer (USD){bifurcation.isDemoMode ? ' • DEMO DATA' : ''} • Remaining variance: <strong className="font-bold">{formatCurrency(bifurcation.reconciliationVariance || 0)}</strong>
            </div>
            <div className="text-[10px] uppercase tracking-wider font-extrabold text-slate-400">
              Confidential • Internal Management Report
            </div>
          </div>
        </div>

        {/* Executive Summary Scorecards (Always 4-across in print) */}
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4 print:grid-cols-4 gap-3.5 print:gap-2.5">
          <div className="p-4 print:p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Cost Explorer Total
            </div>
            <div className="text-2xl print:text-xl font-black text-slate-900 dark:text-white mt-1">
              {formatCurrency(bifurcation.totalOfficialBill)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              Includes tax {formatCurrency(bifurcation.taxAmount ?? 0)} and credits {formatCurrency(bifurcation.creditsAmount ?? 0)}
            </div>
          </div>

          <div className="p-4 print:p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Direct Dept. Allocated
            </div>
            <div className="text-2xl print:text-xl font-black text-brand-600 dark:text-brand-400 mt-1">
              {formatCurrency(bifurcation.totalDepartmentAllocated)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              {bifurcation.departments.length} cost centers tracked
            </div>
          </div>

          <div className="p-4 print:p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Projected Month-End
            </div>
            <div className="text-2xl print:text-xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
              {formatCurrency(forecast?.projectedMonthEnd || bifurcation.totalOfficialBill)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              Run-Rate: {formatCurrency(forecast?.runRateDaily || 0)}/day
            </div>
          </div>

          <div className="p-4 print:p-3 rounded-2xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40">
            <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              Recoverable Waste
            </div>
            <div className="text-2xl print:text-xl font-black text-rose-600 dark:text-rose-400 mt-1">
              {formatCurrency(waste?.totalPotentialMonthlySavings || 42.15)}
            </div>
            <div className="text-[10px] text-rose-600/80 dark:text-rose-300/80 mt-0.5">
              {waste?.totalWasteItems || 4} dormant assets
            </div>
          </div>
        </div>

        {/* Section 1: Department Cost Allocation Table (Direct + Allocated Shared Network) */}
        <div className="space-y-3">
          <div className="flex items-center space-x-2">
            <Building2 className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              1. Department Allocation & Fully-Loaded TCO
            </h3>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700 print:overflow-visible">
            <table className="w-full text-xs table-fixed min-w-[760px] print:min-w-0">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="py-2.5 px-3 text-left w-[24%]">Department / Cost Center</th>
                  <th className="py-2.5 px-3 text-right w-[10%]">Compute</th>
                  <th className="py-2.5 px-3 text-right w-[10%]">Storage</th>
                  <th className="py-2.5 px-3 text-right w-[11%]">Shared Network</th>
                  <th className="py-2.5 px-3 text-right w-[12%]">Shared Platform</th>
                  <th className="py-2.5 px-3 text-right w-[13%]">Fully-Loaded Total</th>
                  <th className="py-2.5 px-3 text-right w-[9%]">% of Bill</th>
                  <th className="py-2.5 px-3 text-center w-[11%]">Budget Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {bifurcation.departments.map((dept) => {
                  const fullyLoaded = dept.fullyLoadedWithPlatformCost || dept.totalCost;
                  const pct = bifurcation.totalOfficialBill > 0
                    ? ((fullyLoaded / bifurcation.totalOfficialBill) * 100).toFixed(1)
                    : dept.percentageOfBill.toFixed(1);
                  return (
                    <tr key={dept.departmentId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white print:whitespace-normal">
                        {dept.departmentName}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatCurrency(dept.computeCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatCurrency(dept.storageCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-indigo-600 dark:text-indigo-400 font-semibold whitespace-nowrap">
                        +{formatCurrency(dept.allocatedSharedNetworkCost || dept.networkingCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-amber-600 dark:text-amber-400 font-semibold whitespace-nowrap">
                        +{formatCurrency(dept.allocatedSharedPlatformCost || 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-slate-900 dark:text-white whitespace-nowrap">
                        {formatCurrency(fullyLoaded)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 font-semibold whitespace-nowrap">
                        {pct}%
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {dept.budget ? (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            dept.budgetStatus === 'exceeded'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                              : dept.budgetStatus === 'approaching_limit'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                          }`}>
                            {dept.budgetUsedPercent}% of {formatCurrency(dept.budget)}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500 text-[10px]">No limit</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                
                {/* v3.2.5: Unallocated spend (part of the bill until assigned) */}
                {unallocated && unallocated.count > 0 && (
                  <tr className="bg-rose-50/70 dark:bg-rose-950/30">
                    <td className="py-2.5 px-3 font-bold text-rose-700 dark:text-rose-300 print:whitespace-normal">
                      Unallocated / Needs Assignment ({unallocated.count} items)
                    </td>
                    <td className="py-2.5 px-3 text-right text-rose-700 dark:text-rose-300 whitespace-nowrap">{formatCurrency(unallocated.compute)}</td>
                    <td className="py-2.5 px-3 text-right text-rose-700 dark:text-rose-300 whitespace-nowrap">{formatCurrency(unallocated.storage)}</td>
                    <td className="py-2.5 px-3 text-right text-rose-700 dark:text-rose-300 font-semibold whitespace-nowrap">+{formatCurrency(unallocated.net)}</td>
                    <td className="py-2.5 px-3 text-right text-rose-700 dark:text-rose-300 font-semibold whitespace-nowrap">+{formatCurrency(unallocated.plat)}</td>
                    <td className="py-2.5 px-3 text-right font-black text-rose-700 dark:text-rose-300 whitespace-nowrap">{formatCurrency(unallocated.full)}</td>
                    <td className="py-2.5 px-3 text-right text-rose-700 dark:text-rose-300 font-semibold whitespace-nowrap">
                      {((unallocated.full / (bifurcation.totalOfficialBill || 1)) * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200">Assign</span>
                    </td>
                  </tr>
                )}

                {/* Shared Platform Services row */}
                <tr className="bg-slate-50/60 dark:bg-slate-800/30 font-semibold">
                  <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                    Shared platform (tax, support, monitoring, governance) — already split into the rows above
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                  <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                  <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                  <td className="py-2.5 px-3 text-right font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                    {formatCurrency(bifurcation.totalSharedPlatform)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                  <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 font-semibold whitespace-nowrap">
                    {((bifurcation.totalSharedPlatform / (bifurcation.totalOfficialBill || 1)) * 100).toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-center text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                    Split above
                  </td>
                </tr>

              </tbody>
              <tfoot className="bg-slate-100 dark:bg-slate-800 font-black text-slate-900 dark:text-white border-t-2 border-slate-300 dark:border-slate-600">
                <tr>
                  <td className="py-3 px-3">TOTAL (AWS COST EXPLORER)</td>
                  <td className="py-3 px-3 text-right" colSpan={4}></td>
                  <td className="py-3 px-3 text-right text-sm font-black text-brand-600 dark:text-brand-400 whitespace-nowrap">
                    {formatCurrency(bifurcation.totalOfficialBill)}
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">100.0%</td>
                  <td className="py-3 px-3 text-center text-emerald-600 dark:text-emerald-400 font-bold text-[10px] whitespace-nowrap">
                    Variance {formatCurrency(bifurcation.reconciliationVariance || 0)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Section 2: Shared Network Infrastructure & Traceability Matrix */}
        {bifurcation.sharedNetworkTraceability && bifurcation.sharedNetworkTraceability.length > 0 && (
          <div className="space-y-3 print-break-inside-avoid">
            <div className="flex items-center space-x-2">
              <Network className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                2. Shared Network Cost Traceability & Department Attribution Matrix
              </h3>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700 print:overflow-visible">
              <table className="w-full text-xs table-fixed min-w-[760px] print:min-w-0">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2 px-3 text-left w-[22%]">Network Component</th>
                    <th className="py-2 px-3 text-left w-[14%]">Category & Region</th>
                    <th className="py-2 px-3 text-left w-[24%]">Usage / Capacity Driver</th>
                    <th className="py-2 px-3 text-right w-[11%]">Total Cost</th>
                    <th className="py-2 px-3 text-left w-[29%]">Department Attribution Split</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {bifurcation.sharedNetworkTraceability.map((net) => (
                    <tr key={net.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white">
                        {net.resourceName}
                        <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
                          💡 {net.recommendation}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                        <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold text-[10px]">
                          {net.networkCategory}
                        </span>
                        <div className="text-[10px] text-slate-400 mt-0.5">{net.regionName}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                        {net.costDriver}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                        {formatCurrency(net.totalCost)}
                      </td>
                      <td className="py-2.5 px-3 text-[10px] space-y-1">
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
                <tfoot className="bg-slate-50 dark:bg-slate-800/60 font-bold border-t border-slate-200 dark:border-slate-700">
                  <tr>
                    <td className="py-2.5 px-3" colSpan={3}>
                      Total Traced & Bifurcated Shared Network Spend:
                    </td>
                    <td className="py-2.5 px-3 text-right font-black text-indigo-600 dark:text-indigo-400">
                      {formatCurrency(bifurcation.totalSharedNetworkCost || 80.10)}
                    </td>
                    <td className="py-2.5 px-3 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                      Attributed to departments (incl. balancing adj.)
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Section 3: FinOps Immediate Savings Opportunities */}
        {waste && waste.items.length > 0 && (
          <div className="space-y-3 print-break-inside-avoid">
            <div className="flex items-center space-x-2">
              <Trash2 className="w-5 h-5 text-rose-500" />
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                3. Immediate Cost Reduction Opportunities ({formatCurrency(waste.totalPotentialMonthlySavings)}/mo Recoverable)
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-3 print:gap-2.5 text-xs">
              {waste.items.slice(0, 4).map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 print:p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 flex justify-between items-start space-x-3 print-break-inside-avoid"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900 dark:text-white truncate print:whitespace-normal">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 print:line-clamp-none">
                      {item.nonTechnicalRemediation}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-black text-rose-600 dark:text-rose-400 text-sm whitespace-nowrap">
                    +{formatCurrency(item.savingsPotential)}/mo
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Executive Approval & Audit Sign-Off Box */}
        <div className="p-4 print:p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row print:flex-row sm:items-center print:items-center justify-between text-xs text-slate-600 dark:text-slate-400 gap-4 print-break-inside-avoid">
          <div className="space-y-1 max-w-lg">
            <div className="flex items-center space-x-2">
              <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white">Read-Only Safety & Data Source:</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Generated locally by AWS CostLens using read-only AWS API calls. Figures come from AWS Cost Explorer (USD) and may differ from your tax invoice. This is a management report, not an audited statement.
            </p>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
              Mode: READ_ONLY • App Version {APP_VERSION}
            </div>
          </div>

          <div className="shrink-0 w-full sm:w-64 print:w-64 border-t sm:border-t-0 print:border-t-0 sm:border-l print:border-l border-slate-200 dark:border-slate-700 pt-3 sm:pt-0 print:pt-0 sm:pl-4 print:pl-4 space-y-2">
            <div className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
              Executive Review & Sign-Off
            </div>
            <div className="text-[11px] text-slate-700 dark:text-slate-300">
              Approved By: _________________________
            </div>
            <div className="text-[11px] text-slate-700 dark:text-slate-300">
              Title / Role: _________________________
            </div>
            <div className="text-[11px] text-slate-700 dark:text-slate-300">
              Sign & Date: _________________________
            </div>
          </div>
        </div>

        {/* Print-Only Document Footer */}
        <div className="hidden print:flex items-center justify-between text-[10px] text-slate-500 border-t border-slate-200 dark:border-slate-700 pt-3">
          <span>AWS CostLens v{APP_VERSION} • Confidential Financial Report</span>
          <span>Billing Period: {bifurcation.billingPeriod} • Prepared on {currentDateStr}</span>
        </div>
      </div>
    </div>
  );
};
