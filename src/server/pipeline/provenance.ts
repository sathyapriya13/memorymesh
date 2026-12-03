import type {
  MemoryRecord,
  SourceType,
  VerificationStatus,
} from '../../types/memory.ts';

const SOURCE_RELIABILITY_MAP: Record<SourceType, number> = {
  verified_ops_log: 0.96,
  official_docs: 0.94,
  automated_telemetry: 0.9,
  user_statement: 0.78,
  inferred_synthesis: 0.68,
  chat_report: 0.6,
  unverified_source: 0.32,
};

export function evaluateSourceReliability(
  sourceType: SourceType,
  sourceId?: string
): {
  reliability: number;
  defaultVerification: VerificationStatus;
} {
  let reliability = SOURCE_RELIABILITY_MAP[sourceType] ?? 0.65;
  const idLower = (sourceId ?? '').toLowerCase();

  if (idLower.includes('unverified') || idLower.includes('anonymous') || idLower.includes('rumor')) {
    reliability = Math.min(reliability, 0.32);
  }
  if (idLower.includes('verified') || idLower.includes('runbook') || idLower.includes('audit')) {
    reliability = Math.max(reliability, 0.92);
  }

  let defaultVerification: VerificationStatus = 'USER_PROVIDED';
  if (sourceType === 'verified_ops_log' || sourceType === 'official_docs') {
    defaultVerification = 'EXPLICITLY_VERIFIED';
  } else if (sourceType === 'inferred_synthesis') {
    defaultVerification = 'INFERRED';
  } else if (sourceType === 'unverified_source' || reliability < 0.45) {
    defaultVerification = 'UNVERIFIED_CLAIM';
  }

  return { reliability, defaultVerification };
}

export interface ProvenanceComparison {
  candidate_reliability: number;
  existing_reliability: number;
  candidate_trust_sufficient_for_auto_update: boolean;
  requires_human_verification: boolean;
  reason: string;
}

/**
 * Enforces provenance-first safety: never blindly assume newer data is more reliable.
 * Unverified claims or lower-reliability sources cannot overwrite verified/active facts
 * without human verification.
 */
export function compareProvenance(
  existing: MemoryRecord,
  candidateReliability: number,
  candidateVerification: VerificationStatus,
  isExplicitMigration: boolean,
  options?: {
    isStaleOrPersistenceClaim?: boolean;
    reassertsSupersededHistory?: boolean;
    isExplicitRollback?: boolean;
  }
): ProvenanceComparison {
  const existingRel = existing.source_reliability;

  if (options?.reassertsSupersededHistory && !options?.isExplicitRollback) {
    return {
      candidate_reliability: candidateReliability,
      existing_reliability: existingRel,
      candidate_trust_sufficient_for_auto_update: false,
      requires_human_verification: true,
      reason: `Candidate re-asserts a value that was already superseded in ${existing.subject}'s historical lineage; flagged for human verification instead of overwriting ${existing.object}.`,
    };
  }

  if (
    options?.isStaleOrPersistenceClaim &&
    !options?.isExplicitRollback &&
    Boolean(existing.supersedes_memory_id)
  ) {
    return {
      candidate_reliability: candidateReliability,
      existing_reliability: existingRel,
      candidate_trust_sufficient_for_auto_update: false,
      requires_human_verification: true,
      reason: `Active memory (${existing.object}) already superseded an earlier state; a non-rollback persistence claim ("still") requires verification before altering active knowledge.`,
    };
  }

  if (
    candidateVerification === 'UNVERIFIED_CLAIM' ||
    candidateReliability < 0.5
  ) {
    return {
      candidate_reliability: candidateReliability,
      existing_reliability: existingRel,
      candidate_trust_sufficient_for_auto_update: false,
      requires_human_verification: true,
      reason: `Candidate source reliability (${candidateReliability.toFixed(2)}, ${candidateVerification}) is too low to supersede existing memory (${existingRel.toFixed(2)}, ${existing.verification_status}).`,
    };
  }

  if (
    existing.verification_status === 'EXPLICITLY_VERIFIED' &&
    candidateVerification !== 'EXPLICITLY_VERIFIED' &&
    candidateReliability + 0.05 < existingRel
  ) {
    return {
      candidate_reliability: candidateReliability,
      existing_reliability: existingRel,
      candidate_trust_sufficient_for_auto_update: false,
      requires_human_verification: true,
      reason: `Existing memory is EXPLICITLY_VERIFIED (${existingRel.toFixed(2)}) while candidate is ${candidateVerification} (${candidateReliability.toFixed(2)}); human confirmation required.`,
    };
  }

  if (isExplicitMigration && candidateReliability >= 0.7) {
    return {
      candidate_reliability: candidateReliability,
      existing_reliability: existingRel,
      candidate_trust_sufficient_for_auto_update: true,
      requires_human_verification: false,
      reason: `Trusted source (${candidateReliability.toFixed(2)}) reported an explicit migration/update.`,
    };
  }

  if (candidateReliability >= existingRel - 0.1) {
    return {
      candidate_reliability: candidateReliability,
      existing_reliability: existingRel,
      candidate_trust_sufficient_for_auto_update: true,
      requires_human_verification: false,
      reason: `Candidate source reliability (${candidateReliability.toFixed(2)}) meets provenance threshold against existing (${existingRel.toFixed(2)}).`,
    };
  }

  return {
    candidate_reliability: candidateReliability,
    existing_reliability: existingRel,
    candidate_trust_sufficient_for_auto_update: false,
    requires_human_verification: true,
    reason: `Candidate source reliability (${candidateReliability.toFixed(2)}) is significantly lower than existing (${existingRel.toFixed(2)}).`,
  };
}
