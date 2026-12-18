import React, { useState, useEffect } from 'react';
import {
  GitFork,
  ChevronRight,
  ChevronDown,
  Info,
  AlertTriangle,
  RefreshCw
} from 'lucide-react';
import { fetchDrillDown } from '../api/client.js';
import { DrillDownNode } from '../../shared/types.js';
import { useCurrency } from '../context/CurrencyContext.js';
import { useLatestRequest } from '../utils/useLatestRequest.js';

interface DrillDownPageProps {
  selectedMonth?: string;
}

export const DrillDownPage: React.FC<DrillDownPageProps> = ({ selectedMonth }) => {
  const { formatCurrency } = useCurrency();
  const [tree, setTree] = useState<DrillDownNode | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set(['root-total', 'cat-compute']));
  const [selectedNode, setSelectedNode] = useState<DrillDownNode | null>(null);

  const latest = useLatestRequest();
  const loadData = () => {
    setLoading(true);
    setError(null);
    latest(fetchDrillDown(selectedMonth))
      .then((data) => {
        setTree(data);
        setSelectedNode(data);
        if (data.children && data.children.length > 0) {
          setExpandedKeys(new Set(['root-total', data.children[0].key]));
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error('Failed to load drill-down tree:', err);
        setError(err.message || 'Failed to build progressive spending tree');
        setLoading(false);
      });
  };

  useEffect(() => {
    loadData();
  }, [selectedMonth]);

  const toggleExpand = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const detailRef = React.useRef<HTMLDivElement>(null);
  const selectNode = (node: DrillDownNode) => {
    setSelectedNode(node);
    // On phones/tablets the detail card sits below the tree; bring it into view so the tap has a
    // visible result.
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };

  const renderNode = (node: DrillDownNode, depth: number = 0) => {
    const isExpanded = expandedKeys.has(node.key);
    const isSelected = selectedNode?.key === node.key;

    return (
      <div key={node.key} className="space-y-1">
        <div
          role="button"
          tabIndex={0}
          aria-pressed={isSelected}
          onClick={() => selectNode(node)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectNode(node);
            } else if (node.hasChildren && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
              e.preventDefault();
              if ((e.key === 'ArrowRight') !== isExpanded) toggleExpand(node.key, e as unknown as React.MouseEvent);
            }
          }}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`flex items-center justify-between gap-2 py-2 pr-3 rounded-xl cursor-pointer transition-all border focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 ${
            isSelected
              ? 'bg-brand-500/10 border-brand-500/30 text-brand-900 dark:text-brand-200 font-bold'
              : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          {/* min-w-0 + wrapping name: on phones the name used to be truncated to nothing ("T...") */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {node.hasChildren ? (
              <button
                onClick={(e) => toggleExpand(node.key, e)}
                aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                aria-expanded={isExpanded}
                tabIndex={-1}
                className="shrink-0 w-8 h-8 -my-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              >
                {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
            ) : (
              <span className="shrink-0 w-8 text-center text-slate-400 text-xs" aria-hidden="true">•</span>
            )}
            <div className="min-w-0">
              <span className="block text-[10px] uppercase font-bold tracking-wider text-slate-400 leading-tight">
                {node.levelName}
              </span>
              <span className="block text-sm leading-snug break-words">
                {node.name}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-end sm:items-center sm:gap-3 shrink-0 text-right">
            <span className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
              {formatCurrency(node.cost)}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-400 font-medium whitespace-nowrap">
              {node.percentOfParent}%<span className="hidden sm:inline"> of parent</span>
            </span>
          </div>
        </div>

        {node.hasChildren && isExpanded && node.children && (
          <div className="space-y-1">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="p-16 text-center space-y-3">
        <RefreshCw className="w-6 h-6 animate-spin text-brand-500 mx-auto" />
        <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">Building progressive spending tree...</p>
      </div>
    );
  }

  if (error && !tree) {
    return (
      <div className="p-8 text-center rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-3 my-6">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <h3 className="font-bold text-base text-rose-900 dark:text-rose-200">Failed to Build Spending Tree</h3>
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

  if (!tree) return null;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div>
        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
          Cost Drill-Down Explorer
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Progressively navigate from high-level account spending down to individual servers and disks.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Tree Navigation */}
        <div className="lg:col-span-2 p-3 sm:p-5 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700">
            <div className="flex items-center space-x-2">
              <GitFork className="w-5 h-5 text-brand-500" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Hierarchical Hierarchy
              </h2>
            </div>
            <span className="text-xs text-slate-400 text-right">Tap any level to inspect</span>
          </div>

          <div className="space-y-1 py-2">
            {renderNode(tree, 0)}
          </div>
        </div>

        {/* Right: Selected Node Detail Panel */}
        <div ref={detailRef} className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-5 h-fit lg:sticky lg:top-24 scroll-mt-20">
          {selectedNode ? (
            <>
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
                  Level {selectedNode.level}: {selectedNode.levelName}
                </span>
                <h3 className="text-xl font-black text-slate-900 dark:text-white mt-1">
                  {selectedNode.name}
                </h3>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-700/30 border border-slate-200/60 dark:border-slate-700 space-y-2">
                <div className="flex justify-between items-baseline">
                  <span className="text-xs text-slate-500 dark:text-slate-400">Total Billed:</span>
                  <span className="text-2xl font-black text-slate-900 dark:text-white">
                    {formatCurrency(selectedNode.cost)}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Share of Parent:</span>
                  <span className="font-bold text-brand-600 dark:text-brand-400">
                    {selectedNode.percentOfParent}%
                  </span>
                </div>
                {selectedNode.changePercent !== undefined && (
                  <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>MoM Change:</span>
                    <span className={`font-bold ${selectedNode.changePercent > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
                      {selectedNode.changePercent > 0 ? `+${selectedNode.changePercent}%` : `${selectedNode.changePercent}%`}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center space-x-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <Info className="w-4 h-4 text-brand-500" />
                  <span>Plain-English Explanation</span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-700/20 p-3.5 rounded-xl">
                  {selectedNode.explanation}
                </p>
              </div>
            </>
          ) : (
            <div className="text-center text-sm text-slate-400 py-12">
              Select any level in the hierarchy to inspect its cost drivers.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
