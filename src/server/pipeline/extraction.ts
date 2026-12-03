import { Type } from '@google/genai';
import { generateStructuredJson } from '../gemini.ts';
import { parseNaturalDateToIso } from './temporal.ts';

export interface ExtractedTriple {
  subject: string;
  predicate: string;
  object: string;
  context: string;
  explicit_date_text: string | null;
  is_migration_or_update: boolean;
  is_explicit_correction: boolean;
  is_uncertain_or_invalid: boolean;
  is_persistence_or_stale_claim: boolean;
  is_explicit_rollback: boolean;
  reasoning_mode: 'gemini-4-hydrogen' | 'deterministic-hybrid-fallback';
}

const MONTH_PATTERN =
  '(?:january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)';

const CONTEXT_PATTERNS: Array<{ regex: RegExp; canonical: string }> = [
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(production|prod|live)(?!\s+(?:server|cluster|node|machine|instance|host|env|environment)\b)\b/i, canonical: 'production' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(testing|test|qa)(?!\s+(?:server|cluster|node|machine|instance|host|env|environment)\b)\b/i, canonical: 'testing' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(staging|stage|pre-?prod)(?!\s+(?:server|cluster|node|machine|instance|host|env|environment)\b)\b/i, canonical: 'staging' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(development|dev|local)(?!\s+(?:server|cluster|node|machine|instance|host|env|environment)\b)\b/i, canonical: 'development' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(eu|europe|emea)\s+region\b/i, canonical: 'eu-region' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(us|north america|na)\s+region\b/i, canonical: 'us-region' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(mobile|ios|android)\b/i, canonical: 'mobile' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(web|browser|desktop)\b/i, canonical: 'web' },
  { regex: /\b(?:in|on|for)\s+(?:the\s+)?(ide|editor)\b/i, canonical: 'ide' },
];

export function normalizeEntityName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(?:the|our|a|an)\s+(?=\S)/i, '')
    .replace(/\s+(?:still|currently|already|previously|formerly)$/i, '')
    .trim();
  const base = cleaned || raw.trim().replace(/\s+/g, ' ');
  return base.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

export function normalizePredicate(raw: string, objectValue: string): string {
  const lower = raw.toLowerCase().trim().replace(/\s+/g, '_');
  const objLower = objectValue.toLowerCase();

  if (
    lower.includes('python') ||
    (lower === 'uses' && objLower.includes('python')) ||
    (lower === 'migrated_to' && objLower.includes('python'))
  ) {
    return 'python_version';
  }
  if (lower.includes('node') || (lower === 'uses' && objLower.includes('node'))) {
    return 'node_version';
  }
  if (
    lower.includes('database') ||
    lower.includes('db') ||
    /postgres|mysql|sqlite|mongodb|redis|dynamo/i.test(objLower)
  ) {
    return 'database_engine';
  }
  if (lower.includes('deadline') || lower.includes('due')) {
    return 'deadline';
  }
  if (lower.includes('lead') || lower.includes('manager') || lower.includes('reports_to')) {
    return 'team_lead';
  }
  if (
    lower.includes('prefer') ||
    /keybinding|theme|dark mode|light mode|editor|vim|vscode/i.test(objLower)
  ) {
    return 'preference';
  }
  if (lower.includes('region') || lower.includes('hosted_in') || lower.includes('deployed_in')) {
    return 'deployment_region';
  }
  if (lower.includes('migrated_to') || lower.includes('upgraded_to') || lower === 'uses') {
    return 'runtime_version';
  }
  return lower.replace(/[^a-z0-9_]/g, '') || 'attribute';
}

export function normalizeContext(raw?: string | null): string {
  if (!raw || !raw.trim()) {
    return 'global';
  }
  const c = raw.toLowerCase().trim();
  if (c === 'prod' || c === 'live' || c === 'production') return 'production';
  if (c === 'test' || c === 'qa' || c === 'testing') return 'testing';
  if (c === 'stage' || c === 'preprod' || c === 'pre-prod' || c === 'staging') return 'staging';
  if (c === 'dev' || c === 'local' || c === 'development') return 'development';
  if (c === 'all' || c === 'general' || c === 'default' || c === 'none') return 'global';
  return c.replace(/\s+/g, '-');
}

export function deterministicExtractMemory(statement: string): ExtractedTriple {
  let clean = statement.trim().replace(/[.!?]+$/, '');

  // Check explicit date phrase (supports "on February 15", "in March", "as of 2026-03-01", etc.)
  let explicitDateText: string | null = null;
  const dateRegex = new RegExp(
    `\\b(?:in|during|on|since|as of|effective|starting|from)\\s+(${MONTH_PATTERN}(?:\\s+\\d{1,2}(?:st|nd|rd|th)?)?(?:,?\\s*\\d{4})?|\\d{4}-\\d{2}-\\d{2})\\b`,
    'i'
  );
  const dateMatch = clean.match(dateRegex);
  if (dateMatch) {
    explicitDateText = dateMatch[1];
    clean = clean.replace(dateMatch[0], '').replace(/\s+/g, ' ').trim();
  }

  // Extract context (guard against matching "production server" as context)
  let context = 'global';
  for (const pat of CONTEXT_PATTERNS) {
    const m = clean.match(pat.regex);
    if (m) {
      context = pat.canonical;
      clean = clean.replace(m[0], '').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  const isRollback = /\b(reverted|rolled back|downgraded|restored to)\b/i.test(statement);
  const isMigration =
    isRollback ||
    /\b(migrated|upgraded|switched|moved|transitioned|updated|changed)\b/i.test(statement);
  const isCorrection =
    /\b(actually|correction|corrected|erratum|mistake|instead of)\b/i.test(statement);
  const isPersistenceOrStale =
    /\b(still|continues to|remains|unchanged|as before)\b/i.test(statement) && !isMigration;
  const isUncertain =
    /\b(rumor|unconfirmed|maybe|possibly|allegedly|might|probably|guess)\b/i.test(statement) ||
    clean.split(/\s+/).length < 3;

  // Strip temporal/persistence adverbs directly preceding verbs so subject stays clean
  const verbNormalized = clean
    .replace(/\b(?:still|currently|already|now|previously|formerly)\s+(?=(?:uses|runs|prefers|is|has|supports|migrated|upgraded|switched|moved|reverted|downgraded|rolled)\b)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Pattern 1: "<Subject> <attribute> (was|is|moved to|changed to|migrated to) <Object>"
  const possMatch = verbNormalized.match(
    /^(.+?)(?:'s)?\s+(deadline|owner|lead|manager|status|budget|region|version|database|runtime|theme|preference)\s+(?:is|was|changed to|moved to|migrated to|upgraded to|transitioned to|reverted to|set to|equals)\s+(.+)$/i
  );
  if (possMatch) {
    const subject = normalizeEntityName(possMatch[1]);
    const rawPred = possMatch[2];
    const object = possMatch[3].trim();
    return {
      subject,
      predicate: normalizePredicate(rawPred, object),
      object,
      context,
      explicit_date_text: explicitDateText,
      is_migration_or_update:
        isMigration || /moved to|changed to|migrated to|upgraded to|transitioned to|reverted to|set to/i.test(verbNormalized),
      is_explicit_correction: isCorrection,
      is_uncertain_or_invalid: isUncertain,
      is_persistence_or_stale_claim: isPersistenceOrStale,
      is_explicit_rollback: isRollback,
      reasoning_mode: 'deterministic-hybrid-fallback',
    };
  }

  // Pattern 2: "<Subject> migrated/upgraded/switched/reverted/downgraded to <Object>"
  const migrationMatch = verbNormalized.match(
    /^(.+?)\s+(?:migrated|upgraded|switched|moved|transitioned|updated|reverted|rolled back|downgraded)\s+(?:from\s+.+?\s+)?to\s+(.+)$/i
  );
  if (migrationMatch) {
    const subject = normalizeEntityName(migrationMatch[1]);
    const object = migrationMatch[2].trim();
    return {
      subject,
      predicate: normalizePredicate('migrated_to', object),
      object,
      context,
      explicit_date_text: explicitDateText,
      is_migration_or_update: true,
      is_explicit_correction: isCorrection,
      is_uncertain_or_invalid: isUncertain,
      is_persistence_or_stale_claim: false,
      is_explicit_rollback: isRollback,
      reasoning_mode: 'deterministic-hybrid-fallback',
    };
  }

  // Pattern 3: "<Subject> uses/runs/prefers/is/has <Object>"
  const svoMatch = verbNormalized.match(
    /^(.+?)\s+(uses|runs|prefers|is|has|supports|targets|reports to|leads|owns|maintains|stores|depends on)\s+(.+)$/i
  );
  if (svoMatch) {
    const subject = normalizeEntityName(svoMatch[1]);
    const verb = svoMatch[2];
    const object = svoMatch[3].trim();
    return {
      subject,
      predicate: normalizePredicate(verb, object),
      object,
      context,
      explicit_date_text: explicitDateText,
      is_migration_or_update: isMigration,
      is_explicit_correction: isCorrection,
      is_uncertain_or_invalid: isUncertain,
      is_persistence_or_stale_claim: isPersistenceOrStale,
      is_explicit_rollback: isRollback,
      reasoning_mode: 'deterministic-hybrid-fallback',
    };
  }

  // Fallback split
  const words = verbNormalized.split(/\s+/);
  const subject = normalizeEntityName(words.slice(0, Math.min(2, words.length)).join(' '));
  const object = words.slice(Math.min(2, words.length)).join(' ') || verbNormalized;
  return {
    subject,
    predicate: normalizePredicate('fact', object),
    object,
    context,
    explicit_date_text: explicitDateText,
    is_migration_or_update: isMigration,
    is_explicit_correction: isCorrection,
    is_uncertain_or_invalid: isUncertain,
    is_persistence_or_stale_claim: isPersistenceOrStale,
    is_explicit_rollback: isRollback,
    reasoning_mode: 'deterministic-hybrid-fallback',
  };
}

export async function extractAndNormalizeMemory(
  statement: string,
  options?: { explicitContext?: string; allowLlm?: boolean }
): Promise<
  ExtractedTriple & {
    resolved_valid_from: string | null;
  }
> {
  const allowLlm = options?.allowLlm ?? true;
  const baseline = deterministicExtractMemory(statement);

  let chosen = baseline;

  if (allowLlm) {
    const llmRes = await generateStructuredJson<{
      subject: string;
      predicate: string;
      object: string;
      context: string;
      explicit_date_text: string | null;
      is_migration_or_update: boolean;
      is_explicit_correction: boolean;
      is_uncertain_or_invalid: boolean;
    }>({
      systemInstruction:
        'You extract structured knowledge triples from operational or factual statements. Normalize entity names cleanly without leading articles like "the" or "our" (e.g. "Our production server" -> "Production Server"). Normalize predicates concisely (e.g. python_version, database_engine, deadline, team_lead, preference, deployment_region). Preserve exact version numbers and dates.',
      prompt: `Extract structured memory fields from this statement:\n"${statement}"`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING },
          predicate: { type: Type.STRING },
          object: { type: Type.STRING },
          context: { type: Type.STRING },
          explicit_date_text: { type: Type.STRING, nullable: true },
          is_migration_or_update: { type: Type.BOOLEAN },
          is_explicit_correction: { type: Type.BOOLEAN },
          is_uncertain_or_invalid: { type: Type.BOOLEAN },
        },
        required: [
          'subject',
          'predicate',
          'object',
          'context',
          'is_migration_or_update',
          'is_explicit_correction',
          'is_uncertain_or_invalid',
        ],
      },
    });

    if (llmRes.ok && llmRes.data.subject && llmRes.data.object) {
      chosen = {
        subject: normalizeEntityName(llmRes.data.subject),
        predicate: normalizePredicate(llmRes.data.predicate, llmRes.data.object),
        object: llmRes.data.object.trim(),
        context: normalizeContext(llmRes.data.context),
        explicit_date_text: llmRes.data.explicit_date_text ?? baseline.explicit_date_text,
        is_migration_or_update: llmRes.data.is_migration_or_update || baseline.is_migration_or_update,
        is_explicit_correction: llmRes.data.is_explicit_correction || baseline.is_explicit_correction,
        is_uncertain_or_invalid: llmRes.data.is_uncertain_or_invalid || baseline.is_uncertain_or_invalid,
        is_persistence_or_stale_claim: baseline.is_persistence_or_stale_claim,
        is_explicit_rollback: baseline.is_explicit_rollback,
        reasoning_mode: 'gemini-4-hydrogen',
      };
    }
  }

  const finalContext = options?.explicitContext
    ? normalizeContext(options.explicitContext)
    : normalizeContext(chosen.context);

  const resolvedValidFrom = chosen.explicit_date_text
    ? parseNaturalDateToIso(chosen.explicit_date_text)
    : null;

  return {
    ...chosen,
    context: finalContext,
    resolved_valid_from: resolvedValidFrom,
  };
}
