import { Type } from '@google/genai';
import { generateStructuredJson } from '../gemini.ts';
import type {
  ConflictType,
  MemoryRecord,
  NliLabel,
} from '../../types/memory.ts';

export interface CandidateForConflict {
  subject: string;
  predicate: string;
  object: string;
  context: string;
  raw_statement: string;
  valid_from: string;
  source_reliability: number;
  is_migration_or_update: boolean;
  is_explicit_correction: boolean;
  is_persistence_or_stale_claim?: boolean;
  is_explicit_rollback?: boolean;
  reasserts_superseded_history?: boolean;
}

export interface ConflictAssessment {
  has_conflict: boolean;
  conflict_type: ConflictType | null;
  nli_label: NliLabel;
  nli_score: number;
  entity_match: boolean;
  attribute_match: boolean;
  context_match: boolean;
  is_duplicate: boolean;
  is_context_coexist: boolean;
  reasoning_mode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback';
  explanation: string;
}

function normalizeValue(v: string): string {
  return v
    .toLowerCase()
    .trim()
    .replace(/\bversion\b/g, '')
    .replace(/\s+/g, ' ');
}

function arePredicatesCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  const runtimeGroup = new Set(['python_version', 'runtime_version', 'node_version']);
  if (runtimeGroup.has(a) && runtimeGroup.has(b)) {
    return a === b || a === 'runtime_version' || b === 'runtime_version';
  }
  return false;
}

export async function detectConflictBetween(
  existing: MemoryRecord,
  candidate: CandidateForConflict,
  semanticSimilarity: number,
  options?: { allowLlm?: boolean }
): Promise<ConflictAssessment> {
  const entityMatch =
    existing.subject.toLowerCase().trim() === candidate.subject.toLowerCase().trim();
  const attributeMatch = arePredicatesCompatible(existing.predicate, candidate.predicate);
  const contextMatch =
    existing.context.toLowerCase().trim() === candidate.context.toLowerCase().trim();

  const existingVal = normalizeValue(existing.object);
  const candidateVal = normalizeValue(candidate.object);
  const sameValue =
    existingVal === candidateVal ||
    (existingVal.includes(candidateVal) && candidateVal.length > 2) ||
    (candidateVal.includes(existingVal) && existingVal.length > 2);

  // 1. Exact/near duplicate in same entity, predicate, context, and value
  if (entityMatch && attributeMatch && contextMatch && sameValue) {
    return {
      has_conflict: false,
      conflict_type: 'DUPLICATE_INFORMATION',
      nli_label: 'entailment',
      nli_score: 0.96,
      entity_match: true,
      attribute_match: true,
      context_match: true,
      is_duplicate: true,
      is_context_coexist: false,
      reasoning_mode: 'deterministic-hybrid-fallback',
      explanation: `Statement entails existing active memory (${existing.memory_id}) with identical value "${existing.object}" in context "${existing.context}".`,
    };
  }

  // 2. Context-dependent coexistence: same entity & attribute, different explicit contexts
  // Example: "Server A uses Python 3.10 in production" vs "Server A uses Python 3.12 in testing"
  if (
    entityMatch &&
    attributeMatch &&
    !contextMatch &&
    existing.context !== 'global' &&
    candidate.context !== 'global'
  ) {
    return {
      has_conflict: false,
      conflict_type: 'CONTEXT_DIFFERENCE',
      nli_label: 'neutral',
      nli_score: 0.89,
      entity_match: true,
      attribute_match: true,
      context_match: false,
      is_duplicate: false,
      is_context_coexist: true,
      reasoning_mode: 'deterministic-hybrid-fallback',
      explanation: `Values differ ("${existing.object}" vs "${candidate.object}"), but contexts are disjoint ("${existing.context}" vs "${candidate.context}"). Both facts can safely COEXIST.`,
    };
  }

  // 2b. If existing is global and candidate introduces a specific non-global context (e.g. testing)
  if (
    entityMatch &&
    attributeMatch &&
    existing.context === 'global' &&
    candidate.context !== 'global' &&
    !candidate.is_migration_or_update
  ) {
    return {
      has_conflict: false,
      conflict_type: 'CONTEXT_DIFFERENCE',
      nli_label: 'neutral',
      nli_score: 0.85,
      entity_match: true,
      attribute_match: true,
      context_match: false,
      is_duplicate: false,
      is_context_coexist: true,
      reasoning_mode: 'deterministic-hybrid-fallback',
      explanation: `Candidate specifies scoped context "${candidate.context}" alongside global baseline memory (${existing.memory_id}); safe to COEXIST.`,
    };
  }

  // 3. Same entity + attribute + compatible context, DIFFERENT value -> Contradiction / Update!
  if (entityMatch && attributeMatch && !sameValue) {
    const existingMs = Date.parse(existing.valid_from);
    const candidateMs = Date.parse(candidate.valid_from);
    let conflictType: ConflictType = 'DIRECT_CONTRADICTION';
    const existingWasMigration =
      Boolean(existing.supersedes_memory_id) ||
      /\b(migrated|upgraded|switched|moved|transitioned)\b/i.test(existing.raw_statement);
    const isStaleReassertion = Boolean(
      candidate.reasserts_superseded_history ||
        (candidate.is_persistence_or_stale_claim &&
          !candidate.is_explicit_rollback &&
          existingWasMigration)
    );

    if (isStaleReassertion) {
      conflictType = 'OUTDATED_INFORMATION';
    } else if (candidate.is_explicit_correction) {
      conflictType = 'EXPLICIT_CORRECTION';
    } else if (candidate.is_migration_or_update && candidateMs >= existingMs) {
      conflictType = 'EXPLICIT_CORRECTION';
    } else if (candidateMs < existingMs) {
      conflictType = 'OUTDATED_INFORMATION';
    } else if (candidate.source_reliability < 0.5) {
      conflictType = 'CONFLICTING_SOURCES';
    }

    let reasoningMode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback' =
      'deterministic-hybrid-fallback';
    let explanation = isStaleReassertion
      ? `Stale/outdated claim detected for ${existing.subject} (${existing.predicate}): incoming "${candidate.object}" conflicts with newer active state "${existing.object}" (which already superseded historical records).`
      : `Conflict detected for ${existing.subject} (${existing.predicate}): existing "${existing.object}" vs candidate "${candidate.object}".`;

    // Optional Gemini NLI & nuanced reasoning check for ambiguous or high-value contradictions
    if (options?.allowLlm) {
      const llmRes = await generateStructuredJson<{
        nli_label: NliLabel;
        nli_score: number;
        conflict_type: ConflictType;
        explanation: string;
      }>({
        systemInstruction:
          'You are an NLI and conflict-detection judge for long-term AI memory. Classify whether Candidate contradicts, corrects, updates, or is outdated relative to Existing.',
        prompt: JSON.stringify({
          existing: {
            statement: existing.raw_statement,
            subject: existing.subject,
            predicate: existing.predicate,
            object: existing.object,
            context: existing.context,
            valid_from: existing.valid_from,
            source_type: existing.source_type,
            source_reliability: existing.source_reliability,
          },
          candidate: {
            statement: candidate.raw_statement,
            subject: candidate.subject,
            predicate: candidate.predicate,
            object: candidate.object,
            context: candidate.context,
            valid_from: candidate.valid_from,
            is_migration_or_update: candidate.is_migration_or_update,
            source_reliability: candidate.source_reliability,
          },
        }),
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            nli_label: {
              type: Type.STRING,
              enum: ['contradiction', 'entailment', 'neutral'],
            },
            nli_score: { type: Type.NUMBER },
            conflict_type: {
              type: Type.STRING,
              enum: [
                'DIRECT_CONTRADICTION',
                'EXPLICIT_CORRECTION',
                'DUPLICATE_INFORMATION',
                'OUTDATED_INFORMATION',
                'CONTEXT_DIFFERENCE',
                'CONFLICTING_SOURCES',
                'UNCERTAIN_INFORMATION',
              ],
            },
            explanation: { type: Type.STRING },
          },
          required: ['nli_label', 'nli_score', 'conflict_type', 'explanation'],
        },
      });

      if (llmRes.ok) {
        reasoningMode = 'gemini-4-hydrogen';
        explanation = llmRes.data.explanation;
        conflictType = isStaleReassertion ? 'OUTDATED_INFORMATION' : llmRes.data.conflict_type;
      }
    }

    return {
      has_conflict: true,
      conflict_type: conflictType,
      nli_label: 'contradiction',
      nli_score: Math.max(0.84, Math.min(0.99, 0.72 + semanticSimilarity * 0.25)),
      entity_match: true,
      attribute_match: true,
      context_match: contextMatch,
      is_duplicate: false,
      is_context_coexist: false,
      reasoning_mode: reasoningMode,
      explanation,
    };
  }

  // 4. High semantic similarity even with slight entity/predicate wording mismatch -> LLM NLI check
  if (semanticSimilarity >= 0.72 && options?.allowLlm) {
    const llmRes = await generateStructuredJson<{
      has_conflict: boolean;
      nli_label: NliLabel;
      nli_score: number;
      conflict_type: ConflictType;
      explanation: string;
    }>({
      systemInstruction:
        'Determine whether two statements conflict, coexist in different contexts, or are unrelated.',
      prompt: `Existing: "${existing.raw_statement}" (context: ${existing.context})\nCandidate: "${candidate.raw_statement}" (context: ${candidate.context})`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          has_conflict: { type: Type.BOOLEAN },
          nli_label: {
            type: Type.STRING,
            enum: ['contradiction', 'entailment', 'neutral'],
          },
          nli_score: { type: Type.NUMBER },
          conflict_type: {
            type: Type.STRING,
            enum: [
              'DIRECT_CONTRADICTION',
              'EXPLICIT_CORRECTION',
              'DUPLICATE_INFORMATION',
              'OUTDATED_INFORMATION',
              'CONTEXT_DIFFERENCE',
              'CONFLICTING_SOURCES',
              'UNCERTAIN_INFORMATION',
            ],
          },
          explanation: { type: Type.STRING },
        },
        required: ['has_conflict', 'nli_label', 'nli_score', 'conflict_type', 'explanation'],
      },
    });

    if (llmRes.ok) {
      return {
        has_conflict: llmRes.data.has_conflict,
        conflict_type: llmRes.data.has_conflict ? llmRes.data.conflict_type : null,
        nli_label: llmRes.data.nli_label,
        nli_score: llmRes.data.nli_score,
        entity_match: entityMatch,
        attribute_match: attributeMatch,
        context_match: contextMatch,
        is_duplicate: llmRes.data.nli_label === 'entailment',
        is_context_coexist:
          !llmRes.data.has_conflict && llmRes.data.conflict_type === 'CONTEXT_DIFFERENCE',
        reasoning_mode: 'gemini-4-hydrogen',
        explanation: llmRes.data.explanation,
      };
    }
  }

  return {
    has_conflict: false,
    conflict_type: null,
    nli_label: 'neutral',
    nli_score: 0.9,
    entity_match: entityMatch,
    attribute_match: attributeMatch,
    context_match: contextMatch,
    is_duplicate: false,
    is_context_coexist: false,
    reasoning_mode: 'deterministic-hybrid-fallback',
    explanation: 'No conflict detected against existing memory.',
  };
}
