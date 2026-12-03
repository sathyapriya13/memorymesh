import React, { useEffect, useState, useMemo } from 'react';
import {
  BarChart,
  Bar,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { Play } from 'lucide-react';
import { api, type EnrichedConflict } from '../api/client';
import type { AnalyticsSummary, EvaluationReport, MemoryRecord } from '../types/memory';

interface AnalyticsPageProps {
  analytics: AnalyticsSummary | null;
  refreshTrigger: number;
  onRefresh: () => void;
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  analytics,
  refreshTrigger,
  onRefresh,
}) => {
  const [evalReport, setEvalReport] = useState<EvaluationReport | null>(
    analytics?.latest_evaluation ?? null
  );
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [conflicts, setConflicts] = useState<EnrichedConflict[]>([]);
  const [runningEval, setRunningEval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [datasetCategory, setDatasetCategory] = useState('ALL');
  const [datasetSample, setDatasetSample] = useState<
    Array<{
      id: string;
      category: string;
      baseline_statement: string;
      incoming_statement: string;
      incoming_source_type: string;
      expected_decision: string;
      temporal_query: string;
      expected_answer_substring: string;
    }>
  >([]);
  const [datasetTotal, setDatasetTotal] = useState(540);

  useEffect(() => {
    if (analytics?.latest_evaluation && !evalReport) {
      setEvalReport(analytics.latest_evaluation);
    }
  }, [analytics, evalReport]);

  useEffect(() => {
    Promise.all([api.listMemories(), api.listConflicts()])
      .then(([memRes, confRes]) => {
        setMemories(memRes.memories);
        setConflicts(confRes.conflicts);
      })
      .catch(() => {});
  }, [refreshTrigger]);

  useEffect(() => {
    api
      .getDatasetSample(datasetCategory, 15, 0)
      .then((res) => {
        setDatasetSample(res.items);
        setDatasetTotal(res.total);
      })
      .catch(() => {});
  }, [datasetCategory]);

  const handleRunFullEvaluation = async () => {
    setRunningEval(true);
    setError(null);
    try {
      const report = await api.runEvaluation(540);
      setEvalReport(report);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      setRunningEval(false);
    }
  };

  const memoryGrowthSeries = useMemo(() => {
    const sorted = [...memories].sort((a, b) => Date.parse(a.valid_from) - Date.parse(b.valid_from));
    const byDate = new Map<string, { active: number; historical: number; disputed: number }>();
    for (const m of sorted) {
      const d = m.valid_from.slice(0, 10);
      const entry = byDate.get(d) ?? { active: 0, historical: 0, disputed: 0 };
      if (m.memory_status === 'ACTIVE') entry.active += 1;
      else if (m.memory_status === 'HISTORICAL') entry.historical += 1;
      else if (m.memory_status === 'DISPUTED') entry.disputed += 1;
      byDate.set(d, entry);
    }
    let cumulativeTotal = 0;
    let cumulativeActive = 0;
    let cumulativeHistorical = 0;
    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, v]) => {
        cumulativeTotal += v.active + v.historical + v.disputed;
        cumulativeActive += v.active;
        cumulativeHistorical += v.historical;
        return {
          date,
          total: cumulativeTotal,
          active: cumulativeActive,
          historical: cumulativeHistorical,
        };
      });
  }, [memories]);

  const conflictStatsSeries = useMemo(() => {
    const typeCounts = new Map<string, { type: string; resolved: number; pending: number }>();
    for (const c of conflicts) {
      const item = typeCounts.get(c.conflict_type) ?? {
        type: c.conflict_type,
        resolved: 0,
        pending: 0,
      };
      if (c.resolution_status === 'PENDING') item.pending += 1;
      else item.resolved += 1;
      typeCounts.set(c.conflict_type, item);
    }
    return Array.from(typeCounts.values());
  }, [conflicts]);

  const latencySeries = useMemo(() => {
    const runs = [...(analytics?.recent_runs ?? [])].reverse();
    return runs.map((r, idx) => ({
      run: `#${idx + 1}`,
      latency_ms: r.latency_ms,
    }));
  }, [analytics]);

  const engineUsage = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of analytics?.recent_runs ?? []) {
      map.set(r.reasoning_mode, (map.get(r.reasoning_mode) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([mode, runs]) => ({ mode, runs }));
  }, [analytics]);

  const metrics = evalReport?.metrics;
  const counts = analytics?.counts;

  const tooltipStyle = {
    backgroundColor: '#11141C',
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: '10px',
    fontSize: '12px',
    color: '#f8fafc',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
            Analytics & Benchmarks
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live store telemetry, conflict resolution rates, latency, and 540-scenario benchmark comparison
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunFullEvaluation}
          disabled={runningEval}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-[#090B10] hover:bg-slate-800 dark:hover:bg-slate-200 text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          {runningEval ? 'Evaluating 540 Scenarios...' : 'Run 540-Scenario Eval'}
        </button>
      </div>

      {/* Unified Live Telemetry Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-white/[0.06]">
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Active / Historical</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
              {counts?.active_memories ?? 0} / {counts?.historical_memories ?? 0}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              {counts?.disputed_memories ?? 0} disputed · {counts?.rejected_memories ?? 0} rejected
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Conflict Resolution</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
              {counts?.resolved_conflicts ?? 0} / {counts?.total_conflicts ?? 0}
            </div>
            <div className="text-[11px] font-mono text-amber-500 mt-0.5">
              {counts?.pending_verification ?? 0} pending review
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Mean / p95 Latency</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
              {analytics?.latency_stats.avg_ms ?? 0} ms
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              p95: {analytics?.latency_stats.p95_ms ?? 0} ms · {analytics?.latency_stats.total_runs ?? 0} runs
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Engine Distribution</div>
            <div className="mt-1.5 space-y-0.5 text-xs font-mono">
              {engineUsage.length > 0 ? (
                engineUsage.map((eu) => (
                  <div key={eu.mode} className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-600 dark:text-slate-300">{eu.mode}</span>
                    <span className="tabular-nums text-blue-500">{eu.runs}</span>
                  </div>
                ))
              ) : (
                <span className="text-slate-500">No runs recorded</span>
              )}
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Restrained Operational Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Memory Growth Over Time
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Cumulative active and historical memories preserved
            </p>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={memoryGrowthSeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.14} vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area type="monotone" dataKey="total" name="Total" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.14} />
                <Area type="monotone" dataKey="active" name="Active" stroke="#10B981" fill="#10B981" fillOpacity={0.12} />
                <Area type="monotone" dataKey="historical" name="Historical" stroke="#8B5CF6" fill="#8B5CF6" fillOpacity={0.12} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Decision Distribution
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Agentic pipeline verdicts across ADD, UPDATE, COEXIST, VERIFY, and REJECT
            </p>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics?.decision_distribution ?? []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.14} vertical={false} />
                <XAxis dataKey="decision" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="Runs" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Conflict Detection & Resolution
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Resolved vs pending conflicts by contradiction class
            </p>
          </div>
          <div className="h-60">
            {conflictStatsSeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No conflict records detected yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={conflictStatsSeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.14} vertical={false} />
                  <XAxis dataKey="type" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="resolved" name="Resolved" stackId="a" fill="#10B981" />
                  <Bar dataKey="pending" name="Pending" stackId="a" fill="#F59E0B" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Processing Latency
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Per-run workflow latency in milliseconds
            </p>
          </div>
          <div className="h-60">
            {latencySeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No latency samples recorded yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={latencySeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.14} vertical={false} />
                  <XAxis dataKey="run" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line type="monotone" dataKey="latency_ms" name="Latency (ms)" stroke="#8B5CF6" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      {/* Benchmark Evaluation Comparison */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              MemoryMesh vs Conventional RAG Benchmark
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {evalReport
                ? `Evaluated ${evalReport.evaluated_count} of ${evalReport.dataset_size} scenarios · Run ${evalReport.evaluation_id}`
                : 'Run the 540-scenario benchmark to compare conflict F1 and temporal accuracy'}
            </p>
          </div>
        </div>

        {metrics && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-white/[0.06] rounded-xl border border-slate-200 dark:border-white/[0.07]">
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Conflict F1</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {metrics.conflict_f1}%
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                P {metrics.conflict_precision}% · R {metrics.conflict_recall}%
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Decision Acc.</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {metrics.decision_accuracy}%
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                RAG: {metrics.conventional_rag_decision_accuracy}%
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Temporal Acc.</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {metrics.temporal_validity_accuracy}%
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                RAG: {metrics.conventional_rag_temporal_accuracy}%
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Retrieval P/R</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {metrics.retrieval_precision}%
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Recall: {metrics.retrieval_recall}%
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Provenance</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {metrics.provenance_accuracy}%
              </div>
              <div className="text-[11px] font-mono text-slate-500">Source match</div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Eval Latency</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {metrics.avg_latency_ms}ms
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                p95: {metrics.p95_latency_ms}ms
              </div>
            </div>
          </div>
        )}

        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={evalReport?.comparison_chart ?? []} margin={{ top: 10, right: 16, left: -14, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.14} vertical={false} />
              <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="memory_mesh" name="MemoryMesh" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              <Bar dataKey="conventional_rag" name="Conventional RAG" fill="#64748B" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Category Breakdown */}
      {evalReport && (
        <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.06]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Accuracy by Scenario Category
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#090B10] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4 text-right">Scenarios</th>
                  <th className="py-2.5 px-4 text-right">MemoryMesh</th>
                  <th className="py-2.5 px-4 text-right">Conventional RAG</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/[0.05]">
                {evalReport.category_breakdown.map((row) => (
                  <tr key={row.category} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-slate-100">
                      {row.category}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {row.total}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      {row.memory_mesh_accuracy}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {row.conventional_rag_accuracy}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Synthetic Dataset Inspector */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-white/[0.06]">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Synthetic Dataset Inspector ({datasetTotal} scenarios)
          </h3>
          <select
            value={datasetCategory}
            onChange={(e) => setDatasetCategory(e.target.value)}
            aria-label="Filter synthetic dataset category"
            className="rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All 9 Categories (540)</option>
            <option value="technology_version">Technology Version</option>
            <option value="user_preference">User Preference</option>
            <option value="organizational_change">Organizational Change</option>
            <option value="project_deadline">Project Deadline</option>
            <option value="infrastructure_migration">Infrastructure Migration</option>
            <option value="duplicate_statement">Duplicate Statement</option>
            <option value="conflicting_sources">Conflicting Sources</option>
            <option value="context_dependent">Context Dependent</option>
            <option value="historical_correction">Historical Correction</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#090B10] text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">ID</th>
                <th className="py-2.5 px-4">Baseline</th>
                <th className="py-2.5 px-4">Incoming Statement</th>
                <th className="py-2.5 px-4">Expected</th>
                <th className="py-2.5 px-4">Temporal Query</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-white/[0.05]">
              {datasetSample.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                  <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {item.id}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                    {item.baseline_statement}
                  </td>
                  <td className="py-2.5 px-4 text-slate-900 dark:text-slate-100">
                    {item.incoming_statement}
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                    {item.expected_decision}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {item.temporal_query}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
