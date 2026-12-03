import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Clock,
  GitCommitHorizontal,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  CalendarRange,
} from 'lucide-react';
import { api } from '../api/client';
import type { MemoryRecord, MemoryStatus, TimelineEventRecord } from '../types/memory';

interface TimelinePageProps {
  refreshTrigger: number;
  initialSubject?: string;
}

export const TimelinePage: React.FC<TimelinePageProps> = ({
  refreshTrigger,
  initialSubject = '',
}) => {
  const [subjectFilter, setSubjectFilter] = useState(initialSubject);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MemoryStatus>('ALL');
  const [events, setEvents] = useState<TimelineEventRecord[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSubject) {
      setSubjectFilter(initialSubject);
    }
  }, [initialSubject]);

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTimeline(subjectFilter || undefined);
      setEvents(res.events);
      setMemories(res.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load timeline');
    } finally {
      setLoading(false);
    }
  }, [subjectFilter]);

  useEffect(() => {
    loadTimeline();
  }, [loadTimeline, refreshTrigger]);

  const filteredMemories = useMemo(() => {
    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00.000Z`) : null;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999Z`) : null;

    return memories.filter((m) => {
      if (statusFilter !== 'ALL' && m.memory_status !== statusFilter) return false;
      const startMs = Date.parse(m.valid_from);
      const endMs = m.valid_to ? Date.parse(m.valid_to) : Number.MAX_SAFE_INTEGER;
      if (fromMs !== null && endMs < fromMs) return false;
      if (toMs !== null && startMs > toMs) return false;
      return true;
    });
  }, [memories, dateFrom, dateTo, statusFilter]);

  const filteredEvents = useMemo(() => {
    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00.000Z`) : null;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999Z`) : null;

    return events.filter((evt) => {
      const validMs = Date.parse(evt.valid_from);
      if (fromMs !== null && validMs < fromMs) return false;
      if (toMs !== null && validMs > toMs) return false;
      return true;
    });
  }, [events, dateFrom, dateTo]);

  const groupedBySubject = useMemo(() => {
    return filteredMemories.reduce<Record<string, MemoryRecord[]>>((acc, m) => {
      if (!acc[m.subject]) acc[m.subject] = [];
      acc[m.subject].push(m);
      return acc;
    }, {});
  }, [filteredMemories]);

  // Compute global valid-time range for horizontal bitemporal span bars
  const timeBounds = useMemo(() => {
    if (filteredMemories.length === 0) return { minMs: 0, maxMs: 1 };
    let minMs = Infinity;
    let maxMs = -Infinity;
    const nowMs = Date.now();
    for (const m of filteredMemories) {
      const start = Date.parse(m.valid_from);
      const end = m.valid_to ? Date.parse(m.valid_to) : nowMs;
      if (start < minMs) minMs = start;
      if (end > maxMs) maxMs = end;
    }
    if (maxMs <= minMs) maxMs = minMs + 86_400_000;
    return { minMs, maxMs };
  }, [filteredMemories]);

  const statusMeta = (status: MemoryStatus) => {
    switch (status) {
      case 'ACTIVE':
        return {
          label: 'Active',
          cls: 'text-emerald-600 dark:text-emerald-400',
          barCls: 'bg-emerald-500/20 border-emerald-500/45',
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />,
        };
      case 'HISTORICAL':
        return {
          label: 'Historical',
          cls: 'text-slate-500 dark:text-slate-400',
          barCls: 'bg-slate-400/15 border-dashed border-slate-400/40 dark:border-slate-600',
          icon: <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />,
        };
      case 'DISPUTED':
        return {
          label: 'Disputed',
          cls: 'text-amber-600 dark:text-amber-400',
          barCls: 'bg-amber-500/15 border-amber-500/45',
          icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />,
        };
      case 'REJECTED':
        return {
          label: 'Rejected',
          cls: 'text-rose-600 dark:text-rose-400',
          barCls: 'bg-rose-500/15 border-rose-500/45',
          icon: <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />,
        };
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
            Memory Timeline
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Track bitemporal validity windows, migrations, corrections, and chronological state transitions
          </p>
        </div>

        <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          {filteredMemories.length} intervals · {filteredEvents.length} events
        </span>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <input
              type="text"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              placeholder="Filter by entity (e.g. Server A, Gateway Service)..."
              className="w-full max-w-xs px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
            />
            {['', 'Server A', 'Gateway Service', 'Project Atlas'].map((preset) => (
              <button
                key={preset || 'all'}
                type="button"
                onClick={() => setSubjectFilter(preset)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  subjectFilter === preset
                    ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {preset || 'All Entities'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.07]">
            {(['ALL', 'ACTIVE', 'HISTORICAL', 'DISPUTED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === st
                    ? 'bg-white dark:bg-[#1A1F2B] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {st === 'ALL' ? 'All' : st}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-white/[0.06] text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <CalendarRange className="w-3.5 h-3.5" />
            Valid Range:
          </span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Valid from date"
            className="px-2.5 py-1 text-xs font-mono rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100"
          />
          <span className="text-slate-400">→</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Valid to date"
            className="px-2.5 py-1 text-xs font-mono rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100"
          />
          {(dateFrom || dateTo || subjectFilter || statusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSubjectFilter('');
                setDateFrom('');
                setDateTo('');
                setStatusFilter('ALL');
              }}
              className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04]"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Horizontal Bitemporal Lifespans per Entity */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Bitemporal Validity Windows
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Horizontal span of valid time vs transaction recording date per entity
            </p>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 text-emerald-500">
              <CheckCircle2 className="w-3 h-3" /> Active
            </span>
            <span className="inline-flex items-center gap-1 text-slate-400">
              <Clock className="w-3 h-3" /> Historical
            </span>
            <span className="inline-flex items-center gap-1 text-amber-500">
              <AlertTriangle className="w-3 h-3" /> Disputed
            </span>
          </div>
        </div>

        {loading ? (
          <div className="p-6">
            <div className="h-36 rounded-lg bg-slate-100 dark:bg-white/[0.04] mm-skeleton" />
          </div>
        ) : Object.keys(groupedBySubject).length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No bitemporal intervals match the active filters.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
            {Object.entries(groupedBySubject).map(([subject, list]) => {
              const sorted = [...list].sort(
                (a, b) => Date.parse(a.valid_from) - Date.parse(b.valid_from)
              );
              const totalSpan = timeBounds.maxMs - timeBounds.minMs;
              return (
                <div key={subject} className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      {subject}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {sorted.length} state(s)
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {sorted.map((m) => {
                      const sm = statusMeta(m.memory_status);
                      const startMs = Date.parse(m.valid_from);
                      const endMs = m.valid_to ? Date.parse(m.valid_to) : timeBounds.maxMs;
                      const leftPct = Math.max(
                        0,
                        Math.min(88, ((startMs - timeBounds.minMs) / totalSpan) * 100)
                      );
                      const widthPct = Math.max(
                        12,
                        Math.min(100 - leftPct, ((endMs - startMs) / totalSpan) * 100)
                      );

                      return (
                        <div key={m.memory_id} className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              {sm.icon}
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {m.object}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {m.predicate} · {m.context}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              <span>
                                Valid {m.valid_from.slice(0, 10)} →{' '}
                                {m.valid_to ? m.valid_to.slice(0, 10) : 'Present'}
                              </span>
                              <span>Tx {m.recorded_at.slice(0, 10)}</span>
                            </div>
                          </div>

                          {/* Horizontal timeline track */}
                          <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-[#090B10] relative overflow-hidden">
                            <div
                              className={`absolute top-0 bottom-0 rounded-full border ${sm.barCls}`}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Vertical Chronological Spine */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Chronological Evolution Log
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Ordered audit trail of creations, superseding updates, context branches, and conflict flags
          </p>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No timeline events match the active filter.
          </div>
        ) : (
          <div className="relative pl-6 space-y-5 before:content-[''] before:absolute before:left-[9px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200 dark:before:bg-white/[0.08]">
            {filteredEvents.map((evt) => (
              <div key={evt.event_id} className="relative flex flex-wrap items-start justify-between gap-4">
                <span className="absolute -left-6 top-1 w-[19px] h-[19px] rounded-full bg-white dark:bg-[#11141C] border border-slate-300 dark:border-white/[0.14] flex items-center justify-center">
                  <GitCommitHorizontal className="w-3 h-3 text-blue-500" />
                </span>

                <div className="space-y-1 min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    {evt.summary}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {evt.event_type} · {evt.subject} · {evt.source_id}
                  </div>
                </div>

                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Valid {evt.valid_from.slice(0, 10)} · Tx {evt.recorded_at.slice(0, 10)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
