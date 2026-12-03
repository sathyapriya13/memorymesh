import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  LayoutList,
  LayoutGrid,
  ArrowUpDown,
  GitBranch,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, type EnrichedConflict } from '../api/client';
import type {
  GraphEdgeRecord,
  MemoryRecord,
  MemoryStatus,
  VerificationStatus,
} from '../types/memory';

interface MemoryExplorerPageProps {
  refreshTrigger: number;
  initialSearch?: string;
  initialMemoryId?: string | null;
  onChanged: () => void;
}

type SortOption = 'date_desc' | 'date_asc' | 'confidence_desc' | 'confidence_asc';

export const MemoryExplorerPage: React.FC<MemoryExplorerPageProps> = ({
  refreshTrigger,
  initialSearch = '',
  initialMemoryId = null,
  onChanged,
}) => {
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [graphEdges, setGraphEdges] = useState<GraphEdgeRecord[]>([]);
  const [conflicts, setConflicts] = useState<EnrichedConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState(initialSearch);
  const [entityFilter, setEntityFilter] = useState('');
  const [attributeFilter, setAttributeFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('date_desc');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');

  const [selected, setSelected] = useState<MemoryRecord | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const appliedMemoryIdRef = React.useRef<string | null>(null);

  useEffect(() => {
    setSearch(initialSearch);
  }, [initialSearch]);

  useEffect(() => {
    if (initialMemoryId && memories.length > 0 && appliedMemoryIdRef.current !== initialMemoryId) {
      const target = memories.find((m) => m.memory_id === initialMemoryId);
      if (target) {
        setSelected(target);
        appliedMemoryIdRef.current = initialMemoryId;
      }
    }
  }, [initialMemoryId, memories]);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, graphRes, confRes] = await Promise.all([
        api.listMemories({
          search: search || undefined,
          entity: entityFilter || undefined,
          source: sourceFilter || undefined,
          status: statusFilter !== 'ALL' ? statusFilter : undefined,
          date_from: dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`).toISOString() : undefined,
        }),
        api.getGraph(),
        api.listConflicts(),
      ]);
      setMemories(res.memories);
      setGraphEdges(graphRes.edges);
      setConflicts(confRes.conflicts);
      setSelected((prev) => {
        if (initialMemoryId && appliedMemoryIdRef.current !== initialMemoryId) {
          const seeded = res.memories.find((m) => m.memory_id === initialMemoryId);
          if (seeded) {
            appliedMemoryIdRef.current = initialMemoryId;
            return seeded;
          }
        }
        return prev ? res.memories.find((m) => m.memory_id === prev.memory_id) ?? null : null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load memories');
    } finally {
      setLoading(false);
    }
  }, [search, entityFilter, sourceFilter, statusFilter, dateFrom, initialMemoryId]);

  useEffect(() => {
    loadMemories();
  }, [loadMemories, refreshTrigger]);

  const uniqueAttributes = useMemo(() => {
    const set = new Set(memories.map((m) => m.predicate).filter(Boolean));
    return Array.from(set).sort();
  }, [memories]);

  const filteredAndSortedMemories = useMemo(() => {
    const filtered = attributeFilter
      ? memories.filter((m) =>
          m.predicate.toLowerCase().includes(attributeFilter.toLowerCase())
        )
      : memories;

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'date_asc':
          return Date.parse(a.recorded_at) - Date.parse(b.recorded_at);
        case 'confidence_desc':
          return b.confidence_score - a.confidence_score;
        case 'confidence_asc':
          return a.confidence_score - b.confidence_score;
        case 'date_desc':
        default:
          return Date.parse(b.recorded_at) - Date.parse(a.recorded_at);
      }
    });
  }, [memories, attributeFilter, sortBy]);

  const handleMarkVerified = async (mem: MemoryRecord) => {
    setSavingId(mem.memory_id);
    try {
      const updated = await api.updateMemory(mem.memory_id, {
        verification_status: 'EXPLICITLY_VERIFIED' as VerificationStatus,
        confidence_score: Math.max(mem.confidence_score, 0.95),
      });
      setSelected(updated);
      await loadMemories();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update memory');
    } finally {
      setSavingId(null);
    }
  };

  const selectedRelationships = useMemo(() => {
    if (!selected) return { edges: [] as GraphEdgeRecord[], relatedConflicts: [] as EnrichedConflict[] };
    const edges = graphEdges.filter(
      (e) =>
        e.source_node_id.includes(selected.memory_id) ||
        e.target_node_id.includes(selected.memory_id)
    );
    const relatedConflicts = conflicts.filter(
      (c) =>
        c.existing_memory_id === selected.memory_id ||
        c.candidate_memory_id === selected.memory_id
    );
    return { edges, relatedConflicts };
  }, [selected, graphEdges, conflicts]);

  const hasActiveFilters = Boolean(
    search || entityFilter || attributeFilter || sourceFilter || dateFrom || statusFilter !== 'ALL'
  );

  const clearFilters = () => {
    setSearch('');
    setEntityFilter('');
    setAttributeFilter('');
    setSourceFilter('');
    setDateFrom('');
    setStatusFilter('ALL');
  };

  const statusDisplay = (status: MemoryStatus) => {
    switch (status) {
      case 'ACTIVE':
        return {
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />,
          cls: 'text-emerald-600 dark:text-emerald-400',
          label: 'Active',
        };
      case 'HISTORICAL':
        return {
          icon: <Clock className="w-3.5 h-3.5 text-slate-400" />,
          cls: 'text-slate-500 dark:text-slate-400',
          label: 'Historical',
        };
      case 'DISPUTED':
        return {
          icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />,
          cls: 'text-amber-600 dark:text-amber-400',
          label: 'Disputed',
        };
      case 'REJECTED':
        return {
          icon: <XCircle className="w-3.5 h-3.5 text-rose-500" />,
          cls: 'text-rose-600 dark:text-rose-400',
          label: 'Rejected',
        };
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
            Memory Store
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Search, filter, and inspect active, historical, and disputed bitemporal facts
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Sort memories"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] text-slate-800 dark:text-slate-200"
            >
              <option value="date_desc">Newest Recorded</option>
              <option value="date_asc">Oldest Recorded</option>
              <option value="confidence_desc">Highest Confidence</option>
              <option value="confidence_asc">Lowest Confidence</option>
            </select>
          </div>

          <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-[#11141C] border border-slate-200 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-[#1A1F2B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              aria-label="Cards view"
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'cards'
                  ? 'bg-white dark:bg-[#1A1F2B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Cards
            </button>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subject, attribute, value..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
            />
          </div>

          <input
            type="text"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            placeholder="Entity (e.g. Server A)"
            aria-label="Filter by entity"
            className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
          />

          <select
            value={attributeFilter}
            onChange={(e) => setAttributeFilter(e.target.value)}
            aria-label="Filter by attribute"
            className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
          >
            <option value="">All Attributes</option>
            {uniqueAttributes.map((attr) => (
              <option key={attr} value={attr}>
                {attr}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            placeholder="Source ID or type"
            aria-label="Filter by source"
            className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
          />

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Valid from date filter"
            className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.07]">
              {['ALL', 'ACTIVE', 'HISTORICAL', 'DISPUTED', 'REJECTED'].map((st) => (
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

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md border border-slate-200 dark:border-white/[0.08]"
              >
                <X className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>

          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {filteredAndSortedMemories.length} records
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Table / Cards */}
        <div className="xl:col-span-2">
          {viewMode === 'table' ? (
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#090B10] text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Subject · Attribute</th>
                      <th className="py-2.5 px-4">Value</th>
                      <th className="py-2.5 px-4">Context · Source</th>
                      <th className="py-2.5 px-4">Validity Window</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Conf.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/[0.05] text-xs">
                    {loading ? (
                      Array.from({ length: 5 }).map((_, i) => (
                        <tr key={i}>
                          <td colSpan={6} className="py-3 px-4">
                            <div className="h-4 rounded bg-slate-100 dark:bg-white/[0.04] mm-skeleton" />
                          </td>
                        </tr>
                      ))
                    ) : filteredAndSortedMemories.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-12 px-4 text-center text-slate-500 dark:text-slate-400"
                        >
                          No memories match your active filters.
                        </td>
                      </tr>
                    ) : (
                      filteredAndSortedMemories.map((mem) => {
                        const st = statusDisplay(mem.memory_status);
                        const isSelected = selected?.memory_id === mem.memory_id;
                        return (
                          <tr
                            key={mem.memory_id}
                            onClick={() => setSelected(mem)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-50/70 dark:bg-white/[0.05]'
                                : 'hover:bg-slate-50 dark:hover:bg-white/[0.02]'
                            }`}
                          >
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {mem.subject}
                              </div>
                              <div className="font-mono text-slate-500 dark:text-slate-400">
                                {mem.predicate}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 max-w-[180px] truncate">
                              {mem.object}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-mono text-slate-700 dark:text-slate-300">
                                {mem.context}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[150px]">
                                {mem.source_id}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {mem.valid_from.slice(0, 10)} →{' '}
                              {mem.valid_to ? mem.valid_to.slice(0, 10) : 'Present'}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1.5 font-medium ${st.cls}`}>
                                {st.icon}
                                {st.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {mem.confidence_score.toFixed(2)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-36 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] mm-skeleton"
                />
              ))}
            </div>
          ) : filteredAndSortedMemories.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-12 text-center text-xs text-slate-500 dark:text-slate-400">
              No memories match your active filters.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredAndSortedMemories.map((mem) => {
                const st = statusDisplay(mem.memory_status);
                const isSelected = selected?.memory_id === mem.memory_id;
                return (
                  <button
                    key={mem.memory_id}
                    type="button"
                    onClick={() => setSelected(mem)}
                    className={`text-left rounded-xl border p-4 space-y-3 transition-colors ${
                      isSelected
                        ? 'border-blue-500/70 bg-blue-50/40 dark:bg-white/[0.05]'
                        : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] hover:border-slate-300 dark:hover:border-white/15'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {mem.subject} · {mem.predicate}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                          {mem.object}
                        </div>
                      </div>
                      <span className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${st.cls}`}>
                        {st.icon}
                        {st.label}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {mem.raw_statement}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-white/[0.06] text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span>
                        {mem.context} · {mem.source_id}
                      </span>
                      <span className="tabular-nums">
                        {mem.confidence_score.toFixed(2)} · {mem.valid_from.slice(0, 10)} →{' '}
                        {mem.valid_to ? mem.valid_to.slice(0, 10) : 'Present'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Inspector Panel */}
        <aside className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] p-5 space-y-4 sticky top-20">
          {selected ? (
            <>
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-white/[0.06]">
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {selected.memory_id}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                    {selected.subject} · {selected.object}
                  </h3>
                  <div className="text-xs font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                    {selected.predicate} ({selected.context})
                  </div>
                </div>
                {selected.verification_status !== 'EXPLICITLY_VERIFIED' &&
                  selected.memory_status === 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={() => handleMarkVerified(selected)}
                      disabled={savingId === selected.memory_id}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {savingId === selected.memory_id ? 'Saving...' : 'Verify'}
                    </button>
                  )}
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.06] p-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {selected.raw_statement}
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs pt-2 border-t border-slate-200 dark:border-white/[0.06]">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Status</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                    {selected.memory_status}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Confidence</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {(selected.confidence_score * 100).toFixed(0)}% ({selected.confidence_score.toFixed(2)})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Verification</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 break-all">
                    {selected.verification_status}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Reliability</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {selected.source_reliability.toFixed(2)} ({selected.source_type})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Source ID</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 break-all">
                    {selected.source_id}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Recorded At</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {selected.recorded_at.slice(0, 19).replace('T', ' ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Valid From</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {selected.valid_from.slice(0, 10)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Valid To</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {selected.valid_to ? selected.valid_to.slice(0, 10) : 'Present'}
                  </dd>
                </div>
              </dl>

              {selected.supersedes_memory_id && (
                <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06] text-xs flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Supersedes:</span>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = memories.find(
                        (m) => m.memory_id === selected.supersedes_memory_id
                      );
                      if (prev) setSelected(prev);
                    }}
                    className="font-mono text-blue-600 dark:text-blue-400 hover:underline truncate"
                  >
                    {selected.supersedes_memory_id}
                  </button>
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06] space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <GitBranch className="w-3.5 h-3.5 text-violet-500" />
                  Relationships ({selectedRelationships.edges.length + selectedRelationships.relatedConflicts.length})
                </div>

                {selectedRelationships.edges.length === 0 &&
                selectedRelationships.relatedConflicts.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No graph edges linked directly to this memory record.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {selectedRelationships.edges.map((edge) => (
                      <div
                        key={edge.edge_id}
                        className="px-2.5 py-1.5 rounded bg-slate-50 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.06] font-mono text-[11px]"
                      >
                        <span className="font-semibold text-violet-600 dark:text-violet-400">
                          {edge.relation_type}
                        </span>
                        <div className="text-slate-500 dark:text-slate-400 truncate">
                          {edge.source_node_id} → {edge.target_node_id}
                        </div>
                      </div>
                    ))}
                    {selectedRelationships.relatedConflicts.map((conf) => (
                      <div
                        key={conf.conflict_id}
                        className="px-2.5 py-1.5 rounded bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 font-mono text-[11px]"
                      >
                        <span className="font-semibold text-amber-600 dark:text-amber-400">
                          CONFLICT ({conf.resolution_status})
                        </span>
                        <div className="text-slate-600 dark:text-slate-300 truncate">
                          {conf.conflict_type} · {conf.candidate_payload.object}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06]">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reasoning Summary
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {selected.decision_explanation}
                </p>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              Select a memory record to inspect bitemporal validity, provenance, and graph relationships.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
