# RyanAI — System Status Report

6 December 2026 · Sanitized public version

Status: **Not certified as production-ready.**

This report separates three kinds of statement:

- **Verified today:** checked directly on 6 December 2026, about 21:25 SAST, using the public repository and git.
- **Historical:** carried forward from earlier reports. Not re-verified today.
- **Open:** unresolved, or not checked.

Internal infrastructure identifiers, credentials, private URLs and exploitable implementation details have been removed.

---

## 1. Evidence register (verified 6 December 2026)

| Item | Result | Method |
|---|---|---|
| CI run 47688923331 | Reported Success, duration 10m 51s, triggered by a push | Public run page, read through a summarizing fetch tool |
| Individual job results for that run | **Not established.** The public page shows durations, not per-job results | Same |
| Candidate commit `4f60f6c` | Head of branch `fix/issue435-ci-validation-2026-12-06`; matches the run's commit | `git ls-remote` and run page |
| `main` head | `2d799b6` (squash commit for PR #1534) | `git ls-remote` |
| Candidate is an ancestor of `main` | **No.** Merge base is `191527e`. `main` is 1 commit ahead; the candidate is 12 commits ahead | Bounded git fetch and `rev-list` |
| Candidate content present in `main` | **Not fully.** Five files differ: CI workflow (+1 line), CI check-run test script (+7/−3), ChatPanel test (+38), conversation archive test (+163/−1), conversation archive implementation (+23/−3). Total: 232 insertions, 7 deletions | `git diff` between `main` and the candidate |
| PR #1534 scope | Changed two of the same files, with different content. Did not carry the candidate's frontend or archive changes | `git diff` from the merge base |
| Merge conflict risk | Both branches changed the CI workflow from the same base, so a merge will need conflict resolution | Inferred from the two diffs |

**Consequence:** The candidate's changes were not fully present in `main`. PR #1535 carries them forward. Its tree is identical to `4f60f6c`, and it has not been merged. CI must pass on its head commit before merge. PR #1534 did not deliver the candidate.

---

## 2. Executive assessment

The application covers a React frontend, a Fastify backend, PostgreSQL persistence, Redis-backed queues, MCP services, agent execution, messaging and external infrastructure.

Recent engineering work targets CI validation, archive-import hardening and exact-commit check provenance. That work is encouraging but incomplete.

Overall verdict: the complete system has **not** yet been certified as operational in its hosted environments.

---

## 3. Source control and release governance

**Verified today:** the facts in section 1.

**Release policy (established):**

- The candidate commit must be exact and identifiable.
- Required CI and security checks must pass on that exact commit.
- Review must be recorded before merge.
- Merge and deployment must follow the approved release process.
- No bypasses, unapproved branch-protection changes, or premature merges.

**Historical (not re-verified):**

- An earlier review found that required-review and required-status-check settings were weaker than policy requires.
- Several past merges occurred without review, including draft or unreviewed pull requests. The mechanism that caused them is unresolved.

**Open:** release governance is a critical open issue. Current settings need a fresh read before any governance change.

---

## 4. Backend

### 4.1 API and application services

**Architecture (established):** a Fastify application with Prisma data access, PostgreSQL persistence, Redis integration, authentication, health and readiness routes, and agent, workflow and messaging services.

**Historical:**

- An earlier local runtime passed the health check. The readiness check reported database, Redis, checkpointer and queue status.
- A later container state showed the API failing at startup because required messaging tables were missing. Database connectivity succeeded, but the application could not finish starting.

**Principles this reveals:**

- Reachable database does not mean ready schema.
- A running container does not mean a ready API.
- A health check does not prove every subsystem works.
- Readiness must reflect real dependency state.

**Open:** hosted health and readiness are not verified.

### 4.2 Database access and migrations

**Established principles:**

- The database configuration file is the source of truth.
- Migrations must not run automatically during application startup.
- Migrations run only in controlled CI/CD workflows.
- Hosted data must be preserved.
- Migration success must be verified against each target environment.

**Open:** the recent CI run does not show that all hosted environments are synchronized.

### 4.3 Queues and durable execution

**Expected responsibilities:** queue coordination, worker dispatch, agent scheduling and recovery.

The system must distinguish these job states: accepted, queued, claimed, executing, completed, failed, and recovered after lease expiry.

A successful Redis connectivity check does not prove durable execution.

**Architecture (established):** durable agent-run records, lease-based recovery, database-backed claiming with locking, and execution state kept separate from messaging delivery receipts. A failed message delivery must not rewrite an agent run's result.

**Open:** multi-worker execution and recovery are not certified in hosted environments.

---

## 5. Frontend

**Architecture (established):** a React and Vite application covering the command interface, agent and worker visibility, system status, conversation and archive management, settings and integrations, and administrative workflows.

**Recent changes (verified present in the candidate, not yet in `main`):**

- Hardened parsing for the conversation archive format, including validation of file names, paths and checksums.
- Rejection of truncated, malformed or oversized archives, before partial results are returned.
- Tests for import error handling and retry in the chat panel.

**Open:**

- The frontend production build is not separately certified by the public run page.
- Hosted frontend behaviour is not verified.
- The following are not confirmed end to end: live API connection, authentication and session persistence, real-time event delivery, accurate health indicators, agent execution state, queue status, database-backed history, and archive import and export against live services.

A frontend that renders correctly is not evidence that it is connected to working backend services.

---

## 6. API, real-time channels and MCP

- The API must return authoritative state, not hard-coded success responses.
- Real-time channels must handle reconnection, authentication, event ordering, duplicate delivery and state recovery. None of these is verified.
- MCP is a separate service boundary. Its readiness requires correct startup, valid authentication, correct tool registration, real API and database integration, error propagation, permission enforcement, and no false success when a downstream operation fails.

**Open:** hosted MCP operation and real tool execution are not verified.

---

## 7. CI/CD and supply-chain security

### 7.1 Current candidate

- Run 47688923331: reported Success (see section 1 for limits).
- Individual job results: **not established.**

### 7.2 Pipeline responsibilities

The pipeline must validate type checking, linting, tests, production builds, migration replay, attachment handling, database compatibility, integration and end-to-end behaviour, MCP builds, exact-commit check provenance, workflow configuration and artifact security.

### 7.3 Exact-commit provenance

A green check on an older commit cannot certify a newer candidate. Provenance verification must confirm the expected commit, the expected automation identity, the workflow, the job, the run, the latest attempt, and a completed successful result.

### 7.4 Dependency audit (historical)

An earlier audit reported 2 high-severity and 6 moderate-severity findings, with no critical findings. The findings concern transitive dependencies in several areas.

These findings must not be treated as resolved because the application's CI run passed. Remediation requires:

- Checking whether the affected code paths are reachable in deployed runtimes.
- Reconciling the software bill of materials against the lockfile.
- Avoiding blind version downgrades or arbitrary overrides. Each fix must be reviewed.

**Open:** dependency remediation is a separate security workstream. Upgrades require approval.

---

## 8. Deployment

Hosting platforms are used for the API, frontend, cache, MCP service and staging. Earlier reports recorded build failures, unclear repository linkage, and auto-deploy settings that needed review. Those findings are **historical**.

A successful CI run does not prove that a platform deploys the intended repository or commit.

**Required evidence for any deployment:** current source linkage, branch, commit, deployment result, health endpoint and environment configuration, each checked on the day of release.

**Deployment verdict:** production deployment is **not authorized**.

---

## 9. Databases

The data architecture spans several hosted database platforms. These must not be treated as one automatically synchronized database.

- **Primary application database (open):** CI integration evidence exists. Schema parity with hosted environments is not verified.
- **Other hosted databases (historical):** earlier checks recorded successful telemetry and checkpoint verification. Not re-verified.
- **Document store (open):** an earlier local check found it not configured. Not certified as an operational dependency.
- **Platform-managed database (open):** its role must be documented, including schema ownership, backups and restore procedures, and protection against environment mixing.

Policy: each environment (test, staging and production) must have controlled migration and schema verification. A disposable bootstrap target does not replace hosted databases.

**No hosted database writes or migrations are authorized by this report.**

---

## 10. AI providers and agents

**Architecture (established):** a set of agents with primary, secondary and logic roles, backed by durable runs and policy-controlled execution.

This is an architectural inventory. It does not show that all agents are running.

**Provider status (open):**

- Primary reasoning provider: credentials and live operation need verification.
- Secondary reasoning provider: live operation unverified.
- Local provider: integration in progress. Previously unavailable locally.
- Evaluation-only provider: must require an explicit approval setting before use.
- Logic provider: configuration and live execution unverified.

Rules:

- An evaluation-only provider must never become an implicit production fallback.
- A locally selected provider must never silently fall back to a cloud provider.

**Readiness criteria for each agent:** provider configured, credentials valid, model reachable, a real request succeeds, output recorded, run state persists, failure observable, and recovery behaves correctly.

**Open:** live agent certification is incomplete.

---

## 11. Messaging and human-in-the-loop communications

- Human approval is required before any message is sent.
- Delivery receipts are kept separate from agent run state.
- Inbound message handling must be idempotent.
- Webhook signatures must be validated.
- Recovery must not produce duplicate replies or dispatches.
- Queued, sent, delivered and failed states must be kept distinct.

Certain internal agents are excluded from messaging. An authorization policy gate may still apply where the system requires it.

**Open:** hosted messaging and delivery certification is outstanding.

---

## 12. Security, resilience and operations

**Security responsibilities:** authentication and authorization, attachment ownership isolation, signed downloads, webhook validation, rate limiting, secrets handling, migration safety, queue lease fencing, execution auditability, backup and recovery, and supply-chain integrity.

**Addressed by recent work (verified present in the candidate):** hardening of archive parsing and attachment handling.

**Open:**

- Full live security verification.
- Production backup and restore evidence.
- Runtime secret validation.
- Hosted access-control checks.
- Dependency finding remediation.
- Release-governance enforcement.

A passing unit test does not replace production security verification.

---

## 13. Risk register

| Risk | Impact | Current position |
|---|---|---|
| Incorrect source mapping in a deployment platform | Wrong code deployed | Historical; current mappings unverified |
| Unreviewed or unexpected merges | Release integrity compromised | Unresolved |
| Missing messaging tables | API startup failure | Historical; current hosted state unknown |
| Environment schema drift | Runtime failures | Parity not certified |
| Queue recovery gaps | Lost or stuck work | Hosted recovery not certified |
| Unconfigured providers | Agents cannot reason | Live checks incomplete |
| Stale CI evidence | Incorrect release decision | Open; re-check the exact candidate commit before any decision |
| Candidate changes not in `main` | Fixes absent from the release line | Verified today (section 1); carried forward in an open PR, not merged |
