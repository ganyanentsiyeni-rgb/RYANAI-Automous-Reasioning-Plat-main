# EDV schema and worker reconnaissance — checkpoint 1

- Tracking: #1344
- Architecture: `docs/architecture/edv-architecture.md`
- Inspected base: `main` at `b82653c95c77b861a63d9d3fa53eb1e0440f763c`
- Current Prisma schema blob: `c500e1a6c1caaea944f64b26e49a6350b52f1ff6`
- Current database contract blob: `ac0395847cb32a079f3adfd48818419cf3baa27f`
- Read-only PA schema audit blob: `412aaa5e9e7f8f48409477390f136499cff3fa4e`

## 1. Canonical execution and evidence contracts

### AgentRun

The canonical `AgentRun` maps to `public.agent_runs` and is owned by `userId` (FK to `User`, cascade on user deletion). It already contains:
- execution state: `status`, `result`, `error`, `completedAt`;
- approval: `approvalStatus`, plan/hash/approved-commit fields and approver metadata;
- retry and scheduling: `attempts`, `maxAttempts`, `nextAttemptAt`, `queueType`;
- durable lease: `workerId`, `lockedAt`, `leaseExpiresAt`, `heartbeatAt`;
- relations to `AgentRunEvidence`, `AgentHandoff`, coding tasks, PA delegation, Comms message and outbound dispatches.

The schema indexes queue/status/time, status/lease, worker/lease and approval/status. EDV must not add execution state or claim columns to AgentRun unless a separately reviewed need is demonstrated. The discovery record should derive its owner scope from the source run's `userId`, never from submitted discovery payload.

### AgentRunEvidence

`AgentRunEvidence` maps to `public.agent_run_evidence` and is linked to the run by `runId` with cascade delete. It has per-run `sequence`, `eventType`, optional `actorId`, JSON `payload`, `previousHash`, unique `hash`, and unique(runId, sequence).

This is an existing append-oriented, hash-linked execution evidence stream. It is valuable for recording EDV lifecycle events and source provenance, but it is not automatically a sufficient standalone discovery store:
- it is scoped to an AgentRun and is deleted with that run;
- its JSON payload contract and event taxonomy need inspection before reuse;
- discovery/evidence queries and uniqueness constraints may need first-class relational structure;
- hash chaining must be validated at write and read boundaries before being described as tamper-evident.

Do not duplicate its purpose without first evaluating whether a separate EDV domain record plus references into this evidence stream is the smallest safe design.

### PA boundaries

`PaDelegation` has optional unique links to a reasoning `AgentRun` and a separate Comms `AgentRun`. `PaExecutionReceipt` is a separate record linked to a delegation, with status, trace, attempt, result and error. EDV must not overload PA execution receipts or Comms run links. PA may orchestrate review routing; it cannot constitute the human reviewer.

## 2. Existing worker lease utility inspected

`src/agent/agentRunLease.ts` provides:
- an ownership predicate containing run ID, status=running, worker ID, claim attempt and an unexpired lease;
- heartbeat refresh with a bounded interval and a 30-second default extension;
- stale-owner detection when the conditional refresh affects zero rows;
- a boundary recheck for cancellation and approved status.

Its unit tests cover ownership fencing, heartbeat renewal, shutdown behavior, lost lease, refresh errors, cancellation, and revoked approval.

This confirms a reusable lease-fencing utility exists. It does **not** by itself prove which production worker calls it, that the claim query uses the same fence, that expired-run recovery is wired, or that all side-effect boundaries revalidate ownership. Those call sites and integration tests remain mandatory reconnaissance.

## 3. Database and migration guardrails

`database.yml` identifies `prisma/schema.prisma` and `prisma/migrations` as the primary database source of truth, PostgreSQL as the adapter, `npm run db:migrate` as the migration command, and explicitly prohibits startup DDL/auto-migrate. It requires approval and an allowlist for production migrations.

The Prisma migration lock declares PostgreSQL. The PA/AgentRun migration work was added in PR #1341's operational/schema validation changes; the separate PA Comms run relation is already represented in the schema and must not be recreated.

**Incomplete:** This checkpoint did not enumerate or inspect all migration directories, migration SQL, live migration ledger, or live database schema. No statement is made that staging or production is currently reconciled. The complete ordered migration history and deployed `_prisma_migrations` state must be checked before any schema proposal is promoted.

## 4. Recommended minimal EDV persistence direction

Subject to full migration and relation review, prefer a minimal separate discovery aggregate:
1. A `Discovery` candidate linked to one originating AgentRun, with owner scope copied from the run under server-side authorization, stable idempotency key, normalized claim, extractor/canonicalization versions, triage state and timestamps.
2. Append-only `DiscoveryVerification` attempts, each storing method/version, verifier identity and independence, bounded input/evidence references, outcome, reproducibility metadata and idempotency key.
3. Append-only `DiscoveryReview` decisions recording a human reviewer identity, decision, rationale and timestamp.
4. Evidence should preferentially reference immutable source artifacts or existing AgentRunEvidence hashes; only add a separate evidence table if the existing artifact/evidence contracts cannot meet discovery retention, query, integrity or access-control requirements.

This is a design direction, not a schema decision. Evaluate deletion semantics carefully: AgentRunEvidence currently cascades with AgentRun. Discovery retention must not accidentally preserve sensitive source content after the owning user/run is deleted, nor silently lose a legally/audit-required record. Define explicit retention and deletion behavior before FK actions are selected.

## 5. Remaining blockers before implementation

- Enumerate all migration folders in lexical order and inspect SQL touching AgentRun, evidence, PA, audit, tenant ownership and indexes.
- Compare deployed staging `_prisma_migrations` with repository migrations using read-only credentials and sanitized output.
- Find the actual AgentRun worker entrypoint, claim/recovery query, lease utility call sites, heartbeat failure cancellation and every external side-effect boundary.
- Inspect evidence hash creation/verification and audit event writers/readers.
- Verify queue registration and worker count from runtime source; do not infer from `database.yml` fleet count alone.
- Produce a schema-impact and threat-model review before drafting Prisma changes.

## 6. Release and validation boundary

This is a read-only source reconnaissance note. No schema, migration, worker, API, UI, provider database or deployment was changed. No runtime test is claimed. The draft PR must remain unmerged until independent review and the exact candidate SHA passes required CI/security gates. Vercel build-rate-limit failures previously observed remain an external CI status blocker; do not bypass or paywall-upgrade around it.
