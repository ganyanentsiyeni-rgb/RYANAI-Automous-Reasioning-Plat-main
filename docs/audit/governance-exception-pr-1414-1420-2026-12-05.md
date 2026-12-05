# Governance exception audit: PRs #1414 and #1420

Date: 2026-12-05
Status: Evidence record; corrective governance review required
Scope: RyanAI repository governance only

## Executive finding

PR #1414 and PR #1420 were merged without a recorded independent human review. The GitHub review API returned no submitted reviews for either PR and no inline review threads for PR #1420. The automated Codex review attempts did not complete: the PR comments report review failure and exhausted review usage. An unsuccessful automated review is not an independent human approval.

The merge-triggered GitHub Actions runs for both merge commits show the principal build, database, security, container, SBOM and regression workflows as cancelled. Cancelled, queued, skipped, missing or rate-limited checks are not passes. This record does not assert that the merged changes failed those tests; it records that successful validation evidence was not obtained from those runs.

No automatic revert is recommended by this audit. No source defect has been established by the static review performed to date. The appropriate response is to preserve the evidence, complete a fresh exact-head validation, and restore the intended review and protection controls through a separately reviewed governance change.

## Evidence ledger

### PR #1414 — realtime PostgreSQL idempotency scope isolation

- PR: https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/1414
- Head commit: `38dae640037243bb17c05f57d31a50c3da296d94`
- Merge commit: `82cb178d7009d97fb0ed46a4f0d07e1177288ee2`
- Scope: extends the PostgreSQL idempotency test to cover duplicate concurrent writes, scoped idempotency across audiences and channels, and replay isolation.
- Review evidence: GitHub returned an empty submitted-review list. The Codex review status comment says the automated review could not complete; a subsequent comment reports the Codex review usage limit was reached.
- Merge-run evidence: the push-triggered runs for CI build/test/integrate, database schema validation, CodeQL, secret scanning, security audit, container security, Docker build/publish, SBOM, Agent API regression, AI Inspector, Codacy and disposable Prisma/pgvector test were cancelled.
- Commit status contexts: three Vercel contexts reported failure due to the deployment rate limit; one preview context reported success. Vercel deployment status is not a substitute for repository CI/security validation.

Static source review confirmed the scoped partial unique index migration and corresponding event-store duplicate-recovery path are present. The test source asserts separate idempotency scopes for another audience and another channel. These are source-level observations only; no successful PostgreSQL execution is claimed here.

### PR #1420 — Qwen4 hybrid benchmark protocol

- PR: https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/1420
- Head commit: `a46c0020ccc5e6e553ccc5de552a367593b39408`
- Merge commit: `0f7a98eb4dfecdf4990069a27f97c83f32307607`
- Scope: adds a documentation-only benchmark protocol for evaluating Qwen4 separately in RyanAI primary and secondary roles.
- Review evidence: GitHub returned an empty submitted-review list and an empty inline review-thread list. The Codex review status comment says the automated review could not complete; a subsequent comment reports the Codex review usage limit was reached.
- Merge-run evidence: the push-triggered runs for CI build/test/integrate, database schema validation, CodeQL, secret scanning, security audit, container security, Docker build/publish, SBOM, Agent API regression, AI Inspector, Codacy and disposable Prisma/pgvector test were cancelled.
- Commit status contexts: three Vercel contexts reported failure due to the deployment rate limit; one preview context reported success. These statuses do not establish successful CI/security validation.

The protocol explicitly records that the benchmark harness/fixtures, Ollama endpoint, model tag/digest, hardware profile and live primary/secondary/independent-verifier benchmarks have not been verified or run. It makes no Qwen4 promotion recommendation and does not authorize production changes.

## Current branch protection observation

The GitHub API branch response for `main` at audit time reported `protected: true`, while its nested protection object reported `enabled: false`, required-status-check enforcement `off`, and no required contexts. This is an inconsistent/insufficient protection snapshot and must be independently rechecked against the repository ruleset and branch-protection configuration by an authorized maintainer. This audit does not change any ruleset or protection setting.

The repository ruleset endpoint was also queried directly. Ruleset `main-protection` (`27357206`) is reported as `enforcement: active` and targets `refs/heads/main`, but its pull-request rule currently specifies `required_approving_review_count: 0`, `require_code_owner_review: false`, and an empty `required_reviewers` list. The ruleset has no required-status-check rule. It enables Copilot code review on pushes and draft PRs, but that automated review setting is not an independent human approval. The ruleset reports no bypass actors and `current_user_can_bypass: never`. Therefore, the ruleset is active but does not enforce the user's intended minimum of independent human approval and mandatory CI status checks. This finding is based on the returned ruleset configuration; no settings have been changed.

Observed main HEAD at audit time:

- SHA: `034cc3b9a4a8f39d0ca5c1e703717e4e77f9bded`
- Commit: `docs(audit): record PR history 1381-1390 (#1426)`
- Signature: GitHub API reported the commit signature as verified.

## Required corrective actions

1. Treat both merges as governance exceptions: no independent human approval was recorded before merge.
2. Re-run required build, test, database, CodeQL, secret-scanning, dependency, SBOM and container-security checks against the exact current main SHA and/or a dedicated verification PR. Preserve run URLs and conclusions.
3. Re-run the PostgreSQL idempotency integration test against a disposable CI database. Record the database engine/version, migration application, test command and successful result; do not infer execution from the workflow name.
4. Verify the merged realtime behavior with replay/isolation and concurrent-retry integration coverage. Do not perform a production migration as part of this audit.
5. Verify Qwen4's Ollama endpoint, model identity/digest, hardware capacity and separate primary/secondary benchmark runs in an isolated evaluation environment before any promotion discussion. Keep both live tracks marked NOT RUN until evidence exists.
6. Have an authorized maintainer independently inspect and reconcile the actual `main` ruleset and branch-protection settings. Required CI checks and independent review must be enforced before future merges; do not bypass or weaken controls to clear pending work.
7. Require independent human review for this audit PR and all subsequent PRs. Automated review bots are supplemental and do not satisfy that requirement.
8. Do not merge, deploy, alter runtime defaults, change credentials, change branch protection, or apply production database migrations as part of this evidence record.

## Release decision

- PR #1414: merged; independent review not recorded; merge-run CI/security validation cancelled; runtime integration evidence outstanding.
- PR #1420: merged; independent review not recorded; merge-run CI/security validation cancelled; Qwen4 live benchmarks NOT RUN.
- Automatic rollback: not recommended absent a demonstrated defect.
- Production readiness / Qwen4 promotion: not established.
- Deployment authorization: not granted.

This document is an audit record, not an approval, waiver, or release authorization.
