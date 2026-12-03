import { generateGroundedText } from '../gemini.ts';
import { FlatVectorIndex, generateEmbedding } from '../embeddings.ts';
import type { MemoryStorageAdapter } from '../db.ts';
import type {
  ChatCitation,
  ChatResponsePayload,
  ConflictRecord,
  MemoryRecord,
  ResolutionDecisionType,
  ResolutionReasoningStep,
  StructuredMemoryAnswer,
  StructuredResolutionConflict,
  StructuredResolutionPayload,
} from '../../types/memory.ts';
import { isMemoryValidAt, parseQueryTemporalIntent } from './temporal.ts';

function formatAttributeLabel(predicate: string): string {
  if (!predicate) return 'Attribute';
  return predicate
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export class ContextAwareRagEngine {
  private store: MemoryStorageAdapter;
  private vectorIndex: FlatVectorIndex;

  constructor(store: MemoryStorageAdapter, vectorIndex: FlatVectorIndex) {
    this.store = store;
    this.vectorIndex = vectorIndex;
  }

  private toCitation(memory: MemoryRecord, similarity: number): ChatCitation {
    return {
      memory_id: memory.memory_id,
      subject: memory.subject,
      predicate: memory.predicate,
      object: memory.object,
      context: memory.context,
      memory_status: memory.memory_status,
      verification_status: memory.verification_status,
      source_id: memory.source_id,
      source_type: memory.source_type,
      source_reliability: memory.source_reliability,
      valid_from: memory.valid_from,
      valid_to: memory.valid_to,
      recorded_at: memory.recorded_at,
      confidence_score: memory.confidence_score,
      similarity_score: Number(similarity.toFixed(3)),
      supersedes_memory_id: memory.supersedes_memory_id,
    };
  }

  private toStructuredAnswer(
    cit: ChatCitation,
    memoryLookup: Map<string, MemoryRecord>
  ): StructuredMemoryAnswer {
    const full = memoryLookup.get(cit.memory_id);
    return {
      memory_id: cit.memory_id,
      entity: cit.subject,
      attribute: cit.predicate,
      display_attribute: formatAttributeLabel(cit.predicate),
      value: cit.object,
      context: cit.context || 'global',
      verification_status: cit.verification_status,
      memory_status: cit.memory_status,
      valid_since: cit.valid_from || cit.recorded_at,
      valid_until: cit.valid_to,
      recorded_at: cit.recorded_at,
      source_id: cit.source_id?.trim() || 'Unknown source',
      source_type: cit.source_type,
      source_reliability: cit.source_reliability,
      confidence_score: cit.confidence_score,
      supersedes_memory_id: cit.supersedes_memory_id,
      raw_statement:
        full?.raw_statement ??
        `${cit.subject} ${formatAttributeLabel(cit.predicate).toLowerCase()} ${cit.object}`,
    };
  }

  private toStructuredConflict(conf: ConflictRecord): StructuredResolutionConflict {
    return {
      conflict_id: conf.conflict_id,
      existing_memory_id: conf.existing_memory_id,
      candidate_memory_id: conf.candidate_memory_id,
      entity: conf.candidate_payload.subject,
      attribute: conf.candidate_payload.predicate,
      value: conf.candidate_payload.object,
      source_id: conf.candidate_payload.source_id?.trim() || 'Unknown source',
      source_type: conf.candidate_payload.source_type,
      source_reliability: conf.candidate_payload.source_reliability,
      verification_status: conf.candidate_payload.verification_status,
      status:
        conf.resolution_status === 'PENDING'
          ? 'PENDING_VERIFICATION'
          : conf.resolution_status,
      conflict_type: conf.conflict_type,
      recommended_decision: conf.recommended_decision,
      confidence: conf.confidence,
      nli_label: conf.nli_label,
      nli_score: conf.nli_score,
      valid_from: conf.candidate_payload.valid_from || conf.created_at,
      context: conf.candidate_payload.context || 'global',
      explanation: conf.explanation,
      raw_statement: conf.candidate_payload.raw_statement,
    };
  }

  private buildStructuredResolution(params: {
    question: string;
    intent: ChatResponsePayload['temporal_intent'];
    targetDate: string | null;
    citations: ChatCitation[];
    relatedConflicts: ConflictRecord[];
    totalPendingChecked: number;
    memoryLookup: Map<string, MemoryRecord>;
  }): StructuredResolutionPayload {
    const {
      question,
      intent,
      targetDate,
      citations,
      relatedConflicts,
      totalPendingChecked,
      memoryLookup,
    } = params;

    const structuredConflicts = relatedConflicts.map((c) => this.toStructuredConflict(c));
    const structuredCitations = citations.map((c) => this.toStructuredAnswer(c, memoryLookup));

    let primaryAnswer: StructuredMemoryAnswer | null = null;
    if (intent === 'MIGRATION_EVENT' || intent === 'PROVENANCE') {
      primaryAnswer =
        structuredCitations.find((c) => c.supersedes_memory_id) ??
        structuredCitations[0] ??
        null;
    } else if (intent !== 'CONFLICT_CHECK') {
      primaryAnswer = structuredCitations[0] ?? null;
    }

    const activeSameSubject = primaryAnswer
      ? structuredCitations.filter(
          (c) =>
            c.entity === primaryAnswer.entity &&
            c.memory_status === 'ACTIVE' &&
            c.memory_id !== primaryAnswer.memory_id
        )
      : [];

    const supportingMemories = primaryAnswer
      ? structuredCitations.filter(
          (c) =>
            c.memory_id !== primaryAnswer.memory_id &&
            (c.entity === primaryAnswer.entity || intent === 'HISTORICAL')
        )
      : [];

    let decision: ResolutionDecisionType = 'RETURN_VERIFIED_MEMORY';
    if (intent === 'CONFLICT_CHECK') {
      decision = 'CONFLICT_SUMMARY';
    } else if (!primaryAnswer) {
      decision = 'NO_MATCHING_MEMORY';
    } else if (intent === 'HISTORICAL') {
      decision = 'RETURN_HISTORICAL_MEMORY';
    } else if (intent === 'MIGRATION_EVENT') {
      decision = 'MIGRATION_HISTORY';
    } else if (intent === 'PROVENANCE') {
      decision = 'PROVENANCE_REPORT';
    } else if (structuredConflicts.length > 0) {
      decision = 'PRESERVE_VERIFIED_MEMORY';
    } else if (activeSameSubject.length > 0) {
      decision = 'RETURN_CONTEXT_SCOPED_MEMORIES';
    } else {
      decision = 'RETURN_VERIFIED_MEMORY';
    }

    const steps: ResolutionReasoningStep[] = [];
    const addStep = (
      title: string,
      detail: string,
      status: ResolutionReasoningStep['status'] = 'completed'
    ) => {
      steps.push({ step: steps.length + 1, title, detail, status });
    };

    if (intent === 'CONFLICT_CHECK') {
      addStep(
        'Scanned pending conflict queue',
        `Inspected ${totalPendingChecked} unresolved conflict record(s) awaiting human review.`,
        structuredConflicts.length > 0 ? 'warning' : 'completed'
      );
      addStep(
        structuredConflicts.length > 0
          ? `Surfaced ${structuredConflicts.length} unresolved contradiction(s)`
          : 'No pending contradictions found',
        structuredConflicts.length > 0
          ? 'Conflicting claims remain preserved as PENDING_VERIFICATION until adjudicated.'
          : 'All tracked entity attributes are currently consistent without pending conflicts.',
        structuredConflicts.length > 0 ? 'warning' : 'completed'
      );
    } else if (!primaryAnswer) {
      addStep(
        'Searched memory store & vector index',
        `Evaluated semantic similarity and entity/attribute overlap for "${question}".`,
        'info'
      );
      addStep(
        'Checked pending conflict queue',
        `Checked ${totalPendingChecked} pending conflict record(s); none matched verified context for this query.`,
        'info'
      );
      addStep(
        'Withheld ungrounded answer',
        'No verified, historical, or matching memories met relevance criteria.',
        'warning'
      );
    } else {
      // Step 1: Retrieval & temporal evaluation
      const validWindowLabel = primaryAnswer.valid_until
        ? `${primaryAnswer.valid_since.slice(0, 10)} to ${primaryAnswer.valid_until.slice(0, 10)}`
        : `since ${primaryAnswer.valid_since.slice(0, 10)}`;

      addStep(
        `Retrieved ${structuredCitations.length} matching ${intent === 'HISTORICAL' ? 'historical' : 'active'} record(s)`,
        targetDate
          ? `Evaluated bitemporal validity as of ${targetDate.slice(0, 10)}; selected ${primaryAnswer.entity} (${primaryAnswer.display_attribute}) valid ${validWindowLabel}.`
          : `Matched ${primaryAnswer.entity} (${primaryAnswer.display_attribute}) in ${primaryAnswer.context} context, valid ${validWindowLabel}.`,
        'completed'
      );

      // Step 2: Conflict check outcome
      if (structuredConflicts.length === 0) {
        addStep(
          'Checked pending conflict queue',
          `Inspected ${totalPendingChecked} pending conflict(s); 0 contradictions affect ${primaryAnswer.entity}.`,
          'completed'
        );
      } else {
        const summaryList = structuredConflicts
          .map((c) => `${c.value} (${c.source_id}, ${c.verification_status})`)
          .join('; ');
        addStep(
          `Detected ${structuredConflicts.length} pending conflict${structuredConflicts.length === 1 ? '' : 's'}`,
          `Flagged conflicting claim${structuredConflicts.length === 1 ? '' : 's'}: ${summaryList}.`,
          'warning'
        );
      }

      // Step 3: Provenance & verification comparison
      if (structuredConflicts.length > 0) {
        const primaryConflict = structuredConflicts[0];
        addStep(
          'Compared source verification & reliability',
          `Authoritative source "${primaryAnswer.source_id}" (${primaryAnswer.verification_status}, reliability ${primaryAnswer.source_reliability.toFixed(2)}) outranks "${primaryConflict.source_id}" (${primaryConflict.verification_status}, reliability ${primaryConflict.source_reliability.toFixed(2)}).`,
          'completed'
        );
      } else {
        addStep(
          'Verified source provenance',
          `Confirmed via "${primaryAnswer.source_id}" (${primaryAnswer.source_type}, ${primaryAnswer.verification_status}, reliability ${primaryAnswer.source_reliability.toFixed(2)}).`,
          'completed'
        );
      }

      // Step 4: Final memory resolution outcome
      if (structuredConflicts.length > 0) {
        addStep(
          'Preserved verified memory without overwrite',
          `Returned ${primaryAnswer.value} as the current verified fact; ${structuredConflicts.length} conflicting claim${structuredConflicts.length === 1 ? ' remains' : 's remain'} preserved as PENDING_VERIFICATION for human review.`,
          'completed'
        );
      } else if (intent === 'HISTORICAL') {
        addStep(
          'Returned historical validity state',
          `Reported ${primaryAnswer.value} (${primaryAnswer.memory_status}) without overwriting active current knowledge.`,
          'completed'
        );
      } else if (activeSameSubject.length > 0) {
        const contexts = [primaryAnswer.context, ...activeSameSubject.map((m) => m.context)].join(
          ', '
        );
        addStep(
          'Preserved context-scoped coexistence',
          `Returned ${activeSameSubject.length + 1} active memories coexisting across distinct contexts (${contexts}).`,
          'completed'
        );
      } else {
        addStep(
          'Confirmed authoritative active memory',
          `Returned ${primaryAnswer.value} as the single active memory for ${primaryAnswer.entity}.`,
          'completed'
        );
      }
    }

    let headline = 'No matching memory found';
    let explanation = `No verified or matching memories were found for "${question}".`;

    if (intent === 'CONFLICT_CHECK') {
      headline =
        structuredConflicts.length === 0
          ? 'No pending conflicts detected'
          : `${structuredConflicts.length} pending conflict${structuredConflicts.length === 1 ? '' : 's'} awaiting review`;
      explanation =
        structuredConflicts.length === 0
          ? 'All monitored entities currently have consistent verified memories.'
          : 'Unverified or contradictory claims have been quarantined for operator adjudication so verified memory stays protected.';
    } else if (primaryAnswer) {
      headline = `${primaryAnswer.entity}: ${primaryAnswer.value}`;
      if (structuredConflicts.length > 0) {
        explanation = `Preserved ${primaryAnswer.value} from ${primaryAnswer.source_id} (${primaryAnswer.verification_status}) while holding ${structuredConflicts.length} unverified conflicting claim${structuredConflicts.length === 1 ? '' : 's'} in pending review.`;
      } else if (intent === 'HISTORICAL') {
        explanation = `Historical memory valid from ${primaryAnswer.valid_since.slice(0, 10)} to ${primaryAnswer.valid_until ? primaryAnswer.valid_until.slice(0, 10) : 'present'} from ${primaryAnswer.source_id}.`;
      } else {
        explanation = `Active memory backed by ${primaryAnswer.source_id} (${primaryAnswer.verification_status}) with zero pending contradictions.`;
      }
    }

    return {
      decision,
      headline,
      explanation,
      resolved_answer: primaryAnswer,
      supporting_memories: supportingMemories,
      conflicts: structuredConflicts,
      reasoning_steps: steps,
      conflicts_checked: totalPendingChecked,
      memories_retrieved: structuredCitations.length,
    };
  }

  private buildDeterministicGroundedAnswer(
    question: string,
    intent: ChatResponsePayload['temporal_intent'],
    targetDate: string | null,
    citations: ChatCitation[],
    unresolvedConflicts: ConflictRecord[]
  ): string {
    if (intent === 'CONFLICT_CHECK') {
      if (unresolvedConflicts.length === 0) {
        return 'There are currently no unresolved conflicts pending human verification.';
      }
      const lines = unresolvedConflicts.map(
        (c) =>
          `- Conflict ${c.conflict_id} (${c.conflict_type}): Pending claim "${c.candidate_payload.object}" from ${c.candidate_payload.source_id} (${c.candidate_payload.verification_status}) conflicts with existing memory ${c.existing_memory_id}.`
      );
      return `There ${unresolvedConflicts.length === 1 ? 'is 1 unresolved conflict' : `are ${unresolvedConflicts.length} unresolved conflicts`} pending verification:\n${lines.join('\n')}`;
    }

    if (citations.length === 0) {
      return `No verified or matching memories were found in MemoryMesh for "${question}".`;
    }

    const primary = citations[0];

    if (intent === 'MIGRATION_EVENT') {
      const migrated = citations.find((c) => c.supersedes_memory_id) ?? primary;
      return `${migrated.subject} migrated to ${migrated.object} on ${migrated.valid_from.slice(0, 10)} (memory ${migrated.memory_id}, confirmed by source "${migrated.source_id}", ${migrated.verification_status}${migrated.supersedes_memory_id ? `, superseding ${migrated.supersedes_memory_id}` : ''}).`;
    }

    if (intent === 'PROVENANCE') {
      const migrated = citations.find((c) => c.supersedes_memory_id) ?? primary;
      return `The record for ${migrated.subject} (${migrated.object}) is backed by source "${migrated.source_id}" (${migrated.source_type}, reliability ${migrated.source_reliability.toFixed(2)}, status ${migrated.verification_status}, memory ${migrated.memory_id}).`;
    }

    if (intent === 'HISTORICAL') {
      const dateLabel = targetDate ? ` as of ${targetDate.slice(0, 10)}` : ' historically';
      const others = citations
        .slice(1, 3)
        .map((c) => `${c.object} (${c.context}, ${c.memory_status}, [${c.memory_id}])`);
      const base = `${primary.subject} used ${primary.object}${dateLabel} (context: ${primary.context}, valid ${primary.valid_from.slice(0, 10)} to ${primary.valid_to ? primary.valid_to.slice(0, 10) : 'present'}, source: ${primary.source_id}, [${primary.memory_id}]).`;
      return others.length > 0 ? `${base} Additional matching records: ${others.join('; ')}.` : base;
    }

    // CURRENT
    const activeSameSubj = citations.filter(
      (c) => c.subject === primary.subject && c.memory_status === 'ACTIVE'
    );
    if (activeSameSubj.length > 1) {
      const formatted = activeSameSubj
        .map(
          (c) =>
            `${c.object} (context: ${c.context}, valid from ${c.valid_from.slice(0, 10)}, source: ${c.source_id}, [${c.memory_id}])`
        )
        .join('; ');
      const conflictNote =
        unresolvedConflicts.length > 0
          ? ` Note: ${unresolvedConflicts.length} unverified conflicting claim(s) exist in the Conflict Center and are awaiting human review.`
          : '';
      return `${primary.subject} currently has ${activeSameSubj.length} active context-scoped values: ${formatted}.${conflictNote}`;
    }

    const conflictNote =
      unresolvedConflicts.length > 0
        ? ` Note: There is ${unresolvedConflicts.length} pending unverified conflict (${unresolvedConflicts[0].candidate_payload.object} from ${unresolvedConflicts[0].candidate_payload.source_id}) that has not overwritten this verified fact.`
        : '';

    return `${primary.subject} currently uses ${primary.object} (context: ${primary.context}, valid since ${primary.valid_from.slice(0, 10)}, source: ${primary.source_id}, ${primary.verification_status}, [${primary.memory_id}]).${conflictNote}`;
  }

  public async answerQuestion(
    question: string,
    options?: {
      contextFilter?: string;
      includeHistorical?: boolean;
      asOfDate?: string;
      allowLlm?: boolean;
    }
  ): Promise<ChatResponsePayload> {
    const t0 = performance.now();
    const allowLlm = options?.allowLlm ?? true;
    const { temporal_intent, target_date } = parseQueryTemporalIntent(question);
    const effectiveTargetDate = options?.asOfDate ?? target_date;

    const queryEmb = await generateEmbedding(question, { allowRemote: allowLlm });
    const vectorHits = this.vectorIndex.search(queryEmb.vector, question, 25);

    // Augment with keyword entity + predicate recall so exact entities and attribute queries surface cleanly
    const allMemories = this.store.listMemories({ limit: 500 });
    const memoryLookup = new Map<string, MemoryRecord>(
      allMemories.map((m) => [m.memory_id, m])
    );
    const qLower = question.toLowerCase();
    const stopWords = new Set([
      'what', 'which', 'when', 'where', 'who', 'whom', 'whose', 'why', 'how',
      'does', 'did', 'done', 'is', 'are', 'was', 'were', 'been', 'being',
      'use', 'used', 'using', 'currently', 'current', 'now', 'still',
      'the', 'this', 'that', 'these', 'those', 'with', 'from', 'before', 'after',
      'there', 'any', 'show', 'tell', 'about', 'for', 'and', 'or', 'in', 'on', 'at',
    ]);
    const qTokens = qLower
      .replace(/[^a-z0-9._\s-]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !stopWords.has(t));

    const scoreMap = new Map<string, { memory: MemoryRecord; score: number; lexHits: number }>();

    for (const hit of vectorHits) {
      if (hit.memory.memory_status !== 'REJECTED') {
        scoreMap.set(hit.memory.memory_id, {
          memory: hit.memory,
          score: hit.similarity,
          lexHits: 0,
        });
      }
    }

    for (const mem of allMemories) {
      if (mem.memory_status === 'REJECTED') continue;
      const subjHit = qLower.includes(mem.subject.toLowerCase());
      const objHit = qLower.includes(mem.object.toLowerCase());
      const predToken = mem.predicate.split('_')[0].toLowerCase();
      const predHit = predToken.length >= 3 && qLower.includes(predToken);
      const memText = `${mem.subject} ${mem.predicate} ${mem.object} ${mem.context}`.toLowerCase();
      const tokenOverlap = qTokens.filter((t) => memText.includes(t)).length;

      const lexHits =
        (subjHit ? 2 : 0) + (objHit ? 2 : 0) + (predHit ? 1 : 0) + tokenOverlap;

      const existing = scoreMap.get(mem.memory_id);
      if (subjHit || objHit || (predHit && tokenOverlap >= 1) || tokenOverlap >= 2) {
        const boost =
          (subjHit ? 0.45 : 0) +
          (predHit ? 0.25 : 0) +
          (objHit ? 0.15 : 0) +
          Math.min(0.25, tokenOverlap * 0.08);
        const combined = Math.min(1, (existing?.score ?? 0.32) + boost);
        scoreMap.set(mem.memory_id, { memory: mem, score: combined, lexHits });
      } else if (existing) {
        existing.lexHits = lexHits;
      }
    }

    let candidates = Array.from(scoreMap.values()).filter(
      (c) => c.lexHits > 0 || c.score >= 0.68
    );

    if (options?.contextFilter && options.contextFilter !== 'all') {
      const cf = options.contextFilter.toLowerCase();
      candidates = candidates.filter(
        (c) => c.memory.context.toLowerCase() === cf || c.memory.context === 'global'
      );
    }

    // Filter out DISPUTED/UNVERIFIED claims from authoritative answers unless specifically checking conflicts
    if (temporal_intent !== 'CONFLICT_CHECK') {
      candidates = candidates.filter((c) => c.memory.memory_status !== 'DISPUTED');
    }

    // Apply temporal validity filter
    if (effectiveTargetDate) {
      const validAtTarget = candidates.filter((c) =>
        isMemoryValidAt(c.memory, effectiveTargetDate)
      );
      if (validAtTarget.length > 0) {
        candidates = validAtTarget;
      } else if (temporal_intent === 'HISTORICAL') {
        candidates = candidates.filter((c) => c.memory.memory_status === 'HISTORICAL');
      }
    } else if (temporal_intent === 'HISTORICAL' && !options?.includeHistorical) {
      const historicalOnly = candidates.filter((c) => c.memory.memory_status === 'HISTORICAL');
      if (historicalOnly.length > 0) {
        candidates = historicalOnly;
      }
    } else if (
      temporal_intent === 'CURRENT' &&
      !options?.includeHistorical
    ) {
      candidates = candidates.filter((c) => c.memory.memory_status === 'ACTIVE');
    }

    // If question explicitly names one or more entities, keep focus on those entities so unrelated entity conflicts don't leak in
    const explicitSubjectCandidates = candidates.filter((c) =>
      qLower.includes(c.memory.subject.toLowerCase())
    );
    if (explicitSubjectCandidates.length > 0) {
      candidates = explicitSubjectCandidates;
    }

    // Prioritize verified & reliable memories, then semantic + entity score
    candidates.sort((a, b) => {
      const verWeight = (m: MemoryRecord) =>
        m.verification_status === 'EXPLICITLY_VERIFIED'
          ? 0.15
          : m.verification_status === 'USER_PROVIDED'
            ? 0.08
            : 0;
      const contextGlobalBoost = (m: MemoryRecord) =>
        !options?.contextFilter && m.context === 'global' ? 0.04 : 0;
      const supersededRecencyBoost = (m: MemoryRecord) =>
        m.supersedes_memory_id ? 0.06 : 0;
      const migrationBoost =
        temporal_intent === 'MIGRATION_EVENT' || temporal_intent === 'PROVENANCE'
          ? (b.memory.supersedes_memory_id ? 0.2 : 0) -
            (a.memory.supersedes_memory_id ? 0.2 : 0)
          : 0;
      const scoreA =
        a.score +
        verWeight(a.memory) +
        contextGlobalBoost(a.memory) +
        supersededRecencyBoost(a.memory) +
        a.memory.source_reliability * 0.1;
      const scoreB =
        b.score +
        verWeight(b.memory) +
        contextGlobalBoost(b.memory) +
        supersededRecencyBoost(b.memory) +
        b.memory.source_reliability * 0.1;
      return scoreB - scoreA + migrationBoost;
    });

    const topCitations = candidates
      .slice(0, 6)
      .map((c) => this.toCitation(c.memory, c.score));

    const pendingConflicts = this.store.listConflicts('PENDING');
    const explicitMatchedSubjects = new Set(
      explicitSubjectCandidates.map((c) => c.memory.subject.toLowerCase())
    );
    const primarySubject = topCitations[0]?.subject.toLowerCase();

    const relatedConflicts = pendingConflicts.filter((conf) => {
      if (temporal_intent === 'CONFLICT_CHECK') return true;
      if (topCitations.length === 0) return false;
      if (temporal_intent === 'HISTORICAL') {
        return topCitations.some((cit) => cit.memory_id === conf.existing_memory_id);
      }
      const confSubj = conf.candidate_payload.subject.toLowerCase();
      if (explicitMatchedSubjects.size > 0) {
        return (
          explicitMatchedSubjects.has(confSubj) ||
          topCitations.some((cit) => cit.memory_id === conf.existing_memory_id)
        );
      }
      return (
        confSubj === primarySubject ||
        topCitations.some((cit) => cit.memory_id === conf.existing_memory_id)
      );
    });

    let answer = this.buildDeterministicGroundedAnswer(
      question,
      temporal_intent,
      effectiveTargetDate,
      topCitations,
      relatedConflicts
    );
    let reasoningMode: ChatResponsePayload['reasoning_mode'] = 'deterministic-hybrid-fallback';

    if (allowLlm && (topCitations.length > 0 || relatedConflicts.length > 0)) {
      const llmRes = await generateGroundedText({
        systemInstruction:
          'You are MemoryMesh AI. Answer ONLY using the provided verified/historical memories and conflict records. Always cite exact memory_id values in brackets (e.g. [mem_xxx]) and state source_id and validity dates. Never invent facts not present in the context.',
        prompt: JSON.stringify({
          question,
          temporal_intent,
          target_date: effectiveTargetDate,
          retrieved_memories: topCitations,
          unresolved_conflicts: relatedConflicts.map((c) => ({
            conflict_id: c.conflict_id,
            conflict_type: c.conflict_type,
            existing_memory_id: c.existing_memory_id,
            candidate_object: c.candidate_payload.object,
            source_id: c.candidate_payload.source_id,
            verification_status: c.candidate_payload.verification_status,
          })),
        }),
      });

      if (llmRes.ok) {
        answer = llmRes.text;
        reasoningMode = 'gemini-4-hydrogen';
      }
    }

    const structuredResolution = this.buildStructuredResolution({
      question,
      intent: temporal_intent,
      targetDate: effectiveTargetDate,
      citations: topCitations,
      relatedConflicts,
      totalPendingChecked: pendingConflicts.length,
      memoryLookup,
    });

    const latencyMs = Number((performance.now() - t0).toFixed(2));

    return {
      answer,
      temporal_intent,
      target_date: effectiveTargetDate,
      citations: topCitations,
      unresolved_conflicts: relatedConflicts,
      reasoning_mode: reasoningMode,
      latency_ms: latencyMs,
      structured_resolution: structuredResolution,
    };
  }
}
