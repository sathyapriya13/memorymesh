import { SqliteMemoryStore } from '../src/server/db.ts';
import { FlatVectorIndex } from '../src/server/embeddings.ts';
import { MemoryKnowledgeGraph } from '../src/server/graph.ts';
import { MemoryWorkflowEngine } from '../src/server/pipeline/workflow.ts';
import { ContextAwareRagEngine } from '../src/server/pipeline/rag.ts';
import { runBenchmarkEvaluation } from '../src/server/evaluation/evaluator.ts';
import { isGeminiConfigured } from '../src/server/gemini.ts';

async function main() {
  const store = new SqliteMemoryStore(':memory:');
  const vectorIndex = new FlatVectorIndex();
  const graph = new MemoryKnowledgeGraph(store);
  const workflow = new MemoryWorkflowEngine(store, vectorIndex, graph);
  const rag = new ContextAwareRagEngine(store, vectorIndex);
  const allowLlm = isGeminiConfigured();

  console.log('=== MemoryMesh Live Demonstration Script ===');
  console.log(
    `Reasoning Mode: ${allowLlm ? 'gemini-4-hydrogen' : 'deterministic-hybrid-fallback'}\n`
  );

  // 1. Temporal Evolution & Stale Re-assertion Demo
  const s1 = await workflow.processInput(
    {
      statement: 'Our production server uses Python 3.10.',
      source_id: 'jan_infra_onboarding',
      source_type: 'user_statement',
      valid_from: '2026-01-10T00:00:00.000Z',
    },
    { allowLlm }
  );
  console.log(`[1] "Our production server uses Python 3.10." (Jan)`);
  console.log(`    -> Decision: ${s1.decision} | ${s1.explanation}`);

  const s2 = await workflow.processInput(
    {
      statement: 'The production server migrated to Python 3.12 in March.',
      source_id: 'prod_deploy_pipeline_mar',
      source_type: 'verified_ops_log',
    },
    { allowLlm }
  );
  console.log(`\n[2] "The production server migrated to Python 3.12 in March."`);
  console.log(`    -> Decision: ${s2.decision} | Superseded: ${s2.superseded_memory?.memory_id} (status=${s2.superseded_memory?.memory_status}, valid_to=${s2.superseded_memory?.valid_to?.slice(0, 10)})`);

  const s3 = await workflow.processInput(
    {
      statement: 'The production server still uses Python 3.10.',
      source_id: 'april_support_thread',
      source_type: 'user_statement',
      valid_from: '2026-04-02T09:00:00.000Z',
    },
    { allowLlm }
  );
  console.log(`\n[3] "The production server still uses Python 3.10." (Apr)`);
  console.log(`    -> Decision: ${s3.decision} | Conflict Type: ${s3.conflict?.conflict_type} | Resolution Status: ${s3.conflict?.resolution_status}`);

  // 2. Context-aware COEXIST Demo
  const c1 = await workflow.processInput(
    {
      statement: 'Gateway Service uses Python 3.10 in production.',
      source_id: 'prod_k8s_manifest',
      source_type: 'verified_ops_log',
      valid_from: '2026-01-12T00:00:00.000Z',
    },
    { allowLlm }
  );
  const c2 = await workflow.processInput(
    {
      statement: 'Gateway Service uses Python 3.12 in testing.',
      source_id: 'qa_sandbox_manifest',
      source_type: 'verified_ops_log',
      valid_from: '2026-02-01T00:00:00.000Z',
    },
    { allowLlm }
  );
  console.log(`\n[4] COEXIST Check: production="${c1.decision}" + testing="${c2.decision}"`);

  // 3. Context-Aware RAG Queries
  const currentQ = await rag.answerQuestion('Which Python version is currently used?', { allowLlm });
  console.log(`\n[5] Query: "Which Python version is currently used?"`);
  console.log(`    -> Answer: ${currentQ.answer}`);

  const histQ = await rag.answerQuestion('What did Production Server use in January?', { allowLlm });
  console.log(`\n[6] Query: "What did Production Server use in January?"`);
  console.log(`    -> Answer: ${histQ.answer}`);

  // 4. Reproducible Benchmark Sample
  const report = await runBenchmarkEvaluation({ sampleSize: 90 });
  console.log(`\n[7] Benchmark (${report.evaluated_count} scenarios across 9 categories):`);
  console.log(`    -> MemoryMesh Decision Accuracy: ${report.metrics.decision_accuracy}% (Conventional RAG: ${report.metrics.conventional_rag_decision_accuracy}%)`);
  console.log(`    -> Conflict Detection F1:      ${report.metrics.conflict_f1}% (Conventional RAG: ${report.metrics.conventional_rag_conflict_f1}%)`);
  console.log(`    -> Temporal Validity Accuracy: ${report.metrics.temporal_validity_accuracy}% (Conventional RAG: ${report.metrics.conventional_rag_temporal_accuracy}%)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
