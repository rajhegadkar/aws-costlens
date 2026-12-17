import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Sparkles,
  TrendingUp,
  TrendingDown,
  ArrowRight,
  ShieldAlert,
  Info
} from 'lucide-react';
import { fetchAnomalies, fetchSavings, sendTestWebhookAlert } from '../api/client.js';
import { CostAnomaly, CostSavings } from '../../shared/types.js';
import { Bell, CheckCircle2 } from 'lucide-react';
import { useCurrency } from '../context/CurrencyContext.js';
import { useLatestRequest } from '../utils/useLatestRequest.js';

interface AnomaliesPageProps {
  onSelectService: (serviceName: string) => void;
  selectedMonth?: string;
}

export const AnomaliesPage: React.FC<AnomaliesPageProps> = ({ onSelectService, selectedMonth }) => {
  const { formatCurrency } = useCurrency();
  const [anomalies, setAnomalies] = useState<CostAnomaly[]>([]);
  const [savings, setSavings] = useState<CostSavings[]>([]);
  const [loading, setLoading] = useState(true);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookResult, setWebhookResult] = useState<any | null>(null);

  const latest = useLatestRequest();

  useEffect(() => {
    setLoading(true);
    latest(Promise.all([fetchAnomalies(selectedMonth), fetchSavings(selectedMonth)]))
      .then(([aData, sData]) => {
        setAnomalies(aData);
        setSavings(sData);
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setLoading(false);
      });
  }, [selectedMonth]);

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    try {
      const topAnom = anomalies[0];
      const res = await sendTestWebhookAlert({
        departmentName: topAnom ? topAnom.service : 'Engineering & Backend',
        amount: topAnom ? topAnom.currentCost : 85.50,
        threshold: 75.00
      });
      setWebhookResult(res);
      setTimeout(() => setWebhookResult(null), 6000);
    } catch (err) {
      console.error(err);
    } finally {
      setTestingWebhook(false);
    }
  };

  if (loading) {
    return <div className="p-12 text-center text-slate-400">Scanning for spending spikes and savings...</div>;
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-200">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
            Cost Anomalies & Proactive Alerting
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Automated statistical detection of sudden spending spikes, plus positive cost reductions ("Good News").
          </p>
        </div>

        <button
          onClick={handleTestWebhook}
          disabled={testingWebhook}
          className="flex items-center space-x-2 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-xs hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors shadow-sm shrink-0"
        >
          <Bell className="w-3.5 h-3.5 text-amber-400" />
          <span>{testingWebhook ? 'Building preview...' : 'Preview Alert Payload'}</span>
        </button>
      </div>

      {webhookResult && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 space-y-1.5 animate-in fade-in">
          <div className="flex items-center space-x-2 font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Alert payload preview (not sent): {webhookResult.note}</span>
          </div>
          <div className="font-mono text-[11px] bg-white/60 dark:bg-slate-900/60 p-2 rounded-xl text-slate-700 dark:text-slate-300">
            {JSON.stringify(webhookResult.payload, null, 2)}
          </div>
        </div>
      )}

      {/* Section 1: Cost Spikes & Anomalies */}
      <div className="space-y-4">
        <div className="flex items-center space-x-2">
          <AlertTriangle className="w-5 h-5 text-amber-500" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Unusual Spending Spikes Detected
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {anomalies.map((anom) => (
            <div
              key={anom.id}
              className="p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-amber-200/80 dark:border-amber-900/40 shadow-sm space-y-4 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                    {anom.expectedCost <= 0.005
                      ? 'New this period'
                      : anom.date && /^\d{4}-\d{2}-\d{2}$/.test(anom.date) && anom.id.includes('daily')
                        ? `${anom.deviationMultiplier}× the daily average`
                        : `${anom.deviationMultiplier}× last period`}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">
                    {anom.date}
                  </span>
                </div>

                <h3 className="text-base font-bold text-slate-900 dark:text-white mt-3">
                  {anom.title}
                </h3>
                <div className="text-xs font-semibold text-brand-600 dark:text-brand-400 mt-0.5">
                  {anom.service}
                </div>

                <div className="mt-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-700/30 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {anom.explanation}
                </div>
              </div>

              {anom.id !== 'anom-healthy' && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between">
                <div>
                  <div className="text-xs text-slate-400">{anom.id.includes('daily') ? "Day's spend:" : 'This period:'}</div>
                  <div className="text-base font-black text-rose-600 dark:text-rose-400">
                    {formatCurrency(anom.currentCost)}{' '}
                    <span className="text-xs font-normal text-slate-400">
                      ({anom.id.includes('daily') ? 'average' : 'previous period'}: {formatCurrency(anom.expectedCost)})
                    </span>
                  </div>
                </div>

                <button
                  onClick={() => onSelectService(anom.service)}
                  className="p-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-brand-600 hover:text-white transition-colors"
                  title="Drill into this service"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Section 2: Good News / Savings Detection */}
      <div className="space-y-4">
        <div className="flex items-center space-x-2">
          <Sparkles className="w-5 h-5 text-emerald-500" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Good News — Cost Reductions & Savings
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {savings.map((sav) => (
            <div
              key={sav.id}
              className="p-6 rounded-3xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/40 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                  ↓ {sav.savedPercent.toFixed(1)}% Saved
                </span>
                <span className="text-xs font-black text-emerald-700 dark:text-emerald-400">
                  -{formatCurrency(sav.savedAmount)} / mo
                </span>
              </div>

              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {sav.service}
              </h3>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {sav.explanation}
              </p>

              <div className="pt-2 text-[11px] text-slate-400">
                Last month: {formatCurrency(sav.previousCost)} → This month: {formatCurrency(sav.currentCost)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
