import React, { useEffect, useState } from 'react';
import { X, Play, CheckCircle2, AlertTriangle, GitBranch, XCircle, Plus } from 'lucide-react';
import { api } from '../api/client';
import type { ProcessMemoryResult, SourceType } from '../types/memory';

interface IngestModalProps {
  open: boolean;
  initialMode?: 'single' | 'batch';
  onClose: () => void;
  onProcessed: () => void;
}

const PRESETS: Array<{
  label: string;
  statement: string;
  source_id: string;
  source_type: SourceType;
  valid_from: string;
  context?: string;
}> = [
  {
    label: 'Server A · Python 3.10',
    statement: 'Server A uses Python 3.10.',
    source_id: 'ops_inventory_2026_01',
    source_type: 'verified_ops_log',
    valid_from: '2026-01-05',
  },
  {
    label: 'Server A · Migrated to 3.12',
    statement: 'Server A migrated to Python 3.12 on February 15.',
    source_id: 'ci_cd_release_log_feb15',
    source_type: 'verified_ops_log',
    valid_from: '2026-02-15',
  },
  {
    label: 'Unverified · Python 3.11',
    statement: 'Server A uses Python 3.11.',
    source_id: 'unverified_chat_rumor',
    source_type: 'unverified_source',
    valid_from: '2026-02-20',
  },
  {
    label: 'Coexist · Testing Sandbox',
    statement: 'Gateway Service uses Python 3.12 in testing.',
    source_id: 'qa_sandbox_manifest',
    source_type: 'verified_ops_log',
    valid_from: '2026-02-01',
    context: 'testing',
  },
  {
    label: 'Stale Claim · Still 3.10',
    statement: 'The production server still uses Python 3.10.',
    source_id: 'april_support_thread',
    source_type: 'user_statement',
    valid_from: '2026-04-02',
  },
];

export const IngestModal: React.FC<IngestModalProps> = ({
  open,
  initialMode = 'single',
  onClose,
  onProcessed,
}) => {
  const [mode, setMode] = useState<'single' | 'batch'>(initialMode);
  const [statement, setStatement] = useState('');
  const [batchText, setBatchText] = useState(
    'Payments API uses PostgreSQL 15 in production.\nPayments API uses PostgreSQL 16 in testing.\nPayments API deadline moved to April 20 on March 2.'
  );
  const [sourceId, setSourceId] = useState('ops_manual_console');
  const [sourceType, setSourceType] = useState<SourceType>('user_statement');
  const [context, setContext] = useState('');
  const [validFrom, setValidFrom] = useState('2026-03-01');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProcessMemoryResult | null>(null);
  const [batchResults, setBatchResults] = useState<ProcessMemoryResult[]>([]);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
    }
  }, [open, initialMode]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    setBatchResults([]);

    try {
      const isoDate = validFrom
        ? new Date(`${validFrom}T00:00:00.000Z`).toISOString()
        : undefined;

      if (mode === 'single') {
        if (!statement.trim()) return;
        const res = await api.processMemory({
          statement: statement.trim(),
          source_id: sourceId.trim() || undefined,
          source_type: sourceType,
          context: context.trim() || undefined,
          valid_from: isoDate,
        });
        setResult(res);
      } else {
        const lines = batchText
          .split(/\n+/)
          .map((l) => l.trim())
          .filter((l) => l.length >= 3);
        if (lines.length === 0) {
          throw new Error('Enter at least one statement line to ingest.');
        }
        const collected: ProcessMemoryResult[] = [];
        for (const line of lines) {
          const res = await api.processMemory({
            statement: line,
            source_id: sourceId.trim() || 'conversation_transcript',
            source_type: sourceType,
            context: context.trim() || undefined,
            valid_from: isoDate,
          });
          collected.push(res);
        }
        setBatchResults(collected);
      }

      onProcessed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process memory');
    } finally {
      setLoading(false);
    }
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setMode('single');
    setStatement(p.statement);
    setSourceId(p.source_id);
    setSourceType(p.source_type);
    setValidFrom(p.valid_from);
    setContext(p.context ?? '');
    setResult(null);
    setBatchResults([]);
    setError(null);
  };

  const decisionBadge = (d: ProcessMemoryResult['decision']) => {
    switch (d) {
      case 'ADD':
      case 'COEXIST':
        return {
          cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30',
          icon: <Plus className="w-3.5 h-3.5" />,
        };
      case 'UPDATE':
        return {
          cls: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30',
          icon: <GitBranch className="w-3.5 h-3.5" />,
        };
      case 'VERIFY':
        return {
          cls: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30',
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
        };
      case 'REJECT':
        return {
          cls: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30',
          icon: <XCircle className="w-3.5 h-3.5" />,
        };
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11141C] shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-white/[0.07]">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
              {mode === 'single' ? 'Process Memory Statement' : 'Ingest Conversation'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Extraction, conflict evaluation, provenance scoring, and bitemporal persistence
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.07] w-fit">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === 'single'
                  ? 'bg-white dark:bg-[#191E2A] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Single Statement
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === 'batch'
                  ? 'bg-white dark:bg-[#191E2A] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Ingest Conversation
            </button>
          </div>

          {mode === 'single' ? (
            <>
              <div>
                <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Quick Presets
                </span>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-700 dark:text-slate-300 hover:border-blue-500/60 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="memory-statement"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Statement
                </label>
                <textarea
                  id="memory-statement"
                  rows={2}
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
                  placeholder="e.g. Server A migrated to Python 3.12 on February 15."
                  className="w-full rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#090B10] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
                  required
                />
              </div>
            </>
          ) : (
            <div>
              <label
                htmlFor="conversation-batch"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Conversation Transcript (one statement per line)
              </label>
              <textarea
                id="conversation-batch"
                rows={4}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder="Enter one factual claim or update per line..."
                className="w-full rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#090B10] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
                required
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="source-type"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Source Type
              </label>
              <select
                id="source-type"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as SourceType)}
                className="w-full rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#090B10] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
              >
                <option value="verified_ops_log">Verified Ops Log (0.96)</option>
                <option value="official_docs">Official Docs (0.94)</option>
                <option value="automated_telemetry">Automated Telemetry (0.90)</option>
                <option value="user_statement">User Statement (0.78)</option>
                <option value="inferred_synthesis">Inferred Synthesis (0.68)</option>
                <option value="chat_report">Chat Report (0.60)</option>
                <option value="unverified_source">Unverified Source (0.32)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="source-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Source Identifier
              </label>
              <input
                id="source-id"
                type="text"
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#090B10] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
              />
            </div>

            <div>
              <label
                htmlFor="valid-from"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Valid From Date
              </label>
              <input
                id="valid-from"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#090B10] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
              />
            </div>

            <div>
              <label
                htmlFor="context-scope"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Context Scope (optional)
              </label>
              <input
                id="context-scope"
                type="text"
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder="Auto-detected or production / testing"
                className="w-full rounded-lg border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#090B10] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={loading || (mode === 'single' ? !statement.trim() : !batchText.trim())}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-600 text-white disabled:opacity-50 transition-all whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {loading
                ? 'Processing...'
                : mode === 'single'
                  ? 'Run 12-Node Pipeline'
                  : 'Ingest Conversation'}
            </button>
          </div>

          {result && (
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${decisionBadge(result.decision).cls}`}
                  >
                    {decisionBadge(result.decision).icon}
                    {result.decision}
                  </span>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {result.latency_ms} ms · {result.reasoning_mode}
                  </span>
                </div>
                {result.memory && (
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {result.memory.memory_id}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {result.explanation}
              </p>
              <div className="border-t border-slate-200 dark:border-white/[0.07] pt-2.5">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Workflow Execution Trace ({result.trace.length} nodes)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {result.trace.map((step) => (
                    <div
                      key={step.node}
                      className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded bg-white dark:bg-[#11141C] border border-slate-200/80 dark:border-white/[0.06]"
                    >
                      <span className="inline-flex items-center gap-1.5 font-mono text-slate-700 dark:text-slate-300 truncate">
                        <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                        {step.node}
                      </span>
                      <span className="font-mono text-slate-400 shrink-0">
                        {step.duration_ms}ms
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {batchResults.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Processed {batchResults.length} Statements
              </div>
              {batchResults.map((br) => (
                <div
                  key={br.run_id}
                  className="rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono font-semibold ${decisionBadge(br.decision).cls}`}
                    >
                      {br.decision}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {br.memory?.memory_id ?? br.run_id} · {br.latency_ms}ms
                    </span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300">{br.explanation}</p>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
