export type MemoryStatus = 'ACTIVE' | 'HISTORICAL' | 'DISPUTED' | 'REJECTED';

export type VerificationStatus =
  | 'EXPLICITLY_VERIFIED'
  | 'USER_PROVIDED'
  | 'INFERRED'
  | 'UNVERIFIED_CLAIM'
  | 'PENDING_VERIFICATION';

export type SourceType =
  | 'verified_ops_log'
  | 'official_docs'
  | 'user_statement'
  | 'automated_telemetry'
  | 'inferred_synthesis'
  | 'unverified_source'
  | 'chat_report';

export type DecisionType = 'ADD' | 'UPDATE' | 'COEXIST' | 'REJECT' | 'VERIFY';

export type ConflictType =
  | 'DIRECT_CONTRADICTION'
  | 'EXPLICIT_CORRECTION'
  | 'DUPLICATE_INFORMATION'
  | 'OUTDATED_INFORMATION'
  | 'CONTEXT_DIFFERENCE'
  | 'CONFLICTING_SOURCES'
  | 'UNCERTAIN_INFORMATION';

export type NliLabel = 'contradiction' | 'entailment' | 'neutral';

export type GraphNodeType = 'Entity' | 'Memory' | 'Source' | 'Context' | 'Event';

export type GraphRelationType =
  | 'HAS_MEMORY'
  | 'SUPERSEDES'
  | 'CONTRADICTS'
  | 'SUPPORTED_BY'
  | 'DERIVED_FROM'
  | 'DEPENDS_ON'
  | 'VALID_DURING';

export interface MemoryRecord {
  memory_id: string;
  subject: string;
  predicate: string;
  object: string;
  raw_statement: string;
  context: string;
  source_id: string;
  source_type: SourceType;
  source_reliability: number;
  source_timestamp: string;
  recorded_at: string;
  valid_from: string;
  valid_to: string | null;
  confidence_score: number;
  verification_status: VerificationStatus;
  memory_status: MemoryStatus;
  supersedes_memory_id: string | null;
  decision_explanation: string;
  supporting_evidence: string[];
  embedding?: number[];
  embedding_provider?: 'gemini-embedding-2' | 'local-hash-tfidf-fallback';
  metadata: Record<string, unknown>;
}

export interface CandidateMemoryPayload {
  subject: string;
  predicate: string;
  object: string;
  context: string;
  raw_statement: string;
  source_id: string;
  source_type: SourceType;
  source_reliability: number;
  source_timestamp: string;
  valid_from: string;
  confidence_score: number;
  verification_status: VerificationStatus;
}

export interface ConflictRecord {
  conflict_id: string;
  existing_memory_id: string;
  candidate_memory_id: string | null;
  candidate_payload: CandidateMemoryPayload;
  conflict_type: ConflictType;
  semantic_similarity: number;
  nli_label: NliLabel;
  nli_score: number;
  recommended_decision: DecisionType;
  confidence: number;
  explanation: string;
  reasoning_mode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback';
  resolution_status:
    | 'PENDING'
    | 'APPROVED_UPDATE'
    | 'COEXIST'
    | 'REJECTED'
    | 'KEPT_EXISTING';
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface GraphNodeRecord {
  node_id: string;
  node_type: GraphNodeType;
  label: string;
  properties: Record<string, unknown>;
  created_at: string;
}

export interface GraphEdgeRecord {
  edge_id: string;
  source_node_id: string;
  target_node_id: string;
  relation_type: GraphRelationType;
  properties: Record<string, unknown>;
  created_at: string;
}

export interface TimelineEventRecord {
  event_id: string;
  memory_id: string;
  related_memory_id: string | null;
  event_type:
    | 'CREATED'
    | 'UPDATED_SUPERSEDED'
    | 'COEXIST_ADDED'
    | 'CONFLICT_FLAGGED'
    | 'HUMAN_RESOLVED'
    | 'REJECTED';
  subject: string;
  summary: string;
  valid_from: string;
  valid_to: string | null;
  recorded_at: string;
  source_id: string;
  metadata: Record<string, unknown>;
}

export interface WorkflowTraceStep {
  node: string;
  status: 'completed' | 'skipped' | 'fallback';
  duration_ms: number;
  summary: string;
}

export interface ProcessMemoryInput {
  statement: string;
  source_id?: string;
  source_type?: SourceType;
  source_timestamp?: string;
  valid_from?: string;
  context?: string;
  verification_status?: VerificationStatus;
  confidence_score?: number;
  metadata?: Record<string, unknown>;
}

export interface ProcessMemoryResult {
  run_id: string;
  decision: DecisionType;
  memory: MemoryRecord | null;
  superseded_memory: MemoryRecord | null;
  conflict: ConflictRecord | null;
  explanation: string;
  reasoning_mode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback';
  embedding_provider: 'gemini-embedding-2' | 'local-hash-tfidf-fallback';
  latency_ms: number;
  trace: WorkflowTraceStep[];
}

export interface ChatCitation {
  memory_id: string;
  subject: string;
  predicate: string;
  object: string;
  context: string;
  memory_status: MemoryStatus;
  verification_status: VerificationStatus;
  source_id: string;
  source_type: SourceType;
  source_reliability: number;
  valid_from: string;
  valid_to: string | null;
  recorded_at: string;
  confidence_score: number;
  similarity_score: number;
  supersedes_memory_id: string | null;
}

export type ResolutionDecisionType =
  | 'PRESERVE_VERIFIED_MEMORY'
  | 'RETURN_VERIFIED_MEMORY'
  | 'RETURN_HISTORICAL_MEMORY'
  | 'RETURN_CONTEXT_SCOPED_MEMORIES'
  | 'CONFLICT_SUMMARY'
  | 'PROVENANCE_REPORT'
  | 'MIGRATION_HISTORY'
  | 'NO_MATCHING_MEMORY';

export interface StructuredMemoryAnswer {
  memory_id: string;
  entity: string;
  attribute: string;
  display_attribute: string;
  value: string;
  context: string;
  verification_status: VerificationStatus;
  memory_status: MemoryStatus;
  valid_since: string;
  valid_until: string | null;
  recorded_at: string;
  source_id: string;
  source_type: SourceType;
  source_reliability: number;
  confidence_score: number;
  supersedes_memory_id: string | null;
  raw_statement: string;
}

export interface StructuredResolutionConflict {
  conflict_id: string;
  existing_memory_id: string;
  candidate_memory_id: string | null;
  entity: string;
  attribute: string;
  value: string;
  source_id: string;
  source_type: SourceType;
  source_reliability: number;
  verification_status: VerificationStatus;
  status: 'PENDING_VERIFICATION' | ConflictRecord['resolution_status'];
  conflict_type: ConflictType;
  recommended_decision: DecisionType;
  confidence: number;
  nli_label: NliLabel;
  nli_score: number;
  valid_from: string;
  context: string;
  explanation: string;
  raw_statement: string;
}

export interface ResolutionReasoningStep {
  step: number;
  title: string;
  detail: string;
  status: 'completed' | 'warning' | 'info';
}

export interface StructuredResolutionPayload {
  decision: ResolutionDecisionType;
  headline: string;
  explanation: string;
  resolved_answer: StructuredMemoryAnswer | null;
  supporting_memories: StructuredMemoryAnswer[];
  conflicts: StructuredResolutionConflict[];
  reasoning_steps: ResolutionReasoningStep[];
  conflicts_checked: number;
  memories_retrieved: number;
}

export interface ChatResponsePayload {
  answer: string;
  temporal_intent: 'CURRENT' | 'HISTORICAL' | 'MIGRATION_EVENT' | 'PROVENANCE' | 'CONFLICT_CHECK';
  target_date: string | null;
  citations: ChatCitation[];
  unresolved_conflicts: ConflictRecord[];
  reasoning_mode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback';
  latency_ms: number;
  structured_resolution: StructuredResolutionPayload;
}

export interface AnalyticsSummary {
  counts: {
    total_memories: number;
    active_memories: number;
    historical_memories: number;
    disputed_memories: number;
    rejected_memories: number;
    total_conflicts: number;
    resolved_conflicts: number;
    pending_verification: number;
  };
  decision_distribution: Array<{ decision: DecisionType; count: number }>;
  conflict_type_distribution: Array<{ conflict_type: string; count: number }>;
  latency_stats: {
    avg_ms: number;
    p95_ms: number;
    total_runs: number;
  };
  recent_runs: Array<{
    run_id: string;
    statement: string;
    decision: DecisionType;
    latency_ms: number;
    reasoning_mode: string;
    created_at: string;
  }>;
  latest_evaluation: EvaluationReport | null;
}

export interface EvaluationMetricComparison {
  metric: string;
  memory_mesh: number;
  conventional_rag: number;
  unit: string;
}

export interface EvaluationReport {
  evaluation_id: string;
  dataset_size: number;
  evaluated_count: number;
  created_at: string;
  category_breakdown: Array<{
    category: string;
    total: number;
    memory_mesh_accuracy: number;
    conventional_rag_accuracy: number;
  }>;
  metrics: {
    conflict_precision: number;
    conflict_recall: number;
    conflict_f1: number;
    decision_accuracy: number;
    temporal_validity_accuracy: number;
    retrieval_precision: number;
    retrieval_recall: number;
    provenance_accuracy: number;
    avg_latency_ms: number;
    p95_latency_ms: number;
    conventional_rag_decision_accuracy: number;
    conventional_rag_temporal_accuracy: number;
    conventional_rag_conflict_f1: number;
    conventional_rag_retrieval_precision: number;
  };
  comparison_chart: EvaluationMetricComparison[];
}
