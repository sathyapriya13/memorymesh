import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  ShieldCheck,
  XCircle,
  ShieldAlert,
  ArrowRight,
  GitBranch,
  Plus,
  Clock,
} from 'lucide-react';
import { api, type EnrichedConflict } from '../api/client';
import type { DecisionType } from '../types/memory';

interface ConflictCenterPageProps {
  refreshTrigger: number;
  initialConflictId?: string | null;
  onResolved: () => void;
}

const DECISION_STYLE: Record<
  DecisionType,
  { label: string; cls: string; dot: string; icon: React.ReactNode }
> = {
  UPDATE: {
    label: 'UPDATE',
    cls: 'text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/30',
    dot: 'bg-blue-500',
    icon: <GitBranch className="w-3.5 h-3.5" />,
  },
  COEXIST: {
    label: 'COEXIST',
    cls: 'text-violet-600 dark:text-violet-400 bg-violet-500/10 border-violet-500/30',
    dot: 'bg-violet-500',
    icon: <GitMerge className="w-3.5 h-3.5" />,
  },
  VERIFY: {
    label: 'VERIFY',
    cls: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30',
    dot: 'bg-amber-500',
    icon: <AlertTriangle className="w-3.5 h-3.5" />,
  },
  REJECT: {
    label: 'REJECT',
    cls: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/30',
    dot: 'bg-rose-500',
    icon: <XCircle className="w-3.5 h-3.5" />,
  },
  ADD: {
    label: 'ADD',
    cls: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
    dot: 'bg-emerald-500',
    icon: <Plus className="w-3.5 h-3.5" />,
  },
};

export const ConflictCenterPage: React.FC<ConflictCenterPageProps> = ({
  refreshTrigger,
  initialConflictId = null,
  onResolved,
}) => {
  const [conflicts, setConflicts] = useState<EnrichedConflict[]>([]);
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | 'RESOLVED'>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(initialConflictId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (initialConflictId) {
      setSelectedId(initialConflictId);
      setFilter('ALL');
    }
  }, [initialConflictId]);

  const loadConflicts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listConflicts();
      setConflicts(res.conflicts);
      setSelectedId((prev) => {
        if (initialConflictId && res.conflicts.some((c) => c.conflict_id === initialConflictId)) {
          return initialConflictId;
        }
        if (prev && res.conflicts.some((c) => c.conflict_id === prev)) return prev;
        const firstPending = res.conflicts.find((c) => c.resolution_status === 'PENDING');
        return (firstPending ?? res.conflicts[0])?.conflict_id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conflicts');
    } finally {
      setLoading(false);
    }
  }, [initialConflictId]);

  useEffect(() => {
    loadConflicts();
  }, [loadConflicts, refreshTrigger]);

  const handleResolve = async (
    conflictId: string,
    action: 'APPROVE_UPDATE' | 'COEXIST' | 'REJECT' | 'KEEP_EXISTING'
  ) => {
    setActingId(conflictId);
    setError(null);
    try {
      await api.resolveConflict(conflictId, {
        action,
        reviewer: 'Operator Console',
        note: notes[conflictId]?.trim() || undefined,
      });
      await loadConflicts();
      onResolved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve conflict');
    } finally {
      setActingId(null);
    }
  };

  const pendingCount = conflicts.filter((c) => c.resolution_status === 'PENDING').length;
  const resolvedCount = conflicts.filter((c) => c.resolution_status !== 'PENDING').length;

  const visibleConflicts = useMemo(
    () =>
      conflicts.filter((c) => {
        if (filter === 'PENDING') return c.resolution_status === 'PENDING';
        if (filter === 'RESOLVED') return c.resolution_status !== 'PENDING';
        return true;
      }),
    [conflicts, filter]
  );

  const activeConflict = useMemo(
    () =>
      visibleConflicts.find((c) => c.conflict_id === selectedId) ?? visibleConflicts[0] ?? null,
    [visibleConflicts, selectedId]
  );

  const decisionLegend: DecisionType[] = ['UPDATE', 'COEXIST', 'VERIFY', 'REJECT', 'ADD'];

  return (
    <div className="space-y-6">
      {/* Reasoning Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
            Conflict Reasoning Workspace
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Compare existing facts against incoming claims, inspect NLI & provenance signals, and adjudicate contradictions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden xl:flex items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-2">
            {decisionLegend.map((d) => (
              <span key={d} className="inline-flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${DECISION_STYLE[d].dot}`} />
                {d}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#11141C] border border-slate-200 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === 'ALL'
                  ? 'bg-white dark:bg-[#1A1F2B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              All ({conflicts.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('PENDING')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === 'PENDING'
                  ? 'bg-white dark:bg-[#1A1F2B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Pending ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('RESOLVED')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === 'RESOLVED'
                  ? 'bg-white dark:bg-[#1A1F2B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Resolved ({resolvedCount})
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 h-96 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] mm-skeleton" />
          <div className="lg:col-span-8 h-96 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] mm-skeleton" />
        </div>
      ) : visibleConflicts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-14 text-center text-xs text-slate-500 dark:text-slate-400">
          No conflicts recorded for this filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Queue: Conflict List */}
          <aside className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.06] flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Detected Contradictions
              </span>
              <span className="font-mono text-slate-500 tabular-nums">
                {visibleConflicts.length} items
              </span>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-white/[0.05] max-h-[680px] overflow-y-auto">
              {visibleConflicts.map((conf) => {
                const isSelected = activeConflict?.conflict_id === conf.conflict_id;
                const isPending = conf.resolution_status === 'PENDING';
                const dStyle = DECISION_STYLE[conf.recommended_decision];
                const oldVal = conf.existing_memory?.object ?? conf.existing_memory_id;
                const newVal = conf.candidate_payload.object;

                return (
                  <button
                    key={conf.conflict_id}
                    type="button"
                    onClick={() => setSelectedId(conf.conflict_id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors space-y-2 ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-white/[0.05]'
                        : 'hover:bg-slate-50 dark:hover:bg-white/[0.02]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {conf.candidate_payload.subject}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold shrink-0 ${dStyle.cls}`}
                      >
                        {dStyle.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs font-mono text-slate-600 dark:text-slate-300">
                      <span className="truncate text-slate-400 dark:text-slate-500">{oldVal}</span>
                      <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                      <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {newVal}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span className={isPending ? 'text-amber-500' : 'text-emerald-500'}>
                        {isPending ? 'Pending review' : conf.resolution_status}
                      </span>
                      <span className="tabular-nums">
                        {Math.round(conf.confidence * 100)}% conf
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Signature Stage: OLD MEMORY -> NEW INFORMATION -> AI DECISION */}
          {activeConflict && (
            <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
              {/* Top Meta Strip */}
              <div className="px-6 py-4 border-b border-slate-200 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  {activeConflict.resolution_status === 'PENDING' ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Pending Verification
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {activeConflict.resolution_status}
                    </span>
                  )}
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {activeConflict.conflict_type}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                  {activeConflict.conflict_id}
                </span>
              </div>

              {/* 3-Step Visual Chain: OLD MEMORY -> NEW INFORMATION -> AI DECISION */}
              <div className="p-6 space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-stretch">
                  {/* OLD MEMORY */}
                  <div className="md:col-span-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#090B10] p-4 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Old Memory
                      </div>
                      <div className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {activeConflict.existing_memory?.object ?? activeConflict.existing_memory_id}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {activeConflict.existing_memory?.subject} ·{' '}
                        {activeConflict.existing_memory?.predicate}
                      </div>
                    </div>

                    {activeConflict.existing_memory && (
                      <div className="pt-2.5 border-t border-slate-200 dark:border-white/[0.06] text-[11px] font-mono text-slate-500 dark:text-slate-400 space-y-1">
                        <div className="truncate">
                          {activeConflict.existing_memory.source_id}
                        </div>
                        <div className="tabular-nums">
                          {activeConflict.existing_memory.valid_from.slice(0, 10)} →{' '}
                          {activeConflict.existing_memory.valid_to
                            ? activeConflict.existing_memory.valid_to.slice(0, 10)
                            : 'Present'}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Connector 1 */}
                  <div className="hidden md:flex md:col-span-1 items-center justify-center text-slate-400 dark:text-slate-600">
                    <ArrowRight className="w-4 h-4" />
                  </div>

                  {/* NEW INFORMATION */}
                  <div className="md:col-span-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#090B10] p-4 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                        New Information
                      </div>
                      <div className="text-base font-semibold text-slate-950 dark:text-white leading-snug">
                        {activeConflict.candidate_payload.object}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {activeConflict.candidate_payload.subject} ·{' '}
                        {activeConflict.candidate_payload.predicate}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-slate-200 dark:border-white/[0.06] text-[11px] font-mono text-slate-500 dark:text-slate-400 space-y-1">
                      <div className="truncate">
                        {activeConflict.candidate_payload.source_id}
                      </div>
                      <div className="tabular-nums">
                        {activeConflict.candidate_payload.valid_from.slice(0, 10)} → Present
                      </div>
                    </div>
                  </div>

                  {/* Connector 2 */}
                  <div className="hidden md:flex md:col-span-1 items-center justify-center text-slate-400 dark:text-slate-600">
                    <ArrowRight className="w-4 h-4" />
                  </div>

                  {/* AI DECISION */}
                  {(() => {
                    const ds = DECISION_STYLE[activeConflict.recommended_decision];
                    return (
                      <div className="md:col-span-3 rounded-xl border border-slate-200 dark:border-white/[0.09] bg-slate-50/70 dark:bg-[#090B10] p-4 flex flex-col justify-between space-y-3">
                        <div className="space-y-2">
                          <div className="text-[11px] font-mono text-violet-600 dark:text-violet-400">
                            AI Decision
                          </div>
                          <div>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-mono text-xs font-semibold ${ds.cls}`}
                            >
                              {ds.icon}
                              {ds.label}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-slate-200 dark:border-white/[0.06] text-[11px] font-mono text-slate-500 dark:text-slate-400 space-y-1">
                          <div className="truncate">{activeConflict.reasoning_mode}</div>
                          <div className="tabular-nums">
                            Confidence {(activeConflict.confidence * 100).toFixed(0)}%
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* AI Reasoning Explanation */}
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/60 dark:bg-[#090B10] px-4 py-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Reasoning Explanation:{' '}
                  </span>
                  {activeConflict.explanation}
                </div>

                {/* Provenance & Signal Comparison Matrix */}
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-white/[0.06] rounded-xl border border-slate-200 dark:border-white/[0.07]">
                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Decision Confidence
                    </div>
                    <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {(activeConflict.confidence * 100).toFixed(0)}%
                    </div>
                    <div className="h-1 w-full rounded-full bg-slate-200 dark:bg-white/[0.07] overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rounded-full"
                        style={{ width: `${Math.round(activeConflict.confidence * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Source Reliability
                    </div>
                    <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {activeConflict.existing_memory
                        ? `${activeConflict.existing_memory.source_reliability.toFixed(2)} vs ${activeConflict.candidate_payload.source_reliability.toFixed(2)}`
                        : activeConflict.candidate_payload.source_reliability.toFixed(2)}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {activeConflict.candidate_payload.source_type}
                    </div>
                  </div>

                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      NLI & Similarity
                    </div>
                    <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {activeConflict.nli_label} ({activeConflict.nli_score.toFixed(2)})
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      Semantic sim {activeConflict.semantic_similarity.toFixed(2)}
                    </div>
                  </div>

                  <div className="p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Context Scope
                    </div>
                    <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {activeConflict.candidate_payload.context}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {activeConflict.candidate_payload.verification_status}
                    </div>
                  </div>
                </div>

                {/* Human Verification Actions */}
                {activeConflict.resolution_status === 'PENDING' ? (
                  <div className="pt-4 border-t border-slate-200 dark:border-white/[0.06] space-y-3">
                    <input
                      type="text"
                      value={notes[activeConflict.conflict_id] ?? ''}
                      onChange={(e) =>
                        setNotes((prev) => ({
                          ...prev,
                          [activeConflict.conflict_id]: e.target.value,
                        }))
                      }
                      placeholder="Add optional verification rationale to audit history..."
                      aria-label="Verification note"
                      className="w-full px-3.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500/70"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={actingId === activeConflict.conflict_id}
                        onClick={() => handleResolve(activeConflict.conflict_id, 'APPROVE_UPDATE')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Approve Update
                      </button>
                      <button
                        type="button"
                        disabled={actingId === activeConflict.conflict_id}
                        onClick={() => handleResolve(activeConflict.conflict_id, 'COEXIST')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-violet-300 dark:border-violet-500/35 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-500/10 text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        Allow Coexistence
                      </button>
                      <button
                        type="button"
                        disabled={actingId === activeConflict.conflict_id}
                        onClick={() => handleResolve(activeConflict.conflict_id, 'KEEP_EXISTING')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.09] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.04] text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Keep Existing
                      </button>
                      <button
                        type="button"
                        disabled={actingId === activeConflict.conflict_id}
                        onClick={() => handleResolve(activeConflict.conflict_id, 'REJECT')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-200 dark:border-rose-500/35 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject Claim
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-4 border-t border-slate-200 dark:border-white/[0.06] flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      Resolved by{' '}
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {activeConflict.resolved_by}
                      </span>{' '}
                      {activeConflict.resolved_at
                        ? `on ${activeConflict.resolved_at.slice(0, 19).replace('T', ' ')}`
                        : ''}
                    </span>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
