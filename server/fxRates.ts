/**
 * v3.1: currency conversion rates are configuration, not code.
 * Set FX_RATES="INR=84.10,EUR=0.93,GBP=0.79" and FX_RATES_AS_OF="2026-11-01" in .env.
 * Rates are units of the target currency per 1 USD.
 */
export const DEFAULT_FX_RATES: Record<string, number> = { USD: 1, INR: 86.5, EUR: 0.92, GBP: 0.79 };
export const DEFAULT_FX_AS_OF = '2026-06-01';

export function getFxRates(): { rates: Record<string, number>; asOf: string; source: 'env' | 'built-in default' } {
  const raw = process.env.FX_RATES;
  const rates: Record<string, number> = { ...DEFAULT_FX_RATES };
  let fromEnv = false;
  if (raw) {
    for (const part of raw.split(',')) {
      const [code, value] = part.split('=').map(s => s?.trim());
      const n = Number(value);
      if (code && /^[A-Z]{3}$/.test(code) && code in DEFAULT_FX_RATES && Number.isFinite(n) && n > 0) {
        rates[code] = n;
        fromEnv = true;
      }
    }
  }
  rates.USD = 1;
  const asOf = (process.env.FX_RATES_AS_OF || '').trim();
  return {
    rates,
    asOf: /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : fromEnv ? 'unspecified' : DEFAULT_FX_AS_OF,
    source: fromEnv ? 'env' : 'built-in default'
  };
}
