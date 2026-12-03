import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SqliteMemoryStore } from '../src/server/db.ts';
import { FlatVectorIndex } from '../src/server/embeddings.ts';
import { MemoryKnowledgeGraph } from '../src/server/graph.ts';
import { MemoryWorkflowEngine } from '../src/server/pipeline/workflow.ts';
import { ContextAwareRagEngine } from '../src/server/pipeline/rag.ts';
import { deterministicExtractMemory } from '../src/server/pipeline/extraction.ts';
import { isMemoryValidAt, parseQueryTemporalIntent } from '../src/server/pipeline/temporal.ts';
import { runMandatoryDemonstration } from '../src/server/demo.ts';
import { generateSyntheticDataset } from '../src/server/evaluation/syntheticDataset.ts';
import { runBenchmarkEvaluation } from '../src/server/evaluation/evaluator.ts';
import { createMemoryMeshApp } from '../server.ts';

test('Extraction and normalization handles migrations, contexts, and dates', () => {
  const mig = deterministicExtractMemory('Server A migrated to Python 3.12 on February 15.');
  assert.equal(mig.subject, 'Server A');
  assert.equal(mig.predicate, 'python_version');
  assert.equal(mig.object, 'Python 3.12');
  assert.equal(mig.explicit_date_text, 'February 15');
  assert.equal(mig.is_migration_or_update, true);

  const ctx = deterministicExtractMemory('Gateway Service uses Python 3.12 in testing.');
  assert.equal(ctx.subject, 'Gateway Service');
  assert.equal(ctx.context, 'testing');
});

test('Temporal query intent parses historical date queries accurately', () => {
  const q1 = parseQueryTemporalIntent('What Python version did Server A use before February 15?');
  assert.equal(q1.temporal_intent, 'HISTORICAL');
  assert.ok(q1.target_date);
  assert.ok(q1.target_date.startsWith('2026-02-14'));

  const q2 = parseQueryTemporalIntent('What Python version does Server A currently use?');
  assert.equal(q2.temporal_intent, 'CURRENT');
});

test('Mandatory 7-step sequence + COEXIST preserves history and flags unverified conflict', async () => {
  const store = new SqliteMemoryStore(':memory:');
  const vec = new FlatVectorIndex();
  const graph = new MemoryKnowledgeGraph(store);
  const workflow = new MemoryWorkflowEngine(store, vec, graph);
  const rag = new ContextAwareRagEngine(store, vec);

  const demo = await runMandatoryDemonstration({
    store,
    vectorIndex: vec,
    graph,
    workflow,
    rag,
    resetFirst: false,
    allowLlm: false,
  });

  // Step 1 -> ADD
  assert.equal(demo.steps[0].result.decision, 'ADD');
  assert.equal(demo.steps[0].result.memory?.object, 'Python 3.10');

  // Step 2 -> UPDATE + SUPERSEDES + old memory preserved as HISTORICAL
  assert.equal(demo.steps[1].result.decision, 'UPDATE');
  assert.equal(demo.steps[1].result.memory?.object, 'Python 3.12');
  assert.equal(demo.steps[1].result.superseded_memory?.memory_status, 'HISTORICAL');
  assert.ok(demo.steps[1].result.superseded_memory?.valid_to);
  assert.equal(
    demo.steps[1].result.memory?.supersedes_memory_id,
    demo.steps[0].result.memory?.memory_id
  );

  // Step 4 & 5 -> Unverified Python 3.11 flagged for VERIFY, does NOT overwrite Python 3.12
  assert.equal(demo.steps[2].result.decision, 'VERIFY');
  assert.ok(demo.steps[2].result.conflict);
  assert.equal(demo.steps[2].result.conflict?.resolution_status, 'PENDING');

  // Step 6 -> Current Python version is 3.12
  assert.match(demo.rag_verification.current_answer.answer, /Python 3\.12/);

  // Step 7 -> Historical Python version before Feb 15 is 3.10
  assert.match(demo.rag_verification.historical_answer.answer, /Python 3\.10/);
  assert.ok(
    isMemoryValidAt(
      demo.steps[1].result.superseded_memory!,
      '2026-02-10T12:00:00.000Z'
    )
  );

  // COEXIST demonstration (production vs testing)
  assert.equal(demo.coexist_steps[0].result.decision, 'ADD');
  assert.equal(demo.coexist_steps[1].result.decision, 'COEXIST');

  const graphSnap = graph.getGraphSnapshot('Server A');
  assert.ok(graphSnap.edges.some((e) => e.relation_type === 'SUPERSEDES'));
  assert.ok(graphSnap.edges.some((e) => e.relation_type === 'CONTRADICTS'));
});

test('Synthetic dataset generates >= 500 scenarios and evaluation beats Conventional RAG', async () => {
  const ds = generateSyntheticDataset();
  assert.ok(ds.length >= 500, `Expected >= 500 scenarios, got ${ds.length}`);

  const report = await runBenchmarkEvaluation({ sampleSize: 90 });
  assert.ok(report.metrics.decision_accuracy >= 90);
  assert.ok(report.metrics.conflict_f1 >= 85);
  assert.ok(
    report.metrics.decision_accuracy > report.metrics.conventional_rag_decision_accuracy
  );
});

test('Express API endpoints support memory processing, conflicts, resolution, graph, chat, and analytics', async () => {
  const { app } = await createMemoryMeshApp({ dbPath: ':memory:', seedDemo: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const analyticsRes = await fetch(`${base}/api/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = (await analyticsRes.json()) as {
      counts: { pending_verification: number; active_memories: number };
    };
    assert.ok(analytics.counts.active_memories >= 4);
    assert.ok(analytics.counts.pending_verification >= 1);

    const chatRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'What Python version did Server A use before February 15?',
      }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = (await chatRes.json()) as { answer: string };
    assert.match(chatJson.answer, /Python 3\.10/);

    const conflictsRes = await fetch(`${base}/api/conflicts?status=PENDING`);
    const conflictsJson = (await conflictsRes.json()) as {
      conflicts: Array<{ conflict_id: string }>;
    };
    assert.ok(conflictsJson.conflicts.length >= 1);

    const resolveRes = await fetch(
      `${base}/api/conflicts/${conflictsJson.conflicts[0].conflict_id}/resolve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REJECT', reviewer: 'Test Suite' }),
      }
    );
    assert.equal(resolveRes.status, 200);

    const processDupRes = await fetch(`${base}/api/memories/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        statement: 'Server A uses Python 3.12.',
        source_type: 'verified_ops_log',
      }),
    });
    assert.equal(processDupRes.status, 200);
    const dupJson = (await processDupRes.json()) as { decision: string };
    assert.equal(dupJson.decision, 'REJECT');

    // Invalid date filter returns 400 cleanly
    const badDateRes = await fetch(`${base}/api/memories?date_from=not-a-date`);
    assert.equal(badDateRes.status, 400);

    // Malformed JSON returns 400 JSON error cleanly
    const badJsonRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);

    // Unrelated query with zero matching memory returns 0 citations honestly
    const noEvidenceRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'What is the CEO favorite pizza topping?',
      }),
    });
    assert.equal(noEvidenceRes.status, 200);
    const noEvidenceJson = (await noEvidenceRes.json()) as {
      answer: string;
      citations: unknown[];
    };
    assert.equal(noEvidenceJson.citations.length, 0);
    assert.match(noEvidenceJson.answer, /No verified or matching memories/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Production Server temporal evolution preserves Python 3.12 and flags April "still uses" claim as VERIFY', async () => {
  const janExtract = deterministicExtractMemory('Our production server uses Python 3.10.');
  assert.equal(janExtract.subject, 'Production Server');

  const marExtract = deterministicExtractMemory(
    'The production server migrated to Python 3.12 in March.'
  );
  assert.equal(marExtract.subject, 'Production Server');
  assert.equal(marExtract.explicit_date_text, 'March');
  assert.equal(marExtract.is_migration_or_update, true);

  const aprExtract = deterministicExtractMemory(
    'The production server still uses Python 3.10.'
  );
  assert.equal(aprExtract.subject, 'Production Server');
  assert.equal(aprExtract.object, 'Python 3.10');
  assert.equal(aprExtract.is_persistence_or_stale_claim, true);

  const store = new SqliteMemoryStore(':memory:');
  const vec = new FlatVectorIndex();
  const graph = new MemoryKnowledgeGraph(store);
  const workflow = new MemoryWorkflowEngine(store, vec, graph);
  const rag = new ContextAwareRagEngine(store, vec);

  const r1 = await workflow.processInput(
    {
      statement: 'Our production server uses Python 3.10.',
      source_id: 'jan_inventory',
      source_type: 'user_statement',
      valid_from: '2026-01-10T00:00:00.000Z',
    },
    { allowLlm: false }
  );
  assert.equal(r1.decision, 'ADD');

  const r2 = await workflow.processInput(
    {
      statement: 'The production server migrated to Python 3.12 in March.',
      source_id: 'mar_release_log',
      source_type: 'verified_ops_log',
    },
    { allowLlm: false }
  );
  assert.equal(r2.decision, 'UPDATE');
  assert.equal(r2.memory?.object, 'Python 3.12');
  assert.equal(r2.superseded_memory?.memory_status, 'HISTORICAL');
  assert.ok(r2.superseded_memory?.valid_to?.startsWith('2026-03-15'));

  const r3 = await workflow.processInput(
    {
      statement: 'The production server still uses Python 3.10.',
      source_id: 'apr_chat_claim',
      source_type: 'user_statement',
      valid_from: '2026-04-02T09:00:00.000Z',
    },
    { allowLlm: false }
  );
  assert.equal(r3.decision, 'VERIFY');
  assert.equal(r3.conflict?.conflict_type, 'OUTDATED_INFORMATION');
  assert.equal(r3.conflict?.resolution_status, 'PENDING');

  const currentAnswer = await rag.answerQuestion('Which Python version is currently used?', {
    allowLlm: false,
  });
  assert.match(currentAnswer.answer, /Python 3\.12/);
  assert.ok(currentAnswer.unresolved_conflicts.length >= 1);

  const janAnswer = await rag.answerQuestion('What did Production Server use in January?', {
    allowLlm: false,
  });
  assert.match(janAnswer.answer, /Python 3\.10/);
  assert.equal(janAnswer.structured_resolution.decision, 'RETURN_HISTORICAL_MEMORY');
  assert.equal(janAnswer.structured_resolution.resolved_answer?.value, 'Python 3.10');
  assert.equal(janAnswer.structured_resolution.resolved_answer?.memory_status, 'HISTORICAL');
});

test('POST /api/chat returns dynamic structured_resolution for 0, 1, and multiple conflicts plus no-evidence queries', async () => {
  const { app } = await createMemoryMeshApp({ dbPath: ':memory:', seedDemo: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Production Server -> 1 pending conflict (Python 3.10 from april_support_thread), verified Python 3.12 preserved
    const prodRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Which Python version is currently used by the Production Server?',
      }),
    });
    assert.equal(prodRes.status, 200);
    const prodJson = (await prodRes.json()) as {
      structured_resolution: {
        decision: string;
        resolved_answer: {
          entity: string;
          value: string;
          verification_status: string;
          source_id: string;
        } | null;
        conflicts: Array<{ value: string; source_id: string; status: string }>;
        reasoning_steps: Array<{ step: number; title: string; detail: string }>;
      };
    };
    assert.equal(prodJson.structured_resolution.decision, 'PRESERVE_VERIFIED_MEMORY');
    assert.equal(prodJson.structured_resolution.resolved_answer?.entity, 'Production Server');
    assert.equal(prodJson.structured_resolution.resolved_answer?.value, 'Python 3.12');
    assert.equal(
      prodJson.structured_resolution.resolved_answer?.verification_status,
      'EXPLICITLY_VERIFIED'
    );
    assert.equal(
      prodJson.structured_resolution.resolved_answer?.source_id,
      'prod_deploy_pipeline_mar'
    );
    assert.equal(prodJson.structured_resolution.conflicts.length, 1);
    assert.equal(prodJson.structured_resolution.conflicts[0].value, 'Python 3.10');
    assert.equal(
      prodJson.structured_resolution.conflicts[0].source_id,
      'april_support_thread'
    );
    assert.equal(
      prodJson.structured_resolution.conflicts[0].status,
      'PENDING_VERIFICATION'
    );
    assert.ok(prodJson.structured_resolution.reasoning_steps.length >= 3);

    // 2. Billing Service -> 0 conflicts
    const billingRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'What database does Billing Service use?',
      }),
    });
    assert.equal(billingRes.status, 200);
    const billingJson = (await billingRes.json()) as {
      structured_resolution: {
        decision: string;
        resolved_answer: { entity: string; value: string } | null;
        conflicts: unknown[];
      };
    };
    assert.equal(billingJson.structured_resolution.decision, 'RETURN_VERIFIED_MEMORY');
    assert.equal(billingJson.structured_resolution.resolved_answer?.entity, 'Billing Service');
    assert.match(billingJson.structured_resolution.resolved_answer?.value ?? '', /PostgreSQL 16/i);
    assert.equal(billingJson.structured_resolution.conflicts.length, 0);

    // 3. Add second pending conflict for Production Server -> multiple conflicts rendered dynamically
    const secondConflictRes = await fetch(`${base}/api/memories/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        statement: 'Production Server uses Python 3.9.',
        source_id: 'legacy_wiki_snippet',
        source_type: 'unverified_source',
        valid_from: '2026-04-05T10:00:00.000Z',
      }),
    });
    assert.equal(secondConflictRes.status, 200);

    const multiProdRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Which Python version is currently used by the Production Server?',
      }),
    });
    const multiProdJson = (await multiProdRes.json()) as {
      structured_resolution: {
        conflicts: Array<{ value: string; source_id: string }>;
      };
    };
    assert.equal(multiProdJson.structured_resolution.conflicts.length, 2);

    // 4. Unrelated query -> NO_MATCHING_MEMORY with null resolved_answer and 0 conflicts
    const emptyRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Which Kubernetes cluster hosts Mars Rover telemetry?',
      }),
    });
    assert.equal(emptyRes.status, 200);
    const emptyJson = (await emptyRes.json()) as {
      structured_resolution: {
        decision: string;
        resolved_answer: unknown;
        conflicts: unknown[];
      };
    };
    assert.equal(emptyJson.structured_resolution.decision, 'NO_MATCHING_MEMORY');
    assert.equal(emptyJson.structured_resolution.resolved_answer, null);
    assert.equal(emptyJson.structured_resolution.conflicts.length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
