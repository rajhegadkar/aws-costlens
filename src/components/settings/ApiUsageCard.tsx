import React, { useEffect, useState } from 'react';
import { Receipt } from 'lucide-react';
import { fetchCostExplorerApiUsage } from '../../api/client.js';

/** v3.2.1: shows what CostLens itself costs in Cost Explorer API requests ($0.01 each). */
export const ApiUsageCard: React.FC = () => {
  const [rows, setRows] = useState<{ month: string; requests: number; estimatedCostUsd: number }[] | null>(null);
  useEffect(() => {
    fetchCostExplorerApiUsage().then(setRows).catch(() => setRows([]));
  }, []);
  if (!rows) return null;
  return (
    <div className="p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
      <div className="flex items-center space-x-3">
        <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
          <Receipt className="w-6 h-6" />
        </div>
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">What CostLens costs you</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            AWS charges $0.01 per Cost Explorer API request (shown on your bill as "AWS Cost Explorer"). Results are cached for 6 hours (current month) and up to 7 days (closed months); Refresh fetches fresh data.
          </p>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No requests counted yet (counting started in v3.2.1).</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="text-left py-1">Month</th>
              <th className="text-right py-1">Requests by CostLens</th>
              <th className="text-right py-1">Approx. cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 6).map(r => (
              <tr key={r.month} className="border-t border-slate-100 dark:border-slate-700">
                <td className="py-1.5 font-mono">{r.month}</td>
                <td className="py-1.5 text-right font-mono">{r.requests}</td>
                <td className="py-1.5 text-right font-mono">${r.estimatedCostUsd.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
