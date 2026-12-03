import type {
  AnalyticsSummary,
  ChatResponsePayload,
  ConflictRecord,
  EvaluationReport,
  GraphEdgeRecord,
  GraphNodeRecord,
  MemoryRecord,
  ProcessMemoryInput,
  ProcessMemoryResult,
  TimelineEventRecord,
} from '../types/memory';

export interface EnrichedConflict extends ConflictRecord {
  existing_memory: MemoryRecord | null;
  candidate_memory: MemoryRecord | null;
}

export interface GraphSnapshotResponse {
  node_count: number;
  edge_count: number;
  nodes: GraphNodeRecord[];
  edges: GraphEdgeRecord[];
}

export interface TimelineResponse {
  events: TimelineEventRecord[];
  memories: MemoryRecord[];
}

export interface HealthInfo {
  status: string;
  service: string;
  gemini_configured: boolean;
  reasoning_engine: string;
  embedding_engine: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error || `Request failed with status ${res.status}`);
  }
  return body as T;
}

export const api = {
  getHealth: () => requestJson<HealthInfo>('/api/health'),

  getAnalytics: () => requestJson<AnalyticsSummary>('/api/analytics'),

  listMemories: (params?: {
    search?: string;
    entity?: string;
    source?: string;
    status?: string;
    context?: string;
    date_from?: string;
    date_to?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v && v.trim() !== '') qs.set(k, v);
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ total: number; memories: MemoryRecord[] }>(`/api/memories${suffix}`);
  },

  updateMemory: (id: string, patch: Partial<MemoryRecord>) =>
    requestJson<MemoryRecord>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  processMemory: (input: ProcessMemoryInput) =>
    requestJson<ProcessMemoryResult>('/api/memories/process', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listConflicts: (status?: string) => {
    const suffix = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
    return requestJson<{ total: number; conflicts: EnrichedConflict[] }>(`/api/conflicts${suffix}`);
  },

  resolveConflict: (
    conflictId: string,
    payload: {
      action: 'APPROVE_UPDATE' | 'COEXIST' | 'REJECT' | 'KEEP_EXISTING';
      reviewer?: string;
      note?: string;
    }
  ) =>
    requestJson<{ conflict: ConflictRecord; updated_memory: MemoryRecord | null }>(
      `/api/conflicts/${encodeURIComponent(conflictId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getGraph: (entity?: string) => {
    const suffix = entity && entity.trim() ? `?entity=${encodeURIComponent(entity)}` : '';
    return requestJson<GraphSnapshotResponse>(`/api/graph${suffix}`);
  },

  getTimeline: (subject?: string) => {
    const suffix = subject && subject.trim() ? `?subject=${encodeURIComponent(subject)}` : '';
    return requestJson<TimelineResponse>(`/api/timeline${suffix}`);
  },

  chat: (payload: {
    question: string;
    context?: string;
    include_historical?: boolean;
    as_of_date?: string;
  }) =>
    requestJson<ChatResponsePayload>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runEvaluation: (sampleSize: number = 540) =>
    requestJson<EvaluationReport>('/api/evaluate', {
      method: 'POST',
      body: JSON.stringify({ sample_size: sampleSize }),
    }),

  getDatasetSample: (category?: string, limit: number = 25, offset: number = 0) => {
    const qs = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    if (category && category !== 'ALL') qs.set('category', category);
    return requestJson<{
      total: number;
      items: Array<{
        id: string;
        category: string;
        baseline_statement: string;
        incoming_statement: string;
        incoming_source_type: string;
        expected_decision: string;
        temporal_query: string;
        expected_answer_substring: string;
      }>;
    }>(`/api/evaluation/dataset?${qs.toString()}`);
  },

  runDemoSequence: (reset: boolean = true) =>
    requestJson<{
      steps: Array<{ step: number; label: string; result: ProcessMemoryResult }>;
      coexist_steps: Array<{ step: number; label: string; result: ProcessMemoryResult }>;
      temporal_evolution_steps: Array<{ step: number; label: string; result: ProcessMemoryResult }>;
      rag_verification: {
        current_question: string;
        current_answer: ChatResponsePayload;
        historical_question: string;
        historical_answer: ChatResponsePayload;
        generic_current_question: string;
        generic_current_answer: ChatResponsePayload;
      };
    }>('/api/demo/run', {
      method: 'POST',
      body: JSON.stringify({ reset }),
    }),
};
