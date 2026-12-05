# AgentRun worker execution trace — checkpoint 2

- Tracking: #1344 / PR #1345
- Canonical source baseline: `main` at `b82653c95c77b861a63d9d3fa53eb1e0440f763c`
- Worker implementation blob: `src/agent/operations.ts` — `1b21373de43d3002772e5afe80bb67664ab36831`
- Evidence implementation blob: `src/agent/engineeringEvidence.ts` — `43e27320bf0c17f09c952877223617db0ff519d0`
- Completion persistence blob: `src/agent/agentRunPersistence.ts` — `4027aa5581bd644907a3b28b47d96fbb676563e9`
- PostgreSQL queue integration test blob: `scripts/test-agent-queue.mjs` — `4cbd40331dde392ab02a3e44ae5cb92a2308e0c2`
- Lease utility tests blob: `src/agent/agentRunLease.test.ts` — `41e34b62cf4e9131275012b52651c8cbe5b9d688`

## 1. Production claim and recovery path located

The production implementation is in `src/agent/operations.ts`:
- `claimNextAgentRun(workerId, leaseMs)` performs an atomic PostgreSQL update with a subselect using `FOR UPDATE SKIP LOCKED`.
- It claims only approved reasoning work, excludes cancellation requests, respects `next_attempt_at`, and enforces exact plan/commit/diff approval binding when a plan snapshot exists.
- Claiming sets running status, worker ID, lock timestamp, lease expiry and heartbeat, and increments the attempt counter.
- Expired running leases are eligible for reclaim while attempts remain below max; exhausted expired leases are finalized as failed or cancelled and have lease ownership fields cleared.
- `startAgentTaskWorker` uses LISTEN/NOTIFY for prompt wake-up plus startup drain and a periodic recovery sweep (30-second default, minimum 10 seconds). It bounds concurrency to 1–8 (default 2), tracks claim/worker status, and drains again when a task completes.
- Notification is not the source of truth: durable rows and recovery polling remain authoritative.

## 2. Lease fencing and completion boundaries

`processAgentRun` starts a 5-second heartbeat with a 30-second lease extension. Heartbeat refresh uses the shared predicate (run ID, running status, worker ID, attempt number and unexpired lease) plus cancellation-null and approved-status checks. A failed refresh aborts the execution signal.

The worker revalidates the durable lease before starting execution and before governed operations such as provider invocation, diagnostics, repository inspection, deployment dispatch, Comms child-task creation, reasoning, and completion. Completion is transactional: handoff and memory writes occur in the same transaction as a compare-and-set AgentRun completion; a lost lease causes the transaction to fail and roll back.

The error path uses a compare-and-set on the same run/worker/attempt lease. It cannot overwrite a newer worker's ownership; cancellation races are handled by a second conditional transition. Retry scheduling, handoff state, evidence append, and terminal PA delegation/receipt updates are committed together when that worker still owns the lease.

## 3. Evidence chain behavior

`appendRunEvidence` locks the owning AgentRun row before allocating the next sequence, computes a canonical JSON representation, and hashes run ID, sequence, event type, actor, previous hash and payload. `verifyEvidenceChain` recomputes the sequence and hash links.

This is stronger than a plain event log, but the chain's integrity depends on the append-only database trigger and trusted database controls. The queue integration test explicitly expects direct evidence mutation to be rejected by the trigger. A hash chain alone is not proof of independent discovery verification.

The worker's `finally` block also attempts to append execution telemetry even after an execution error. Telemetry failure is logged and does not replace the execution outcome. This behavior must be considered if EDV later introduces stricter source-run completion or retention semantics.

## 4. Existing PostgreSQL integration coverage

`scripts/test-agent-queue.mjs` is designed to run against a disposable PostgreSQL database and tests:
- pending approval cannot be claimed; exact approved plan/commit/diff binding can be claimed;
- two concurrent workers claim distinct rows;
- expired leases are reclaimed with attempt increment and new owner;
- old owner heartbeat is rejected after takeover;
- exhausted expired work becomes terminal, including cancellation;
- future retry time prevents early claim; due retry becomes claimable;
- evidence hash chain verifies and direct mutation is rejected;
- stale worker completion/handoff/memory writes roll back after ownership changes.

`src/agent/agentRunLease.test.ts` separately tests the heartbeat and ownership predicate with unit tests.

These source-level tests demonstrate an existing, substantial execution contract. They have **not** been executed in this read-only checkpoint, and they do not establish that the currently deployed database has the required schema or that a running staging worker is healthy.

## 5. EDV design implications

- EDV must not add another claim query, lease table, heartbeat timer or retry loop. Use the established worker only after the existing worker is confirmed enabled by the runtime schema gate.
- Discovery extraction should occur only after a source AgentRun reaches a persisted terminal/completed state, or from an explicitly approved intermediate artifact path with its own policy.
- EDV's own verification attempts need independent idempotency and audit state; they must not increment or rewrite the source AgentRun's attempts/status.
- PA may route review work but must not impersonate the human reviewer or self-approve.
- A source evidence hash is provenance, not independent corroboration; verifier independence and proof-checking capability need explicit recorded dimensions.
- If an EDV event must survive source AgentRun deletion, do not rely solely on the cascading AgentRunEvidence relation. Specify retention, privacy, owner deletion and legal hold semantics first.

## 6. Open verification items

1. Execute the queue integration test only in a disposable PostgreSQL environment with the exact candidate schema and capture the result.
2. Confirm the actual deployed worker status, last claim attempt, claim errors, recovery sweep timestamp and in-flight count from a live runtime.
3. Inspect all external side-effect handlers for provider idempotency/reconciliation when the outcome is ambiguous; the worker's lease fence alone cannot make a remote side effect exactly-once.
4. Enumerate the complete current Prisma and Supabase migration directories and compare them to sanitized live migration ledgers and catalog state. The historical 8 November reconciliation is not a current deployment attestation.
5. Reconcile the current migration history and structural audit fixtures against every model and index before drafting EDV models or SQL.

## 7. Safety boundary

Read-only source inspection only. No code, schema, migration, runtime configuration, database or deployment was changed. No CI or integration test is represented as passed by this document. PR #1345 remains draft pending independent review and exact-SHA checks.
