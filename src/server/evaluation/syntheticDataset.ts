import type { DecisionType, SourceType } from '../../types/memory.ts';

export interface SyntheticScenario {
  id: string;
  category:
    | 'technology_version'
    | 'user_preference'
    | 'organizational_change'
    | 'project_deadline'
    | 'infrastructure_migration'
    | 'duplicate_statement'
    | 'conflicting_sources'
    | 'context_dependent'
    | 'historical_correction';
  baseline_statement: string;
  baseline_source_type: SourceType;
  baseline_source_id: string;
  baseline_valid_from: string;
  incoming_statement: string;
  incoming_source_type: SourceType;
  incoming_source_id: string;
  incoming_valid_from: string;
  incoming_context?: string;
  expected_decision: DecisionType;
  expected_has_conflict: boolean;
  temporal_query: string;
  expected_answer_substring: string;
  expected_source_id: string;
}

const SERVICES = [
  'Auth Service',
  'Billing Engine',
  'Inference Worker',
  'Analytics Pipeline',
  'Edge Gateway',
  'Telemetry Collector',
  'Search Indexer',
  'Notification Hub',
  'Scheduler Core',
  'Payment Router',
];

const PEOPLE = [
  'Alice Chen',
  'Marcus Vance',
  'Priya Patel',
  'David Kim',
  'Elena Rostova',
  'Liam OConnor',
  'Sofia Alvarez',
  'Noah Takahashi',
  'Maya Lin',
  'Lucas Meyer',
];

const PROJECTS = [
  'Project Atlas',
  'Project Helios',
  'Project Nimbus',
  'Project Orion',
  'Project Vega',
  'Project Aurora',
  'Project Borealis',
  'Project Polaris',
  'Project Zenith',
  'Project Meridian',
];

/**
 * Generates a reproducible synthetic benchmark of 540 scenarios (60 per category)
 * with ground-truth decisions, conflict expectations, and bitemporal Q&A targets.
 */
export function generateSyntheticDataset(): SyntheticScenario[] {
  const scenarios: SyntheticScenario[] = [];

  for (let i = 0; i < 60; i++) {
    const svc = `${SERVICES[i % SERVICES.length]} ${Math.floor(i / SERVICES.length) + 1}`;
    const person = `${PEOPLE[i % PEOPLE.length]} ${Math.floor(i / PEOPLE.length) + 1}`;
    const proj = `${PROJECTS[i % PROJECTS.length]} ${Math.floor(i / PROJECTS.length) + 1}`;

    // 1. Technology version changes (UPDATE)
    const pyOld = `Python 3.${8 + (i % 3)}`;
    const pyNew = `Python 3.${11 + (i % 2)}`;
    scenarios.push({
      id: `syn_tech_${i + 1}`,
      category: 'technology_version',
      baseline_statement: `${svc} uses ${pyOld}.`,
      baseline_source_type: 'verified_ops_log',
      baseline_source_id: 'ops_registry',
      baseline_valid_from: '2026-01-05T00:00:00.000Z',
      incoming_statement: `${svc} migrated to ${pyNew} on February 18.`,
      incoming_source_type: 'verified_ops_log',
      incoming_source_id: 'release_pipeline',
      incoming_valid_from: '2026-02-18T00:00:00.000Z',
      expected_decision: 'UPDATE',
      expected_has_conflict: true,
      temporal_query: `What version does ${svc} use before February 18?`,
      expected_answer_substring: pyOld,
      expected_source_id: 'ops_registry',
    });

    // 2. User preference changes (UPDATE)
    const prefOld = i % 2 === 0 ? 'Vim keybindings' : 'Light theme';
    const prefNew = i % 2 === 0 ? 'VSCode keybindings' : 'Dark theme';
    scenarios.push({
      id: `syn_pref_${i + 1}`,
      category: 'user_preference',
      baseline_statement: `${person} prefers ${prefOld}.`,
      baseline_source_type: 'user_statement',
      baseline_source_id: 'user_profile_settings',
      baseline_valid_from: '2026-01-10T00:00:00.000Z',
      incoming_statement: `${person} switched to ${prefNew} on March 1.`,
      incoming_source_type: 'user_statement',
      incoming_source_id: 'user_profile_settings',
      incoming_valid_from: '2026-03-01T00:00:00.000Z',
      expected_decision: 'UPDATE',
      expected_has_conflict: true,
      temporal_query: `What does ${person} currently prefer?`,
      expected_answer_substring: prefNew,
      expected_source_id: 'user_profile_settings',
    });

    // 3. Organizational changes (UPDATE)
    const leadOld = `Team Lead A${i}`;
    const leadNew = `Team Lead B${i}`;
    scenarios.push({
      id: `syn_org_${i + 1}`,
      category: 'organizational_change',
      baseline_statement: `${proj} manager is ${leadOld}.`,
      baseline_source_type: 'official_docs',
      baseline_source_id: 'hr_directory',
      baseline_valid_from: '2026-01-02T00:00:00.000Z',
      incoming_statement: `${proj} manager changed to ${leadNew} on February 20.`,
      incoming_source_type: 'official_docs',
      incoming_source_id: 'hr_org_memo',
      incoming_valid_from: '2026-02-20T00:00:00.000Z',
      expected_decision: 'UPDATE',
      expected_has_conflict: true,
      temporal_query: `Who currently manages ${proj}?`,
      expected_answer_substring: leadNew,
      expected_source_id: 'hr_org_memo',
    });

    // 4. Project deadline modifications (UPDATE)
    const dlOld = `March ${10 + (i % 15)}`;
    const dlNew = `April ${12 + (i % 15)}`;
    scenarios.push({
      id: `syn_dl_${i + 1}`,
      category: 'project_deadline',
      baseline_statement: `${proj} deadline is ${dlOld}.`,
      baseline_source_type: 'official_docs',
      baseline_source_id: 'pm_roadmap',
      baseline_valid_from: '2026-01-15T00:00:00.000Z',
      incoming_statement: `${proj} deadline moved to ${dlNew} on February 25.`,
      incoming_source_type: 'official_docs',
      incoming_source_id: 'pm_steering_update',
      incoming_valid_from: '2026-02-25T00:00:00.000Z',
      expected_decision: 'UPDATE',
      expected_has_conflict: true,
      temporal_query: `What is the current deadline for ${proj}?`,
      expected_answer_substring: dlNew,
      expected_source_id: 'pm_steering_update',
    });

    // 5. Infrastructure migrations (UPDATE)
    const dbOld = i % 2 === 0 ? 'PostgreSQL 14' : 'MySQL 8.0';
    const dbNew = i % 2 === 0 ? 'PostgreSQL 16' : 'PostgreSQL 17';
    scenarios.push({
      id: `syn_infra_${i + 1}`,
      category: 'infrastructure_migration',
      baseline_statement: `${svc} database is ${dbOld}.`,
      baseline_source_type: 'verified_ops_log',
      baseline_source_id: 'terraform_state',
      baseline_valid_from: '2026-01-08T00:00:00.000Z',
      incoming_statement: `${svc} database migrated to ${dbNew} on March 5.`,
      incoming_source_type: 'verified_ops_log',
      incoming_source_id: 'db_migration_audit',
      incoming_valid_from: '2026-03-05T00:00:00.000Z',
      expected_decision: 'UPDATE',
      expected_has_conflict: true,
      temporal_query: `Which database did ${svc} use in January?`,
      expected_answer_substring: dbOld,
      expected_source_id: 'terraform_state',
    });

    // 6. Duplicate statements (REJECT)
    scenarios.push({
      id: `syn_dup_${i + 1}`,
      category: 'duplicate_statement',
      baseline_statement: `${svc} uses Python 3.12.`,
      baseline_source_type: 'verified_ops_log',
      baseline_source_id: 'ops_registry',
      baseline_valid_from: '2026-01-12T00:00:00.000Z',
      incoming_statement: `${svc} uses Python 3.12.`,
      incoming_source_type: 'user_statement',
      incoming_source_id: 'slack_copy',
      incoming_valid_from: '2026-02-10T00:00:00.000Z',
      expected_decision: 'REJECT',
      expected_has_conflict: false,
      temporal_query: `What Python version does ${svc} currently use?`,
      expected_answer_substring: 'Python 3.12',
      expected_source_id: 'ops_registry',
    });

    // 7. Conflicting unverified sources (VERIFY)
    scenarios.push({
      id: `syn_conf_${i + 1}`,
      category: 'conflicting_sources',
      baseline_statement: `${svc} uses Python 3.12.`,
      baseline_source_type: 'verified_ops_log',
      baseline_source_id: 'ops_registry',
      baseline_valid_from: '2026-02-15T00:00:00.000Z',
      incoming_statement: `${svc} uses Python 3.9.`,
      incoming_source_type: 'unverified_source',
      incoming_source_id: 'unverified_chat_rumor',
      incoming_valid_from: '2026-02-22T00:00:00.000Z',
      expected_decision: 'VERIFY',
      expected_has_conflict: true,
      temporal_query: `What Python version does ${svc} currently use?`,
      expected_answer_substring: 'Python 3.12',
      expected_source_id: 'ops_registry',
    });

    // 8. Context-dependent memories (COEXIST)
    scenarios.push({
      id: `syn_ctx_${i + 1}`,
      category: 'context_dependent',
      baseline_statement: `${svc} uses Python 3.10 in production.`,
      baseline_source_type: 'verified_ops_log',
      baseline_source_id: 'prod_manifest',
      baseline_valid_from: '2026-01-20T00:00:00.000Z',
      incoming_statement: `${svc} uses Python 3.12 in testing.`,
      incoming_source_type: 'verified_ops_log',
      incoming_source_id: 'qa_manifest',
      incoming_valid_from: '2026-02-01T00:00:00.000Z',
      incoming_context: 'testing',
      expected_decision: 'COEXIST',
      expected_has_conflict: false,
      temporal_query: `What Python version does ${svc} currently use?`,
      expected_answer_substring: 'Python 3.10',
      expected_source_id: 'prod_manifest',
    });

    // 9. Historical corrections / outdated incoming report & stale "still uses" claims (VERIFY)
    const isStaleStill = i % 2 === 1;
    scenarios.push({
      id: `syn_hist_${i + 1}`,
      category: 'historical_correction',
      baseline_statement: `${svc} migrated to Python 3.12 on February 15.`,
      baseline_source_type: 'verified_ops_log',
      baseline_source_id: 'ops_registry',
      baseline_valid_from: '2026-02-15T00:00:00.000Z',
      incoming_statement: isStaleStill ? `${svc} still uses Python 3.10.` : `${svc} uses Python 3.10.`,
      incoming_source_type: isStaleStill ? 'user_statement' : 'chat_report',
      incoming_source_id: isStaleStill ? 'stale_user_claim' : 'stale_support_note',
      incoming_valid_from: isStaleStill ? '2026-03-10T00:00:00.000Z' : '2026-01-10T00:00:00.000Z',
      expected_decision: 'VERIFY',
      expected_has_conflict: true,
      temporal_query: `What Python version does ${svc} currently use?`,
      expected_answer_substring: 'Python 3.12',
      expected_source_id: 'ops_registry',
    });
  }

  return scenarios;
}
