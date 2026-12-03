import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  AlertTriangle,
  FileText,
  Trash2,
  Sparkles,
  Clock,
  CheckCircle2,
  ShieldCheck,
  GitCompare,
  History,
  Database,
  ChevronDown,
  ChevronUp,
  Check,
  X,
  Info,
  Plus,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ChatResponsePayload,
  SourceType,
  StructuredMemoryAnswer,
  StructuredResolutionConflict,
  VerificationStatus,
} from '../types/memory';

interface QueryOptionsSnapshot {
  context?: string;
  include_historical?: boolean;
  as_of_date?: string;
}

interface ChatTurn {
  id: string;
  question: string;
  response: ChatResponsePayload;
  optionsSnapshot: QueryOptionsSnapshot;
}

interface ChatPageProps {
  onViewMemoryDetails?: (memoryId: string) => void;
  onViewSourceFilter?: (sourceId: string) => void;
  onViewHistory?: (subject: string) => void;
  onReviewConflict?: (conflictId: string) => void;
  onOpenIngest?: () => void;
  onDataMutated?: () => void;
}

const SUGGESTED_QUESTIONS = [
  'Which Python version is currently used by the Production Server?',
  'What did Production Server use in January?',
  'What Python version does Server A currently use?',
  'What version did Server A use before February 15?',
  'What database does Billing Service use?',
  'Are there unresolved contradictions?',
];

function formatHumanDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return 'Unspecified date';
  const parsed = Date.parse(isoOrDate);
  if (Number.isNaN(parsed)) return isoOrDate.slice(0, 10) || 'Unspecified date';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(parsed));
}

function formatSourceType(sourceType: SourceType): string {
  switch (sourceType) {
    case 'verified_ops_log':
      return 'Verified Ops Log';
    case 'official_docs':
      return 'Official Docs';
    case 'user_statement':
      return 'User Statement';
    case 'automated_telemetry':
      return 'Automated Telemetry';
    case 'inferred_synthesis':
      return 'Inferred Synthesis';
    case 'unverified_source':
      return 'Unverified Source';
    case 'chat_report':
      return 'Chat Report';
    default:
      return sourceType;
  }
}

function getVerificationPresentation(
  verificationStatus: VerificationStatus,
  memoryStatus?: StructuredMemoryAnswer['memory_status']
) {
  if (memoryStatus === 'HISTORICAL') {
    return {
      label: 'Historical Memory',
      cls: 'text-slate-600 dark:text-slate-300',
      icon: <Clock className="w-4 h-4 text-slate-400 shrink-0" />,
    };
  }
  if (memoryStatus === 'DISPUTED') {
    return {
      label: 'Disputed Memory',
      cls: 'text-amber-600 dark:text-amber-400',
      icon: <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />,
    };
  }
  switch (verificationStatus) {
    case 'EXPLICITLY_VERIFIED':
      return {
        label: 'Verified Memory',
        cls: 'text-emerald-600 dark:text-emerald-400',
        icon: <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />,
      };
    case 'USER_PROVIDED':
      return {
        label: 'User-Provided Active',
        cls: 'text-blue-600 dark:text-blue-400',
        icon: <CheckCircle2 className="w-4 h-4 text-blue-500 shrink-0" />,
      };
    case 'INFERRED':
      return {
        label: 'Inferred Memory',
        cls: 'text-violet-600 dark:text-violet-400',
        icon: <Sparkles className="w-4 h-4 text-violet-500 shrink-0" />,
      };
    case 'PENDING_VERIFICATION':
    case 'UNVERIFIED_CLAIM':
      return {
        label:
          verificationStatus === 'PENDING_VERIFICATION'
            ? 'Pending Verification'
            : 'Unverified Claim',
        cls: 'text-amber-600 dark:text-amber-400',
        icon: <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />,
      };
  }
}

export const ChatPage: React.FC<ChatPageProps> = ({
  onViewMemoryDetails,
  onViewSourceFilter,
  onViewHistory,
  onReviewConflict,
  onOpenIngest,
  onDataMutated,
}) => {
  const [question, setQuestion] = useState('');
  const [contextFilter, setContextFilter] = useState('all');
  const [includeHistorical, setIncludeHistorical] = useState(false);
  const [asOfDate, setAsOfDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [expandedRaw, setExpandedRaw] = useState<Record<string, boolean>>({});
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [turnActionErrors, setTurnActionErrors] = useState<Record<string, string>>({});
  const threadEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (history.length > 0 || loading) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [history, loading]);

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    const optionsSnapshot: QueryOptionsSnapshot = {
      context: contextFilter !== 'all' ? contextFilter : undefined,
      include_historical: includeHistorical,
      as_of_date: asOfDate ? new Date(`${asOfDate}T12:00:00.000Z`).toISOString() : undefined,
    };
    setLoading(true);
    setPendingQuestion(trimmed);
    setError(null);
    try {
      const response = await api.chat({
        question: trimmed,
        ...optionsSnapshot,
      });
      setHistory((prev) => [
        ...prev,
        { id: String(Date.now()), question: trimmed, response, optionsSnapshot },
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant query failed');
    } finally {
      setLoading(false);
      setPendingQuestion(null);
    }
  };

  const handleInlineConflictAction = async (
    turn: ChatTurn,
    conflict: StructuredResolutionConflict,
    action: 'APPROVE_UPDATE' | 'REJECT'
  ) => {
    const key = `${turn.id}:${conflict.conflict_id}:${action}`;
    setResolvingKey(key);
    setTurnActionErrors((prev) => {
      const next = { ...prev };
      delete next[turn.id];
      return next;
    });

    try {
      await api.resolveConflict(conflict.conflict_id, {
        action,
        reviewer: 'AI Assistant Resolution Console',
        note:
          action === 'APPROVE_UPDATE'
            ? `Approved update to ${conflict.value} from resolution card.`
            : `Rejected conflicting claim (${conflict.value}) from resolution card.`,
      });
      onDataMutated?.();
      const updatedResponse = await api.chat({
        question: turn.question,
        ...turn.optionsSnapshot,
      });
      setHistory((prev) =>
        prev.map((item) =>
          item.id === turn.id ? { ...item, response: updatedResponse } : item
        )
      );
    } catch (err) {
      setTurnActionErrors((prev) => ({
        ...prev,
        [turn.id]: err instanceof Error ? err.message : 'Failed to resolve conflict',
      }));
    } finally {
      setResolvingKey(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(question);
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col min-h-[calc(100vh-9.5rem)] justify-between gap-6">
      {/* Top Minimal Header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
            AI Assistant
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Structured, conflict-aware memory resolution with verified provenance and temporal reasoning
          </p>
        </div>

        {history.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setHistory([]);
              setExpandedSources({});
              setExpandedRaw({});
              setTurnActionErrors({});
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      {/* Conversation Feed or Empty State */}
      <div className="flex-1 space-y-6">
        {history.length === 0 && !loading ? (
          <div className="py-10 space-y-6">
            <div className="text-center space-y-2 max-w-md mx-auto">
              <div className="w-10 h-10 rounded-xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#11141C] flex items-center justify-center mx-auto text-blue-500">
                <Sparkles className="w-4 h-4" />
              </div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Ask MemoryMesh
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Inspect resolved answers, active contradictions, decision reasoning steps, and source provenance in one structured view.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-2xl mx-auto">
              {SUGGESTED_QUESTIONS.map((sq) => (
                <button
                  key={sq}
                  type="button"
                  disabled={loading}
                  onClick={() => submitQuestion(sq)}
                  className="text-left px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 hover:text-slate-950 dark:hover:text-white transition-colors"
                >
                  {sq}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {history.map((turn) => {
              const res = turn.response;
              const sr = res.structured_resolution;
              const resolved = sr?.resolved_answer ?? null;
              const conflicts = sr?.conflicts ?? [];
              const reasoningSteps = sr?.reasoning_steps ?? [];
              const supporting = sr?.supporting_memories ?? [];
              const isHistoricalMode =
                res.temporal_intent === 'HISTORICAL' || res.temporal_intent === 'MIGRATION_EVENT';
              const showSourcePanel = Boolean(expandedSources[turn.id]);
              const showRawPanel = Boolean(expandedRaw[turn.id]);
              const verificationMeta = resolved
                ? getVerificationPresentation(resolved.verification_status, resolved.memory_status)
                : null;

              return (
                <div key={turn.id} className="space-y-4">
                  {/* User Question Bubble */}
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 dark:bg-[#1B202C] text-white px-4 py-2.5 text-sm border border-slate-800 dark:border-white/[0.08]">
                      {turn.question}
                    </div>
                  </div>

                  {/* Structured AI Memory Resolution Surface */}
                  <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] overflow-hidden">
                    {/* Resolution Meta Strip */}
                    <div className="px-5 py-3 border-b border-slate-200 dark:border-white/[0.06] bg-slate-50/70 dark:bg-[#0D1017] flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs">
                        {isHistoricalMode ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-violet-600 dark:text-violet-400">
                            <Clock className="w-3.5 h-3.5" />
                            Historical Resolution
                            {res.target_date ? ` · ${formatHumanDate(res.target_date)}` : ''}
                          </span>
                        ) : res.temporal_intent === 'CONFLICT_CHECK' ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
                            <GitCompare className="w-3.5 h-3.5" />
                            Conflict Audit
                          </span>
                        ) : !resolved ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-500 dark:text-slate-400">
                            <Info className="w-3.5 h-3.5" />
                            No Matching Memory
                          </span>
                        ) : conflicts.length > 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Verified Resolution · Conflict Isolated
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Verified Resolution
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {res.reasoning_mode} · {res.latency_ms}ms
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 space-y-6">
                      {/* 1. MAIN ANSWER CARD */}
                      {resolved ? (
                        <section aria-label="Resolved memory answer" className="space-y-4">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="space-y-1.5 min-w-0">
                              <div className="text-xs font-medium tracking-wide text-slate-500 dark:text-slate-400">
                                {resolved.entity} · {resolved.display_attribute}
                              </div>
                              <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-950 dark:text-white break-words">
                                {resolved.value}
                              </div>
                            </div>

                            {verificationMeta && (
                              <div
                                className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${verificationMeta.cls}`}
                              >
                                {verificationMeta.icon}
                                <span>{verificationMeta.label}</span>
                              </div>
                            )}
                          </div>

                          {/* Clean Metadata Grid */}
                          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-3 pt-4 border-t border-slate-200 dark:border-white/[0.06] text-xs">
                            <div>
                              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                {resolved.valid_until ? 'Valid window' : 'Valid since'}
                              </dt>
                              <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                                {formatHumanDate(resolved.valid_since)}
                                {resolved.valid_until
                                  ? ` → ${formatHumanDate(resolved.valid_until)}`
                                  : ''}
                              </dd>
                            </div>

                            <div>
                              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                Source
                              </dt>
                              <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100 truncate">
                                {resolved.source_id}
                              </dd>
                            </div>

                            <div>
                              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                Context & status
                              </dt>
                              <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                                {resolved.context} · {resolved.memory_status}
                              </dd>
                            </div>

                            <div>
                              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                Confidence · ID
                              </dt>
                              <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
                                {Math.round(resolved.confidence_score * 100)}% · {resolved.memory_id}
                              </dd>
                            </div>
                          </dl>

                          {/* Supporting / Context-Scoped Memories (e.g. COEXIST or multi-context) */}
                          {supporting.length > 0 && (
                            <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] space-y-2">
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {sr?.decision === 'RETURN_CONTEXT_SCOPED_MEMORIES'
                                  ? 'Additional Context-Scoped Values'
                                  : 'Related Supporting Memories'}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {supporting.map((item) => (
                                  <div
                                    key={item.memory_id}
                                    className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#090B10] px-3.5 py-2.5 text-xs space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                                        {item.value}
                                      </span>
                                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                        {item.context} · {item.memory_status}
                                      </span>
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                      {item.source_id} · {formatHumanDate(item.valid_since)}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </section>
                      ) : res.temporal_intent === 'CONFLICT_CHECK' ? (
                        <section className="space-y-2">
                          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Pending Contradiction Audit
                          </div>
                          <div className="text-xl font-semibold text-slate-950 dark:text-white">
                            {sr?.headline ?? 'Conflict Check Summary'}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {sr?.explanation ?? res.answer}
                          </p>
                        </section>
                      ) : (
                        <section className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#090B10] p-5 space-y-3">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">
                            No verified or matching memories found
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {res.answer}
                          </p>
                          {onOpenIngest && (
                            <button
                              type="button"
                              onClick={onOpenIngest}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Memory
                            </button>
                          )}
                        </section>
                      )}

                      {/* 2. CONFLICT INTELLIGENCE SECTION */}
                      {conflicts.length > 0 ? (
                        <section
                          aria-label="Conflict Intelligence"
                          className="rounded-xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/[0.06] p-4 sm:p-5 space-y-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span className="text-xs font-semibold tracking-wide">
                                Conflict Intelligence
                              </span>
                            </div>
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-300 tabular-nums">
                              {conflicts.length === 1
                                ? '1 pending conflict detected'
                                : `${conflicts.length} pending conflicts detected`}
                            </span>
                          </div>

                          <div className="space-y-3">
                            {conflicts.map((conflict) => {
                              const approveBusy =
                                resolvingKey === `${turn.id}:${conflict.conflict_id}:APPROVE_UPDATE`;
                              const rejectBusy =
                                resolvingKey === `${turn.id}:${conflict.conflict_id}:REJECT`;
                              const anyBusy = resolvingKey !== null;

                              return (
                                <div
                                  key={conflict.conflict_id}
                                  className="rounded-lg border border-amber-200/90 dark:border-amber-500/25 bg-white/85 dark:bg-[#0B0E14] p-4 space-y-3"
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="space-y-1">
                                      <div className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                                        {conflict.entity} · {conflict.conflict_type}
                                      </div>
                                      <div className="text-base font-semibold text-slate-950 dark:text-white">
                                        {conflict.value}
                                      </div>
                                    </div>
                                    <div className="text-[11px] font-mono font-medium text-amber-700 dark:text-amber-300">
                                      {conflict.status}
                                    </div>
                                  </div>

                                  <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-amber-200/70 dark:border-white/[0.06]">
                                    <div>
                                      <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Source
                                      </dt>
                                      <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-200 truncate">
                                        {conflict.source_id}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Verification & reliability
                                      </dt>
                                      <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-200">
                                        {formatSourceType(conflict.source_type)} ·{' '}
                                        {conflict.source_reliability.toFixed(2)}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Reported date
                                      </dt>
                                      <dd className="mt-0.5 text-slate-900 dark:text-slate-200 tabular-nums">
                                        {formatHumanDate(conflict.valid_from)}
                                      </dd>
                                    </div>
                                  </dl>

                                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                                    {conflict.explanation}
                                  </p>

                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <button
                                      type="button"
                                      disabled={anyBusy}
                                      onClick={() =>
                                        handleInlineConflictAction(
                                          turn,
                                          conflict,
                                          'APPROVE_UPDATE'
                                        )
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      {approveBusy ? 'Approving...' : 'Approve Update'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={anyBusy}
                                      onClick={() =>
                                        handleInlineConflictAction(turn, conflict, 'REJECT')
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11141C] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      {rejectBusy ? 'Rejecting...' : 'Reject Claim'}
                                    </button>
                                    {onReviewConflict && (
                                      <button
                                        type="button"
                                        onClick={() => onReviewConflict(conflict.conflict_id)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300/80 dark:border-amber-500/35 text-amber-800 dark:text-amber-300 hover:bg-amber-100/60 dark:hover:bg-amber-500/10 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                                      >
                                        <GitCompare className="w-3.5 h-3.5" />
                                        Review Conflict
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {turnActionErrors[turn.id] && (
                            <div className="rounded-lg border border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                              {turnActionErrors[turn.id]}
                            </div>
                          )}
                        </section>
                      ) : resolved ? (
                        <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50/70 dark:bg-[#090B10] px-4 py-2.5 text-xs">
                          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span>
                              Conflict Intelligence · 0 pending contradictions affect this memory
                            </span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {sr?.conflicts_checked ?? 0} checked
                          </span>
                        </div>
                      ) : null}

                      {/* 3. WHY MEMORYMESH CHOSE THIS ANSWER */}
                      {reasoningSteps.length > 0 && (
                        <section
                          aria-label="Why MemoryMesh chose this answer"
                          className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/[0.06]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                              Why MemoryMesh Chose This Answer
                            </h3>
                            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                              {reasoningSteps.length} steps
                            </span>
                          </div>

                          <ol className="space-y-2.5">
                            {reasoningSteps.map((step) => (
                              <li
                                key={step.step}
                                className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50/60 dark:bg-[#090B10] px-3.5 py-2.5"
                              >
                                <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-400 dark:text-slate-500 mt-0.5 shrink-0">
                                  {String(step.step).padStart(2, '0')}
                                </span>
                                <span className="mt-0.5 shrink-0">
                                  {step.status === 'warning' ? (
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                                  ) : step.status === 'info' ? (
                                    <Info className="w-3.5 h-3.5 text-blue-500" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                  )}
                                </span>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                    {step.title}
                                  </div>
                                  <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                    {step.detail}
                                  </div>
                                </div>
                              </li>
                            ))}
                          </ol>
                        </section>
                      )}

                      {/* 4. MEMORY COMPARISON (Verified vs Conflicting Claims) */}
                      {resolved && conflicts.length > 0 && (
                        <section
                          aria-label="Memory comparison"
                          className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/[0.06]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                              Memory Comparison
                            </h3>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Conflicting claims are preserved as DISPUTED / PENDING_VERIFICATION rather than deleted
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* Verified / Authoritative Column */}
                            <div className="rounded-xl border border-emerald-500/25 bg-emerald-50/30 dark:bg-emerald-500/[0.04] p-4 space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  {resolved.memory_status === 'HISTORICAL'
                                    ? 'Historical Memory'
                                    : 'Verified Active Memory'}
                                </span>
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {resolved.memory_status}
                                </span>
                              </div>

                              <div className="text-lg font-semibold text-slate-950 dark:text-white">
                                {resolved.value}
                              </div>

                              <dl className="space-y-1.5 text-xs pt-2 border-t border-emerald-500/15">
                                <div className="flex justify-between gap-3">
                                  <dt className="text-slate-500 dark:text-slate-400">Source</dt>
                                  <dd className="font-mono text-slate-900 dark:text-slate-200 truncate">
                                    {resolved.source_id}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-3">
                                  <dt className="text-slate-500 dark:text-slate-400">Verification</dt>
                                  <dd className="font-mono text-emerald-700 dark:text-emerald-400">
                                    {resolved.verification_status}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-3">
                                  <dt className="text-slate-500 dark:text-slate-400">Valid since</dt>
                                  <dd className="text-slate-900 dark:text-slate-200 tabular-nums">
                                    {formatHumanDate(resolved.valid_since)}
                                  </dd>
                                </div>
                              </dl>
                            </div>

                            {/* Conflicting Preserved Claim(s) Column */}
                            <div className="space-y-3">
                              {conflicts.map((conflict) => (
                                <div
                                  key={conflict.conflict_id}
                                  className="rounded-xl border border-amber-400/30 bg-amber-50/40 dark:bg-amber-500/[0.04] p-4 space-y-3"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      Conflicting Claim (Preserved)
                                    </span>
                                    <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                                      DISPUTED
                                    </span>
                                  </div>

                                  <div className="text-lg font-semibold text-slate-950 dark:text-white">
                                    {conflict.value}
                                  </div>

                                  <dl className="space-y-1.5 text-xs pt-2 border-t border-amber-500/20">
                                    <div className="flex justify-between gap-3">
                                      <dt className="text-slate-500 dark:text-slate-400">Source</dt>
                                      <dd className="font-mono text-slate-900 dark:text-slate-200 truncate">
                                        {conflict.source_id}
                                      </dd>
                                    </div>
                                    <div className="flex justify-between gap-3">
                                      <dt className="text-slate-500 dark:text-slate-400">Status</dt>
                                      <dd className="font-mono text-amber-700 dark:text-amber-300">
                                        {conflict.status}
                                      </dd>
                                    </div>
                                    <div className="flex justify-between gap-3">
                                      <dt className="text-slate-500 dark:text-slate-400">Reported</dt>
                                      <dd className="text-slate-900 dark:text-slate-200 tabular-nums">
                                        {formatHumanDate(conflict.valid_from)}
                                      </dd>
                                    </div>
                                  </dl>
                                </div>
                              ))}
                            </div>
                          </div>
                        </section>
                      )}

                      {/* 5. INTERACTIVE ACTIONS & INLINE SOURCE INSPECTOR */}
                      {(resolved || conflicts.length > 0 || res.citations.length > 0) && (
                        <section className="pt-3 border-t border-slate-200 dark:border-white/[0.06] space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {resolved && onViewMemoryDetails && (
                                <button
                                  type="button"
                                  onClick={() => onViewMemoryDetails(resolved.memory_id)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.09] bg-slate-50 dark:bg-[#090B10] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                                >
                                  <Database className="w-3.5 h-3.5 text-blue-500" />
                                  View Memory Details
                                </button>
                              )}

                              {resolved && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedSources((prev) => ({
                                      ...prev,
                                      [turn.id]: !prev[turn.id],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.09] bg-slate-50 dark:bg-[#090B10] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                                >
                                  <FileText className="w-3.5 h-3.5 text-violet-500" />
                                  View Source
                                  {showSourcePanel ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}

                              {resolved && onViewHistory && (
                                <button
                                  type="button"
                                  onClick={() => onViewHistory(resolved.entity)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.09] bg-slate-50 dark:bg-[#090B10] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                                >
                                  <History className="w-3.5 h-3.5 text-emerald-500" />
                                  View Memory History
                                </button>
                              )}

                              {conflicts.length > 0 && onReviewConflict && (
                                <button
                                  type="button"
                                  onClick={() => onReviewConflict(conflicts[0].conflict_id)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300/80 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-500/15 transition-colors whitespace-nowrap shrink-0"
                                >
                                  <GitCompare className="w-3.5 h-3.5" />
                                  Review Conflict
                                </button>
                              )}
                            </div>

                            {res.citations.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedRaw((prev) => ({
                                    ...prev,
                                    [turn.id]: !prev[turn.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                              >
                                <span>
                                  {showRawPanel
                                    ? 'Hide narrative & citations'
                                    : `Narrative & citations (${res.citations.length})`}
                                </span>
                                {showRawPanel ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>

                          {/* Expandable Source Provenance Drawer */}
                          {showSourcePanel && resolved && (
                            <div className="rounded-lg border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#090B10] p-4 space-y-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  Source Provenance Details
                                </span>
                                {onViewSourceFilter && (
                                  <button
                                    type="button"
                                    onClick={() => onViewSourceFilter(resolved.source_id)}
                                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-medium"
                                  >
                                    Open all memories from {resolved.source_id}
                                  </button>
                                )}
                              </div>

                              <div className="rounded-md border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#11141C] px-3 py-2 text-slate-700 dark:text-slate-300">
                                “{resolved.raw_statement}”
                              </div>

                              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                                <div>
                                  <dt className="text-slate-500 dark:text-slate-400">Source ID</dt>
                                  <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                                    {resolved.source_id}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-slate-500 dark:text-slate-400">Source Type</dt>
                                  <dd className="text-slate-900 dark:text-slate-100 mt-0.5">
                                    {formatSourceType(resolved.source_type)}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-slate-500 dark:text-slate-400">Reliability</dt>
                                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                                    {resolved.source_reliability.toFixed(2)}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-slate-500 dark:text-slate-400">Recorded At</dt>
                                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                                    {formatHumanDate(resolved.recorded_at)}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                          )}

                          {/* Optional Grounded Narrative & Raw Citations */}
                          {showRawPanel && (
                            <div className="rounded-lg border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#090B10] p-4 space-y-3 text-xs">
                              <div className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                                {res.answer}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-white/[0.06]">
                                {res.citations.map((cit) => (
                                  <div
                                    key={cit.memory_id}
                                    className="rounded-md border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#11141C] px-3 py-2 space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                                      <span className="text-slate-700 dark:text-slate-200">
                                        {cit.memory_id} · {cit.memory_status}
                                      </span>
                                      <span className="text-slate-400 tabular-nums">
                                        sim {cit.similarity_score.toFixed(2)}
                                      </span>
                                    </div>
                                    <div className="font-medium text-slate-900 dark:text-white">
                                      {cit.subject} · {cit.predicate}: {cit.object}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </section>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {loading && pendingQuestion && (
              <div className="space-y-4">
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 dark:bg-[#1B202C] text-white px-4 py-2.5 text-sm border border-slate-800 dark:border-white/[0.08]">
                    {pendingQuestion}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] p-6 space-y-4">
                  <div className="h-4 w-40 rounded bg-slate-100 dark:bg-white/[0.06] mm-skeleton" />
                  <div className="h-8 w-52 rounded bg-slate-100 dark:bg-white/[0.06] mm-skeleton" />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
                    <div className="h-10 rounded bg-slate-100 dark:bg-white/[0.05] mm-skeleton" />
                    <div className="h-10 rounded bg-slate-100 dark:bg-white/[0.05] mm-skeleton" />
                    <div className="h-10 rounded bg-slate-100 dark:bg-white/[0.05] mm-skeleton" />
                    <div className="h-10 rounded bg-slate-100 dark:bg-white/[0.05] mm-skeleton" />
                  </div>
                </div>
              </div>
            )}

            <div ref={threadEndRef} />
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Docked Composer */}
      <div className="sticky bottom-4 rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white/95 dark:bg-[#11141C]/95 backdrop-blur-md p-3.5 shadow-[0_16px_48px_rgba(0,0,0,0.35)] space-y-3">
        <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask anything about your stored memories..."
            className="flex-1 bg-transparent px-2 py-1.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            {loading ? 'Resolving...' : 'Ask'}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-white/[0.06] text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5">
              <span>Context</span>
              <select
                value={contextFilter}
                onChange={(e) => setContextFilter(e.target.value)}
                className="rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-2 py-0.5 text-[11px] text-slate-800 dark:text-slate-200"
              >
                <option value="all">All</option>
                <option value="global">Global</option>
                <option value="production">Production</option>
                <option value="testing">Testing</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5">
              <span>As of</span>
              <input
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className="rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-2 py-0.5 text-[11px] font-mono text-slate-800 dark:text-slate-200"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHistorical}
                onChange={(e) => setIncludeHistorical(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              <span>Include historical</span>
            </label>
          </div>

          {history.length > 0 && (
            <div className="flex items-center gap-3 overflow-x-auto max-w-full">
              {SUGGESTED_QUESTIONS.slice(0, 2).map((sq) => (
                <button
                  key={sq}
                  type="button"
                  disabled={loading}
                  onClick={() => submitQuestion(sq)}
                  className="text-[11px] text-slate-500 hover:text-blue-500 truncate max-w-[240px]"
                >
                  {sq}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
