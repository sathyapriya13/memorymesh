import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { SqliteMemoryStore } from './src/server/db.ts';
import { FlatVectorIndex, generateEmbedding } from './src/server/embeddings.ts';
import { MemoryKnowledgeGraph } from './src/server/graph.ts';
import { isGeminiConfigured } from './src/server/gemini.ts';
import { MemoryWorkflowEngine } from './src/server/pipeline/workflow.ts';
import { ContextAwareRagEngine } from './src/server/pipeline/rag.ts';
import { evaluateSourceReliability } from './src/server/pipeline/provenance.ts';
import { runBenchmarkEvaluation } from './src/server/evaluation/evaluator.ts';
import { generateSyntheticDataset } from './src/server/evaluation/syntheticDataset.ts';
import { runMandatoryDemonstration } from './src/server/demo.ts';
import type {
  AnalyticsSummary,
  DecisionType,
  MemoryRecord,
  MemoryStatus,
  SourceType,
  VerificationStatus,
} from './src/types/memory.ts';

const SOURCE_TYPES = [
  'verified_ops_log',
  'official_docs',
  'user_statement',
  'automated_telemetry',
  'inferred_synthesis',
  'unverified_source',
  'chat_report',
] as const;

const VERIFICATION_STATUSES = [
  'EXPLICITLY_VERIFIED',
  'USER_PROVIDED',
  'INFERRED',
  'UNVERIFIED_CLAIM',
  'PENDING_VERIFICATION',
] as const;

const MEMORY_STATUSES = ['ACTIVE', 'HISTORICAL', 'DISPUTED', 'REJECTED'] as const;

function isValidDateString(val: string): boolean {
  return !Number.isNaN(Date.parse(val));
}

const optionalDateString = z
  .string()
  .refine(isValidDateString, { message: 'Invalid date/timestamp format' })
  .optional();

const CreateMemorySchema = z.object({
  subject: z.string().min(1).max(200),
  predicate: z.string().min(1).max(120),
  object: z.string().min(1).max(400),
  raw_statement: z.string().min(1).max(1000).optional(),
  context: z.string().min(1).max(100).default('global'),
  source_id: z.string().min(1).max(120).default('manual_api_entry'),
  source_type: z.enum(SOURCE_TYPES).default('user_statement'),
  valid_from: optionalDateString,
  valid_to: z
    .string()
    .refine(isValidDateString, { message: 'Invalid valid_to date format' })
    .nullable()
    .optional(),
  verification_status: z.enum(VERIFICATION_STATUSES).optional(),
  confidence_score: z.number().min(0).max(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const UpdateMemorySchema = z.object({
  object: z.string().min(1).max(400).optional(),
  context: z.string().min(1).max(100).optional(),
  valid_from: optionalDateString,
  valid_to: z
    .string()
    .refine(isValidDateString, { message: 'Invalid valid_to date format' })
    .nullable()
    .optional(),
  verification_status: z.enum(VERIFICATION_STATUSES).optional(),
  memory_status: z.enum(MEMORY_STATUSES).optional(),
  confidence_score: z.number().min(0).max(1).optional(),
  decision_explanation: z.string().max(1000).optional(),
});

const ProcessMemorySchema = z.object({
  statement: z.string().min(3).max(2000),
  source_id: z.string().max(120).optional(),
  source_type: z.enum(SOURCE_TYPES).optional(),
  source_timestamp: optionalDateString,
  valid_from: optionalDateString,
  context: z.string().max(100).optional(),
  verification_status: z.enum(VERIFICATION_STATUSES).optional(),
  confidence_score: z.number().min(0).max(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const ResolveConflictSchema = z.object({
  action: z.enum(['APPROVE_UPDATE', 'COEXIST', 'REJECT', 'KEEP_EXISTING']),
  reviewer: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
});

const ChatRequestSchema = z.object({
  question: z.string().min(2).max(1000),
  context: z.string().max(100).optional(),
  include_historical: z.boolean().optional(),
  as_of_date: optionalDateString,
});

export async function createMemoryMeshApp(options?: {
  dbPath?: string;
  seedDemo?: boolean;
}) {
  const store = new SqliteMemoryStore(options?.dbPath);
  const vectorIndex = new FlatVectorIndex();
  const graph = new MemoryKnowledgeGraph(store);
  const workflow = new MemoryWorkflowEngine(store, vectorIndex, graph);
  const rag = new ContextAwareRagEngine(store, vectorIndex);

  // Hydrate vector index from persisted SQLite records
  const existing = store.listMemories({ limit: 1000 });
  vectorIndex.rebuild(existing);

  // Seed initial demonstration & baseline evaluation on first boot if database is empty
  if ((options?.seedDemo ?? true) && existing.length === 0) {
    await runMandatoryDemonstration({
      store,
      vectorIndex,
      graph,
      workflow,
      rag,
      resetFirst: false,
      allowLlm: false,
    });
    const evalReport = await runBenchmarkEvaluation({ sampleSize: 180 });
    store.saveEvaluationReport(evalReport);
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(
    (
      err: unknown,
      _req: Request,
      res: Response,
      next: express.NextFunction
    ) => {
      if (err instanceof SyntaxError && 'body' in err) {
        res.status(400).json({ error: 'Invalid JSON request body' });
        return;
      }
      next(err);
    }
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'MemoryMesh',
      gemini_configured: isGeminiConfigured(),
      reasoning_engine: isGeminiConfigured()
        ? 'gemini-4-hydrogen'
        : 'deterministic-hybrid-fallback',
      embedding_engine: isGeminiConfigured()
        ? 'gemini-embedding-2'
        : 'local-hash-tfidf-fallback',
      endpoints: [
        'POST /api/memories',
        'GET /api/memories',
        'GET /api/memories/:id',
        'PUT /api/memories/:id',
        'POST /api/memories/process',
        'GET /api/conflicts',
        'POST /api/conflicts/:id/resolve',
        'GET /api/graph',
        'GET /api/timeline',
        'POST /api/chat',
        'GET /api/analytics',
        'POST /api/evaluate',
        'GET /api/evaluation/dataset',
        'POST /api/demo/run',
      ],
    });
  });

  // POST /api/memories — direct structured memory storage
  app.post('/api/memories', async (req: Request, res: Response) => {
    const parsed = CreateMemorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid memory payload', details: parsed.error.flatten() });
      return;
    }
    const data = parsed.data;
    const now = new Date().toISOString();
    const prov = evaluateSourceReliability(data.source_type as SourceType, data.source_id);
    const statement =
      data.raw_statement ?? `${data.subject} ${data.predicate} ${data.object} in ${data.context}.`;
    const emb = await generateEmbedding(statement, { allowRemote: isGeminiConfigured() });

    const record: MemoryRecord = {
      memory_id: `mem_${crypto.randomUUID().slice(0, 8)}`,
      subject: data.subject.trim(),
      predicate: data.predicate.trim(),
      object: data.object.trim(),
      raw_statement: statement,
      context: data.context.trim().toLowerCase(),
      source_id: data.source_id.trim(),
      source_type: data.source_type as SourceType,
      source_reliability: prov.reliability,
      source_timestamp: now,
      recorded_at: now,
      valid_from: data.valid_from ?? now,
      valid_to: data.valid_to ?? null,
      confidence_score: data.confidence_score ?? prov.reliability,
      verification_status:
        (data.verification_status as VerificationStatus | undefined) ?? prov.defaultVerification,
      memory_status: 'ACTIVE',
      supersedes_memory_id: null,
      decision_explanation: 'Stored directly via POST /api/memories.',
      supporting_evidence: [statement],
      embedding: emb.vector,
      embedding_provider: emb.provider,
      metadata: data.metadata ?? {},
    };

    store.insertMemory(record);
    vectorIndex.upsert(record);
    graph.recordMemoryInGraph(record);
    store.insertTimelineEvent({
      event_id: `evt_${crypto.randomUUID().slice(0, 8)}`,
      memory_id: record.memory_id,
      related_memory_id: null,
      event_type: 'CREATED',
      subject: record.subject,
      summary: `${record.subject}: ${record.object}`,
      valid_from: record.valid_from,
      valid_to: record.valid_to,
      recorded_at: now,
      source_id: record.source_id,
      metadata: { predicate: record.predicate, context: record.context },
    });

    const { embedding: _omit, ...publicRecord } = record;
    res.status(201).json(publicRecord);
  });

  // GET /api/memories — search and filter memories
  app.get('/api/memories', (req: Request, res: Response) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const validStatus = MEMORY_STATUSES.includes(statusParam as MemoryStatus)
      ? (statusParam as MemoryStatus)
      : undefined;

    const dateFrom = typeof req.query.date_from === 'string' ? req.query.date_from : undefined;
    const dateTo = typeof req.query.date_to === 'string' ? req.query.date_to : undefined;
    if ((dateFrom && !isValidDateString(dateFrom)) || (dateTo && !isValidDateString(dateTo))) {
      res.status(400).json({ error: 'Invalid date_from or date_to filter' });
      return;
    }

    const parsedLimit = req.query.limit ? Number(req.query.limit) : 500;
    const safeLimit = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(1000, Math.floor(parsedLimit)))
      : 500;

    const memories = store.listMemories({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      entity: typeof req.query.entity === 'string' ? req.query.entity : undefined,
      source: typeof req.query.source === 'string' ? req.query.source : undefined,
      status: validStatus,
      context: typeof req.query.context === 'string' ? req.query.context : undefined,
      date_from: dateFrom,
      date_to: dateTo,
      limit: safeLimit,
    });

    res.json({
      total: memories.length,
      memories: memories.map(({ embedding: _omit, ...rest }) => rest),
    });
  });

  // GET /api/memories/:id
  app.get('/api/memories/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const mem = store.getMemoryById(id);
    if (!mem) {
      res.status(404).json({ error: `Memory not found: ${id}` });
      return;
    }
    const { embedding: _omit, ...publicMem } = mem;
    res.json(publicMem);
  });

  // PUT /api/memories/:id
  app.put('/api/memories/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existingMem = store.getMemoryById(id);
    if (!existingMem) {
      res.status(404).json({ error: `Memory not found: ${id}` });
      return;
    }
    const parsed = UpdateMemorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload', details: parsed.error.flatten() });
      return;
    }

    const patch = parsed.data;
    const updated: MemoryRecord = {
      ...existingMem,
      object: patch.object ?? existingMem.object,
      context: patch.context ?? existingMem.context,
      valid_from: patch.valid_from ?? existingMem.valid_from,
      valid_to: patch.valid_to !== undefined ? patch.valid_to : existingMem.valid_to,
      verification_status:
        (patch.verification_status as VerificationStatus | undefined) ??
        existingMem.verification_status,
      memory_status:
        (patch.memory_status as MemoryStatus | undefined) ?? existingMem.memory_status,
      confidence_score: patch.confidence_score ?? existingMem.confidence_score,
      decision_explanation: patch.decision_explanation ?? existingMem.decision_explanation,
    };

    store.updateMemory(updated);
    vectorIndex.upsert(updated);
    graph.recordMemoryInGraph(updated);

    const { embedding: _omit, ...publicMem } = updated;
    res.json(publicMem);
  });

  // POST /api/memories/process — full 12-node conflict-aware pipeline
  app.post('/api/memories/process', async (req: Request, res: Response) => {
    const parsed = ProcessMemorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid process payload', details: parsed.error.flatten() });
      return;
    }

    try {
      const result = await workflow.processInput(parsed.data, {
        allowLlm: isGeminiConfigured(),
      });

      const sanitizeMem = (m: MemoryRecord | null) => {
        if (!m) return null;
        const { embedding: _omit, ...rest } = m;
        return rest;
      };

      res.status(200).json({
        ...result,
        memory: sanitizeMem(result.memory),
        superseded_memory: sanitizeMem(result.superseded_memory),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // GET /api/conflicts
  app.get('/api/conflicts', (req: Request, res: Response) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const conflicts = store.listConflicts(status);
    const enriched = conflicts.map((c) => {
      const existingMem = store.getMemoryById(c.existing_memory_id);
      const candidateMem = c.candidate_memory_id
        ? store.getMemoryById(c.candidate_memory_id)
        : null;
      return {
        ...c,
        existing_memory: existingMem
          ? (({ embedding: _omit, ...rest }) => rest)(existingMem)
          : null,
        candidate_memory: candidateMem
          ? (({ embedding: _omit, ...rest }) => rest)(candidateMem)
          : null,
      };
    });
    res.json({ total: enriched.length, conflicts: enriched });
  });

  // POST /api/conflicts/:id/resolve
  app.post('/api/conflicts/:id/resolve', (req: Request, res: Response) => {
    const parsed = ResolveConflictSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid resolution payload', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = workflow.resolveConflict({
        conflictId: String(req.params.id),
        action: parsed.data.action,
        reviewer: parsed.data.reviewer,
        note: parsed.data.note,
      });
      res.json({
        conflict: result.conflict,
        updated_memory: result.updated_memory
          ? (({ embedding: _omit, ...rest }) => rest)(result.updated_memory)
          : null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(404).json({ error: msg });
    }
  });

  // GET /api/graph
  app.get('/api/graph', (req: Request, res: Response) => {
    const entity = typeof req.query.entity === 'string' ? req.query.entity : undefined;
    const snapshot = graph.getGraphSnapshot(entity);
    res.json({
      node_count: snapshot.nodes.length,
      edge_count: snapshot.edges.length,
      nodes: snapshot.nodes,
      edges: snapshot.edges,
    });
  });

  // GET /api/timeline
  app.get('/api/timeline', (req: Request, res: Response) => {
    const subject = typeof req.query.subject === 'string' ? req.query.subject : undefined;
    const events = store.listTimelineEvents(subject);
    const memories = store
      .listMemories({ entity: subject, limit: 500 })
      .map(({ embedding: _omit, ...rest }) => rest);
    res.json({ events, memories });
  });

  // POST /api/chat — context-aware RAG
  app.post('/api/chat', async (req: Request, res: Response) => {
    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chat request', details: parsed.error.flatten() });
      return;
    }
    try {
      const answer = await rag.answerQuestion(parsed.data.question, {
        contextFilter: parsed.data.context,
        includeHistorical: parsed.data.include_historical,
        asOfDate: parsed.data.as_of_date,
        allowLlm: isGeminiConfigured(),
      });
      res.json(answer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // GET /api/analytics
  app.get('/api/analytics', (_req: Request, res: Response) => {
    const allMems = store.listMemories({ limit: 1000 });
    const allConflicts = store.listConflicts();
    const runs = store.listWorkflowRuns(200);

    const active = allMems.filter((m) => m.memory_status === 'ACTIVE').length;
    const historical = allMems.filter((m) => m.memory_status === 'HISTORICAL').length;
    const disputed = allMems.filter((m) => m.memory_status === 'DISPUTED').length;
    const rejected = allMems.filter((m) => m.memory_status === 'REJECTED').length;

    const pending = allConflicts.filter((c) => c.resolution_status === 'PENDING').length;
    const resolved = allConflicts.filter((c) => c.resolution_status !== 'PENDING').length;

    const decisionCounts = new Map<DecisionType, number>([
      ['ADD', 0],
      ['UPDATE', 0],
      ['COEXIST', 0],
      ['REJECT', 0],
      ['VERIFY', 0],
    ]);
    for (const r of runs) {
      decisionCounts.set(r.decision, (decisionCounts.get(r.decision) ?? 0) + 1);
    }

    const conflictTypeCounts = new Map<string, number>();
    for (const c of allConflicts) {
      conflictTypeCounts.set(
        c.conflict_type,
        (conflictTypeCounts.get(c.conflict_type) ?? 0) + 1
      );
    }

    const sortedLat = runs.map((r) => r.latency_ms).sort((a, b) => a - b);
    const avgMs =
      sortedLat.length > 0
        ? Number((sortedLat.reduce((a, b) => a + b, 0) / sortedLat.length).toFixed(2))
        : 0;
    const p95Ms =
      sortedLat.length > 0
        ? sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))]
        : 0;

    const payload: AnalyticsSummary = {
      counts: {
        total_memories: allMems.length,
        active_memories: active,
        historical_memories: historical,
        disputed_memories: disputed,
        rejected_memories: rejected,
        total_conflicts: allConflicts.length,
        resolved_conflicts: resolved,
        pending_verification: pending,
      },
      decision_distribution: Array.from(decisionCounts.entries()).map(([decision, count]) => ({
        decision,
        count,
      })),
      conflict_type_distribution: Array.from(conflictTypeCounts.entries()).map(
        ([conflict_type, count]) => ({
          conflict_type,
          count,
        })
      ),
      latency_stats: {
        avg_ms: avgMs,
        p95_ms: p95Ms,
        total_runs: runs.length,
      },
      recent_runs: runs.slice(0, 15),
      latest_evaluation: store.getLatestEvaluationReport(),
    };

    res.json(payload);
  });

  // POST /api/evaluate — run synthetic benchmark comparing MemoryMesh vs Conventional RAG
  app.post('/api/evaluate', async (req: Request, res: Response) => {
    const rawSize = req.body?.sample_size;
    const sampleSize =
      typeof rawSize === 'number' && Number.isFinite(rawSize)
        ? Math.max(30, Math.min(540, Math.floor(rawSize)))
        : 540;
    const report = await runBenchmarkEvaluation({ sampleSize });
    store.saveEvaluationReport(report);
    res.json(report);
  });

  // GET /api/evaluation/dataset — inspect synthetic dataset records
  app.get('/api/evaluation/dataset', (req: Request, res: Response) => {
    const dataset = generateSyntheticDataset();
    const rawLimit = Number(req.query.limit ?? 25);
    const rawOffset = Number(req.query.offset ?? 0);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 25;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const filtered = category ? dataset.filter((d) => d.category === category) : dataset;
    res.json({
      total: filtered.length,
      items: filtered.slice(offset, offset + limit),
    });
  });

  // POST /api/demo/run — execute mandatory 7-step + COEXIST demonstration
  app.post('/api/demo/run', async (req: Request, res: Response) => {
    const resetFirst = req.body?.reset !== false;
    const report = await runMandatoryDemonstration({
      store,
      vectorIndex,
      graph,
      workflow,
      rag,
      resetFirst,
      allowLlm: isGeminiConfigured(),
    });
    res.json(report);
  });

  return { app, store, vectorIndex, graph, workflow, rag };
}

// Start HTTP server when executed directly
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  const PORT = Number(process.env.PORT ?? 3000);
  const { app } = await createMemoryMeshApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MemoryMesh server listening on http://localhost:${PORT}`);
  });
}
