import { embedTextWithGemini } from './gemini.ts';
import type { MemoryRecord } from '../types/memory.ts';

const LOCAL_DIM = 256;

const SYNONYM_MAP: Record<string, string> = {
  migrated: 'upgrade transition moved version uses',
  upgraded: 'upgrade transition moved version uses',
  switched: 'changed transition replaced',
  python: 'python runtime interpreter language',
  production: 'prod live production environment',
  testing: 'test qa staging sandbox environment',
  deadline: 'due_date schedule target_date milestone',
  due: 'due_date schedule deadline',
  manager: 'lead supervisor reports_to head',
  role: 'title position job',
  prefers: 'preference favorite likes uses',
  database: 'db datastore storage engine',
  uses: 'runs utilizes version configured_with',
};

function fnv1aHash(str: string): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function normalizeVector(vec: number[]): number[] {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm === 0) {
    return vec.slice();
  }
  return vec.map((v) => v / norm);
}

/**
 * Deterministic local semantic-hashed embedding fallback (character 3-grams +
 * expanded lexical tokens). Explicitly marked as `local-hash-tfidf-fallback`
 * whenever Gemini embeddings are unavailable or offline.
 */
export function computeLocalFallbackEmbedding(text: string): number[] {
  const vec = new Array<number>(LOCAL_DIM).fill(0);
  const cleaned = text.toLowerCase().replace(/[^a-z0-9._\s-]/g, ' ');
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);

  const expandedTokens: string[] = [];
  for (const tok of rawTokens) {
    expandedTokens.push(tok);
    const syn = SYNONYM_MAP[tok];
    if (syn) {
      expandedTokens.push(...syn.split(' '));
    }
  }

  for (const tok of expandedTokens) {
    const idx = fnv1aHash(`tok:${tok}`) % LOCAL_DIM;
    const sign = (fnv1aHash(`sign:${tok}`) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * (tok.length > 3 ? 1.4 : 1.0);

    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const gram = tok.slice(i, i + 3);
        const gIdx = fnv1aHash(`gram:${gram}`) % LOCAL_DIM;
        vec[gIdx] += 0.35;
      }
    }
  }

  return normalizeVector(vec);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) {
    return 0;
  }
  return Math.max(-1, Math.min(1, dot / denom));
}

export async function generateEmbedding(
  text: string,
  options?: { allowRemote?: boolean }
): Promise<{
  vector: number[];
  provider: 'gemini-embedding-2' | 'local-hash-tfidf-fallback';
}> {
  const allowRemote = options?.allowRemote ?? true;
  if (allowRemote) {
    const res = await embedTextWithGemini(text);
    if (res.ok) {
      return {
        vector: normalizeVector(res.vector),
        provider: 'gemini-embedding-2',
      };
    }
  }
  return {
    vector: computeLocalFallbackEmbedding(text),
    provider: 'local-hash-tfidf-fallback',
  };
}

export interface VectorSearchHit {
  memory: MemoryRecord;
  similarity: number;
}

/**
 * In-memory flat cosine vector index modeled after FAISS IndexFlatIP.
 * Handles mixed embedding providers gracefully by falling back to local
 * normalized vector comparison if dimensions differ.
 */
export class FlatVectorIndex {
  private entries = new Map<string, { memory: MemoryRecord; vector: number[] }>();

  public clear(): void {
    this.entries.clear();
  }

  public upsert(memory: MemoryRecord): void {
    const vec =
      memory.embedding && memory.embedding.length > 0
        ? normalizeVector(memory.embedding)
        : computeLocalFallbackEmbedding(
            `${memory.subject} ${memory.predicate} ${memory.object} ${memory.context} ${memory.raw_statement}`
          );
    this.entries.set(memory.memory_id, { memory, vector: vec });
  }

  public rebuild(memories: MemoryRecord[]): void {
    this.clear();
    for (const mem of memories) {
      this.upsert(mem);
    }
  }

  public search(
    queryVector: number[],
    queryText: string,
    topK: number = 10
  ): VectorSearchHit[] {
    const normQuery = normalizeVector(queryVector);
    const localQuery = computeLocalFallbackEmbedding(queryText);

    const hits: VectorSearchHit[] = [];
    for (const { memory, vector } of this.entries.values()) {
      let sim = 0;
      if (vector.length === normQuery.length && normQuery.length > 0) {
        sim = cosineSimilarity(normQuery, vector);
      } else {
        const fallbackMemVec = computeLocalFallbackEmbedding(
          `${memory.subject} ${memory.predicate} ${memory.object} ${memory.context} ${memory.raw_statement}`
        );
        sim = cosineSimilarity(localQuery, fallbackMemVec);
      }
      hits.push({ memory, similarity: Number(sim.toFixed(4)) });
    }

    hits.sort((a, b) => b.similarity - a.similarity);
    return hits.slice(0, topK);
  }
}
