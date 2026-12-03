import type {
  ConflictRecord,
  GraphEdgeRecord,
  GraphNodeRecord,
  GraphNodeType,
  GraphRelationType,
  MemoryRecord,
} from '../types/memory.ts';
import type { MemoryStorageAdapter } from './db.ts';

function slugId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}:${clean || 'unknown'}`;
}

/**
 * In-memory directed multigraph modeled after NetworkX MultiDiGraph,
 * backed by the storage adapter and designed for drop-in Neo4j replacement.
 */
export class MemoryKnowledgeGraph {
  private store: MemoryStorageAdapter;

  constructor(store: MemoryStorageAdapter) {
    this.store = store;
  }

  private ensureNode(
    nodeId: string,
    nodeType: GraphNodeType,
    label: string,
    properties: Record<string, unknown>,
    createdAt: string
  ): void {
    const node: GraphNodeRecord = {
      node_id: nodeId,
      node_type: nodeType,
      label,
      properties,
      created_at: createdAt,
    };
    this.store.upsertGraphNode(node);
  }

  private ensureEdge(
    sourceNodeId: string,
    targetNodeId: string,
    relationType: GraphRelationType,
    properties: Record<string, unknown>,
    createdAt: string
  ): void {
    const edgeId = `edge:${sourceNodeId}->${relationType}->${targetNodeId}`;
    const edge: GraphEdgeRecord = {
      edge_id: edgeId,
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      relation_type: relationType,
      properties,
      created_at: createdAt,
    };
    this.store.upsertGraphEdge(edge);
  }

  public recordMemoryInGraph(
    memory: MemoryRecord,
    options?: {
      supersededMemory?: MemoryRecord | null;
      eventLabel?: string;
    }
  ): void {
    const now = memory.recorded_at;
    const entityNodeId = slugId('entity', memory.subject);
    const memoryNodeId = `memory:${memory.memory_id}`;
    const sourceNodeId = slugId('source', memory.source_id);
    const contextNodeId = slugId('context', memory.context);

    this.ensureNode(
      entityNodeId,
      'Entity',
      memory.subject,
      { canonical_name: memory.subject },
      now
    );

    this.ensureNode(
      memoryNodeId,
      'Memory',
      `${memory.subject} · ${memory.predicate}: ${memory.object}`,
      {
        memory_id: memory.memory_id,
        subject: memory.subject,
        predicate: memory.predicate,
        object: memory.object,
        context: memory.context,
        memory_status: memory.memory_status,
        verification_status: memory.verification_status,
        confidence_score: memory.confidence_score,
        valid_from: memory.valid_from,
        valid_to: memory.valid_to,
        decision_explanation: memory.decision_explanation,
      },
      now
    );

    this.ensureNode(
      sourceNodeId,
      'Source',
      memory.source_id,
      {
        source_type: memory.source_type,
        reliability: memory.source_reliability,
      },
      now
    );

    this.ensureNode(
      contextNodeId,
      'Context',
      memory.context,
      { scope: memory.context },
      now
    );

    this.ensureEdge(
      entityNodeId,
      memoryNodeId,
      'HAS_MEMORY',
      { predicate: memory.predicate, status: memory.memory_status },
      now
    );

    this.ensureEdge(
      memoryNodeId,
      sourceNodeId,
      'SUPPORTED_BY',
      { reliability: memory.source_reliability, source_type: memory.source_type },
      now
    );

    this.ensureEdge(
      memoryNodeId,
      contextNodeId,
      'VALID_DURING',
      { valid_from: memory.valid_from, valid_to: memory.valid_to },
      now
    );

    if (options?.supersededMemory) {
      const oldMem = options.supersededMemory;
      const oldMemoryNodeId = `memory:${oldMem.memory_id}`;
      const eventNodeId = `event:update_${memory.memory_id}`;

      this.ensureNode(
        oldMemoryNodeId,
        'Memory',
        `${oldMem.subject} · ${oldMem.predicate}: ${oldMem.object}`,
        {
          memory_id: oldMem.memory_id,
          subject: oldMem.subject,
          predicate: oldMem.predicate,
          object: oldMem.object,
          context: oldMem.context,
          memory_status: oldMem.memory_status,
          verification_status: oldMem.verification_status,
          confidence_score: oldMem.confidence_score,
          valid_from: oldMem.valid_from,
          valid_to: oldMem.valid_to,
          decision_explanation: oldMem.decision_explanation,
        },
        oldMem.recorded_at
      );

      this.ensureEdge(
        memoryNodeId,
        oldMemoryNodeId,
        'SUPERSEDES',
        { valid_to_assigned: oldMem.valid_to, reason: memory.decision_explanation },
        now
      );

      this.ensureEdge(
        memoryNodeId,
        oldMemoryNodeId,
        'DERIVED_FROM',
        { transition: `${oldMem.object} -> ${memory.object}` },
        now
      );

      this.ensureNode(
        eventNodeId,
        'Event',
        options.eventLabel ?? `${memory.subject} updated (${oldMem.object} → ${memory.object})`,
        {
          timestamp: memory.valid_from,
          source_id: memory.source_id,
        },
        now
      );

      this.ensureEdge(
        eventNodeId,
        memoryNodeId,
        'DEPENDS_ON',
        { role: 'resulting_state' },
        now
      );
    }
  }

  public recordConflictInGraph(
    existingMemory: MemoryRecord,
    conflict: ConflictRecord
  ): void {
    const now = conflict.created_at;
    const existingNodeId = `memory:${existingMemory.memory_id}`;
    const candidateNodeId = conflict.candidate_memory_id
      ? `memory:${conflict.candidate_memory_id}`
      : `memory:pending_${conflict.conflict_id}`;
    const sourceNodeId = slugId('source', conflict.candidate_payload.source_id);
    const eventNodeId = `event:conflict_${conflict.conflict_id}`;

    this.ensureNode(
      candidateNodeId,
      'Memory',
      `${conflict.candidate_payload.subject} · ${conflict.candidate_payload.predicate}: ${conflict.candidate_payload.object}`,
      {
        memory_id: conflict.candidate_memory_id ?? conflict.conflict_id,
        subject: conflict.candidate_payload.subject,
        predicate: conflict.candidate_payload.predicate,
        object: conflict.candidate_payload.object,
        context: conflict.candidate_payload.context,
        memory_status: conflict.candidate_memory_id ? 'DISPUTED' : 'PENDING_VERIFICATION',
        verification_status: conflict.candidate_payload.verification_status,
        confidence_score: conflict.confidence,
        valid_from: conflict.candidate_payload.valid_from,
        valid_to: null,
        decision_explanation: conflict.explanation,
      },
      now
    );

    this.ensureNode(
      sourceNodeId,
      'Source',
      conflict.candidate_payload.source_id,
      {
        source_type: conflict.candidate_payload.source_type,
        reliability: conflict.candidate_payload.source_reliability,
      },
      now
    );

    this.ensureNode(
      eventNodeId,
      'Event',
      `Conflict: ${conflict.conflict_type}`,
      {
        conflict_id: conflict.conflict_id,
        resolution_status: conflict.resolution_status,
      },
      now
    );

    this.ensureEdge(
      candidateNodeId,
      existingNodeId,
      'CONTRADICTS',
      {
        conflict_type: conflict.conflict_type,
        nli_label: conflict.nli_label,
        confidence: conflict.confidence,
        resolution_status: conflict.resolution_status,
      },
      now
    );

    this.ensureEdge(
      candidateNodeId,
      sourceNodeId,
      'SUPPORTED_BY',
      {
        reliability: conflict.candidate_payload.source_reliability,
        source_type: conflict.candidate_payload.source_type,
      },
      now
    );

    this.ensureEdge(
      eventNodeId,
      existingNodeId,
      'DEPENDS_ON',
      { role: 'disputed_memory' },
      now
    );
  }

  public getGraphSnapshot(entityFilter?: string): {
    nodes: GraphNodeRecord[];
    edges: GraphEdgeRecord[];
  } {
    const allNodes = this.store.listGraphNodes();
    const allEdges = this.store.listGraphEdges();

    if (!entityFilter || entityFilter.trim() === '') {
      return { nodes: allNodes, edges: allEdges };
    }

    const q = entityFilter.toLowerCase();
    const seedIds = new Set(
      allNodes
        .filter(
          (n) =>
            n.label.toLowerCase().includes(q) ||
            String(n.properties.subject ?? '').toLowerCase().includes(q)
        )
        .map((n) => n.node_id)
    );

    // 1-hop neighborhood expansion
    const connectedIds = new Set<string>(seedIds);
    for (const e of allEdges) {
      if (seedIds.has(e.source_node_id) || seedIds.has(e.target_node_id)) {
        connectedIds.add(e.source_node_id);
        connectedIds.add(e.target_node_id);
      }
    }

    const nodes = allNodes.filter((n) => connectedIds.has(n.node_id));
    const edges = allEdges.filter(
      (e) => connectedIds.has(e.source_node_id) && connectedIds.has(e.target_node_id)
    );
    return { nodes, edges };
  }
}
