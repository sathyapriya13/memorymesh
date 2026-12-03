import type { MemoryRecord } from '../../types/memory.ts';

const MONTHS: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

export function parseNaturalDateToIso(
  text: string,
  defaultYear: number = 2026
): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // ISO format YYYY-MM-DD
  const isoMatch = trimmed.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const d = new Date(
      Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 0, 0, 0)
    );
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Month Day(, Year)
  const mdMatch = trimmed.match(
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i
  );
  if (mdMatch) {
    const monthIdx = MONTHS[mdMatch[1].toLowerCase()];
    const day = Number(mdMatch[2]);
    const year = mdMatch[3] ? Number(mdMatch[3]) : defaultYear;
    const d = new Date(Date.UTC(year, monthIdx, day, 0, 0, 0));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Month only (e.g. "in January") -> mid-month anchor so Jan 15 falls cleanly inside January
  const mOnly = trimmed.match(
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)(?:\s+(\d{4}))?\b/i
  );
  if (mOnly) {
    const monthIdx = MONTHS[mOnly[1].toLowerCase()];
    const year = mOnly[2] ? Number(mOnly[2]) : defaultYear;
    const d = new Date(Date.UTC(year, monthIdx, 15, 12, 0, 0));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return null;
}

export function isMemoryValidAt(memory: MemoryRecord, targetIso: string): boolean {
  if (memory.memory_status === 'REJECTED') {
    return false;
  }
  const targetMs = Date.parse(targetIso);
  const fromMs = Date.parse(memory.valid_from);
  if (Number.isNaN(targetMs) || Number.isNaN(fromMs)) {
    return memory.memory_status === 'ACTIVE';
  }
  if (targetMs < fromMs) {
    return false;
  }
  if (memory.valid_to) {
    const toMs = Date.parse(memory.valid_to);
    if (!Number.isNaN(toMs) && targetMs >= toMs) {
      return false;
    }
  }
  return true;
}

export interface TemporalAnalysis {
  relation: 'NEW_IS_NEWER' | 'NEW_IS_OLDER' | 'SAME_WINDOW' | 'EXPLICIT_MIGRATION';
  existing_valid_from: string;
  candidate_valid_from: string;
  explanation: string;
}

export function analyzeTemporalRelation(
  existing: MemoryRecord,
  candidateValidFrom: string,
  isMigrationOrUpdate: boolean
): TemporalAnalysis {
  const existingMs = Date.parse(existing.valid_from);
  const candidateMs = Date.parse(candidateValidFrom);

  if (isMigrationOrUpdate && candidateMs >= existingMs) {
    return {
      relation: 'EXPLICIT_MIGRATION',
      existing_valid_from: existing.valid_from,
      candidate_valid_from: candidateValidFrom,
      explanation: `Explicit transition/migration starting ${candidateValidFrom} supersedes memory valid from ${existing.valid_from}.`,
    };
  }

  if (candidateMs > existingMs) {
    return {
      relation: 'NEW_IS_NEWER',
      existing_valid_from: existing.valid_from,
      candidate_valid_from: candidateValidFrom,
      explanation: `Candidate timestamp (${candidateValidFrom}) is newer than existing memory (${existing.valid_from}).`,
    };
  }

  if (candidateMs < existingMs) {
    return {
      relation: 'NEW_IS_OLDER',
      existing_valid_from: existing.valid_from,
      candidate_valid_from: candidateValidFrom,
      explanation: `Candidate timestamp (${candidateValidFrom}) predates existing memory (${existing.valid_from}), indicating potentially outdated information.`,
    };
  }

  return {
    relation: 'SAME_WINDOW',
    existing_valid_from: existing.valid_from,
    candidate_valid_from: candidateValidFrom,
    explanation: `Both statements fall within the same temporal window (${candidateValidFrom}).`,
  };
}

export function parseQueryTemporalIntent(question: string): {
  temporal_intent: 'CURRENT' | 'HISTORICAL' | 'MIGRATION_EVENT' | 'PROVENANCE' | 'CONFLICT_CHECK';
  target_date: string | null;
} {
  const q = question.toLowerCase();

  if (/\b(conflict|contradict|dispute|unresolved|verify|pending)\b/.test(q)) {
    return { temporal_intent: 'CONFLICT_CHECK', target_date: null };
  }
  if (/\b(which source|who confirmed|provenance|evidence|source of)\b/.test(q)) {
    return { temporal_intent: 'PROVENANCE', target_date: null };
  }
  if (/\b(when was|when did|migration date|migrated on|history of)\b/.test(q)) {
    return { temporal_intent: 'MIGRATION_EVENT', target_date: null };
  }

  // "before February 15" or "before March"
  const beforeMatch = question.match(
    /\bbefore\s+([A-Za-z]+(?:\s+\d{1,2})?(?:,?\s*\d{4})?|\d{4}-\d{2}-\d{2})\b/i
  );
  if (beforeMatch) {
    const rawDate = beforeMatch[1].trim();
    const monthOnly = rawDate.match(
      /^(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)(?:\s+(\d{4}))?$/i
    );
    if (monthOnly) {
      const monthIdx = MONTHS[monthOnly[1].toLowerCase()];
      const year = monthOnly[2] ? Number(monthOnly[2]) : 2026;
      const startOfMonth = Date.UTC(year, monthIdx, 1, 0, 0, 0);
      return {
        temporal_intent: 'HISTORICAL',
        target_date: new Date(startOfMonth - 1000).toISOString(),
      };
    }
    const iso = parseNaturalDateToIso(rawDate);
    if (iso) {
      const d = new Date(Date.parse(iso) - 1000); // 1 second before boundary
      return { temporal_intent: 'HISTORICAL', target_date: d.toISOString() };
    }
  }

  // "in January", "on February 10", "during January", "as of 2026-01-20"
  const inMatch = question.match(
    /\b(?:in|on|during|at|as of)\s+([A-Za-z]+(?:\s+\d{1,2})?(?:,?\s*\d{4})?|\d{4}-\d{2}-\d{2})\b/i
  );
  if (inMatch) {
    const iso = parseNaturalDateToIso(inMatch[1]);
    if (iso) {
      return { temporal_intent: 'HISTORICAL', target_date: iso };
    }
  }

  if (/\b(used to|previously|did .+ use|historical|past|earlier|old)\b/.test(q)) {
    return { temporal_intent: 'HISTORICAL', target_date: null };
  }

  return { temporal_intent: 'CURRENT', target_date: null };
}
