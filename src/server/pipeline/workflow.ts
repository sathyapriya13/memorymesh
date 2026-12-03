import crypto from 'node:crypto';
import { Type } from '@google/genai';
import { generateStructuredJson } from '../gemini.ts';
import { FlatVectorIndex, generateEmbedding } from '../embeddings.ts';
import type { MemoryStorageAdapter } from '../db.ts';
import type { MemoryKnowledgeGraph } from '../graph.ts';
import type {
  ConflictRecord,
  DecisionType,
  MemoryRecord,
  ProcessMemoryInput,
  ProcessMemoryResult,
  SourceType,
  VerificationStatus,
  WorkflowTraceStep,
} from '../../types/memory.ts';
import {
  extractAndNormalizeMemory,
  normalizeContext,
  normalizeEntityName,
  normalizePredicate,
  type ExtractedTriple,
} from './extraction.ts';
import { analyzeTemporalRelation, type TemporalAnalysis } from './temporal.ts';
import {
  compareProvenance,
  evaluateSourceReliability,
  type ProvenanceComparison,
} from './provenance.ts';
import { detectConflictBetween, type ConflictAssessment } from './conflict.ts';

export interface AgentWorkflowState {
  run_id: string;
  input: ProcessMemoryInput;
  allow_llm: boolean;
  now_iso: string;

  extracted?: ExtractedTriple & { resolved_valid_from: string | null };
  embedding?: number[];
  embedding_provider?: 'gemini-embedding-2' | 'local-hash-tfidf-fallback';
  source_id?: string;
  source_type?: SourceType;
  source_reliability?: number;
  verification_status?: VerificationStatus;
  confidence_score?: number;
  valid_from?: string;

  retrieved_candidates: Array<{ memory: MemoryRecord; similarity: number }>;
  matched_memory: MemoryRecord | null;
  matched_similarity: number;
  reasserts_superseded_history: boolean;

  conflict_assessment: ConflictAssessment | null;
  temporal_analysis: TemporalAnalysis | null;
  provenance_comparison: ProvenanceComparison | null;

  proposed_decision?: DecisionType;
  proposed_explanation?: string;
  reasoning_mode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback';

  validated_decision?: DecisionType;
  validation_notes?: string;

  stored_memory: MemoryRecord | null;
  superseded_memory: MemoryRecord | null;
  created_conflict: ConflictRecord | null;
  final_explanation: string;

  trace: WorkflowTraceStep[];
}

type NodeHandler = (state: AgentWorkflowState) => Promise<AgentWorkflowState>;

/**
 * Lightweight deterministic StateGraph engine modeled after LangGraph.
 * Supports named nodes, sequential edges, and conditional routing edges
 * while capturing an auditable execution trace for every node.
 */
class StatefulWorkflowGraph {
  private nodes = new Map<string, NodeHandler>();
  private edges = new Map<string, string>();
  private conditionalEdges = new Map<
    string,
    { router: (s: AgentWorkflowState) => string; mapping: Record<string, string> }
  >();
  private entryNode = '';

  public setEntryPoint(name: string): void {
    this.entryNode = name;
  }

  public addNode(name: string, fn: NodeHandler): void {
    this.nodes.set(name, fn);
  }

  public addEdge(from: string, to: string): void {
    this.edges.set(from, to);
  }

  public addConditionalEdges(
    from: string,
    router: (s: AgentWorkflowState) => string,
    mapping: Record<string, string>
  ): void {
    this.conditionalEdges.set(from, { router, mapping });
  }

  public async invoke(initial: AgentWorkflowState): Promise<AgentWorkflowState> {
    let current = initial;
    let cursor: string | undefined = this.entryNode;
    let guard = 0;

    while (cursor && cursor !== '__END__' && guard < 30) {
      guard += 1;
      const handler = this.nodes.get(cursor);
      if (!handler) {
        throw new Error(`Unknown workflow node: ${cursor}`);
      }
      const t0 = performance.now();
      current = await handler(current);
      const dt = Number((performance.now() - t0).toFixed(2));
      if (current.trace.length > 0 && current.trace[current.trace.length - 1].node === cursor) {
        current.trace[current.trace.length - 1].duration_ms = dt;
      }

      const cond = this.conditionalEdges.get(cursor);
      if (cond) {
        const key = cond.router(current);
        cursor = cond.mapping[key] ?? '__END__';
      } else {
        cursor = this.edges.get(cursor);
      }
    }
    return current;
  }
}

export class MemoryWorkflowEngine {
  private store: MemoryStorageAdapter;
  private vectorIndex: FlatVectorIndex;
  private graph: MemoryKnowledgeGraph;

  constructor(
    store: MemoryStorageAdapter,
    vectorIndex: FlatVectorIndex,
    graph: MemoryKnowledgeGraph
  ) {
    this.store = store;
    this.vectorIndex = vectorIndex;
    this.graph = graph;
  }

  private buildGraph(): StatefulWorkflowGraph {
    const wf = new StatefulWorkflowGraph();

    // Node 1: extract_memory
    wf.addNode('extract_memory', async (state) => {
      const extracted = await extractAndNormalizeMemory(state.input.statement, {
        explicitContext: state.input.context,
        allowLlm: state.allow_llm,
      });
      state.extracted = extracted;
      if (extracted.reasoning_mode === 'gemini-4-hydrogen') {
        state.reasoning_mode = 'gemini-4-hydrogen';
      }
      state.trace.push({
        node: 'extract_memory',
        status: extracted.reasoning_mode === 'gemini-4-hydrogen' ? 'completed' : 'fallback',
        duration_ms: 0,
        summary: `Extracted (${extracted.subject}, ${extracted.predicate}, ${extracted.object})`,
      });
      return state;
    });

    // Node 2: normalize_memory
    wf.addNode('normalize_memory', async (state) => {
      const ext = state.extracted!;
      ext.subject = normalizeEntityName(ext.subject);
      ext.predicate = normalizePredicate(ext.predicate, ext.object);
      ext.context = normalizeContext(state.input.context ?? ext.context);

      const sourceType: SourceType = state.input.source_type ?? 'user_statement';
      const sourceId = state.input.source_id?.trim() || `${sourceType}_input`;
      const prov = evaluateSourceReliability(sourceType, sourceId);

      state.source_type = sourceType;
      state.source_id = sourceId;
      state.source_reliability = prov.reliability;
      state.verification_status = state.input.verification_status ?? prov.defaultVerification;
      state.confidence_score =
        state.input.confidence_score ??
        Number(Math.min(0.99, Math.max(0.25, prov.reliability)).toFixed(2));

      state.valid_from =
        state.input.valid_from ??
        ext.resolved_valid_from ??
        state.input.source_timestamp ??
        state.now_iso;

      const embedText = `${ext.subject} ${ext.predicate} ${ext.object} in ${ext.context}. ${state.input.statement}`;
      const emb = await generateEmbedding(embedText, { allowRemote: state.allow_llm });
      state.embedding = emb.vector;
      state.embedding_provider = emb.provider;

      state.trace.push({
        node: 'normalize_memory',
        status: emb.provider === 'gemini-embedding-2' ? 'completed' : 'fallback',
        duration_ms: 0,
        summary: `Context=${ext.context}, valid_from=${state.valid_from.slice(0, 10)}, embedding=${emb.provider}`,
      });
      return state;
    });

    // Node 3: retrieve_existing_memories
    wf.addNode('retrieve_existing_memories', async (state) => {
      const ext = state.extracted!;
      const vectorHits = this.vectorIndex.search(
        state.embedding ?? [],
        state.input.statement,
        15
      );

      // Ensure exact entity matches are always included even if vector index had mixed providers
      const entityRecords = this.store.listMemories({ entity: ext.subject, limit: 30 });
      const mergedMap = new Map<string, { memory: MemoryRecord; similarity: number }>();

      for (const hit of vectorHits) {
        if (hit.memory.memory_status !== 'REJECTED') {
          mergedMap.set(hit.memory.memory_id, hit);
        }
      }
      for (const mem of entityRecords) {
        if (mem.memory_status !== 'REJECTED' && !mergedMap.has(mem.memory_id)) {
          mergedMap.set(mem.memory_id, { memory: mem, similarity: 0.78 });
        }
      }

      state.retrieved_candidates = Array.from(mergedMap.values()).sort(
        (a, b) => b.similarity - a.similarity
      );

      state.trace.push({
        node: 'retrieve_existing_memories',
        status: 'completed',
        duration_ms: 0,
        summary: `Retrieved ${state.retrieved_candidates.length} candidate memories`,
      });
      return state;
    });

    // Node 4: match_entities_and_context
    wf.addNode('match_entities_and_context', async (state) => {
      const ext = state.extracted!;
      const activeFirst = [
        ...state.retrieved_candidates.filter((c) => c.memory.memory_status === 'ACTIVE'),
        ...state.retrieved_candidates.filter((c) => c.memory.memory_status === 'DISPUTED'),
      ];

      // Prefer exact subject + predicate + context match first (ACTIVE before DISPUTED), then subject + predicate
      let best: { memory: MemoryRecord; similarity: number } | null = null;
      for (const cand of activeFirst) {
        const sameSubj = cand.memory.subject.toLowerCase() === ext.subject.toLowerCase();
        const samePred = cand.memory.predicate === ext.predicate;
        const sameCtx = cand.memory.context === ext.context;
        if (sameSubj && samePred && sameCtx) {
          best = cand;
          break;
        }
      }
      if (!best) {
        for (const cand of activeFirst) {
          const sameSubj = cand.memory.subject.toLowerCase() === ext.subject.toLowerCase();
          const samePred = cand.memory.predicate === ext.predicate;
          if (sameSubj && samePred) {
            best = cand;
            break;
          }
        }
      }
      if (!best && activeFirst.length > 0 && activeFirst[0].similarity >= 0.82) {
        best = activeFirst[0];
      }

      state.matched_memory = best ? best.memory : null;
      state.matched_similarity = best ? best.similarity : 0;

      const normVal = (v: string) =>
        v
          .toLowerCase()
          .trim()
          .replace(/\bversion\b/g, '')
          .replace(/\s+/g, ' ');
      const candNorm = normVal(ext.object);
      const historicalSameEntity = state.retrieved_candidates.filter(
        (c) =>
          c.memory.memory_status === 'HISTORICAL' &&
          c.memory.subject.toLowerCase() === ext.subject.toLowerCase() &&
          (c.memory.context === ext.context || c.memory.context === 'global' || ext.context === 'global')
      );
      state.reasserts_superseded_history =
        Boolean(state.matched_memory) &&
        historicalSameEntity.some((h) => {
          const histNorm = normVal(h.memory.object);
          return (
            histNorm === candNorm ||
            (histNorm.includes(candNorm) && candNorm.length > 2) ||
            (candNorm.includes(histNorm) && histNorm.length > 2)
          );
        });

      state.trace.push({
        node: 'match_entities_and_context',
        status: 'completed',
        duration_ms: 0,
        summary: state.matched_memory
          ? `Matched ${state.matched_memory.memory_id} (${state.matched_memory.subject} · ${state.matched_memory.context})${state.reasserts_superseded_history ? ' [reasserts superseded history]' : ''}`
          : 'No matching active memory found',
      });
      return state;
    });

    // Node 5: detect_conflicts
    wf.addNode('detect_conflicts', async (state) => {
      const ext = state.extracted!;
      if (!state.matched_memory) {
        state.conflict_assessment = null;
        state.trace.push({
          node: 'detect_conflicts',
          status: 'skipped',
          duration_ms: 0,
          summary: 'No existing match to conflict against',
        });
        return state;
      }

      const assessment = await detectConflictBetween(
        state.matched_memory,
        {
          subject: ext.subject,
          predicate: ext.predicate,
          object: ext.object,
          context: ext.context,
          raw_statement: state.input.statement,
          valid_from: state.valid_from!,
          source_reliability: state.source_reliability!,
          is_migration_or_update: ext.is_migration_or_update,
          is_explicit_correction: ext.is_explicit_correction,
          is_persistence_or_stale_claim: ext.is_persistence_or_stale_claim,
          is_explicit_rollback: ext.is_explicit_rollback,
          reasserts_superseded_history: state.reasserts_superseded_history,
        },
        state.matched_similarity,
        { allowLlm: state.allow_llm }
      );

      state.conflict_assessment = assessment;
      if (assessment.reasoning_mode === 'gemini-4-hydrogen') {
        state.reasoning_mode = 'gemini-4-hydrogen';
      }

      state.trace.push({
        node: 'detect_conflicts',
        status: 'completed',
        duration_ms: 0,
        summary: assessment.has_conflict
          ? `Conflict: ${assessment.conflict_type} (${assessment.nli_label})`
          : assessment.is_context_coexist
            ? 'Context separation detected (COEXIST candidate)'
            : assessment.is_duplicate
              ? 'Duplicate information detected'
              : 'No conflict',
      });
      return state;
    });

    // Node 6: analyze_temporal_validity
    wf.addNode('analyze_temporal_validity', async (state) => {
      if (!state.matched_memory) {
        state.temporal_analysis = null;
        state.trace.push({
          node: 'analyze_temporal_validity',
          status: 'skipped',
          duration_ms: 0,
          summary: 'Initial assertion valid from ' + state.valid_from!.slice(0, 10),
        });
        return state;
      }

      const ta = analyzeTemporalRelation(
        state.matched_memory,
        state.valid_from!,
        state.extracted!.is_migration_or_update
      );
      state.temporal_analysis = ta;
      state.trace.push({
        node: 'analyze_temporal_validity',
        status: 'completed',
        duration_ms: 0,
        summary: `${ta.relation}: ${ta.candidate_valid_from.slice(0, 10)} vs ${ta.existing_valid_from.slice(0, 10)}`,
      });
      return state;
    });

    // Node 7: evaluate_provenance
    wf.addNode('evaluate_provenance', async (state) => {
      if (!state.matched_memory) {
        state.provenance_comparison = null;
        state.trace.push({
          node: 'evaluate_provenance',
          status: 'completed',
          duration_ms: 0,
          summary: `Source=${state.source_id} (reliability=${state.source_reliability})`,
        });
        return state;
      }

      const comp = compareProvenance(
        state.matched_memory,
        state.source_reliability!,
        state.verification_status!,
        state.extracted!.is_migration_or_update,
        {
          isStaleOrPersistenceClaim: state.extracted!.is_persistence_or_stale_claim,
          reassertsSupersededHistory: state.reasserts_superseded_history,
          isExplicitRollback: state.extracted!.is_explicit_rollback,
        }
      );
      state.provenance_comparison = comp;

      state.trace.push({
        node: 'evaluate_provenance',
        status: 'completed',
        duration_ms: 0,
        summary: comp.requires_human_verification
          ? `Human verification required (${comp.candidate_reliability} vs ${comp.existing_reliability})`
          : `Provenance sufficient (${comp.candidate_reliability})`,
      });
      return state;
    });

    // Node 8: resolve_memory (propose structured decision)
    wf.addNode('resolve_memory', async (state) => {
      const ext = state.extracted!;
      let proposed: DecisionType = 'ADD';
      let explanation = `Store new memory for ${ext.subject} (${ext.predicate} = ${ext.object}).`;

      if (ext.is_uncertain_or_invalid && state.source_reliability! < 0.4 && !state.matched_memory) {
        proposed = 'REJECT';
        explanation = 'Rejected unsupported or overly uncertain claim lacking verifiable source.';
      } else if (state.matched_memory && state.conflict_assessment) {
        const ca = state.conflict_assessment;
        const ta = state.temporal_analysis!;
        const pc = state.provenance_comparison!;

        if (ca.is_duplicate) {
          proposed = 'REJECT';
          explanation = `Duplicate statement already recorded in active memory ${state.matched_memory.memory_id}.`;
        } else if (ca.is_context_coexist) {
          proposed = 'COEXIST';
          explanation = ca.explanation;
        } else if (ca.has_conflict) {
          if (pc.requires_human_verification) {
            proposed = 'VERIFY';
            explanation = `${ca.explanation} ${pc.reason}`;
          } else if (ta.relation === 'NEW_IS_OLDER') {
            proposed = 'VERIFY';
            explanation = `Incoming claim predates existing active memory (${state.matched_memory.valid_from.slice(0, 10)}); queued for verification rather than overwriting newer state.`;
          } else if (
            ta.relation === 'EXPLICIT_MIGRATION' ||
            ta.relation === 'NEW_IS_NEWER' ||
            ca.conflict_type === 'EXPLICIT_CORRECTION'
          ) {
            proposed = 'UPDATE';
            explanation = `Trusted source (${state.source_id}, reliability ${state.source_reliability}) supersedes ${state.matched_memory.memory_id} ("${state.matched_memory.object}" -> "${ext.object}") effective ${state.valid_from!.slice(0, 10)}.`;
          } else {
            proposed = 'VERIFY';
            explanation = `Conflicting value from comparable sources requires human verification.`;
          }
        }
      }

      // Optional LLM structured decision proposal (validated deterministically in Node 9!)
      if (state.allow_llm && state.matched_memory && state.conflict_assessment?.has_conflict) {
        const llmRes = await generateStructuredJson<{
          decision: DecisionType;
          explanation: string;
        }>({
          systemInstruction:
            'Propose a memory action (ADD, UPDATE, COEXIST, REJECT, VERIFY) using provenance, temporal validity, and context. Never let unverified sources overwrite verified active memories.',
          prompt: JSON.stringify({
            existing: {
              object: state.matched_memory.object,
              context: state.matched_memory.context,
              valid_from: state.matched_memory.valid_from,
              source_reliability: state.matched_memory.source_reliability,
              verification_status: state.matched_memory.verification_status,
            },
            candidate: {
              object: ext.object,
              context: ext.context,
              valid_from: state.valid_from,
              source_reliability: state.source_reliability,
              verification_status: state.verification_status,
              is_migration: ext.is_migration_or_update,
              is_persistence_or_stale_claim: ext.is_persistence_or_stale_claim,
              reasserts_superseded_history: state.reasserts_superseded_history,
            },
            conflict: state.conflict_assessment,
            provenance: state.provenance_comparison,
          }),
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              decision: {
                type: Type.STRING,
                enum: ['ADD', 'UPDATE', 'COEXIST', 'REJECT', 'VERIFY'],
              },
              explanation: { type: Type.STRING },
            },
            required: ['decision', 'explanation'],
          },
        });

        if (llmRes.ok) {
          proposed = llmRes.data.decision;
          explanation = llmRes.data.explanation;
          state.reasoning_mode = 'gemini-4-hydrogen';
        }
      }

      state.proposed_decision = proposed;
      state.proposed_explanation = explanation;

      state.trace.push({
        node: 'resolve_memory',
        status: state.reasoning_mode === 'gemini-4-hydrogen' ? 'completed' : 'fallback',
        duration_ms: 0,
        summary: `Proposed decision: ${proposed}`,
      });
      return state;
    });

    // Node 9: validate_decision (Deterministic Safety Gate!)
    wf.addNode('validate_decision', async (state) => {
      let finalDecision = state.proposed_decision ?? 'ADD';
      const notes: string[] = [];

      if (state.matched_memory && state.conflict_assessment) {
        const ca = state.conflict_assessment;
        const pc = state.provenance_comparison;
        const ta = state.temporal_analysis;

        // Guardrail 1: Disjoint contexts MUST coexist, never overwrite!
        if (ca.is_context_coexist && finalDecision !== 'COEXIST') {
          notes.push(`Guardrail overrode ${finalDecision} -> COEXIST (disjoint contexts).`);
          finalDecision = 'COEXIST';
        }

        // Guardrail 2: Duplicate info MUST be rejected (no redundant bloat)
        if (ca.is_duplicate && finalDecision !== 'REJECT') {
          notes.push(`Guardrail overrode ${finalDecision} -> REJECT (duplicate information).`);
          finalDecision = 'REJECT';
        }

        // Guardrail 3: Unverified / low-reliability source CANNOT directly UPDATE an active memory!
        if (
          finalDecision === 'UPDATE' &&
          pc &&
          pc.requires_human_verification
        ) {
          notes.push(
            `Guardrail blocked direct UPDATE from ${state.verification_status} (${state.source_reliability}) -> routed to VERIFY.`
          );
          finalDecision = 'VERIFY';
        }

        // Guardrail 4: Older statement cannot silently overwrite newer active memory
        if (
          finalDecision === 'UPDATE' &&
          ta &&
          ta.relation === 'NEW_IS_OLDER'
        ) {
          notes.push(
            `Guardrail blocked UPDATE because candidate predates active memory -> routed to VERIFY.`
          );
          finalDecision = 'VERIFY';
        }

        // Guardrail 5: Stale persistence claim ("still uses") or superseded history re-assertion
        // cannot overwrite migrated active state without explicit rollback verification
        if (
          finalDecision === 'UPDATE' &&
          (state.reasserts_superseded_history ||
            (state.extracted!.is_persistence_or_stale_claim &&
              !state.extracted!.is_explicit_rollback &&
              Boolean(state.matched_memory.supersedes_memory_id)))
        ) {
          notes.push(
            `Guardrail blocked UPDATE because candidate re-asserts superseded/stale state -> routed to VERIFY.`
          );
          finalDecision = 'VERIFY';
        }
      } else if (finalDecision === 'UPDATE' || finalDecision === 'COEXIST') {
        notes.push(`No matching existing memory; normalized ${finalDecision} -> ADD.`);
        finalDecision = 'ADD';
      }

      state.validated_decision = finalDecision;
      state.validation_notes = notes.join(' ') || 'Deterministic invariants satisfied.';

      state.trace.push({
        node: 'validate_decision',
        status: 'completed',
        duration_ms: 0,
        summary: `Validated=${finalDecision}. ${state.validation_notes}`,
      });
      return state;
    });

    // Node 10a/b/c/d/e: update_memory_store (routed conditionally)
    const handleStoreMutation = async (state: AgentWorkflowState): Promise<AgentWorkflowState> => {
      const decision = state.validated_decision!;
      const ext = state.extracted!;
      const now = state.now_iso;
      const newMemoryId = `mem_${crypto.randomUUID().slice(0, 8)}`;

      if (decision === 'ADD' || decision === 'COEXIST') {
        const mem: MemoryRecord = {
          memory_id: newMemoryId,
          subject: ext.subject,
          predicate: ext.predicate,
          object: ext.object,
          raw_statement: state.input.statement,
          context: ext.context,
          source_id: state.source_id!,
          source_type: state.source_type!,
          source_reliability: state.source_reliability!,
          source_timestamp: state.input.source_timestamp ?? state.valid_from!,
          recorded_at: now,
          valid_from: state.valid_from!,
          valid_to: null,
          confidence_score: state.confidence_score!,
          verification_status: state.verification_status!,
          memory_status: 'ACTIVE',
          supersedes_memory_id: null,
          decision_explanation: state.proposed_explanation ?? 'Added new active memory.',
          supporting_evidence: [state.input.statement],
          embedding: state.embedding,
          embedding_provider: state.embedding_provider,
          metadata: {
            ...(state.input.metadata ?? {}),
            decision,
            coexists_with:
              decision === 'COEXIST' && state.matched_memory
                ? state.matched_memory.memory_id
                : undefined,
          },
        };
        this.store.insertMemory(mem);
        this.vectorIndex.upsert(mem);
        state.stored_memory = mem;

        this.store.insertTimelineEvent({
          event_id: `evt_${crypto.randomUUID().slice(0, 8)}`,
          memory_id: mem.memory_id,
          related_memory_id:
            decision === 'COEXIST' ? state.matched_memory?.memory_id ?? null : null,
          event_type: decision === 'COEXIST' ? 'COEXIST_ADDED' : 'CREATED',
          subject: mem.subject,
          summary:
            decision === 'COEXIST'
              ? `${mem.subject} (${mem.context}): ${mem.object} added alongside existing context`
              : `${mem.subject}: ${mem.object}`,
          valid_from: mem.valid_from,
          valid_to: null,
          recorded_at: now,
          source_id: mem.source_id,
          metadata: { predicate: mem.predicate, context: mem.context },
        });
      } else if (decision === 'UPDATE' && state.matched_memory) {
        const oldMem = state.matched_memory;
        const updatedOld: MemoryRecord = {
          ...oldMem,
          memory_status: 'HISTORICAL',
          valid_to: state.valid_from!,
          metadata: {
            ...oldMem.metadata,
            superseded_by: newMemoryId,
            superseded_at: now,
          },
        };
        this.store.updateMemory(updatedOld);
        this.vectorIndex.upsert(updatedOld);
        state.superseded_memory = updatedOld;

        const newMem: MemoryRecord = {
          memory_id: newMemoryId,
          subject: ext.subject,
          predicate: ext.predicate,
          object: ext.object,
          raw_statement: state.input.statement,
          context: ext.context,
          source_id: state.source_id!,
          source_type: state.source_type!,
          source_reliability: state.source_reliability!,
          source_timestamp: state.input.source_timestamp ?? state.valid_from!,
          recorded_at: now,
          valid_from: state.valid_from!,
          valid_to: null,
          confidence_score: state.confidence_score!,
          verification_status: state.verification_status!,
          memory_status: 'ACTIVE',
          supersedes_memory_id: oldMem.memory_id,
          decision_explanation:
            state.proposed_explanation ??
            `Superseded ${oldMem.memory_id} (${oldMem.object} -> ${ext.object}).`,
          supporting_evidence: [state.input.statement],
          embedding: state.embedding,
          embedding_provider: state.embedding_provider,
          metadata: {
            ...(state.input.metadata ?? {}),
            decision: 'UPDATE',
            previous_value: oldMem.object,
          },
        };
        this.store.insertMemory(newMem);
        this.vectorIndex.upsert(newMem);
        state.stored_memory = newMem;

        // Record resolved conflict lineage for auditability
        const resolvedConflict: ConflictRecord = {
          conflict_id: `conf_${crypto.randomUUID().slice(0, 8)}`,
          existing_memory_id: oldMem.memory_id,
          candidate_memory_id: newMem.memory_id,
          candidate_payload: {
            subject: newMem.subject,
            predicate: newMem.predicate,
            object: newMem.object,
            context: newMem.context,
            raw_statement: newMem.raw_statement,
            source_id: newMem.source_id,
            source_type: newMem.source_type,
            source_reliability: newMem.source_reliability,
            source_timestamp: newMem.source_timestamp,
            valid_from: newMem.valid_from,
            confidence_score: newMem.confidence_score,
            verification_status: newMem.verification_status,
          },
          conflict_type: state.conflict_assessment?.conflict_type ?? 'EXPLICIT_CORRECTION',
          semantic_similarity: state.matched_similarity,
          nli_label: state.conflict_assessment?.nli_label ?? 'contradiction',
          nli_score: state.conflict_assessment?.nli_score ?? 0.92,
          recommended_decision: 'UPDATE',
          confidence: newMem.confidence_score,
          explanation: newMem.decision_explanation,
          reasoning_mode: state.reasoning_mode,
          resolution_status: 'APPROVED_UPDATE',
          resolved_by: 'MemoryMesh Agent (Deterministic Provenance Check)',
          resolved_at: now,
          created_at: now,
        };
        this.store.insertConflict(resolvedConflict);
        state.created_conflict = resolvedConflict;

        this.store.insertTimelineEvent({
          event_id: `evt_${crypto.randomUUID().slice(0, 8)}`,
          memory_id: newMem.memory_id,
          related_memory_id: oldMem.memory_id,
          event_type: 'UPDATED_SUPERSEDED',
          subject: newMem.subject,
          summary: `${newMem.subject} transitioned from "${oldMem.object}" to "${newMem.object}"`,
          valid_from: newMem.valid_from,
          valid_to: null,
          recorded_at: now,
          source_id: newMem.source_id,
          metadata: {
            previous_memory_id: oldMem.memory_id,
            previous_value: oldMem.object,
            new_value: newMem.object,
          },
        });
      } else if (decision === 'VERIFY' && state.matched_memory) {
        // Store disputed claim record WITHOUT overwriting active memory!
        const disputedMem: MemoryRecord = {
          memory_id: newMemoryId,
          subject: ext.subject,
          predicate: ext.predicate,
          object: ext.object,
          raw_statement: state.input.statement,
          context: ext.context,
          source_id: state.source_id!,
          source_type: state.source_type!,
          source_reliability: state.source_reliability!,
          source_timestamp: state.input.source_timestamp ?? state.valid_from!,
          recorded_at: now,
          valid_from: state.valid_from!,
          valid_to: null,
          confidence_score: state.confidence_score!,
          verification_status: 'PENDING_VERIFICATION',
          memory_status: 'DISPUTED',
          supersedes_memory_id: null,
          decision_explanation:
            state.proposed_explanation ?? 'Flagged for human verification due to conflict.',
          supporting_evidence: [state.input.statement],
          embedding: state.embedding,
          embedding_provider: state.embedding_provider,
          metadata: {
            ...(state.input.metadata ?? {}),
            conflicts_with: state.matched_memory.memory_id,
          },
        };
        this.store.insertMemory(disputedMem);
        this.vectorIndex.upsert(disputedMem);
        state.stored_memory = disputedMem;

        const pendingConflict: ConflictRecord = {
          conflict_id: `conf_${crypto.randomUUID().slice(0, 8)}`,
          existing_memory_id: state.matched_memory.memory_id,
          candidate_memory_id: disputedMem.memory_id,
          candidate_payload: {
            subject: disputedMem.subject,
            predicate: disputedMem.predicate,
            object: disputedMem.object,
            context: disputedMem.context,
            raw_statement: disputedMem.raw_statement,
            source_id: disputedMem.source_id,
            source_type: disputedMem.source_type,
            source_reliability: disputedMem.source_reliability,
            source_timestamp: disputedMem.source_timestamp,
            valid_from: disputedMem.valid_from,
            confidence_score: disputedMem.confidence_score,
            verification_status: state.verification_status!,
          },
          conflict_type: state.conflict_assessment?.conflict_type ?? 'CONFLICTING_SOURCES',
          semantic_similarity: state.matched_similarity,
          nli_label: state.conflict_assessment?.nli_label ?? 'contradiction',
          nli_score: state.conflict_assessment?.nli_score ?? 0.9,
          recommended_decision: 'VERIFY',
          confidence: Number(
            (state.conflict_assessment?.nli_score ?? 0.88).toFixed(2)
          ),
          explanation: `${state.proposed_explanation ?? ''} ${state.validation_notes ?? ''}`.trim(),
          reasoning_mode: state.reasoning_mode,
          resolution_status: 'PENDING',
          resolved_by: null,
          resolved_at: null,
          created_at: now,
        };
        this.store.insertConflict(pendingConflict);
        state.created_conflict = pendingConflict;

        this.store.insertTimelineEvent({
          event_id: `evt_${crypto.randomUUID().slice(0, 8)}`,
          memory_id: disputedMem.memory_id,
          related_memory_id: state.matched_memory.memory_id,
          event_type: 'CONFLICT_FLAGGED',
          subject: disputedMem.subject,
          summary: `Unverified conflict on ${disputedMem.subject}: "${disputedMem.object}" vs active "${state.matched_memory.object}"`,
          valid_from: disputedMem.valid_from,
          valid_to: null,
          recorded_at: now,
          source_id: disputedMem.source_id,
          metadata: { conflict_id: pendingConflict.conflict_id },
        });
      } else if (decision === 'REJECT') {
        // Record audit trail if non-duplicate invalid, or skip redundant insert for duplicates
        this.store.insertTimelineEvent({
          event_id: `evt_${crypto.randomUUID().slice(0, 8)}`,
          memory_id: state.matched_memory?.memory_id ?? newMemoryId,
          related_memory_id: null,
          event_type: 'REJECTED',
          subject: ext.subject,
          summary: `Rejected statement: "${state.input.statement}" (${state.proposed_explanation ?? ''})`,
          valid_from: state.valid_from!,
          valid_to: state.valid_from!,
          recorded_at: now,
          source_id: state.source_id!,
          metadata: { reason: state.proposed_explanation },
        });
      }

      state.trace.push({
        node: 'update_memory_store',
        status: 'completed',
        duration_ms: 0,
        summary: `Executed ${decision} in SQLite & vector index`,
      });
      return state;
    };

    wf.addNode('update_memory_store', handleStoreMutation);

    // Node 11: update_memory_graph
    wf.addNode('update_memory_graph', async (state) => {
      const decision = state.validated_decision!;
      if (
        (decision === 'ADD' || decision === 'COEXIST') &&
        state.stored_memory
      ) {
        this.graph.recordMemoryInGraph(state.stored_memory);
      } else if (decision === 'UPDATE' && state.stored_memory) {
        this.graph.recordMemoryInGraph(state.stored_memory, {
          supersededMemory: state.superseded_memory,
        });
      } else if (
        decision === 'VERIFY' &&
        state.matched_memory &&
        state.created_conflict
      ) {
        this.graph.recordConflictInGraph(state.matched_memory, state.created_conflict);
      }

      state.trace.push({
        node: 'update_memory_graph',
        status: decision === 'REJECT' ? 'skipped' : 'completed',
        duration_ms: 0,
        summary:
          decision === 'REJECT'
            ? 'No graph mutation for REJECT'
            : `Updated knowledge graph for ${decision}`,
      });
      return state;
    });

    // Node 12: generate_explanation
    wf.addNode('generate_explanation', async (state) => {
      const parts = [
        `Decision: ${state.validated_decision}.`,
        state.proposed_explanation ?? '',
        state.validation_notes ?? '',
      ].filter(Boolean);
      state.final_explanation = parts.join(' ');

      state.trace.push({
        node: 'generate_explanation',
        status: 'completed',
        duration_ms: 0,
        summary: state.final_explanation.slice(0, 120),
      });
      return state;
    });

    wf.setEntryPoint('extract_memory');
    wf.addEdge('extract_memory', 'normalize_memory');
    wf.addEdge('normalize_memory', 'retrieve_existing_memories');
    wf.addEdge('retrieve_existing_memories', 'match_entities_and_context');
    wf.addEdge('match_entities_and_context', 'detect_conflicts');
    wf.addEdge('detect_conflicts', 'analyze_temporal_validity');
    wf.addEdge('analyze_temporal_validity', 'evaluate_provenance');
    wf.addEdge('evaluate_provenance', 'resolve_memory');
    wf.addEdge('resolve_memory', 'validate_decision');

    // Explicit conditional routing edges for ADD, UPDATE, COEXIST, REJECT, VERIFY
    wf.addConditionalEdges(
      'validate_decision',
      (s) => s.validated_decision ?? 'ADD',
      {
        ADD: 'update_memory_store',
        UPDATE: 'update_memory_store',
        COEXIST: 'update_memory_store',
        REJECT: 'update_memory_store',
        VERIFY: 'update_memory_store',
      }
    );

    wf.addEdge('update_memory_store', 'update_memory_graph');
    wf.addEdge('update_memory_graph', 'generate_explanation');
    wf.addEdge('generate_explanation', '__END__');

    return wf;
  }

  public async processInput(
    input: ProcessMemoryInput,
    options?: { allowLlm?: boolean }
  ): Promise<ProcessMemoryResult> {
    const tStart = performance.now();
    const runId = `run_${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();

    const graph = this.buildGraph();
    const finalState = await graph.invoke({
      run_id: runId,
      input,
      allow_llm: options?.allowLlm ?? true,
      now_iso: nowIso,
      retrieved_candidates: [],
      matched_memory: null,
      matched_similarity: 0,
      reasserts_superseded_history: false,
      conflict_assessment: null,
      temporal_analysis: null,
      provenance_comparison: null,
      reasoning_mode: 'deterministic-hybrid-fallback',
      stored_memory: null,
      superseded_memory: null,
      created_conflict: null,
      final_explanation: '',
      trace: [],
    });

    const latencyMs = Number((performance.now() - tStart).toFixed(2));
    const decision = finalState.validated_decision ?? 'ADD';

    this.store.recordWorkflowRun({
      run_id: runId,
      statement: input.statement,
      decision,
      latency_ms: latencyMs,
      reasoning_mode: finalState.reasoning_mode,
      created_at: nowIso,
    });

    return {
      run_id: runId,
      decision,
      memory: finalState.stored_memory,
      superseded_memory: finalState.superseded_memory,
      conflict: finalState.created_conflict,
      explanation: finalState.final_explanation,
      reasoning_mode: finalState.reasoning_mode,
      embedding_provider: finalState.embedding_provider ?? 'local-hash-tfidf-fallback',
      latency_ms: latencyMs,
      trace: finalState.trace,
    };
  }

  public resolveConflict(params: {
    conflictId: string;
    action: 'APPROVE_UPDATE' | 'COEXIST' | 'REJECT' | 'KEEP_EXISTING';
    reviewer?: string;
    note?: string;
  }): { conflict: ConflictRecord; updated_memory: MemoryRecord | null } {
    const conflict = this.store.getConflictById(params.conflictId);
    if (!conflict) {
      throw new Error(`Conflict not found: ${params.conflictId}`);
    }
    const existing = this.store.getMemoryById(conflict.existing_memory_id);
    if (!existing) {
      throw new Error(`Existing memory not found: ${conflict.existing_memory_id}`);
    }

    const now = new Date().toISOString();
    const reviewer = params.reviewer?.trim() || 'Human Reviewer';
    let candidateMem = conflict.candidate_memory_id
      ? this.store.getMemoryById(conflict.candidate_memory_id)
      : null;

    if (params.action === 'APPROVE_UPDATE') {
      const updatedExisting: MemoryRecord = {
        ...existing,
        memory_status: 'HISTORICAL',
        valid_to: conflict.candidate_payload.valid_from,
        metadata: {
          ...existing.metadata,
          superseded_by_human_resolution: conflict.conflict_id,
        },
      };
      this.store.updateMemory(updatedExisting);
      this.vectorIndex.upsert(updatedExisting);

      if (candidateMem) {
        candidateMem = {
          ...candidateMem,
          memory_status: 'ACTIVE',
          verification_status: 'EXPLICITLY_VERIFIED',
          supersedes_memory_id: existing.memory_id,
          decision_explanation:
            params.note ?? `Human reviewer (${reviewer}) approved update superseding ${existing.memory_id}.`,
        };
        this.store.updateMemory(candidateMem);
        this.vectorIndex.upsert(candidateMem);
        this.graph.recordMemoryInGraph(candidateMem, {
          supersededMemory: updatedExisting,
          eventLabel: `Human approved update (${existing.object} → ${candidateMem.object})`,
        });
      }

      conflict.resolution_status = 'APPROVED_UPDATE';
    } else if (params.action === 'COEXIST') {
      if (candidateMem) {
        candidateMem = {
          ...candidateMem,
          memory_status: 'ACTIVE',
          verification_status: 'EXPLICITLY_VERIFIED',
          decision_explanation:
            params.note ?? `Human reviewer (${reviewer}) allowed coexistence with ${existing.memory_id}.`,
        };
        this.store.updateMemory(candidateMem);
        this.vectorIndex.upsert(candidateMem);
        this.graph.recordMemoryInGraph(candidateMem);
      }
      conflict.resolution_status = 'COEXIST';
    } else {
      if (candidateMem) {
        candidateMem = {
          ...candidateMem,
          memory_status: 'REJECTED',
          valid_to: now,
          decision_explanation:
            params.note ?? `Human reviewer (${reviewer}) rejected claim and preserved ${existing.memory_id}.`,
        };
        this.store.updateMemory(candidateMem);
        this.vectorIndex.upsert(candidateMem);
      }
      conflict.resolution_status =
        params.action === 'KEEP_EXISTING' ? 'KEPT_EXISTING' : 'REJECTED';
    }

    conflict.resolved_by = reviewer;
    conflict.resolved_at = now;
    if (params.note) {
      conflict.explanation = `${conflict.explanation} | Resolution note: ${params.note}`;
    }
    this.store.updateConflict(conflict);

    this.store.insertTimelineEvent({
      event_id: `evt_${crypto.randomUUID().slice(0, 8)}`,
      memory_id: candidateMem?.memory_id ?? existing.memory_id,
      related_memory_id: existing.memory_id,
      event_type: 'HUMAN_RESOLVED',
      subject: existing.subject,
      summary: `Human resolution (${conflict.resolution_status}) by ${reviewer}`,
      valid_from: now,
      valid_to: null,
      recorded_at: now,
      source_id: reviewer,
      metadata: { conflict_id: conflict.conflict_id, action: params.action },
    });

    return { conflict, updated_memory: candidateMem };
  }
}
