import React, { useEffect, useState, useMemo } from 'react';
import {
  Play,
  ArrowRight,
  Plus,
  FileText,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { api, type EnrichedConflict, type HealthInfo } from '../api/client';
import type {
  AnalyticsSummary,
  ChatResponsePayload,
  MemoryRecord,
  ProcessMemoryResult,
  TimelineEventRecord,
} from '../types/memory';

interface OverviewPageProps {
  analytics: AnalyticsSummary | null;
  health: HealthInfo | null;
  loading: boolean;
  refreshTrigger: number;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
  onOpenIngest: (mode: 'single' | 'batch') => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  analytics,
  health,
  loading,
  refreshTrigger,
  onRefresh,
  onNavigate,
  onOpenIngest,
}) => {
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [events, setEvents] = useState<TimelineEventRecord[]>([]);
  const [conflicts, setConflicts] = useState<EnrichedConflict[]>([]);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoOutput, setDemoOutput] = useState<{
    steps: Array<{ step: number; label: string; result: ProcessMemoryResult }>;
    coexist_steps: Array<{ step: number; label: string; result: ProcessMemoryResult }>;
    temporal_evolution_steps?: Array<{ step: number; label: string; result: ProcessMemoryResult }>;
    rag_verification: {
      current_question: string;
      current_answer: ChatResponsePayload;
      historical_question: string;
      historical_answer: ChatResponsePayload;
      generic_current_question?: string;
      generic_current_answer?: ChatResponsePayload;
    };
  } | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listMemories(), api.getTimeline(), api.listConflicts()])
      .then(([memRes, tlRes, confRes]) => {
        setMemories(memRes.memories);
        setEvents(tlRes.events);
        setConflicts(confRes.conflicts);
      })
      .catch(() => {});
  }, [refreshTrigger]);

  const handleRunDemo = async () => {
    setDemoLoading(true);
    setDemoError(null);
    try {
      const report = await api.runDemoSequence(true);
      setDemoOutput(report);
      onRefresh();
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Failed to run demonstration');
    } finally {
      setDemoLoading(false);
    }
  };

  // Real memory activity timeline grouped by valid_from date
  const activitySeries = useMemo(() => {
    const byDate = new Map<
      string,
      { date: string; additions: number; updates: number; conflicts: number }
    >();
    for (const evt of events) {
      const date = evt.valid_from.slice(0, 10);
      const entry = byDate.get(date) ?? { date, additions: 0, updates: 0, conflicts: 0 };
      if (evt.event_type === 'CREATED' || evt.event_type === 'COEXIST_ADDED') {
        entry.additions += 1;
      } else if (evt.event_type === 'UPDATED_SUPERSEDED') {
        entry.updates += 1;
      } else if (evt.event_type === 'CONFLICT_FLAGGED' || evt.event_type === 'REJECTED') {
        entry.conflicts += 1;
      }
      byDate.set(date, entry);
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [events]);

  // Recent Decisions enriched with entity, previous value, new value, confidence
  const recentDecisions = useMemo(() => {
    const memMap = new Map<string, MemoryRecord>(memories.map((m) => [m.memory_id, m]));
    const runs = analytics?.recent_runs ?? [];

    return runs.slice(0, 6).map((run) => {
      const matchedMem = memories.find((m) => m.raw_statement === run.statement);
      const matchedConf = conflicts.find(
        (c) => c.candidate_payload.raw_statement === run.statement
      );

      let entity = matchedMem?.subject ?? matchedConf?.candidate_payload.subject ?? '—';
      let prevValue: string | null = null;
      const newValue =
        matchedMem?.object ?? matchedConf?.candidate_payload.object ?? run.statement;
      const confidence = matchedMem?.confidence_score ?? matchedConf?.confidence ?? null;

      if (matchedMem?.supersedes_memory_id) {
        const old = memMap.get(matchedMem.supersedes_memory_id);
        if (old) prevValue = old.object;
      } else if (matchedMem?.metadata?.previous_value) {
        prevValue = String(matchedMem.metadata.previous_value);
      } else if (matchedConf?.existing_memory) {
        prevValue = matchedConf.existing_memory.object;
      }

      if (entity === '—') {
        entity = run.statement.split(' ').slice(0, 2).join(' ');
      }

      return {
        run_id: run.run_id,
        decision: run.decision,
        entity,
        prevValue,
        newValue,
        timestamp: run.created_at,
        confidence,
      };
    });
  }, [analytics, memories, conflicts]);

  const counts = analytics?.counts;
  const pendingConflicts = conflicts.filter((c) => c.resolution_status === 'PENDING');

  const decisionBadgeCls = (decision: string) => {
    switch (decision) {
      case 'UPDATE':
        return 'text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/25';
      case 'COEXIST':
        return 'text-violet-600 dark:text-violet-400 bg-violet-500/10 border-violet-500/25';
      case 'VERIFY':
        return 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25';
      case 'REJECT':
        return 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25';
      default:
        return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25';
    }
  };

  const metricsStrip = [
    {
      label: 'Total memories',
      value: counts?.total_memories ?? 0,
      hint: `${counts?.historical_memories ?? 0} historical preserved`,
      onClick: () => onNavigate('explorer'),
    },
    {
      label: 'Active memories',
      value: counts?.active_memories ?? 0,
      hint: 'Currently valid facts',
      onClick: () => onNavigate('explorer'),
    },
    {
      label: 'Conflicts detected',
      value: counts?.total_conflicts ?? 0,
      hint: `${counts?.resolved_conflicts ?? 0} resolved`,
      onClick: () => onNavigate('conflicts'),
    },
    {
      label: 'Pending verification',
      value: counts?.pending_verification ?? 0,
      hint: pendingConflicts.length > 0 ? 'Requires review' : 'Queue clear',
      accent: (counts?.pending_verification ?? 0) > 0,
      onClick: () => onNavigate('conflicts'),
    },
  ];

  return (
    <div className="space-y-8">
      {/* Editorial Top Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pt-1">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-2xl sm:text-[32px] font-semibold tracking-[-0.025em] text-slate-950 dark:text-white leading-tight">
            Your memory, connected.
          </h1>
          <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 leading-relaxed">
            An intelligent system that understands how information evolves.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenIngest('single')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-[#090B10] hover:bg-slate-800 dark:hover:bg-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Memory
          </button>
          <button
            type="button"
            onClick={() => onOpenIngest('batch')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#11141C] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
            Ingest Conversation
          </button>
          <button
            type="button"
            onClick={handleRunDemo}
            disabled={demoLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#11141C] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400" />
            {demoLoading ? 'Running Demo...' : 'Run Demo'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('chat')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#11141C] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400" />
            Ask Assistant
          </button>
        </div>
      </section>

      {/* Restrained Unified Metric Strip (No oversized colourful stat cards) */}
      <section
        aria-label="Key memory metrics"
        className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden"
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-white/[0.06]">
          {metricsStrip.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="group text-left px-5 py-4 hover:bg-slate-50 dark:hover:bg-white/[0.02] transition-colors focus-visible:outline-none"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                <span>{item.label}</span>
                <ArrowRight className="w-3 h-3 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all text-slate-400" />
              </div>
              <div
                className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums tracking-tight ${
                  item.accent
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-950 dark:text-white'
                }`}
              >
                {loading && !analytics ? '—' : item.value}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-500">
                {item.hint}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Demo Output (shown on demand when Run Demo is triggered) */}
      {demoError && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {demoError}
        </div>
      )}

      {demoOutput && (
        <section className="rounded-xl border border-blue-500/30 bg-white dark:bg-[#11141C] p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/[0.07]">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Conflict-Aware Sequence Completed
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Server A migration, unverified conflict guard, Gateway Service coexistence, and bitemporal RAG verification
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDemoOutput(null)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
            >
              Dismiss
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Migration & Conflict Sequence
              </div>
              <div className="divide-y divide-slate-200 dark:divide-white/[0.06] border border-slate-200 dark:border-white/[0.07] rounded-lg bg-slate-50/50 dark:bg-[#090B10]">
                {demoOutput.steps.map((s) => (
                  <div key={s.step} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {s.step}. {s.label}
                      </span>
                      <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                        {s.result.decision} · {s.result.latency_ms}ms
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {s.result.explanation}
                    </p>
                  </div>
                ))}
                {demoOutput.temporal_evolution_steps?.map((s) => (
                  <div key={`temp_${s.step}`} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {s.label}
                      </span>
                      <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                        {s.result.decision} · {s.result.latency_ms}ms
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {s.result.explanation}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Context Coexistence & Bitemporal Verification
              </div>
              <div className="divide-y divide-slate-200 dark:divide-white/[0.06] border border-slate-200 dark:border-white/[0.07] rounded-lg bg-slate-50/50 dark:bg-[#090B10]">
                {demoOutput.coexist_steps.map((s) => (
                  <div key={s.step} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {s.label}
                      </span>
                      <span className="font-mono font-semibold text-violet-600 dark:text-violet-400">
                        {s.result.decision}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {s.result.explanation}
                    </p>
                  </div>
                ))}
                <div className="p-3 space-y-2 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {demoOutput.rag_verification.current_question}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                      {demoOutput.rag_verification.current_answer.answer}
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06]">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {demoOutput.rag_verification.historical_question}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                      {demoOutput.rag_verification.historical_answer.answer}
                    </div>
                  </div>
                  {demoOutput.rag_verification.generic_current_question &&
                    demoOutput.rag_verification.generic_current_answer && (
                      <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06]">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {demoOutput.rag_verification.generic_current_question}
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                          {demoOutput.rag_verification.generic_current_answer.answer}
                        </div>
                      </div>
                    )}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Primary Asymmetric Workspace: Focal Memory Activity Visualization (8 cols) + Compact Recent Decisions (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Main Memory Activity Visualization */}
        <section className="xl:col-span-8 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-6 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Memory Activity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Additions, updates, and conflict events across valid-time intervals
              </p>
            </div>

            <div className="flex items-center gap-4 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                Additions
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-violet-500" />
                Updates
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                Conflicts
              </span>
            </div>
          </div>

          <div className="h-[300px] w-full">
            {loading && activitySeries.length === 0 ? (
              <div className="h-full w-full rounded-lg bg-slate-100 dark:bg-white/[0.03] mm-skeleton" />
            ) : activitySeries.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-xs text-slate-500 dark:text-slate-400 gap-2">
                <span>No memory activity recorded yet.</span>
                <button
                  type="button"
                  onClick={handleRunDemo}
                  className="text-blue-500 hover:underline font-medium"
                >
                  Run conflict demonstration
                </button>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={activitySeries} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="mmAddGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="mmUpdGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8B5CF6" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#8B5CF6" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="mmConfGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#F59E0B" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#64748b"
                    opacity={0.14}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#11141C',
                      borderColor: 'rgba(255,255,255,0.1)',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#f8fafc',
                      boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="additions"
                    name="Additions"
                    stroke="#3B82F6"
                    strokeWidth={2}
                    fill="url(#mmAddGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="updates"
                    name="Updates"
                    stroke="#8B5CF6"
                    strokeWidth={2}
                    fill="url(#mmUpdGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="conflicts"
                    name="Conflicts"
                    stroke="#F59E0B"
                    strokeWidth={1.75}
                    fill="url(#mmConfGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Subtle Footer Strip inside main panel */}
          <div className="mt-5 pt-4 border-t border-slate-200 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
              <span>Mean latency {analytics?.latency_stats.avg_ms ?? 0}ms</span>
              <span aria-hidden="true">·</span>
              <span>p95 {analytics?.latency_stats.p95_ms ?? 0}ms</span>
              <span aria-hidden="true">·</span>
              <span>{analytics?.latency_stats.total_runs ?? 0} workflow runs</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('timeline')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Inspect timeline <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </section>

        {/* Smaller Recent Decisions Section */}
        <section className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.06] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Recent Decisions
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Latest agentic memory verdicts
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              View all
            </button>
          </div>

          <div className="flex-1 divide-y divide-slate-200 dark:divide-white/[0.05]">
            {loading && recentDecisions.length === 0 ? (
              Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="px-5 py-3.5">
                  <div className="h-8 rounded bg-slate-100 dark:bg-white/[0.04] mm-skeleton" />
                </div>
              ))
            ) : recentDecisions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No decisions recorded yet.
              </div>
            ) : (
              recentDecisions.map((row) => (
                <div
                  key={row.run_id}
                  className="px-5 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.02] transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {row.entity}
                    </span>
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold shrink-0 ${decisionBadgeCls(row.decision)}`}
                    >
                      {row.decision}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 truncate font-mono">
                    {row.prevValue ? (
                      <>
                        <span className="text-slate-400 dark:text-slate-500 line-through">
                          {row.prevValue}
                        </span>
                        <span className="mx-1.5 text-slate-400">→</span>
                        <span>{row.newValue}</span>
                      </>
                    ) : (
                      <span>{row.newValue}</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                    <span>{row.timestamp.slice(0, 16).replace('T', ' ')}</span>
                    <span>
                      {row.confidence !== null ? `${Math.round(row.confidence * 100)}% conf` : '—'}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Subtle Bottom Strip: Unresolved Alert + Runtime Posture */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            {pendingConflicts.length > 0 ? (
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                {pendingConflicts.length > 0
                  ? `${pendingConflicts.length} contradiction awaiting human verification`
                  : 'All detected contradictions resolved'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {pendingConflicts.length > 0
                  ? `${pendingConflicts[0].candidate_payload.subject}: ${pendingConflicts[0].existing_memory?.object ?? 'existing'} → ${pendingConflicts[0].candidate_payload.object}`
                  : 'Conflict detector is monitoring incoming statements'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('conflicts')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.09] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 transition-colors whitespace-nowrap shrink-0"
          >
            Open Conflicts
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="space-y-0.5">
            <div className="font-medium text-slate-900 dark:text-slate-100">
              Engine & Persistence
            </div>
            <div className="font-mono text-slate-500 dark:text-slate-400">
              {health?.reasoning_engine ?? '—'} · {health?.embedding_engine ?? '—'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('graph')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.09] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 transition-colors whitespace-nowrap shrink-0"
          >
            Explore Knowledge Graph
          </button>
        </div>
      </section>
    </div>
  );
};
