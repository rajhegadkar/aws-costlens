import React, { useState, useEffect } from 'react';
import { Info, AlertTriangle, RefreshCw } from 'lucide-react';
import { fetchTags } from '../api/client.js';
import { TagSpendingItem } from '../../shared/types.js';
import { useCurrency } from '../context/CurrencyContext.js';
import { useLatestRequest } from '../utils/useLatestRequest.js';

interface TagsPageProps {
  selectedMonth?: string;
}

export const TagsPage: React.FC<TagsPageProps> = ({ selectedMonth }) => {
  const { formatCurrency } = useCurrency();
  const [tagData, setTagData] = useState<{
    tags: TagSpendingItem[];
    tagsAvailable: boolean;
    explanation: string;
    keySummaries?: { tagKey: string; tagged: number; untagged: number; values: number }[];
  } | null>(null);
  const [keyFilter, setKeyFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const latest = useLatestRequest();
  const loadData = () => {
    setLoading(true);
    setError(null);
    latest(fetchTags(selectedMonth))
      .then((data) => {
        setTagData(data);
        setLoading(false);
      })
      .catch((err) => {
        console.error('Failed to load tags:', err);
        setError(err.message || 'Failed to load cost allocation tags');
        setLoading(false);
      });
  };

  useEffect(() => {
    loadData();
  }, [selectedMonth]);

  if (loading) {
    return (
      <div className="p-16 text-center space-y-3">
        <RefreshCw className="w-6 h-6 animate-spin text-brand-500 mx-auto" />
        <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">Loading cost allocation tags...</p>
      </div>
    );
  }

  if (error && !tagData) {
    return (
      <div className="p-8 text-center rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-3">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <h3 className="font-bold text-base text-rose-900 dark:text-rose-200">Failed to Load Cost Allocation Tags</h3>
        <p className="text-xs text-rose-700 dark:text-rose-400 max-w-md mx-auto">{error}</p>
        <button
          onClick={loadData}
          className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 transition-all shadow-sm"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!tagData) return null;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div>
        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
          Cost Allocation Tags
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Analyze cloud spending segmented by Environment, Project, Team, or Business Unit.
        </p>
      </div>

      {/* Explanation Banner */}
      <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/40 flex items-start space-x-3 text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
        <Info className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
        <div>
          <span className="font-bold">Important AWS Cost Allocation Tag Requirement:</span> In AWS, simply adding tags to resources in the console is not enough. You must explicitly activate tags in the <span className="font-semibold underline">AWS Billing Console &gt; Cost Allocation Tags</span> section before Cost Explorer can track them.
        </div>
      </div>

      {/* v3.2.1: one row per tag key - how much of the bill each key explains */}
      {(tagData.keySummaries?.length || 0) > 0 && (
        <div className="rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-x-auto">
          <table className="w-full text-xs min-w-[480px]">
            <thead className="bg-slate-50/70 dark:bg-slate-700/40 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2.5 px-4 text-left">Tag key</th>
                <th className="py-2.5 px-4 text-right">Values</th>
                <th className="py-2.5 px-4 text-right">Tagged spend</th>
                <th className="py-2.5 px-4 text-right">Untagged spend</th>
                <th className="py-2.5 px-4 text-right">Coverage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
              {tagData.keySummaries!.map(k => {
                const total = k.tagged + k.untagged;
                const active = keyFilter === k.tagKey;
                return (
                  <tr
                    key={k.tagKey}
                    onClick={() => setKeyFilter(active ? 'all' : k.tagKey)}
                    className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/40 ${active ? 'bg-brand-50 dark:bg-brand-950/40' : ''}`}
                  >
                    <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white">{k.tagKey}</td>
                    <td className="py-2.5 px-4 text-right">{k.values}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{formatCurrency(k.tagged)}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-500">{formatCurrency(k.untagged)}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{total > 0 ? ((k.tagged / total) * 100).toFixed(1) : '0.0'}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="px-4 py-2 text-[11px] text-slate-500 dark:text-slate-400">
            Each key covers the whole bill on its own, so the keys are not added together. Click a key to show only its values.
          </p>
        </div>
      )}

      {/* Tags Cards */}
      {tagData.tags.length === 0 ? (
        <div className="p-12 text-center rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2">
          <Info className="w-8 h-8 text-slate-400 mx-auto mb-1" />
          <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200">No Active Cost Allocation Tags Found</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Resources in this billing period do not have active Cost Allocation Tags tracked in AWS Cost Explorer. Activate tags in the AWS Billing Console to segment costs.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {tagData.tags.filter(t => keyFilter === 'all' || t.tagKey === keyFilter).map((t, idx) => (
            <div
              key={idx}
              className="p-5 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3"
            >
              <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-100 dark:border-slate-700">
                <div className="flex flex-wrap items-center gap-2 min-w-0 break-all">
                  <span className="px-2.5 py-1 rounded-xl bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 font-bold text-xs">
                    {t.tagKey}
                  </span>
                  <span className="font-extrabold text-sm text-slate-900 dark:text-white">
                    = {t.tagValue}
                  </span>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-base font-black text-slate-900 dark:text-white">
                    {formatCurrency(t.cost)}
                  </div>
                  <div className="text-xs text-slate-400">
                    {t.percentOfTotal}% of spend
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Top Services Charged Under This Tag:
                </span>
                <div className="flex flex-wrap gap-2">
                  {t.services.map((srv, sIdx) => (
                    <span
                      key={sIdx}
                      className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-700/40 border border-slate-200/60 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                    >
                      {srv.name}: <strong className="text-slate-900 dark:text-white">{formatCurrency(srv.cost)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
