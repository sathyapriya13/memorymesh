import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ConflictRecord,
  DecisionType,
  EvaluationReport,
  GraphEdgeRecord,
  GraphNodeRecord,
  MemoryRecord,
  MemoryStatus,
  TimelineEventRecord,
} from '../types/memory.ts';

export interface MemoryFilter {
  search?: string;
  entity?: string;
  source?: string;
  status?: MemoryStatus;
  context?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
}

/**
 * Storage abstraction designed so SQLite can be swapped for Neo4j / Postgres
 * without altering upstream reasoning or workflow modules.
 */
export interface MemoryStorageAdapter {
  insertMemory(memory: MemoryRecord): void;
  updateMemory(memory: MemoryRecord): void;
  getMemoryById(memoryId: string): MemoryRecord | null;
  listMemories(filter?: MemoryFilter): MemoryRecord[];
  insertConflict(conflict: ConflictRecord): void;
  updateConflict(conflict: ConflictRecord): void;
  getConflictById(conflictId: string): ConflictRecord | null;
  listConflicts(status?: string): ConflictRecord[];
  upsertGraphNode(node: GraphNodeRecord): void;
  upsertGraphEdge(edge: GraphEdgeRecord): void;
  listGraphNodes(): GraphNodeRecord[];
  listGraphEdges(): GraphEdgeRecord[];
  insertTimelineEvent(event: TimelineEventRecord): void;
  listTimelineEvents(subject?: string): TimelineEventRecord[];
  recordWorkflowRun(run: {
    run_id: string;
    statement: string;
    decision: DecisionType;
    latency_ms: number;
    reasoning_mode: string;
    created_at: string;
  }): void;
  listWorkflowRuns(limit?: number): Array<{
    run_id: string;
    statement: string;
    decision: DecisionType;
    latency_ms: number;
    reasoning_mode: string;
    created_at: string;
  }>;
  saveEvaluationReport(report: EvaluationReport): void;
  getLatestEvaluationReport(): EvaluationReport | null;
  resetAllData(): void;
}

export class SqliteMemoryStore implements MemoryStorageAdapter {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath =
      dbPath ??
      process.env.MEMORYMESH_DB_PATH ??
      path.resolve(process.cwd(), 'data/memorymesh.db');

    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }

    this.db = new DatabaseSync(resolvedPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        memory_id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        predicate TEXT NOT NULL,
        object TEXT NOT NULL,
        raw_statement TEXT NOT NULL,
        context TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_reliability REAL NOT NULL,
        source_timestamp TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        confidence_score REAL NOT NULL,
        verification_status TEXT NOT NULL,
        memory_status TEXT NOT NULL,
        supersedes_memory_id TEXT,
        decision_explanation TEXT NOT NULL,
        supporting_evidence_json TEXT NOT NULL,
        embedding_json TEXT,
        embedding_provider TEXT,
        metadata_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memories_subject ON memories(subject);
      CREATE INDEX IF NOT EXISTS idx_memories_status ON memories(memory_status);
      CREATE INDEX IF NOT EXISTS idx_memories_context ON memories(context);
      CREATE INDEX IF NOT EXISTS idx_memories_valid_from ON memories(valid_from);

      CREATE TABLE IF NOT EXISTS conflicts (
        conflict_id TEXT PRIMARY KEY,
        existing_memory_id TEXT NOT NULL,
        candidate_memory_id TEXT,
        candidate_payload_json TEXT NOT NULL,
        conflict_type TEXT NOT NULL,
        semantic_similarity REAL NOT NULL,
        nli_label TEXT NOT NULL,
        nli_score REAL NOT NULL,
        recommended_decision TEXT NOT NULL,
        confidence REAL NOT NULL,
        explanation TEXT NOT NULL,
        reasoning_mode TEXT NOT NULL,
        resolution_status TEXT NOT NULL,
        resolved_by TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_conflicts_status ON conflicts(resolution_status);

      CREATE TABLE IF NOT EXISTS graph_nodes (
        node_id TEXT PRIMARY KEY,
        node_type TEXT NOT NULL,
        label TEXT NOT NULL,
        properties_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS graph_edges (
        edge_id TEXT PRIMARY KEY,
        source_node_id TEXT NOT NULL,
        target_node_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        properties_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS timeline_events (
        event_id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        related_memory_id TEXT,
        event_type TEXT NOT NULL,
        subject TEXT NOT NULL,
        summary TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        recorded_at TEXT NOT NULL,
        source_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        run_id TEXT PRIMARY KEY,
        statement TEXT NOT NULL,
        decision TEXT NOT NULL,
        latency_ms REAL NOT NULL,
        reasoning_mode TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evaluation_runs (
        evaluation_id TEXT PRIMARY KEY,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  private mapMemoryRow(row: Record<string, unknown>): MemoryRecord {
    return {
      memory_id: String(row.memory_id),
      subject: String(row.subject),
      predicate: String(row.predicate),
      object: String(row.object),
      raw_statement: String(row.raw_statement),
      context: String(row.context),
      source_id: String(row.source_id),
      source_type: row.source_type as MemoryRecord['source_type'],
      source_reliability: Number(row.source_reliability),
      source_timestamp: String(row.source_timestamp),
      recorded_at: String(row.recorded_at),
      valid_from: String(row.valid_from),
      valid_to: row.valid_to ? String(row.valid_to) : null,
      confidence_score: Number(row.confidence_score),
      verification_status: row.verification_status as MemoryRecord['verification_status'],
      memory_status: row.memory_status as MemoryStatus,
      supersedes_memory_id: row.supersedes_memory_id ? String(row.supersedes_memory_id) : null,
      decision_explanation: String(row.decision_explanation),
      supporting_evidence: JSON.parse(String(row.supporting_evidence_json || '[]')),
      embedding: row.embedding_json ? JSON.parse(String(row.embedding_json)) : undefined,
      embedding_provider: row.embedding_provider
        ? (String(row.embedding_provider) as MemoryRecord['embedding_provider'])
        : undefined,
      metadata: JSON.parse(String(row.metadata_json || '{}')),
    };
  }

  public insertMemory(memory: MemoryRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO memories (
        memory_id, subject, predicate, object, raw_statement, context,
        source_id, source_type, source_reliability, source_timestamp,
        recorded_at, valid_from, valid_to, confidence_score,
        verification_status, memory_status, supersedes_memory_id,
        decision_explanation, supporting_evidence_json, embedding_json,
        embedding_provider, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      memory.memory_id,
      memory.subject,
      memory.predicate,
      memory.object,
      memory.raw_statement,
      memory.context,
      memory.source_id,
      memory.source_type,
      memory.source_reliability,
      memory.source_timestamp,
      memory.recorded_at,
      memory.valid_from,
      memory.valid_to,
      memory.confidence_score,
      memory.verification_status,
      memory.memory_status,
      memory.supersedes_memory_id,
      memory.decision_explanation,
      JSON.stringify(memory.supporting_evidence),
      memory.embedding ? JSON.stringify(memory.embedding) : null,
      memory.embedding_provider ?? null,
      JSON.stringify(memory.metadata ?? {})
    );
  }

  public updateMemory(memory: MemoryRecord): void {
    const stmt = this.db.prepare(`
      UPDATE memories SET
        subject = ?,
        predicate = ?,
        object = ?,
        raw_statement = ?,
        context = ?,
        source_id = ?,
        source_type = ?,
        source_reliability = ?,
        source_timestamp = ?,
        recorded_at = ?,
        valid_from = ?,
        valid_to = ?,
        confidence_score = ?,
        verification_status = ?,
        memory_status = ?,
        supersedes_memory_id = ?,
        decision_explanation = ?,
        supporting_evidence_json = ?,
        embedding_json = ?,
        embedding_provider = ?,
        metadata_json = ?
      WHERE memory_id = ?
    `);
    stmt.run(
      memory.subject,
      memory.predicate,
      memory.object,
      memory.raw_statement,
      memory.context,
      memory.source_id,
      memory.source_type,
      memory.source_reliability,
      memory.source_timestamp,
      memory.recorded_at,
      memory.valid_from,
      memory.valid_to,
      memory.confidence_score,
      memory.verification_status,
      memory.memory_status,
      memory.supersedes_memory_id,
      memory.decision_explanation,
      JSON.stringify(memory.supporting_evidence),
      memory.embedding ? JSON.stringify(memory.embedding) : null,
      memory.embedding_provider ?? null,
      JSON.stringify(memory.metadata ?? {}),
      memory.memory_id
    );
  }

  public getMemoryById(memoryId: string): MemoryRecord | null {
    const stmt = this.db.prepare(`SELECT * FROM memories WHERE memory_id = ?`);
    const row = stmt.get(memoryId) as Record<string, unknown> | undefined;
    return row ? this.mapMemoryRow(row) : null;
  }

  public listMemories(filter?: MemoryFilter): MemoryRecord[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];

    if (filter?.entity) {
      clauses.push(`LOWER(subject) LIKE LOWER(?)`);
      args.push(`%${filter.entity}%`);
    }
    if (filter?.source) {
      clauses.push(`(LOWER(source_id) LIKE LOWER(?) OR LOWER(source_type) LIKE LOWER(?))`);
      args.push(`%${filter.source}%`, `%${filter.source}%`);
    }
    if (filter?.status) {
      clauses.push(`memory_status = ?`);
      args.push(filter.status);
    }
    if (filter?.context) {
      clauses.push(`LOWER(context) = LOWER(?)`);
      args.push(filter.context);
    }
    if (filter?.date_from) {
      clauses.push(`valid_from >= ?`);
      args.push(filter.date_from);
    }
    if (filter?.date_to) {
      clauses.push(`valid_from <= ?`);
      args.push(filter.date_to);
    }
    if (filter?.search) {
      clauses.push(
        `(LOWER(subject) LIKE LOWER(?) OR LOWER(predicate) LIKE LOWER(?) OR LOWER(object) LIKE LOWER(?) OR LOWER(raw_statement) LIKE LOWER(?))`
      );
      const q = `%${filter.search}%`;
      args.push(q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filter?.limit ? `LIMIT ${Math.max(1, Math.min(1000, Math.floor(filter.limit)))}` : '';
    const sql = `SELECT * FROM memories ${whereSql} ORDER BY recorded_at DESC ${limitSql}`;
    const rows = this.db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMemoryRow(r));
  }

  private mapConflictRow(row: Record<string, unknown>): ConflictRecord {
    return {
      conflict_id: String(row.conflict_id),
      existing_memory_id: String(row.existing_memory_id),
      candidate_memory_id: row.candidate_memory_id ? String(row.candidate_memory_id) : null,
      candidate_payload: JSON.parse(String(row.candidate_payload_json)),
      conflict_type: row.conflict_type as ConflictRecord['conflict_type'],
      semantic_similarity: Number(row.semantic_similarity),
      nli_label: row.nli_label as ConflictRecord['nli_label'],
      nli_score: Number(row.nli_score),
      recommended_decision: row.recommended_decision as DecisionType,
      confidence: Number(row.confidence),
      explanation: String(row.explanation),
      reasoning_mode: row.reasoning_mode as ConflictRecord['reasoning_mode'],
      resolution_status: row.resolution_status as ConflictRecord['resolution_status'],
      resolved_by: row.resolved_by ? String(row.resolved_by) : null,
      resolved_at: row.resolved_at ? String(row.resolved_at) : null,
      created_at: String(row.created_at),
    };
  }

  public insertConflict(conflict: ConflictRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO conflicts (
        conflict_id, existing_memory_id, candidate_memory_id,
        candidate_payload_json, conflict_type, semantic_similarity,
        nli_label, nli_score, recommended_decision, confidence,
        explanation, reasoning_mode, resolution_status,
        resolved_by, resolved_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      conflict.conflict_id,
      conflict.existing_memory_id,
      conflict.candidate_memory_id,
      JSON.stringify(conflict.candidate_payload),
      conflict.conflict_type,
      conflict.semantic_similarity,
      conflict.nli_label,
      conflict.nli_score,
      conflict.recommended_decision,
      conflict.confidence,
      conflict.explanation,
      conflict.reasoning_mode,
      conflict.resolution_status,
      conflict.resolved_by,
      conflict.resolved_at,
      conflict.created_at
    );
  }

  public updateConflict(conflict: ConflictRecord): void {
    const stmt = this.db.prepare(`
      UPDATE conflicts SET
        candidate_memory_id = ?,
        resolution_status = ?,
        resolved_by = ?,
        resolved_at = ?,
        explanation = ?
      WHERE conflict_id = ?
    `);
    stmt.run(
      conflict.candidate_memory_id,
      conflict.resolution_status,
      conflict.resolved_by,
      conflict.resolved_at,
      conflict.explanation,
      conflict.conflict_id
    );
  }

  public getConflictById(conflictId: string): ConflictRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM conflicts WHERE conflict_id = ?`)
      .get(conflictId) as Record<string, unknown> | undefined;
    return row ? this.mapConflictRow(row) : null;
  }

  public listConflicts(status?: string): ConflictRecord[] {
    const rows = status
      ? (this.db
          .prepare(`SELECT * FROM conflicts WHERE resolution_status = ? ORDER BY created_at DESC`)
          .all(status) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(`SELECT * FROM conflicts ORDER BY created_at DESC`)
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapConflictRow(r));
  }

  public upsertGraphNode(node: GraphNodeRecord): void {
    this.db
      .prepare(
        `
      INSERT INTO graph_nodes (node_id, node_type, label, properties_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(node_id) DO UPDATE SET
        node_type = excluded.node_type,
        label = excluded.label,
        properties_json = excluded.properties_json
    `
      )
      .run(
        node.node_id,
        node.node_type,
        node.label,
        JSON.stringify(node.properties ?? {}),
        node.created_at
      );
  }

  public upsertGraphEdge(edge: GraphEdgeRecord): void {
    this.db
      .prepare(
        `
      INSERT INTO graph_edges (edge_id, source_node_id, target_node_id, relation_type, properties_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(edge_id) DO UPDATE SET
        properties_json = excluded.properties_json
    `
      )
      .run(
        edge.edge_id,
        edge.source_node_id,
        edge.target_node_id,
        edge.relation_type,
        JSON.stringify(edge.properties ?? {}),
        edge.created_at
      );
  }

  public listGraphNodes(): GraphNodeRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM graph_nodes ORDER BY created_at ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      node_id: String(r.node_id),
      node_type: r.node_type as GraphNodeRecord['node_type'],
      label: String(r.label),
      properties: JSON.parse(String(r.properties_json || '{}')),
      created_at: String(r.created_at),
    }));
  }

  public listGraphEdges(): GraphEdgeRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM graph_edges ORDER BY created_at ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      edge_id: String(r.edge_id),
      source_node_id: String(r.source_node_id),
      target_node_id: String(r.target_node_id),
      relation_type: r.relation_type as GraphEdgeRecord['relation_type'],
      properties: JSON.parse(String(r.properties_json || '{}')),
      created_at: String(r.created_at),
    }));
  }

  public insertTimelineEvent(event: TimelineEventRecord): void {
    this.db
      .prepare(
        `
      INSERT INTO timeline_events (
        event_id, memory_id, related_memory_id, event_type,
        subject, summary, valid_from, valid_to, recorded_at,
        source_id, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
      )
      .run(
        event.event_id,
        event.memory_id,
        event.related_memory_id,
        event.event_type,
        event.subject,
        event.summary,
        event.valid_from,
        event.valid_to,
        event.recorded_at,
        event.source_id,
        JSON.stringify(event.metadata ?? {})
      );
  }

  public listTimelineEvents(subject?: string): TimelineEventRecord[] {
    const rows = subject
      ? (this.db
          .prepare(
            `SELECT * FROM timeline_events WHERE LOWER(subject) LIKE LOWER(?) ORDER BY valid_from ASC, recorded_at ASC`
          )
          .all(`%${subject}%`) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(`SELECT * FROM timeline_events ORDER BY valid_from ASC, recorded_at ASC`)
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      event_id: String(r.event_id),
      memory_id: String(r.memory_id),
      related_memory_id: r.related_memory_id ? String(r.related_memory_id) : null,
      event_type: r.event_type as TimelineEventRecord['event_type'],
      subject: String(r.subject),
      summary: String(r.summary),
      valid_from: String(r.valid_from),
      valid_to: r.valid_to ? String(r.valid_to) : null,
      recorded_at: String(r.recorded_at),
      source_id: String(r.source_id),
      metadata: JSON.parse(String(r.metadata_json || '{}')),
    }));
  }

  public recordWorkflowRun(run: {
    run_id: string;
    statement: string;
    decision: DecisionType;
    latency_ms: number;
    reasoning_mode: string;
    created_at: string;
  }): void {
    this.db
      .prepare(
        `
      INSERT INTO workflow_runs (run_id, statement, decision, latency_ms, reasoning_mode, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `
      )
      .run(
        run.run_id,
        run.statement,
        run.decision,
        run.latency_ms,
        run.reasoning_mode,
        run.created_at
      );
  }

  public listWorkflowRuns(limit: number = 50): Array<{
    run_id: string;
    statement: string;
    decision: DecisionType;
    latency_ms: number;
    reasoning_mode: string;
    created_at: string;
  }> {
    const rows = this.db
      .prepare(`SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      run_id: String(r.run_id),
      statement: String(r.statement),
      decision: r.decision as DecisionType,
      latency_ms: Number(r.latency_ms),
      reasoning_mode: String(r.reasoning_mode),
      created_at: String(r.created_at),
    }));
  }

  public saveEvaluationReport(report: EvaluationReport): void {
    this.db
      .prepare(
        `
      INSERT INTO evaluation_runs (evaluation_id, report_json, created_at)
      VALUES (?, ?, ?)
    `
      )
      .run(report.evaluation_id, JSON.stringify(report), report.created_at);
  }

  public getLatestEvaluationReport(): EvaluationReport | null {
    const row = this.db
      .prepare(`SELECT report_json FROM evaluation_runs ORDER BY created_at DESC LIMIT 1`)
      .get() as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return JSON.parse(String(row.report_json)) as EvaluationReport;
  }

  public resetAllData(): void {
    this.db.exec(`
      DELETE FROM timeline_events;
      DELETE FROM graph_edges;
      DELETE FROM graph_nodes;
      DELETE FROM conflicts;
      DELETE FROM workflow_runs;
      DELETE FROM memories;
    `);
  }
}
