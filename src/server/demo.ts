import type { SqliteMemoryStore } from './db.ts';
import type { FlatVectorIndex } from './embeddings.ts';
import type { MemoryKnowledgeGraph } from './graph.ts';
import type { MemoryWorkflowEngine } from './pipeline/workflow.ts';
import type { ContextAwareRagEngine } from './pipeline/rag.ts';
import type { ChatResponsePayload, ProcessMemoryResult } from '../types/memory.ts';

export interface DemoSequenceReport {
  steps: Array<{
    step: number;
    label: string;
    result: ProcessMemoryResult;
  }>;
  coexist_steps: Array<{
    step: number;
    label: string;
    result: ProcessMemoryResult;
  }>;
  temporal_evolution_steps: Array<{
    step: number;
    label: string;
    result: ProcessMemoryResult;
  }>;
  rag_verification: {
    current_question: string;
    current_answer: ChatResponsePayload;
    historical_question: string;
    historical_answer: ChatResponsePayload;
    generic_current_question: string;
    generic_current_answer: ChatResponsePayload;
  };
}

/**
 * Runs the mandatory 7-step Server A demonstration, the Gateway Service COEXIST demonstration,
 * and the Production Server temporal evolution & stale "still uses" re-assertion demonstration,
 * along with representative operational memories so the dashboard starts populated with real records.
 */
export async function runMandatoryDemonstration(deps: {
  store: SqliteMemoryStore;
  vectorIndex: FlatVectorIndex;
  graph: MemoryKnowledgeGraph;
  workflow: MemoryWorkflowEngine;
  rag: ContextAwareRagEngine;
  resetFirst?: boolean;
  allowLlm?: boolean;
}): Promise<DemoSequenceReport> {
  if (deps.resetFirst) {
    deps.store.resetAllData();
    deps.vectorIndex.clear();
  }

  const allowLlm = deps.allowLlm ?? false;

  // Step 1: Server A uses Python 3.10
  const s1 = await deps.workflow.processInput(
    {
      statement: 'Server A uses Python 3.10.',
      source_id: 'ops_inventory_2026_01',
      source_type: 'verified_ops_log',
      valid_from: '2026-01-05T00:00:00.000Z',
      source_timestamp: '2026-01-05T00:00:00.000Z',
      verification_status: 'EXPLICITLY_VERIFIED',
    },
    { allowLlm }
  );

  // Step 2 & 3: Server A migrated to Python 3.12 on February 15 -> UPDATE + SUPERSEDES
  const s2 = await deps.workflow.processInput(
    {
      statement: 'Server A migrated to Python 3.12 on February 15.',
      source_id: 'ci_cd_release_log_feb15',
      source_type: 'verified_ops_log',
      valid_from: '2026-02-15T00:00:00.000Z',
      source_timestamp: '2026-02-15T09:00:00.000Z',
      verification_status: 'EXPLICITLY_VERIFIED',
    },
    { allowLlm }
  );

  // Step 4 & 5: Server A uses Python 3.11 from an unverified source -> VERIFY (conflict flagged, no blind overwrite)
  const s3 = await deps.workflow.processInput(
    {
      statement: 'Server A uses Python 3.11.',
      source_id: 'unverified_chat_rumor',
      source_type: 'unverified_source',
      valid_from: '2026-02-20T00:00:00.000Z',
      source_timestamp: '2026-02-20T14:30:00.000Z',
      verification_status: 'UNVERIFIED_CLAIM',
    },
    { allowLlm }
  );

  // Signature Temporal Evolution & Stale Re-Assertion Demonstration (Production Server)
  const t1 = await deps.workflow.processInput(
    {
      statement: 'Our production server uses Python 3.10.',
      source_id: 'jan_infra_onboarding',
      source_type: 'user_statement',
      valid_from: '2026-01-10T00:00:00.000Z',
      source_timestamp: '2026-01-10T10:00:00.000Z',
    },
    { allowLlm }
  );

  const t2 = await deps.workflow.processInput(
    {
      statement: 'The production server migrated to Python 3.12 in March.',
      source_id: 'prod_deploy_pipeline_mar',
      source_type: 'verified_ops_log',
      source_timestamp: '2026-03-15T12:00:00.000Z',
    },
    { allowLlm }
  );

  const t3 = await deps.workflow.processInput(
    {
      statement: 'The production server still uses Python 3.10.',
      source_id: 'april_support_thread',
      source_type: 'user_statement',
      valid_from: '2026-04-02T09:00:00.000Z',
      source_timestamp: '2026-04-02T09:00:00.000Z',
    },
    { allowLlm }
  );

  // COEXIST demonstration: production vs testing environments
  const c1 = await deps.workflow.processInput(
    {
      statement: 'Gateway Service uses Python 3.10 in production.',
      source_id: 'prod_k8s_manifest',
      source_type: 'verified_ops_log',
      valid_from: '2026-01-12T00:00:00.000Z',
      verification_status: 'EXPLICITLY_VERIFIED',
    },
    { allowLlm }
  );

  const c2 = await deps.workflow.processInput(
    {
      statement: 'Gateway Service uses Python 3.12 in testing.',
      source_id: 'qa_sandbox_manifest',
      source_type: 'verified_ops_log',
      valid_from: '2026-02-01T00:00:00.000Z',
      verification_status: 'EXPLICITLY_VERIFIED',
    },
    { allowLlm }
  );

  // Additional realistic memories across organizational, deadline, and infra categories
  await deps.workflow.processInput(
    {
      statement: 'Project Atlas deadline is March 30.',
      source_id: 'pm_roadmap_v1',
      source_type: 'official_docs',
      valid_from: '2026-01-15T00:00:00.000Z',
    },
    { allowLlm }
  );
  await deps.workflow.processInput(
    {
      statement: 'Project Atlas deadline moved to April 15 on February 28.',
      source_id: 'pm_steering_board',
      source_type: 'official_docs',
      valid_from: '2026-02-28T00:00:00.000Z',
    },
    { allowLlm }
  );
  await deps.workflow.processInput(
    {
      statement: 'Billing Service database is PostgreSQL 16.',
      source_id: 'terraform_prod_state',
      source_type: 'verified_ops_log',
      valid_from: '2026-01-20T00:00:00.000Z',
    },
    { allowLlm }
  );

  // Step 6 & 7: RAG Verification queries
  const currentQ = 'What Python version does Server A currently use?';
  const currentA = await deps.rag.answerQuestion(currentQ, { allowLlm });

  const historicalQ = 'What Python version did Server A use before February 15?';
  const historicalA = await deps.rag.answerQuestion(historicalQ, { allowLlm });

  const genericCurrentQ = 'Which Python version is currently used?';
  const genericCurrentA = await deps.rag.answerQuestion(genericCurrentQ, { allowLlm });

  return {
    steps: [
      { step: 1, label: 'Initial Assertion (ADD)', result: s1 },
      { step: 2, label: 'Verified Migration (UPDATE + SUPERSEDES)', result: s2 },
      { step: 3, label: 'Unverified Contradiction (VERIFY)', result: s3 },
    ],
    coexist_steps: [
      { step: 1, label: 'Production Runtime (ADD)', result: c1 },
      { step: 2, label: 'Testing Runtime (COEXIST)', result: c2 },
    ],
    temporal_evolution_steps: [
      { step: 1, label: 'January Baseline: Our production server uses Python 3.10 (ADD)', result: t1 },
      { step: 2, label: 'March Migration: Migrated to Python 3.12 in March (UPDATE)', result: t2 },
      { step: 3, label: 'April Stale Claim: Still uses Python 3.10 (VERIFY)', result: t3 },
    ],
    rag_verification: {
      current_question: currentQ,
      current_answer: currentA,
      historical_question: historicalQ,
      historical_answer: historicalA,
      generic_current_question: genericCurrentQ,
      generic_current_answer: genericCurrentA,
    },
  };
}
