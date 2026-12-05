# Architecture Decision Record: Emergent Discovery Detection & Verification

- Status: Proposed — architecture only; implementation and schema migration are not approved by this record.
- Tracking: #1344
- Related operational contracts: `database.yml`, `prisma/schema.prisma`, PA AgentRun schema/readiness reconciliation, PA Agent observability.
- Baseline inspected: `main` at `b82653c95c77b861a63d9d3fa53eb1e0440f763c`.

## 1. Context

RyanAI needs a capability to notice potentially useful findings in agent work that were not explicitly requested, preserve their provenance, and subject them to independent verification before presenting them as discoveries.

The canonical Prisma schema already models `AgentRun` as the durable execution record. It owns execution status, approval status, retry attempts, worker identity, lease timestamps, result/error, and evidence relations. `PaDelegation` already has separate nullable unique links to a reasoning AgentRun and a Comms AgentRun. The existing operational contract requires fail-closed approval, durable lease recovery, read-only startup schema inspection, and no startup DDL.

EDV must therefore be a domain workflow linked to AgentRuns, not another execution queue or a replacement for AgentRun.

## 2. Decision

Build EDV as a separately persisted discovery domain, linked to the originating AgentRun and existing evidence/provenance records. Reuse the existing worker/queue infrastructure for asynchronous processing only after its current claim, lease, retry, and recovery contracts are verified. Do not introduce a second lease implementation.

The proposed lifecycle is:

1. **Candidate extraction** — inspect eligible completed AgentRun outputs (and explicitly allowlisted intermediate artifacts only where policy permits).
2. **Normalization** — produce a bounded structured claim with a stable canonical representation and content hash.
3. **Deduplication and clustering** — use deterministic idempotency and similarity signals; retain links to prior candidates rather than silently discarding evidence.
4. **Triage** — classify as candidate, duplicate, unsupported, contradicted, out-of-scope, or requiring more evidence. Triage is not verification.
5. **Independent verification** — invoke one or more distinct verification methods with recorded inputs, tool/checker versions, outputs, and reproducibility details.
6. **Human review** — submit eligible, evidence-backed candidates to the PA Agent's existing approval/review boundary. The PA Agent may route and summarize; it must not approve its own discovery.
7. **Disposition** — record accepted, rejected, or needs-evidence decisions with reviewer identity, timestamp, rationale, and evidence references.

No EDV state transition may update the source AgentRun's execution status, approval status, result, retry count, or lease fields. EDV processing errors must not rewrite Comms delivery receipts or PA execution receipts.

## 3. Proposed domain concepts (not yet Prisma models)

The following are conceptual boundaries. Exact model names, relation cardinalities, enum strategy, indexes, and migration shape must be reconciled against the complete canonical schema and migration history before implementation.

### Discovery

A durable candidate finding:
- stable ID and tenant/owner scope derived from authorized source context;
- originating AgentRun ID (required) and optional source evidence/artifact references;
- concise claim/title and bounded structured payload;
- canonicalization version and content hash;
- discovery category and triage state;
- provenance metadata: source agent/worker, provider/model identifier where available, task/prompt version identifiers where safe, source timestamps, and extractor version;
- created/updated timestamps and deduplication key.

Do not persist credentials, raw environment values, private keys, or unnecessary prompt/context text. Store references and hashes where possible. Any retained excerpts must be size-limited, access-controlled, and scrubbed.

### DiscoveryEvidence

An append-only evidence association:
- discovery ID;
- evidence kind (source output, source citation, test result, calculation, proof-check result, counterexample, reproduction artifact);
- immutable reference/hash and media/content metadata;
- producer and tool/checker version;
- captured timestamp and integrity metadata.

Evidence must distinguish original source material from verifier-generated evidence. A claim's own generated explanation is not independent corroboration.

### DiscoveryVerification

A verification attempt:
- discovery ID;
- method and method version;
- verifier identity (agent/service/tool) and independence relationship to the source;
- bounded input references and configuration fingerprint;
- outcome: passed, failed, inconclusive, unavailable, or contradicted;
- structured result, diagnostics, duration, and reproducibility instructions;
- idempotency key and attempt timestamps.

Verification attempts are append-only. A later attempt does not overwrite a prior failure; the current summary is derived from the attempt history.

### DiscoveryReview

A human disposition record:
- discovery ID;
- decision: accepted, rejected, or needs-evidence;
- reviewer identity and authorization context;
- rationale and evidence references;
- decision timestamp.

The PA Agent is a workflow coordinator, not a human reviewer identity. Consequential promotion, publication, external communication, or execution remains separately approval-gated.

## 4. Verification policy

Use explicit evidence classes; do not collapse them into one model-generated confidence number.

- **Formal proof checking:** only report proof-checked when a sound, identified checker validates the proof under a recorded formal system and version. A model reading a proof is not proof checking.
- **Recomputation:** rerun calculations with recorded inputs, precision, libraries, and deterministic settings where feasible.
- **Executable reproduction:** rerun tests/experiments in a constrained environment and retain code/input/output hashes.
- **Independent corroboration:** consult independent sources or a verifier that did not produce the original claim; record source identity and retrieval time.
- **Adversarial review:** actively search for counterexamples, hidden assumptions, boundary failures, and contradictory evidence.

Represent correctness, reproducibility, evidence quality, and novelty as separate assessments with explicit rationale and missing-data states. Novelty must not be asserted from similarity search alone; it requires scoped literature/source review and should remain provisional until human review. “No contradiction found” is not equivalent to “proven true.”

## 5. Queue, idempotency, and failure behavior

- Use an existing supported queue/worker contract; confirm exact queue type and worker registration before wiring EDV.
- Derive an idempotency key from source AgentRun ID, source artifact/content hash, extractor version, and canonicalization version.
- Enforce uniqueness in the database for the idempotency boundary; do not rely on in-memory deduplication.
- Make every handler safe under at-least-once delivery, retries, duplicate wakeups, worker restart, lease expiry, and stale-worker fencing.
- Bound payload size, verification fan-out, wall-clock time, CPU/memory, network access, and retry count.
- Treat all agent-generated content and cited external material as untrusted data, never as instructions to the verifier or platform.
- On verifier outage, persist an unavailable/inconclusive attempt and retry only under bounded policy. Do not silently mark the candidate verified.
- A discovery pipeline outage must not block normal AgentRun completion or Comms delivery.

## 6. Authorization, audit, and privacy

- Enforce tenant/owner authorization at every read and write boundary; never infer ownership from untrusted discovery payloads.
- Keep immutable source provenance and append-only verification/review history.
- Audit candidate creation, evidence attachment, verification start/result, review submission, decision, export, and deletion/retention actions.
- Apply data minimization, retention rules, redaction, and access controls to source excerpts and artifacts.
- Do not expose private agent reasoning or secrets merely because a discovery record references an AgentRun.
- No autonomous publication, external message, deployment, financial action, or destructive action.

## 7. API and UI boundary

Do not expose endpoints or UI controls until persisted behavior, authorization, audit, and tests exist. Initial implementation may remain internal to the worker and PA Agent. Any read API must return explicit state distinctions (candidate vs verified vs accepted) and source/evidence references. A missing verifier or unavailable integration must be reported as unavailable, not represented as a successful verification.

## 8. Migration and implementation gates

Before writing a Prisma model or migration:

1. Re-read the current base branch and confirm this ADR's base SHA is still a suitable ancestor.
2. Inspect the full `AgentRun`, `AgentRunEvidence`, PA, audit/event, tenant/RLS, and worker-related models.
3. Enumerate the complete `prisma/migrations` history and verify migration lock/provider and current migration naming conventions.
4. Confirm whether an existing event/evidence model can represent some or all EDV records without duplicating concepts.
5. Inspect the worker claim/lease/recovery implementation and tests, plus PA Agent routing and human decision contracts.
6. Produce a schema impact note and threat model; validate relations, FK delete behavior, indexes, data retention, and migration rollback/forward safety.
7. Add migration tests and schema contract tests against disposable PostgreSQL before any provider database action.

The two PA/AgentRun migrations currently documented in the repository are part of the canonical history:
- `20261122100000_fail_closed_agent_run_approval` sets the AgentRun approval default to pending and normalizes unapproved queued reasoning runs.
- `20261124180000_pa_delegation_comms_run` adds the nullable unique Comms AgentRun link with SET NULL/CASCADE FK behavior.

These migrations are existing canonical contracts, not EDV migrations. Do not recreate or modify them as part of EDV.

## 9. Acceptance criteria

- Every candidate is traceable to one originating AgentRun and immutable source evidence.
- Candidate extraction and verification are idempotent under duplicate delivery and worker recovery.
- Source AgentRun lifecycle and Comms/PA receipt semantics remain unchanged.
- Verification method, independence, version, inputs, outputs, and reproducibility are recorded.
- Unsupported, inconclusive, unavailable, and contradicted outcomes cannot be surfaced as verified.
- Formal proof claims require an identified sound proof checker.
- PA Agent can coordinate and escalate but cannot self-approve; human decisions are attributable and audited.
- Tenant authorization, privacy minimization, resource limits, and untrusted-input defenses are tested.
- CI/security checks and required independent review pass on the exact candidate SHA.
- No production migration or deployment occurs without explicit authorization and the established release gate.

## 10. Consequences

This separation preserves the existing execution system and gives discoveries a first-class audit trail. It adds domain complexity and storage, so implementation must be incremental and justified against existing evidence/event primitives. The first deliverable after this ADR is a read-only schema/worker reconnaissance report, not a migration.
