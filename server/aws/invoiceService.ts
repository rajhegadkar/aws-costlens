import { GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import { ListInvoiceSummariesCommand, type InvoiceSummary } from '@aws-sdk/client-invoicing';
import { getCostExplorerClient, getInvoicingClient } from './awsClients.js';
import { executeSafeReadOnlyOperation } from '../security/awsGuard.js';
import { globalCache } from '../cache/fileCache.js';
import type {
  CostExplorerRecordTypeSummary,
  OfficialInvoiceDocument,
  OfficialInvoiceSummary,
  InvoiceComparisonRow
} from '../../shared/types.js';

/**
 * v3.2: reconciliation against the OFFICIAL AWS invoice.
 *
 * Two independent sources are compared:
 *  1. AWS Cost Explorer, grouped by RECORD_TYPE (Usage, Tax, Credit, Refund, discounts, fees ...).
 *  2. The AWS Invoicing API (ListInvoiceSummaries): the invoices AWS actually issued for the
 *     billing period, including tax, discounts and the payment currency (e.g. INR for AISPL).
 *
 * Nothing is forced to match. Any difference is reported as a variance with the component it
 * belongs to (charges, tax, total).
 */

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '0'));
  return Number.isFinite(n) ? n : 0;
};

export type RecordTypeGroup = 'charges' | 'credits' | 'refunds' | 'discounts' | 'tax';

/** Maps a Cost Explorer RECORD_TYPE to the invoice component it belongs to. */
export function classifyRecordType(recordType: string): RecordTypeGroup {
  const rt = (recordType || '').trim();
  if (rt === 'Tax') return 'tax';
  if (rt === 'Credit') return 'credits';
  if (rt === 'Refund') return 'refunds';
  if (/discount/i.test(rt) && !/^DiscountedUsage$/i.test(rt)) return 'discounts';
  // Usage, DiscountedUsage, Fee, RIFee, SavingsPlan*, Support, etc.
  return 'charges';
}

export function summarizeRecordTypes(rows: { recordType: string; amount: number }[]): CostExplorerRecordTypeSummary {
  const totals: Record<RecordTypeGroup, number> = { charges: 0, credits: 0, refunds: 0, discounts: 0, tax: 0 };
  const byType = new Map<string, number>();
  for (const r of rows) {
    const g = classifyRecordType(r.recordType);
    totals[g] += r.amount;
    byType.set(r.recordType, (byType.get(r.recordType) || 0) + r.amount);
  }
  const netTotal = totals.charges + totals.credits + totals.refunds + totals.discounts + totals.tax;
  return {
    currency: 'USD',
    charges: round2(totals.charges),
    credits: round2(totals.credits),
    refunds: round2(totals.refunds),
    discounts: round2(totals.discounts),
    tax: round2(totals.tax),
    netTotal: round2(netTotal),
    recordTypes: Array.from(byType.entries())
      .filter(([, amt]) => Math.abs(amt) >= 0.005)
      .map(([recordType, amount]) => ({ recordType, amount: round2(amount), group: classifyRecordType(recordType) }))
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
  };
}

/** Cost Explorer totals for [start, end) grouped by RECORD_TYPE (one paid API call, cached). */
export async function fetchRecordTypeSummary(
  start: string,
  end: string,
  cacheKeyPrefix: string,
  ttlMs: number
): Promise<CostExplorerRecordTypeSummary> {
  const cacheKey = `recordtypes_${cacheKeyPrefix}_${start}_${end}`;
  const cached = globalCache.get<CostExplorerRecordTypeSummary>(cacheKey, ttlMs);
  if (cached) return cached;

  const ce = getCostExplorerClient();
  const rows: { recordType: string; amount: number }[] = [];
  let token: string | undefined;
  do {
    const res: any = await executeSafeReadOnlyOperation('GetCostAndUsage', () =>
      ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: start, End: end },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'RECORD_TYPE' }],
          ...(token ? { NextPageToken: token } : {})
        })
      )
    );
    for (const period of res.ResultsByTime || []) {
      for (const g of period.Groups || []) {
        rows.push({ recordType: g.Keys?.[0] || 'Unknown', amount: num(g.Metrics?.UnblendedCost?.Amount) });
      }
    }
    token = res.NextPageToken;
  } while (token);

  const summary = summarizeRecordTypes(rows);
  globalCache.set(cacheKey, summary);
  return summary;
}

function amountsOf(inv: InvoiceSummary, which: 'BaseCurrencyAmount' | 'PaymentCurrencyAmount' | 'TaxCurrencyAmount') {
  const a = inv[which];
  if (!a) return null;
  return {
    currency: a.CurrencyCode || '',
    total: num(a.TotalAmount),
    totalBeforeTax: num(a.TotalAmountBeforeTax ?? (num(a.TotalAmount) - num(a.AmountBreakdown?.Taxes?.TotalAmount))),
    tax: num(a.AmountBreakdown?.Taxes?.TotalAmount),
    discounts: num(a.AmountBreakdown?.Discounts?.TotalAmount),
    rate: a.CurrencyExchangeDetails?.Rate ? num(a.CurrencyExchangeDetails.Rate) : undefined
  };
}

/** Converts one Invoicing API summary into our document shape. Credit memos are made negative. */
export function toInvoiceDocument(inv: InvoiceSummary): OfficialInvoiceDocument | null {
  const type = String(inv.InvoiceType || 'INVOICE');
  if (type === 'PAYMENT_RECEIPT') return null;
  const base = amountsOf(inv, 'BaseCurrencyAmount');
  if (!base) return null;
  const pay = amountsOf(inv, 'PaymentCurrencyAmount') || amountsOf(inv, 'TaxCurrencyAmount');
  const sign = type === 'CREDIT_MEMO' && base.total > 0 ? -1 : 1;
  return {
    invoiceId: inv.InvoiceId || 'unknown',
    invoiceType: type,
    billingEntity: String(inv.Entity?.BillingEntity || 'AWS'),
    invoicingEntity: inv.Entity?.InvoicingEntity,
    issuedDate: inv.IssuedDate ? new Date(inv.IssuedDate).toISOString().slice(0, 10) : undefined,
    dueDate: inv.DueDate ? new Date(inv.DueDate).toISOString().slice(0, 10) : undefined,
    currency: base.currency || 'USD',
    totalBeforeTax: round2(sign * base.totalBeforeTax),
    tax: round2(sign * base.tax),
    total: round2(sign * base.total),
    discounts: round2(sign * base.discounts),
    ...(pay && pay.currency && pay.currency !== base.currency
      ? { paymentCurrency: pay.currency, paymentTotal: round2(sign * pay.total), exchangeRate: pay.rate ?? base.rate }
      : {})
  };
}

/** Lists the invoices AWS issued to `accountId` for a billing month. */
export async function fetchOfficialInvoices(accountId: string, year: number, month: number): Promise<InvoiceSummary[]> {
  const client = getInvoicingClient();
  const out: InvoiceSummary[] = [];
  let token: string | undefined;
  do {
    const res: any = await executeSafeReadOnlyOperation('ListInvoiceSummaries', () =>
      client.send(
        new ListInvoiceSummariesCommand({
          Selector: { ResourceType: 'ACCOUNT_ID', Value: accountId },
          Filter: { BillingPeriod: { Month: month, Year: year } },
          MaxResults: 100,
          ...(token ? { NextToken: token } : {})
        })
      )
    );
    out.push(...(res.InvoiceSummaries || []));
    token = res.NextToken;
  } while (token);
  return out;
}

/** Tolerance for "matched": 5 cents or 0.01% of the total, whichever is larger. */
export function matchTolerance(total: number): number {
  return round2(Math.max(0.05, Math.abs(total) * 0.0001));
}

/**
 * AWS can return two documents for the same charges: the payable (commercial) invoice, which has a
 * due date, and tax invoices (e.g. AISPL GST invoices "AIN…", Marketplace "IININ…") that repeat
 * the same charges per account. Counting both doubles the bill. Per invoicing entity, when the
 * documents without a due date add up to the payable invoices, they are marked as not counted.
 */
export function markDuplicateTaxDocuments(docs: OfficialInvoiceDocument[]): OfficialInvoiceDocument[] {
  const out = docs.map(d => ({ ...d, counted: true as boolean, note: undefined as string | undefined }));
  const groups = new Map<string, typeof out>();
  for (const d of out) {
    const k = `${d.billingEntity}|${d.invoicingEntity || ''}|${d.currency}`;
    groups.set(k, [...(groups.get(k) || []), d]);
  }
  for (const list of groups.values()) {
    const payable = list.filter(d => d.dueDate);
    const others = list.filter(d => !d.dueDate);
    if (payable.length === 0 || others.length === 0) continue;
    const pay = round2(payable.reduce((a, d) => a + d.total, 0));
    const oth = round2(others.reduce((a, d) => a + d.total, 0));
    // per-line rounding on the tax documents can differ by a few cents
    if (Math.abs(pay - oth) <= Math.max(0.05 * others.length, Math.abs(pay) * 0.0005)) {
      const ids = payable.map(d => d.invoiceId).join(', ');
      for (const d of others) {
        d.counted = false;
        d.note = `Tax invoice copy of ${ids} (same charges, not counted twice)`;
      }
    }
  }
  return out.map(d => (d.note ? d : (({ note: _n, ...rest }) => rest)(d)));
}

/**
 * Builds the official-invoice summary and the component comparison.
 * Pure function (no I/O) so it is fully unit-testable.
 */
export function compareWithInvoices(
  ce: CostExplorerRecordTypeSummary,
  docs: OfficialInvoiceDocument[]
): { official: OfficialInvoiceSummary; comparison: InvoiceComparisonRow[] } {
  if (docs.length === 0) {
    return {
      official: { status: 'not-found', message: 'No invoice was returned for this billing period.', invoices: [] },
      comparison: []
    };
  }

  const allDocs = markDuplicateTaxDocuments(docs);
  docs = allDocs.filter(d => d.counted !== false);
  const currencies = Array.from(new Set(docs.map(d => d.currency)));
  const currency = currencies[0];
  const sum = (f: (d: OfficialInvoiceDocument) => number) => round2(docs.reduce((acc, d) => acc + f(d), 0));
  const total = sum(d => d.total);
  const tax = sum(d => d.tax);
  const totalBeforeTax = sum(d => d.totalBeforeTax);
  const discounts = sum(d => d.discounts);
  // only when every counted document is paid in the same currency (e.g. all INR); a mix of an INR
  // invoice and a USD Marketplace invoice has no single "you pay" figure
  const payCurrencies = Array.from(new Set(docs.map(d => d.paymentCurrency || d.currency)));
  const paymentCurrency = payCurrencies.length === 1 && payCurrencies[0] !== currencies[0] ? payCurrencies[0] : undefined;
  const paymentTotal = paymentCurrency ? sum(d => d.paymentTotal || 0) : undefined;

  // Cost Explorer reports USD. Compare directly when the invoice base currency is USD; otherwise
  // convert with the invoice's own exchange rate when every document carries one.
  let factor: number | null = 1;
  let note: string | undefined;
  if (currencies.length > 1) {
    factor = null;
    note = `Invoices use several currencies (${currencies.join(', ')}); totals cannot be compared automatically.`;
  } else if (currency !== 'USD') {
    const rates = Array.from(new Set(docs.map(d => d.exchangeRate).filter((r): r is number => typeof r === 'number' && r > 0)));
    if (rates.length === 1) {
      factor = rates[0];
      note = `Cost Explorer USD converted at the invoice rate 1 USD = ${rates[0]} ${currency}.`;
    } else {
      factor = null;
      note = `The invoice is in ${currency} and no single USD exchange rate was provided; compare the USD totals manually.`;
    }
  }

  const ceBeforeTax = round2(ce.charges + ce.credits + ce.refunds + ce.discounts);
  const conv = (v: number) => (factor === null ? NaN : round2(v * factor));
  const row = (component: string, ceVal: number, invVal: number, rowNote?: string): InvoiceComparisonRow => {
    const ceConv = conv(ceVal);
    return {
      component,
      costExplorer: Number.isNaN(ceConv) ? ceVal : ceConv,
      invoice: invVal,
      variance: Number.isNaN(ceConv) ? null : round2(invVal - ceConv),
      currency: Number.isNaN(ceConv) ? 'USD / ' + currency : currency,
      ...(rowNote ? { note: rowNote } : {})
    };
  };

  const comparison: InvoiceComparisonRow[] = [
    row('Charges after credits & discounts (before tax)', ceBeforeTax, totalBeforeTax),
    row('Tax', ce.tax, tax),
    row('Total', ce.netTotal, total)
  ];

  const totalRow = comparison[2];
  const tol = matchTolerance(total);
  const variance = totalRow.variance;
  const matched = variance !== null && Math.abs(variance) <= tol;

  let message: string;
  if (variance === null) {
    message = note || 'Totals are in different currencies.';
  } else if (matched) {
    message = `Cost Explorer matches the official AWS invoice total within ${tol.toFixed(2)} ${currency}.`;
  } else {
    const parts: string[] = [];
    const [pre, taxRow] = comparison;
    if (pre.variance !== null && Math.abs(pre.variance) > tol) parts.push(`charges differ by ${pre.variance.toFixed(2)} ${currency}`);
    if (taxRow.variance !== null && Math.abs(taxRow.variance) > tol) parts.push(`tax differs by ${taxRow.variance.toFixed(2)} ${currency}`);
    message =
      `The official invoice total differs from Cost Explorer by ${variance.toFixed(2)} ${currency}` +
      (parts.length ? ` (${parts.join('; ')})` : '') +
      '. Common causes: charges finalised after the month closed, Marketplace or upfront purchases invoiced separately, or rounding per line item on the invoice.';
  }

  return {
    official: {
      status: variance === null ? 'variance' : matched ? 'matched' : 'variance',
      message: note && variance !== null ? `${message} ${note}` : message,
      currency,
      totalBeforeTax,
      tax,
      discounts,
      total,
      ...(paymentCurrency ? { paymentCurrency, paymentTotal } : {}),
      invoices: allDocs,
      tolerance: tol,
      ...(variance !== null ? { variance } : {})
    },
    comparison
  };
}

/** Human-readable reason when the Invoicing API cannot be used. */
export function describeInvoicingError(err: any): string {
  const name = String(err?.name || '');
  if (/AccessDenied|UnauthorizedOperation|NotAuthorized/i.test(name)) {
    return 'Your AWS credentials are not allowed to read invoices. Add the read-only permission "invoicing:ListInvoiceSummaries" to the IAM policy (see Settings).';
  }
  if (/ValidationException/i.test(name)) {
    return 'AWS rejected the invoice query for this account. Invoices are issued to the payer (management) account; connect with credentials from that account.';
  }
  if (/Throttl/i.test(name)) {
    return 'AWS is rate-limiting invoice requests. Try again in a minute.';
  }
  return `The AWS Invoicing API could not be reached (${/^[A-Za-z]+$/.test(name) ? name : 'error'}).`;
}
