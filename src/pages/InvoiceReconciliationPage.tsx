import React, { useState, useEffect } from 'react';
import { Download, Printer, AlertTriangle, RefreshCw, FileText, CheckCircle2, Info, Clock, ShieldAlert } from 'lucide-react';
import { fetchInvoiceReconciliation, downloadExecutiveSummaryPdfBlob } from '../api/client.js';
import { InvoiceReconciliation, InvoiceMatchStatus } from '../../shared/types.js';
import { useCurrency } from '../context/CurrencyContext.js';
import { useLatestRequest } from '../utils/useLatestRequest.js';
import { escapeCsvCell } from '../../shared/csv.js';

interface InvoiceReconciliationPageProps {
  selectedMonth?: string;
}

/** Formats an amount in the invoice's own currency (never converted). */
function money(amount: number | null | undefined, currency = 'USD'): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

const STATUS_STYLE: Record<InvoiceMatchStatus, { box: string; icon: React.ReactNode; title: string }> = {
  matched: {
    box: 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100',
    icon: <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />,
    title: 'Matches the official AWS invoice'
  },
  variance: {
    box: 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100',
    icon: <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />,
    title: 'Differs from the official AWS invoice'
  },
  'not-issued': {
    box: 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-100',
    icon: <Clock className="w-5 h-5 text-sky-600 shrink-0" />,
    title: 'Invoice not issued yet'
  },
  'not-found': {
    box: 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100',
    icon: <Info className="w-5 h-5 text-slate-500 shrink-0" />,
    title: 'No invoice found for this period'
  },
  unavailable: {
    box: 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100',
    icon: <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />,
    title: 'Official invoice could not be read'
  },
  demo: {
    box: 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100',
    icon: <Info className="w-5 h-5 text-slate-500 shrink-0" />,
    title: 'Demo data'
  }
};

export const InvoiceReconciliationPage: React.FC<InvoiceReconciliationPageProps> = ({ selectedMonth }) => {
  const [invoice, setInvoice] = useState<InvoiceReconciliation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const { formatCurrency, activeConfig, convertAmount } = useCurrency();

  const latest = useLatestRequest();
  const loadData = () => {
    setLoading(true);
    setError(null);
    latest(fetchInvoiceReconciliation(selectedMonth))
      .then(data => setInvoice(data))
      .catch(err => setError(err.message || 'Failed to load the bill breakdown'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, [selectedMonth]);

  const csvCell = escapeCsvCell;

  const handleDownloadCsv = () => {
    if (!invoice) return;
    const ce = invoice.costExplorer;
    const off = invoice.officialInvoice;
    let csv = `AWS BILL RECONCILIATION - ${invoice.billingPeriod}\n`;
    csv += `Period,${invoice.startDate} to ${invoice.endDate} (end exclusive)\n`;
    csv += `Official invoice status,${csvCell(off?.status || 'unknown')}\n`;
    csv += `Status detail,${csvCell(off?.message || '')}\n\n`;
    if (invoice.comparison && invoice.comparison.length) {
      csv += `Component,Cost Explorer,Official invoice,Variance (invoice - Cost Explorer),Currency\n`;
      for (const r of invoice.comparison) {
        csv += `${csvCell(r.component)},${r.costExplorer.toFixed(2)},${r.invoice === null ? '' : r.invoice.toFixed(2)},${r.variance === null ? '' : r.variance.toFixed(2)},${r.currency}\n`;
      }
      csv += '\n';
    }
    if (off?.invoices?.length) {
      csv += `Invoice ID,Type,Billing entity,Issued,Currency,Before tax,Tax,Total,Payment currency,Payment total,Counted in total\n`;
      for (const d of off.invoices) {
        csv += `${csvCell(d.invoiceId)},${d.invoiceType},${d.billingEntity},${d.issuedDate || ''},${d.currency},${d.totalBeforeTax.toFixed(2)},${d.tax.toFixed(2)},${d.total.toFixed(2)},${d.paymentCurrency || ''},${d.paymentTotal?.toFixed(2) ?? ''},${d.counted === false ? 'No (tax invoice copy)' : 'Yes'}\n`;
      }
      csv += '\n';
    }
    if (ce) {
      csv += `Cost Explorer component (USD),Amount\n`;
      csv += `Charges,${ce.charges.toFixed(2)}\nCredits,${ce.credits.toFixed(2)}\nRefunds,${ce.refunds.toFixed(2)}\nDiscounts,${ce.discounts.toFixed(2)}\nTax,${ce.tax.toFixed(2)}\nNet total,${ce.netTotal.toFixed(2)}\n\n`;
    }
    csv += `Service,Amount (USD),Amount (${activeConfig.code}),% of net total\n`;
    for (const item of invoice.lineItems) {
      csv += `${csvCell(item.serviceName)},${item.amount.toFixed(2)},${convertAmount(item.amount).toFixed(2)},${item.percentage}%\n`;
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aws-bill-reconciliation-${invoice.startDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadPdf = async () => {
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
      window.alert(`Download failed: ${err?.message || 'unknown error'}`);
    } finally {
      setGeneratingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="p-16 text-center space-y-3">
        <RefreshCw className="w-6 h-6 animate-spin text-brand-500 mx-auto" />
        <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">Loading the bill and the official invoice...</p>
      </div>
    );
  }

  if (error && !invoice) {
    return (
      <div className="p-8 text-center rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-3 my-6">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <h3 className="font-bold text-base text-rose-900 dark:text-rose-200">Could not load the bill</h3>
        <p className="text-xs text-rose-700 dark:text-rose-400 max-w-md mx-auto">{error}</p>
        <button onClick={loadData} className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-700">
          Try again
        </button>
      </div>
    );
  }

  if (!invoice) return null;

  const ce = invoice.costExplorer;
  const off = invoice.officialInvoice;
  const status = off ? STATUS_STYLE[off.status] : null;
  const card = 'rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm';

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">Bill &amp; Invoice Reconciliation</div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white">{invoice.billingPeriod}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            AWS Cost Explorer compared with the invoice AWS actually issued. Cost Explorer amounts are in USD; invoice amounts are shown in the invoice's own currency.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
          <button
            onClick={handleDownloadPdf}
            disabled={generatingPdf}
            className="flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs disabled:opacity-60"
          >
            {generatingPdf ? <RefreshCw className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            <span>{generatingPdf ? 'Generating…' : 'Executive Summary (PDF)'}</span>
          </button>
          <button
            onClick={handleDownloadCsv}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <button
            onClick={() => window.print()}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold text-xs"
          >
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {off && status && (
        <div className={`p-4 rounded-2xl border flex items-start gap-3 ${status.box}`} data-testid="invoice-status">
          {status.icon}
          <div className="text-sm space-y-1 min-w-0">
            <div className="font-bold">{status.title}</div>
            <div className="text-xs leading-relaxed opacity-90">{off.message}</div>
          </div>
        </div>
      )}

      {invoice.comparison && invoice.comparison.length > 0 && (
        <div className={`${card} overflow-hidden`}>
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Cost Explorer vs official invoice</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Variance = invoice − Cost Explorer. Within {money(off?.tolerance, off?.currency)} counts as a match.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="bg-slate-50/70 dark:bg-slate-700/40 text-xs font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-3 px-4 text-left">Component</th>
                  <th className="py-3 px-4 text-right">Cost Explorer</th>
                  <th className="py-3 px-4 text-right">Official invoice</th>
                  <th className="py-3 px-4 text-right">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                {invoice.comparison.map(r => {
                  const cur = r.currency.includes('/') ? off?.currency || 'USD' : r.currency;
                  const bad = r.variance !== null && Math.abs(r.variance) > (off?.tolerance ?? 0.05);
                  return (
                    <tr key={r.component} className={r.component === 'Total' ? 'font-black bg-slate-50/60 dark:bg-slate-800' : ''}>
                      <td className="py-3 px-4 text-slate-900 dark:text-white">{r.component}</td>
                      <td className="py-3 px-4 text-right font-mono">{money(r.costExplorer, r.currency.includes('/') ? 'USD' : cur)}</td>
                      <td className="py-3 px-4 text-right font-mono">{money(r.invoice, cur)}</td>
                      <td className={`py-3 px-4 text-right font-mono font-bold ${bad ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {r.variance === null ? '—' : money(r.variance, cur)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {off && off.invoices.length > 0 && (
        <div className={`${card} overflow-hidden`}>
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Invoices issued by AWS for this period</h2>
            {off.paymentCurrency && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                You pay in {off.paymentCurrency}: {money(off.paymentTotal, off.paymentCurrency)} in total.
              </p>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead className="bg-slate-50/70 dark:bg-slate-700/40 text-xs font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-3 px-4 text-left">Invoice</th>
                  <th className="py-3 px-4 text-left">Type</th>
                  <th className="py-3 px-4 text-left">Issued</th>
                  <th className="py-3 px-4 text-right">Before tax</th>
                  <th className="py-3 px-4 text-right">Tax</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">You pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                {off.invoices.map(d => (
                  <tr key={d.invoiceId} className={d.counted === false ? 'opacity-60' : undefined}>
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-bold text-slate-900 dark:text-white">{d.invoiceId}</div>
                      <div className="text-[11px] text-slate-500">{d.invoicingEntity || d.billingEntity}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {d.counted === false ? 'Tax invoice (not counted)' : d.invoiceType === 'CREDIT_MEMO' ? 'Credit memo' : d.billingEntity === 'AWS_MARKETPLACE' ? 'Marketplace invoice' : 'Invoice'}
                      {d.note && <div className="text-[11px] text-slate-500 max-w-[220px]">{d.note}</div>}
                    </td>
                    <td className="py-3 px-4 text-xs">{d.issuedDate || '—'}</td>
                    <td className="py-3 px-4 text-right font-mono">{money(d.totalBeforeTax, d.currency)}</td>
                    <td className="py-3 px-4 text-right font-mono">{money(d.tax, d.currency)}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">{money(d.total, d.currency)}</td>
                    <td className="py-3 px-4 text-right font-mono">{d.paymentCurrency && (d.paymentTotal || 0) !== 0 ? money(d.paymentTotal, d.paymentCurrency) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ce && (
        <div className={`${card} p-6 space-y-4`}>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Cost Explorer breakdown</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {invoice.startDate} to {invoice.endDate} (end date exclusive){invoice.isCurrentMonthEstimate ? ' · month to date, still changing' : ''}
              </p>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white">{formatCurrency(ce.netTotal)}</div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            {[
              ['Charges', ce.charges],
              ['Credits', ce.credits],
              ['Refunds', ce.refunds],
              ['Discounts', ce.discounts],
              ['Tax', ce.tax],
              ['Net total', ce.netTotal]
            ].map(([label, value]) => (
              <div key={label as string} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-700/30 border border-slate-200/60 dark:border-slate-700">
                <div className="text-slate-500 dark:text-slate-400 font-medium">{label}</div>
                <div className="text-base font-black text-slate-900 dark:text-white">{formatCurrency(value as number)}</div>
              </div>
            ))}
          </div>
          {ce.recordTypes.length > 0 && (
            <details className="text-xs text-slate-600 dark:text-slate-300">
              <summary className="cursor-pointer font-semibold">AWS record types ({ce.recordTypes.length})</summary>
              <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
                {ce.recordTypes.map(r => (
                  <li key={r.recordType} className="flex justify-between gap-4 px-2 py-1 rounded bg-slate-50 dark:bg-slate-800">
                    <span>{r.recordType} <span className="text-slate-400">({r.group})</span></span>
                    <span className="font-mono">{formatCurrency(r.amount)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <div className={`${card} overflow-hidden`}>
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Charges by service (after credits)</h2>
          <span className="text-xs text-slate-400 font-mono">{invoice.lineItems.length} services</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[520px]">
            <thead className="bg-slate-50/70 dark:bg-slate-700/40 text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3 px-4">Service</th>
                <th className="py-3 px-4 text-right">Amount ({activeConfig.code})</th>
                <th className="py-3 px-4 text-right">% of net total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
              {invoice.lineItems.map(item => (
                <tr key={item.serviceName} className={item.isTax ? 'bg-amber-50/40 dark:bg-amber-950/10' : item.isCredit ? 'bg-emerald-50/40 dark:bg-emerald-950/10' : ''}>
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                    {item.serviceName}
                    {item.isTax && <span className="ml-2 text-[10px] font-bold text-amber-700 dark:text-amber-300">TAX</span>}
                    {item.isCredit && <span className="ml-2 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">NET CREDIT</span>}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold">{formatCurrency(item.amount)}</td>
                  <td className="py-3 px-4 text-right">{item.percentage}%</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 dark:bg-slate-800 border-t-2 border-slate-200 dark:border-slate-700 font-black">
              <tr>
                <td className="py-3 px-4">Net total (Cost Explorer)</td>
                <td className="py-3 px-4 text-right font-mono">{formatCurrency(invoice.totalInvoiceAmount)}</td>
                <td className="py-3 px-4 text-right">100%</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {activeConfig.code !== 'USD' && (
          <p className="px-6 py-3 text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-700">
            Converted from USD at 1 USD = {activeConfig.rateToUsd} {activeConfig.code} for display. Your invoice uses AWS's own exchange rate; see the invoice table above.
          </p>
        )}
      </div>
    </div>
  );
};
