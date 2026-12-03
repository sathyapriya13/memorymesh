# MemoryMesh — Conflict-Aware Long-Term AI Memory

**Intelligence that remembers. Reasoning that evolves.**

MemoryMesh is a conflict-aware, bitemporal long-term AI memory platform built to reason about contradictions, temporal validity, source provenance, confidence, and context **before** storing or retrieving memories.

Unlike ordinary RAG pipelines that blindly append every incoming statement and return whichever vector chunk appears nearest or newest, MemoryMesh evaluates each incoming claim against existing knowledge and routes it to one of five auditable decisions:

- **ADD** — Store genuinely new factual information.
- **UPDATE** — Supersede an existing active fact while preserving its full `HISTORICAL` validity window (`valid_to`).
- **COEXIST** — Preserve multiple facts simultaneously when they apply to disjoint contexts (e.g., `production` vs `testing`).
- **REJECT** — Reject duplicate or unsupported claims without polluting the memory store.
- **VERIFY** — Flag contradictions, low-reliability sources, back-dated reports, or stale `"still uses"` re-assertions for human review without overwriting active verified truth.

---

## System Architecture

### 12-Node Stateful Agentic Pipeline (`src/server/pipeline/workflow.ts`)
Every ingested statement passes through a deterministic, trace-logged 12-node workflow modeled after LangGraph:

1. `extract_memory` — Extracts canonical `(subject, predicate, object, context)`, natural date expressions (including month-only `"in March"` or `"on February 15"`), migration cues, and persistence/rollback cues (`"still uses"`, `"reverted"`), stripping leading determiners (`"Our"` / `"The"`).
2. `normalize_memory` — Canonicalizes entity names, attributes, contexts, source reliability priors, and vector embeddings (`gemini-embedding-2` or deterministic `local-hash-tfidf-fallback`).
3. `retrieve_existing_memories` — Hybrid vector cosine search + exact entity recall across SQLite WAL storage.
4. `match_entities_and_context` — Matches active/disputed memories and checks `HISTORICAL` supersession lineage for stale re-assertions.
5. `detect_conflicts` — Classifies `DUPLICATE_INFORMATION`, `CONTEXT_DIFFERENCE`, `EXPLICIT_CORRECTION`, `OUTDATED_INFORMATION`, `CONFLICTING_SOURCES`, or `DIRECT_CONTRADICTION` via deterministic NLI + optional Gemini structured reasoning (`gemini-4-hydrogen`).
6. `analyze_temporal_validity` — Compares valid-time anchors (`EXPLICIT_MIGRATION`, `NEW_IS_NEWER`, `NEW_IS_OLDER`, `SAME_WINDOW`).
7. `evaluate_provenance` — Enforces provenance-first trust thresholds and guards against stale re-assertions overwriting migrated state.
8. `resolve_memory` — Proposes structured decision (`ADD`, `UPDATE`, `COEXIST`, `REJECT`, `VERIFY`).
9. `validate_decision` — **Deterministic Safety Gate**: enforces invariants so unverified sources, disjoint contexts, duplicates, back-dated claims, and stale `"still uses"` re-assertions can never corrupt active verified state even when LLM proposals run.
10. `update_memory_store` — Executes atomic SQLite mutations (`ACTIVE`, `HISTORICAL`, `DISPUTED`, `REJECTED`) and timeline events.
11. `update_memory_graph` — Updates `Entity`, `Memory`, `Source`, `Context`, and `Event` nodes with `HAS_MEMORY`, `SUPERSEDES`, `CONTRADICTS`, `SUPPORTED_BY`, `DERIVED_FROM`, `DEPENDS_ON`, and `VALID_DURING` edges.
12. `generate_explanation` — Produces auditable rationale and node execution trace.

### Tech Stack
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Flow (`@xyflow/react`), Recharts
- **Backend**: Node.js 22, Express 4, Zod, `node:sqlite` (WAL mode, repository adapter interface ready for Neo4j/Postgres swap)
- **AI SDK**: `@google/genai` (`gemini-4-hydrogen`, `gemini-embedding-2`) with transparent deterministic fallback when `GEMINI_API_KEY` is absent

---

## Setup & Running Locally

1. **Install dependencies**
   ```bash
   npm install
   ```
2. **Configure environment**
   ```bash
   cp .env.example .env
   ```
   Optionally set `GEMINI_API_KEY` in `.env` to enable live Gemini extraction, NLI conflict evaluation, embeddings, and grounded RAG generation. Without an API key, MemoryMesh runs deterministically using its explicitly labeled `deterministic-hybrid-fallback` and `local-hash-tfidf-fallback` engines.
3. **Start the full-stack development server (port 3000)**
   ```bash
   npm run dev
   ```
4. **Run the automated test suite**
   ```bash
   npm test
   ```
5. **Run the live CLI demonstration & benchmark**
   ```bash
   npm run demo
   ```
6. **Build for production**
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

---

## Evaluation Dataset & Methodology

MemoryMesh includes a reproducible **540-scenario synthetic benchmark** (`src/server/evaluation/syntheticDataset.ts`, 60 scenarios across each of 9 categories):
- `technology_version` (`UPDATE`)
- `user_preference` (`UPDATE`)
- `organizational_change` (`UPDATE`)
- `project_deadline` (`UPDATE`)
- `infrastructure_migration` (`UPDATE`)
- `duplicate_statement` (`REJECT`)
- `conflicting_sources` (`VERIFY`)
- `context_dependent` (`COEXIST`)
- `historical_correction` (`VERIFY` — alternating back-dated claims and newer-timestamp `"still uses"` stale re-assertions)

For each scenario, `src/server/evaluation/evaluator.ts` runs:
1. **MemoryMesh**: Full 12-node workflow over isolated in-memory SQLite + Knowledge Graph + Context-Aware RAG.
2. **Conventional RAG Baseline**: Real append-only vector retrieval baseline using the same embeddings with recency tie-breaking and zero conflict resolution, provenance checks, context isolation, or temporal validity filtering.

Measured metrics: Conflict Precision, Conflict Recall, Conflict F1, Decision Accuracy, Temporal Validity Accuracy, Retrieval Precision/Recall, Provenance Accuracy, and Mean/p95 Latency.

---

## Live Demonstration Script

You can execute this live in two ways:
- **CLI**: Run `npm run demo` (`scripts/demo.ts`).
- **Web UI**: Click **Run Demo** on the **Overview** page (or test step-by-step via **Add Memory** and **AI Assistant**).

### Walkthrough Sequence
1. **January Baseline (`ADD`)**:
   - Input: `"Our production server uses Python 3.10."`
   - Outcome: Stored as `ACTIVE` under canonical entity `Production Server`.
2. **March Migration (`UPDATE`)**:
   - Input: `"The production server migrated to Python 3.12 in March."`
   - Outcome: Extracts `"March"` (`2026-03-15`), marks `Python 3.10` as `HISTORICAL` (`valid_to` set), stores `Python 3.12` as `ACTIVE` with a `SUPERSEDES` edge.
3. **April Stale Re-Assertion (`VERIFY`)**:
   - Input: `"The production server still uses Python 3.10."` (April)
   - Outcome: Recognizes `"Production Server"` across determiner/adverb variation, detects re-assertion of superseded history, preserves `Python 3.12` as `ACTIVE`, and flags `OUTDATED_INFORMATION` in the **Conflict Center**.
4. **Context Coexistence (`COEXIST`)**:
   - Inputs: `"Gateway Service uses Python 3.10 in production."` + `"Gateway Service uses Python 3.12 in testing."`
   - Outcome: Preserves both simultaneously without false contradiction.
5. **Context-Aware RAG Queries**:
   - `"Which Python version is currently used?"` → Answers `Python 3.12`, cites verified provenance and validity, and surfaces the pending stale conflict.
   - `"What did Production Server use in January?"` → Queries bitemporal history and accurately returns `Python 3.10`.

---

## Hackathon Presentation Outline

1. **Problem (30s)**: Standard RAG has memory amnesia—appending contradictions, letting stale or unverified statements overwrite verified truth, and conflating production vs staging facts.
2. **Core Innovation (45s)**: MemoryMesh's 5-way conflict-aware decision gate (`ADD`, `UPDATE`, `COEXIST`, `REJECT`, `VERIFY`) with bitemporal valid/transaction time and deterministic safety guardrails.
3. **Live Demo (90s)**: Run the January → March migration → April `"still uses"` sequence, inspect the `Old Memory → New Information → AI Decision` chain in the Conflict Center, inspect `SUPERSEDES` / `CONTRADICTS` edges in the Knowledge Graph, and query current vs historical state in the AI Assistant.
4. **Benchmark Proof (30s)**: Show the live 540-scenario evaluation comparing MemoryMesh against append-only Conventional RAG across Decision Accuracy, Conflict F1, and Temporal Validity.
5. **Architecture & Scale (15s)**: Storage adapter abstraction (`SqliteMemoryStore`) ready for Neo4j/PostgreSQL, hybrid Gemini + deterministic offline resilience, and full auditability.

---

## REST API Reference

- `GET /api/health` — Service health & active reasoning/embedding engines
- `POST /api/memories` — Direct structured memory creation
- `GET /api/memories` — Search and filter by entity, source, date, context, and status
- `GET /api/memories/:id` / `PUT /api/memories/:id` — Inspect or update memory metadata
- `POST /api/memories/process` — Execute full 12-node conflict-aware workflow
- `GET /api/conflicts` / `POST /api/conflicts/:id/resolve` — Inspect & adjudicate conflicts
- `GET /api/graph` — Knowledge graph snapshot (`nodes`, `edges`)
- `GET /api/timeline` — Bitemporal intervals and state transition events
- `POST /api/chat` — Context-aware & temporal RAG question answering
- `GET /api/analytics` — Live counts, decision distribution, latency, and evaluation report
- `POST /api/evaluate` / `GET /api/evaluation/dataset` — Run benchmark & inspect dataset
- `POST /api/demo/run` — Execute full demonstration sequence
