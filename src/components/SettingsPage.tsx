import React, { useState } from 'react';
import { Server, Database, Cpu, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { api, type HealthInfo } from '../api/client';
import type { AnalyticsSummary } from '../types/memory';

interface SettingsPageProps {
  health: HealthInfo | null;
  analytics: AnalyticsSummary | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onRefresh: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  health,
  analytics,
  darkMode,
  onToggleDarkMode,
  onRefresh,
}) => {
  const [resetting, setResetting] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleResetDemo = async () => {
    setResetting(true);
    setFeedback(null);
    setError(null);
    try {
      await api.runDemoSequence(true);
      setFeedback('Database restored to the 7-step Server A & Gateway Service reference scenario.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset demonstration dataset');
    } finally {
      setResetting(false);
    }
  };

  const handleRunEval = async () => {
    setEvaluating(true);
    setFeedback(null);
    setError(null);
    try {
      const report = await api.runEvaluation(540);
      setFeedback(
        `Completed full evaluation across ${report.evaluated_count} synthetic scenarios (Decision Accuracy ${report.metrics.decision_accuracy}%, Conflict F1 ${report.metrics.conflict_f1}%).`
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark evaluation failed');
    } finally {
      setEvaluating(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
          Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Runtime diagnostics, theme preferences, and dataset maintenance
        </p>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Runtime Engines */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-white/[0.06]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Runtime & Storage Diagnostics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live backend inspection from GET /api/health
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-white/[0.06]">
          <div className="p-5 space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Server className="w-3.5 h-3.5 text-blue-500" />
              Reasoning Model
            </div>
            <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
              {health?.reasoning_engine ?? 'Checking...'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {health?.gemini_configured
                ? 'Server-side Gemini API active'
                : 'Deterministic hybrid fallback'}
            </div>
          </div>

          <div className="p-5 space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Cpu className="w-3.5 h-3.5 text-violet-500" />
              Embedding Engine
            </div>
            <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
              {health?.embedding_engine ?? 'Checking...'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Cosine flat vector index
            </div>
          </div>

          <div className="p-5 space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Database className="w-3.5 h-3.5 text-emerald-500" />
              Storage Layer
            </div>
            <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
              SQLite WAL + MultiDiGraph
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {analytics?.counts.total_memories ?? 0} memories ·{' '}
              {analytics?.counts.total_conflicts ?? 0} conflicts
            </div>
          </div>
        </div>
      </section>

      {/* Interface Appearance */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Interface Theme
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switch between Deep Charcoal (#090B10) and Light surface mode
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => darkMode && onToggleDarkMode()}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              !darkMode
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Light
          </button>
          <button
            type="button"
            onClick={() => !darkMode && onToggleDarkMode()}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              darkMode
                ? 'bg-[#1A1F2B] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Deep Charcoal
          </button>
        </div>
      </section>

      {/* Maintenance Actions */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] divide-y divide-slate-200 dark:divide-white/[0.06]">
        <div className="px-6 py-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Dataset & Benchmark Actions
          </h2>
        </div>

        <div className="p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
              Restore Reference Demonstration State
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Re-runs the 7-step Server A migration & conflict sequence and Gateway Service coexistence scenario
            </div>
          </div>
          <button
            type="button"
            disabled={resetting}
            onClick={handleResetDemo}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.09] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.04] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
            {resetting ? 'Restoring...' : 'Reset Demo Dataset'}
          </button>
        </div>

        <div className="p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
              Re-run 540-Scenario Synthetic Evaluation
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Benchmarks MemoryMesh vs Conventional RAG across all 9 categories and persists the report
            </div>
          </div>
          <button
            type="button"
            disabled={evaluating}
            onClick={handleRunEval}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-[#090B10] hover:bg-slate-800 dark:hover:bg-slate-200 text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            {evaluating ? 'Evaluating...' : 'Run Benchmark'}
          </button>
        </div>
      </section>
    </div>
  );
};
