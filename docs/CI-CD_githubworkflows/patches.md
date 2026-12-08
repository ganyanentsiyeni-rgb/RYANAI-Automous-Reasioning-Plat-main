<!-- Consolidated snapshot copied from repository root `patches.md`. Original remains authoritative. -->

## 2026-12-03 — Restore release approval and Operations Center source integrity

- Reconstructed the corrupted `src/server/routes/releaseApprovals.ts` from the last known clean implementation and restored the intended Fastify rate-limit/input schemas for request and decision endpoints.
- Restored the truncated `src/hooks/useRyanOperations.ts` tail, including the approval decision completion, PA delegation path, return contract, and administrator approval state exposed to consumers.
- Restored the truncated `src/pages/OperationsCenter.tsx` render tail, task-history/admin inbox markup, and administrator-only reasoning-run approval review/confirmation UI.
- Kept the server authoritative for persisted reasoning plan/hash values; the UI displays returned hashes and never submits replacement hashes.
- Branch-only source repair. No deployment, production migration, provider mutation, secret change, auto-merge, or gate bypass.

## 2026-12-02 — Exact Vercel status-context identity repair

- Compared the release-status catalog against live commit statuses on main SHA `52d6018b3f8060a68d143fe934aff8a6849a75b1`.
- Corrected all four Vercel context names to the exact emitted project slug (`reasioning`), eliminating false missing-context failures caused by a spelling mismatch.
- Added a regression assertion pinning the four observed provider context identities. The status validator remains fail-closed: rate-limited provider failures still block release.
- Documentation and catalog/test repair only. No production deployment, migration, provider configuration change, credential mutation, or gate bypass.

## 2026-12-02 — Release control plane foundation

- Added immutable release manifest and append-only release evidence schema with database-enforced canonical SHA-256 validation, per-release hash-chain ordering, exact source/manifest binding, and UPDATE/DELETE rejection.
- Added a Node control-plane module for deterministic JSON canonicalization, manifest validation, manifest persistence, serialized evidence appends, and chain verification; added unit tests and npm test integration.
- Expanded the canonical exact-SHA release-check producer inventory to include all four Container Security matrix scans (standalone API, MCP, Studio Worker, and migration image), closing the gap where those scan results were not represented in the release inventory.
- Documented the control-plane trust model and explicitly recorded that migration application and provider integration are not yet enabled. Existing provider-native build modes are not represented as shared OCI-digest deployment.
- Feature branch only. No migration was applied, no secrets or provider settings were changed, and no deployment or merge was performed.

## 2026-12-02 — RyanAI readiness report pinned to main 2f9d7e0

- Added `docs/status/ryanai-status-report-2026-12-02.md`, the engineering and readiness report, pinned to observed head `2f9d7e0` (PR #1245). It supersedes the `31315e1` (PR #1244) baseline used in the first draft.
- Recorded the verified CI state at `2f9d7e0`: 34 check runs (18 passing, 8 failing, 7 skipped, 1 pending) and 4 Vercel commit-status contexts (1 passing, 3 failing). The release gate remains closed.
- Corrected the Ollama selection description to include the `OLLAMA_PRIMARY_ENABLED=true` path, which the first draft omitted.
- Documentation-only change. No deployment, production database migration, secret change, provider mutation, or governance bypass was performed. Local tests and runtime checks were not run.

## 2026-11-30 — Agent Security & Control Plane trust-boundary increment

- Added deterministic `src/agent/securityControlPlane.ts` primitives for context trust classification, explicit authority boundaries, delegated-capability intersection, persisted-scope widening rejection, and reserved authority-marker rejection.
- Applied the trust boundary to the shared reasoning objective so retrieved knowledge, human objective data, and server-verified observations remain distinguishable and non-authoritative unless they are actual system policy.
- Applied the same boundary to Memory Vault context before it is delivered to reasoning brains; memory remains governed user data and cannot override authorization or policy.
- Added focused unit coverage for prompt-injection/trust classification, capability intersection, scope widening, and authority-marker rejection.
- No deployment, production database migration, secret change, provider mutation, or governance bypass was performed. Exact-SHA CI/security verification remains required.

## 2026-11-29 — Docker image and primary database contract alignment

- Aligned the root multi-target API image with the standalone `Dockerfile.api` runtime validation by requiring the compiled Studio Worker entrypoint in both API image builds. This catches an incomplete server build before an image can be shipped.
- Kept `Dockerfile.database` explicitly scoped to the local disposable pgvector PostgreSQL service. Compose uses it only for local development/integration; Docker CI builds it without publishing it. Supabase and Neon remain managed PostgreSQL authorities, and MongoDB Atlas remains an external document-store target rather than a container in Compose.
- Removed the unused primary `DIRECT_URL` manifest/template declaration. The primary Prisma datasource and approved migration runner use the verified Supabase Session Pooler through `DATABASE_URL`; the separate Neon audiobook schema retains its own pooled runtime and unpooled migration URLs.
- Added regression assertions for primary URL alignment, both API image worker artifacts, and the local-only database image/CI build contract.
- MongoDB Atlas remains declared optional but is **not application-integrated**: there is no Node MongoDB driver/client lifecycle or collection consumer, and prior shell connectivity timed out. No connection or health pass is claimed. A safe application integration still needs an approved document ownership/schema contract and a successful Atlas network/auth check.
- Validation status: branch commits are awaiting exact-SHA CI and security checks. No hosted database connection, production migration, secret change, provider setting, deployment, or live data mutation was performed.

## 2026-11-29 — Required SBOM check on documentation-only changes

- Audited exact-SHA release contexts on `d7bf7758b27ee54449663f8e8e20ec723e4f3ddb`. The commit changed only documentation, and the SBOM workflow's `paths-ignore` excluded `docs/**` and Markdown files even though `Generate & Upload SBOMs` is a required release context.
- Removed those path exclusions for push and pull-request events so the required SBOM producer runs for documentation-only changes as well.
- Updated the README audit baseline with the observed check state and the separate Render read-only audit dependency.
- Validation status: workflow edit and documentation committed to a focused repair branch; GitHub Actions validation has not yet run for this branch. No merge, deployment, production change, database migration, or governance change.

## 2026-11-29 — Push Deploy workflow revision pinning

- Restricted the reusable CI/CD validation and exact-SHA release-gate jobs to workflow dispatches from `main` where the workflow revision SHA exactly equals the requested release SHA. This prevents a non-main or stale workflow revision from supplying release-gate logic for a different main commit.
- Provider deployment jobs remain independent and require the successful exact-SHA gate. No deployment was triggered.

## 2026-11-29 — Supabase server-key migration compatibility

- Added a shared server-only Supabase admin-key resolver that prefers `SUPABASE_SECRET_KEY` and falls back to legacy `SUPABASE_SERVICE_ROLE_KEY` during migration. Publishable/anon keys are never accepted as privileged credentials.
- Aligned attachment scanning and orphan cleanup, Comms private storage/readiness, Studio artifact storage, audiobook API/worker, administrative user lookup, backup storage, and activation preflight with the same key precedence.
- Direct Storage/Auth admin REST calls send the API key in the `apikey` header without incorrectly treating the opaque new secret key as a JWT bearer token.
- Updated Render U2EB/staging blueprints, Docker Compose, production environment example, shared provider-variable inventory, and operational runbooks. Secret values were not read, copied, rotated, or changed.
- Added resolver regression tests for new-key precedence, legacy fallback, missing-key fail-closed behavior, and rejection of publishable keys.
- Validation status: tests authored but not executed here; PR CI/security evidence is required. No production deployment, database migration, provider secret mutation, merge, or live service change.

## 2026-11-29 — Immutable attachment object generations

- Audited both private attachment buckets, Storage INSERT/UPDATE triggers, signed-upload reservation finalization, Comms metadata reservations, scan-row conflict handling, and cleanup claims.
- Confirmed the later signed-upload migration already enqueues scans on both INSERT and UPDATE after final byte-size metadata is present; the initial INSERT-only trigger definitions are superseded by that forward migration.
- Added a forward-only Storage guard for both buckets. Signed-upload reservation UPDATEs remain valid before a scan row exists; after scan history exists, object paths cannot be renamed or reused. Infected/purged generations and objects with active orphan/quarantine cleanup leases cannot be replaced. New bytes require a new random object path.
- The guard locks the existing scan row before evaluating replacement eligibility, serializing Storage updates with scanner/cleanup claim transactions and preventing a cleanup worker from deleting a newly replaced object.
- Added migration-contract regression assertions and updated attachment scanning, storage, and orphan-cleanup operational guides.
- Validation status: tests authored but not executed; migration authored but not applied. No live Storage objects, scan rows, production database, credentials, provider dispatch, merge, or deployment were changed. Exact-SHA CI/security checks remain unconfirmed.

## 2026-11-29 — Comms attachment route authorization regression coverage

- Audited attachment preparation, scan-status lookup, and signed-download routes. Each route checks the authenticated owner flag before accessing attachment records or private Supabase storage; helper queries additionally scope attachment rows by authenticated owner ID, bucket, and owning conversation.
- Added a route regression proving a non-owner receives HTTP 403 for all three attachment operations before attachment preparation can inspect a message record.
- Confirmed signed download URLs are issued only after owner-bound record checks and a clean scanner state; the download endpoint uses a 60-second URL lifetime. Conversation history returns attachment display metadata and scan state, not storage object names or signed URLs.
- Validation status: regression authored but not executed in this environment. No storage policy, provider credentials, database, dispatch, merge, or deployment change.

## 2026-11-29 — Comms async account-session isolation

- Extended account-switch invalidation beyond inbox refreshes to conversation intelligence, in-app and external message submission, attachment preparation/status/upload sequences, owner-approval checks, PhoneLink notification completion, and attachment-download URL resolution.
- Each asynchronous action captures the active account-session generation and checks it after awaited work and before updating component state. Catch/finally paths are also session-guarded so a late rejection or completion from account A cannot overwrite account B's errors, notices, busy indicators, attachments, approval state, or intelligence output.
- The server-side request already in flight is not cancelled by this UI guard; it remains authenticated and scoped to the account ID captured when it began. The guard prevents its late response from contaminating the newly selected account's UI.
- Added a deferred-promise regression test proving conversation intelligence returned after an account switch is discarded.
- Validation status: regression authored but not executed in this environment. Exact-head CI/security verification remains required. No provider dispatch, migration, credentials, production data, merge, or deployment changed.


## 2026-11-28 — Frontend gate scope expanded for UI coverage

- Expanded the frontend verification test step from a small regression list to the frontend-owned test directories: `src/config`, `src/lib`, `src/hooks`, `src/components`, `src/pages`, and `src/shared`.
- This is test-scope expansion only; it does not authorize merge or deployment and does not change backend/provider behavior.
- Exact-head CI execution is still required; no pass is claimed until GitHub reports the resulting run for the current SHA.


## 2026-11-28 — UI refresh truthfulness for PA and Plugin Integrations

- Fixed PA Agent periodic/focus refreshes so a transient API, task, or Task Awareness failure no longer clears the last verified snapshot or renders a false empty/unavailable runtime state. The UI now preserves known data while explicitly reporting the latest refresh as unverified.
- Fixed Plugin & Integrations refresh handling so transient connection or registry failures preserve the last verified provider/adapter snapshot instead of converting it into an empty catalogue or disconnected state.
- Added regression coverage for PA snapshot preservation and plugin registry/connection snapshot preservation after subsequent refresh failures.
- No API, database, auth, credential, provider, deployment, or migration changes.
- Exact-head CI/security execution remains required before this branch can be treated as verified.

# RyanAI Patch Record — Shared PA / Darkside / Comms / Push Deploy

**Status:** implementation record for the focused repair branch. This document records intended and implemented contract changes; it is not a deployment certification.

## 1. Scope

This patch aligns four connected responsibilities:

- **PA Agent** — governed task execution and deployment orchestration.
- **Darkside Copilot** — shared operator surface using the same PA capability model.
- **Admin Console** — administrative access to the shared PA control plane.
- **Comms** — durable internal child-task reporting from PA objectives.

## 2. Deployment contract

The release path is:

**exact candidate SHA → exact-SHA CI/CD + security gate → explicit PUSH DEPLOY → Render + Railway + Vercel independent jobs → per-provider deployment evidence → per-provider health verification → durable internal Comms report.**

A provider failure does not silently prevent the other provider jobs from being attempted.

A PA deployment receipt is only workflow-dispatch acceptance. It is not evidence that CI passed, a provider deployed, or runtime health passed.

## 3. Authorization

- UI capability selection is not authorization.
- Gen-X remains the authorization authority.
- deployment.execute is a governed capability.
- Deployment requests must include comms.task.create so the result can be reported internally.
- The explicit PUSH DEPLOY phrase is required for deployment requests.
- The fixed workflow validates the current main SHA and all required exact-SHA checks.
- No secret creation, rotation, or exposure is performed by this patch.
- No database migration is performed by Push Deploy.

### Supabase OAuth 2.1 / U2EB repair

- Corrected the OAuth server documentation from the retired Supabase project reference to the active U2EB project `omqavyppdoniehseokvx`.
- Confirmed the repository consent route is `/oauth/consent` and is implemented as a real browser path for Supabase Auth redirects.
- Documented the U2EB hosted Site URL `https://ryanai-web-u2eb.onrender.com` and the resulting preview consent URL.
- Documented the public authorization, token, JWKS, OAuth authorization-server metadata, and OIDC discovery endpoints.
- Kept dynamic client registration disabled until the reviewed MCP dynamic-registration implementation is deployed; this avoids enabling an unrestricted client-registration surface prematurely.

### Supabase U2EB URL/OAuth configuration repair

- Corrected the local Compose Supabase default from the retired project ref to active U2EB project `omqavyppdoniehseokvx`.
- Set the hosted URL Configuration target to `https://ryanai-web-u2eb.onrender.com` as the Site URL.
- Documented the redirect allow-list for production and supported local browser ports.
- Removed the malformed `https://ryanai-web-u2eb.onrender.com/)**` entry from the documented configuration.
- Kept the API origin out of the Auth redirect allow-list because RyanAI's browser OAuth callbacks use `window.location.origin`.
- Documented the distinction between general Auth Redirect URLs and OAuth client callback URIs.
- Kept the OAuth consent path at `/oauth/consent`.
- No hosted Supabase Dashboard setting was changed by repository commits; the owner/admin must save the hosted URL Configuration values in the Supabase control plane.

## 4. Comms contract

A PA objective can create a durable internal Comms child task directly; an existing Comms conversation is not required.

The child is owner-scoped, idempotent, linked to the parent task, and internal-only. It does not send WhatsApp, SMS, voice, or email.

Future routing tags:

@RyanAI @PA Agents @Comms @Security @updates @self-patches

are routing metadata only. They are not authorization and must not bypass the explicit release gate.

## 5. Verification requirements

Before merge, record:

- exact branch/head SHA;
- CI typecheck/lint/test/build results;
- security scan results;
- workflow validation;
- PA capability/Gen-X tests;
- Comms child-task tests;
- deployment workflow validation;
- review result.

Do not convert queued, skipped, cancelled, missing, stale, or provider-blocked checks into a pass.

## 6. Deployment boundary

This patch does **not** trigger production deployment. Production deployment still requires the explicit Push Deploy action after the required exact-SHA checks pass.

## 7. AI Inspector module and worker handler coverage

- Added a dedicated `ai-inspector-module-agent` module owner with `ai-inspector.audit` and `ai-inspector.report` routing.
- Routed those task types to the repository-auditor profile, with read-repository capability checks and report output persisted through the Studio task completion boundary.
- Added bounded read-only specialist handlers for coordinator, security, runtime/infrastructure, data/queue, provider configuration, communications/identity, frontend/accessibility, and release readiness. The existing repository inventory and CI diagnostics handlers remain distinct.
- Unified CI diagnostics task-handler registration across both Studio worker entrypoints; `ci-failure`, `test-failure`, and `build-failure` now share the same tested registration boundary. Replaced a fake handler-registration test with real readiness coverage for all ten worker profiles.

- Updated the AI Inspector workflow to run the audit with `--write`, creating the report path that the artifact-upload step expects.
- Added registry and handler-readiness regression tests. These validate registration, not deployed/live heartbeats.
- No production deployment, database migration, secret change, auto-merge, or external message delivery.

## 8. Backend handler integrity repair

- Repaired the malformed specialist handler module introduced by overlapping edits: removed duplicate/truncated declarations and restored one complete static inspection and AI Inspector execution path.
- Preserved the dedicated AI Inspector module owner and PA direct inspection capability; specialist worker registration now exposes `ai-inspector.audit` and `ai-inspector.report` without replacing or double-registering repository inventory handlers.
- Bounded repository evidence traversal by root path, depth, file count, and file size; added cancellation checks and read-only behavior.
- Preserved high-severity AI Inspector findings for PA with report digest/source/exit-code evidence. Exit code 1 means findings exist; it must not discard the report or falsely claim a clean audit.
- Added a regression test for PA report delivery, alongside handler registration/routing tests.
- No deployment, migration, secret changes, paid upgrade, auto-merge, or outbound communications.

## 9. Studio worker lifecycle and lease regression fixtures

- Updated the concurrent-stop test to wait for the actual terminal-heartbeat boundary before asserting that only one shutdown drain is active.
- Made terminal-heartbeat failure injection conditional on the `stopped` status, so background healthy heartbeats cannot consume the intended shutdown failure.
- Aligned queue test query fixtures with the current terminal-dependency sweep, claim query, and token-fenced authorization re-check.
- Kept the production lease/authorization logic unchanged; these changes repair stale test assumptions and preserve the existing Gen-X and lease-token fences.

## AI Inspector module and PA report skills

- Allocated the dedicated `ai-inspector-module-agent` as the 13th module identity, with bounded read/inspect/test/evidence/patch-proposal actions and no privileged execution authority.
- Expanded its inspection path to combine `scripts/ai-inspector-audit.mjs` with bounded cross-module source inspection for agent orchestration, backend integrations, provider adapters, queue/lease contracts, infrastructure, CI workflows, and release documentation.
- PA receives structured findings, severity/rule IDs, evidence-file references, source metadata, report text, and a digest through durable AgentRun evidence. Exit code 1 retains high-severity findings for triage; it is not misreported as a clean audit.
- Corrected the pg-dump connection test contract to use Node's native test runner and excluded that file from Vitest discovery; CI continues to execute it explicitly with `node --test`.
- No secrets were changed, no production migration/deployment occurred, and no external communication was sent.

## Complete worker handler readiness

- Tightened worker readiness: a profile is ready only when every task type in its roster has a registered handler in that process; partial registration is now reported with the exact missing task types.
- Kept coordinator task ownership singular: the shared specialist registrar owns planning/triage, while each worker bootstrap owns its coordination task implementation, avoiding duplicate registration in the server worker path.
- Added bootstrap contract coverage for the repository inventory and CI diagnostic task handlers and a regression test proving partial registration cannot be marked ready.

## Worker inventory TypeScript build repair

- Fixed the exact-head `TS5055` failure caused by importing `scripts/repository-inventory.mjs` into the server TypeScript build.
- Moved the bounded read-only inventory handler into `ryanaiSpecialistTaskHandlers.ts`, shared by server and CLI worker profiles; the standalone Node inventory utility remains independent.
- Removed duplicate/incomplete coordinator registration in the CLI worker bootstrap and centralized repository-auditor task registration.
- Fixed duplicate specialist registration in the workforce tests and added explicit inventory output/capability tests.
- Corrected PA objective newline serialization so internal Comms tasks and memory context receive real line breaks.

## Authenticated provider health

- Added a server-only authenticated provider health probe service for Google Calendar, Gmail, and Microsoft 365 Calendar.
- Added owner-scoped `GET /api/plugins/:provider/health` with server-side credential resolution, bounded HTTPS probes, safe status classification, and persisted redacted health evidence in existing `connectionMetadata.health` JSON.
- Extended Studio provider readiness evidence to surface `healthStatus`, `lastHealthCheckAt`, latency, and a safe health note; OAuth connection alone remains insufficient for execution.
- Added regression coverage for healthy, authorization-rejected, transient/degraded, unsupported-provider, and malformed-evidence states.
- No schema migration, secret change, deployment, auto-merge, paid upgrade, or outbound communication was performed.

## Redis reliability repair

- Added an explicit Redis reliability policy to the existing ioredis boundary: bounded initial connect timeout, command timeout, bounded exponential reconnect delay, limited per-request retries, and ready-state checking.
- Added regression coverage for retry backoff, Redis URL credential-safe inspection, readiness classification, degraded reconnect behavior, and startup timeout handling.
- Preserved the existing degraded-start contract for non-production/test contexts and the production/staging dependency gate; no Redis configuration or infrastructure change was made.
- No production deployment, migration, secret change, paid upgrade, or auto-merge.

## Backend modular boundaries

- Added the public plugin module API at `src/server/plugins/index.ts`.
- Rewired the API launcher and engineering evidence route to consume plugin capabilities through that public API.
- Added a repository boundary check that rejects external `src/server/**` imports into plugin implementation files; internal plugin files may continue to compose directly.
- Added Vitest coverage for the boundary contract.
- No runtime behavior, database schema, provider credentials, deployment configuration, or production infrastructure was changed.

## Backend security boundary

Authenticated actor identity is now carried as a trusted `actorType` derived from Supabase app metadata (`human`, `agent`, or `service`). Provider health and provider-read Gen-X decisions no longer hard-code every authenticated request as human. Explicit agent/service identities therefore cannot inherit the human owner authorization exception. Existing sessions without an explicit actor type remain human-compatible; no credentials, secrets, migrations, or deployment settings were changed.

## 2026-11-25 — Observability HTTP boundary

- Added a privacy-safe Fastify HTTP boundary span around every API request.
- Route templates are recorded without query strings; status and duration are bounded numeric attributes.
- Shared telemetry allowlisting is reused so HTTP telemetry cannot capture headers, bodies, auth data, prompts, response content or arbitrary baggage.
- Added regression coverage for route/query privacy and response lifecycle metadata.
- No exporter configuration, secret change, migration, deployment, infrastructure change or paid telemetry service was introduced.

## 2026-11-25 — Bounded runtime metrics

- Added a small in-process runtime metrics registry for bounded request outcome counters and duration aggregates.
- Exposed the snapshot through the existing admin-only `/api/admin/metrics` diagnostics route.
- HTTP lifecycle instrumentation records success/rejected/error outcomes and bounded request duration.
- No new exporter, external telemetry service, secret, migration, deployment or infrastructure change.

## 2026-11-25 — Runtime metrics cardinality guard

- Capped distinct counter series and duration series independently at 100 each.
- Existing series continue to update after the cap; unseen series are dropped without allocating new map entries.
- Added aggregate dropped-series diagnostics to the existing admin metrics snapshot.
- Added regression coverage for both caps and updates to existing series after saturation.
- No exporter, secret, migration, deployment, infrastructure or paid telemetry service was introduced.

## 2026-11-25 — Mainline build-contract repair

- Removed the duplicate `exitCode` property from the AI Inspector error-report object.
- Reused the authenticated request's trusted `actorType` when evaluating Gen-X for Gmail and calendar provider reads; non-human actors do not inherit the human-owner authorization exception.
- Exposed the canonical MCP registry `version` field alongside the existing `registryVersion` field to satisfy the published tool contract.
- Corrected the MCP Dockerfile contract test's over-escaped line-splitting and COPY matcher.
- No credentials, schema, migration, deployment, provider configuration or production infrastructure were changed.

## 2026-11-25 — Remove duplicate HTTP span registration

- Retained the canonical `src/telemetry/httpBoundary.ts` request span as the sole HTTP server-span owner.
- Removed the redundant `installHttpTelemetry` launcher registration and its superseded helper/test files.
- Preserved the existing HTTP outcome and duration metrics instrumentation in the launcher.
- Updated the architecture and README observability contract to match the runtime wiring.
- No exporter, credentials, schema, migration, deployment or infrastructure changes.

## 2026-11-25 — Provider actor and MCP governance follow-up

- Fixed the Gmail provider-read route's nullable actor dereference by treating missing trusted actor metadata as `service`; Gen-X therefore fails closed rather than inheriting human owner authorization.
- Added explicit `DENY` entries for all six canonical MCP tools previously missing from the governance policy: `read_workspace_file`, `execute_sandbox_script`, `system_diagnostics`, `get_container_logs`, `execute_pipeline`, and `get_system_health`.
- The entries restore registry/policy completeness without granting delegated execution. Pipeline execution remains gated by explicit **Push Deploy** and exact-SHA release checks.
- The disposable migration regression test intentionally inserts duplicate `(user_id, key)` pairs and verifies the migration rejects them without creating the unique index. That test behaved as intended; it is not evidence of production memory corruption.
- PR #860 was merged while its exact-head CI and single-owner release gate had failed; the GitHub formal-review listing contained no submitted reviews at the time of inspection. This follow-up does not treat an issue comment as a substitute for a formal independent review or a passing release gate.
- No deployment, migration, data mutation, credential/secret change, infrastructure change, or merge is performed by this follow-up.

## 2026-11-25 — Require independent review in main ruleset proposal

- Corrected `.github/workflows/enforce-main-protection.yml` from `required_approving_review_count: 0` to `1`.
- Updated its post-application assertion to fail unless GitHub confirms at least one approving review is required.
- Retained strict exact-head status checks, no bypass actors, stale-review dismissal, and review-thread resolution.
- Kept live ruleset application behind the existing explicit `ENFORCE-REVIEWED-PROTECTION` workflow-dispatch confirmation and administrator credential. This branch change does not apply the live ruleset.
- No deployment, migration, secret/credential change, infrastructure change, or merge was performed.

## 2026-11-25 — PagerDuty contract test discovery repair

- Aligned the PagerDuty workflow path filters and unittest discovery pattern with the actual underscore-named `scripts/test_pagerduty_manager.py` file.
- The previous hyphenated path caused unittest discovery to run zero tests and exit with code 5; this was a test-discovery failure, not a PagerDuty API failure.
- Validation remains pending on this branch. No PagerDuty credentials or live API calls, deployment, migration, or infrastructure changes were made.

## 2026-11-25 — Repair independent provider deployment orchestration

- Removed the duplicate render job definition and the concatenated/incomplete duplicate Render shell implementation from .github/workflows/deploy-platforms.yml.
- Removed the duplicate Vercel timeout-minutes key.
- Made Render and Railway independent jobs after the shared exact-SHA CI/security gate; one provider failure no longer blocks the other provider attempt.
- Kept Vercel minimum-priority and opt-in, but made the selected Vercel job independent of Render and Railway after the same gate.
- Preserved the explicit PUSH DEPLOY workflow-dispatch trigger; ordinary pushes and CI completion do not deploy.
- Updated README and architecture documentation. This change only repairs workflow orchestration; it does not dispatch a deployment or contact any provider.
- Static structure review only; GitHub Actions validation and provider execution remain pending. Main ruleset review protection remains a separate merge blocker.

## 2026-11-25 — Harden exact-SHA release evidence and Vercel health verification

- Changed the Push Deploy gate to group check runs by required context and GitHub App, then evaluate the newest attempt per producer. Superseded failed attempts no longer permanently block a successful rerun; any latest failed producer fails the gate, and pending/missing contexts remain blocked.
- Changed Vercel health verification to use the newly created deployment URL with the health-path suffix from the configured URL, avoiding a false positive from checking an existing production domain.
- No deployment, domain change, credential change, or production infrastructure operation was performed. The changes are on branch fix/release-gate-duplicate-checks-vercel-health-20261125 and require independent review after main-branch protections are restored.

## 2026-11-25 — Exclude environment files from CLI deployment artifacts

- Added `.railwayignore` and `.vercelignore` patterns for root and nested `.env` / `.env.*` files, while allowing credential-free example templates.
- Added both ignore files to the root `.gitignore` allowlist so the deployment safeguards themselves are committed.
- Updated README and architecture documentation to distinguish artifact exclusion from Git-history cleanup and credential remediation.
- Static configuration change only; no provider upload or deployment was performed.

## 2026-11-25 — Harden exact-SHA release evidence and Vercel health verification

- Changed the Push Deploy gate to inspect every check run matching each required name. A duplicate failed result now fails the gate; a duplicate incomplete result keeps it pending instead of allowing the latest successful run to mask it.
- Changed Vercel health verification to use the newly created deployment URL with the health-path suffix from the configured URL, avoiding a false positive from checking an existing production domain.
- No deployment, domain change, credential change, or production infrastructure operation was performed. The changes are on branch fix/release-gate-evidence-integrity-20261125 and require independent review after main governance is restored.

## 2026-11-25 — Preserve independent release-check producers across reruns

- Refined exact-SHA check grouping to include the GitHub Actions workflow ID in addition to required context and GitHub App. Independent workflows publishing an identically named context are evaluated separately.
- Within each producer, only the newest attempt is authoritative: a successful rerun can supersede that producer's older failure, but cannot hide another workflow producer's failure or pending result.
- Removed an accidental duplicate 30-second sleep from the release-gate polling loop so its stated 45-minute timeout and 90 polling attempts align.
- Consolidated contradictory release-gate descriptions in README and architecture documentation.
- No workflow dispatch, deployment, provider call, production change, or credential change was performed. Static edits remain unvalidated by GitHub Actions tooling and require review after main governance is restored.

## 2026-11-25 — Resolve release-check producers through Actions run metadata

- Corrected producer identity mapping: the observed GitHub CheckRun.check_suite payload contains a suite ID but not a workflow ID. The gate now extracts the Actions run ID from each check's details URL and maps it to the workflow ID returned by the exact-SHA Actions-runs API.
- Distinct workflow producers sharing a context remain separate. Within each mapped producer, only the newest check attempt is authoritative.
- Unmapped Actions runs are conservatively separated by run ID; this may keep an old failure blocking, but cannot allow another producer to hide it. External providers use external ID or details URL identity.
- No PR, merge, workflow dispatch, deployment, provider call, production change, or credential change was performed. The revised workflow remains unvalidated by actionlint/YAML parsing and GitHub Actions execution.

## 2026-11-25 — CI lint and MCP contract repair

- Corrected over-escaped regular expressions and path-separator normalization in `scripts/backend-module-boundaries.mjs`; the prior import matcher failed ESLint parsing before the boundary test could run.
- Imported `assertCanonicalMcpTool` from the canonical registry in the MCP delegation contract test and iterated the expected tool/capability tuples without an unused binding.
- These are source-level lint repairs only. Exact-SHA CI rerun, full test suite, independent review, and main protection remain required; no deployment, migration, secret, provider, or production change was made.
- Validation branch: `repair/ci-lint-boundary-contract-20261125` (head `37df81848c107b570963d93b88f053b14adfbcbc` before this documentation-only commit). CI execution is required; no pass is claimed until exact-head workflow evidence is complete.

## 2026-11-25 — exact-SHA CI contract repair

- Reconciled backend module-boundary imports with the plugin public API and preserved a stable MCP unknown-tool error contract.
- Updated Redis readiness tests to assert the reliability options actually used by `connectRedis`; the configured initial readiness deadline is now honored without an artificial 250 ms floor.
- Updated provider/auth test fixtures to include the trusted `human` actor classification introduced by the provider Gen-X network gate, and corrected the environment-contract test to use a supported error assertion pattern.
- These changes target the exact failures observed on main CI. They do not change provider deployment, production database migration, secrets, or production infrastructure.

## 2026-11-25 — Expand PA Agent sourced skills

- Added a governed PA sourced-skill registry covering live research/source verification, synthetic observability and post-change verification, correction-to-guardrail proposals, Supabase database governance, edge security advisories, incident evidence/recovery, and provider/model routing review.
- The registry records provenance, capability scope, execution mode, risk, and enabled state for every skill.
- The OpenRouter/provider-model-routing skill is deliberately disabled because that proposal remains paused.
- Active sourced skills are read-only or proposal-only and cannot change credentials, schemas, provider configuration, deployments, or external communications.
- PA runtime status now reports the adopted sourced-skill IDs alongside Task Awareness.
- Added regression coverage for registry completeness, paused-provider state, evidence recording, and bounded execution modes.
- No external vendor connection, credential change, database migration, deployment, merge, or paid upgrade was performed by this patch.

## Owner access and dashboard workspace preferences

The Supabase-verified account `rmnganyane@gmail.com` is the canonical RyanAI owner. The API resolves that verified email to both `isOwner: true` and `role: admin`; the optional `RYANAI_OWNER_EMAIL` may designate an additional owner but cannot displace the canonical owner. Browser-editable user metadata is never an authorization source.

The fourteen Dashboard UI options control navigation and dashboard-shortcut visibility only. Settings remains available. Hiding a workspace does not revoke its server-side permission, and enabling a preference does not grant access. Admin Console and RyanAI Communications retain their separate verified administrator/owner authorization checks. Desktop and mobile navigation use the same visibility rules.

This change is delivered through a reviewable pull request. It does not authorize production deployment, database migrations, credential changes, or a bypass of required CI/security checks.

## 2026-11-26 — Align dashboard shortcuts with the fourteen workspace options

- Removed the legacy Audiobook Studio shortcut from the Commander Dashboard so the dashboard shortcuts match the fourteen user-selected workspace options.
- Updated navigation regression assertions: hidden legacy Audiobook Studio is not a navigation destination, while enabled workspaces remain visible and hidden workspaces remain directly addressable without changing authorization.

## Frontend dashboard and workspace visibility

- Workspace visibility preferences are applied consistently to desktop navigation, mobile navigation, and Dashboard shortcut cards.
- The Dashboard visibility option controls its navigation entry; Settings remains available so users can restore hidden workspaces.
- Hiding a workspace affects presentation only and does not revoke direct-route or API authorization. Enabling a workspace does not grant permissions.
- Admin Console and RyanAI Comms remain role/owner gated independently of visibility preferences.
- Regression coverage verifies hidden workspaces, the Settings recovery path, Dashboard visibility, and direct-route authorization.

## 2026-11-26 — Align dashboard shortcuts with the fourteen workspace options

- Removed the legacy Audiobook Studio shortcut from the Commander Dashboard so dashboard shortcuts match the fourteen user-selected workspace options.
- Updated navigation regression assertions to exclude the legacy audiobook destination while preserving direct-route access and permission boundaries.
- No backend permission, deployment, database, credential, or production configuration was changed.

## 2026-11-26 — Respect workspace visibility in dashboard quick actions

- Applied the workspace visibility preference to the Commander Dashboard's secondary "Open workspace" quick action, not only the workspace card grid.
- Added a regression test proving a disabled Reasoning Workspace is not exposed by that quick action while Settings remains available.
- No route authorization, backend permissions, production configuration, credentials, database, or deployment behavior changed.

## 2026-11-26 — Ignore stale Operations Center refresh responses

- Added monotonically increasing request guards to task-history and administrator approval-inbox refreshes.
- Older responses can no longer overwrite newer account-scoped data after an account/role change or overlapping refresh.
- Clear prior resource errors on successful refresh; regular-account refresh explicitly clears the administrator-only inbox.
- No API authorization, task execution, approval semantics, production configuration, or deployment behavior changed.

## 2026-11-26 — Invalidate Comms approval when attachment draft changes

- Selecting or replacing files now starts a fresh draft identity and clears any prior approval ID/status, matching the existing invalidation behavior for message, channel, recipient, subject, and attachment removal.
- Added a regression test proving a previously approved message cannot retain its Send approved message action after the attachment selection changes.
- This is a frontend state-integrity guard; the backend approval and owner authorization checks remain authoritative.
- No external message was sent, no production deployment, migration, credential change, or merge was performed.

## 2026-11-26 — Memory Vault pagination feedback

- Memory Vault now enters a visible loading state for refresh, search, and next-page requests; pagination controls remain disabled while the request is pending, preventing repeated clicks from issuing duplicate page fetches.
- Added a deferred-response UI regression test for the next-page loading state and disabled control.
- This is a frontend request-feedback repair only. It does not change memory authorization, persistence, retention, or database schema.
- Tests have not been executed in this environment; exact-head CI remains required. No merge, deployment, migration, credential change, or production modification.


## 26. Provider readiness gate correction — 26 November 2026

- Changed the U2EB Render API Blueprint health check from `/health` (process liveness) to `/readyz` (application readiness). The API readiness contract includes database, Redis, LangGraph/checkpointer, and agent queue-listener dependencies; a process-only health response must not certify the application as ready.
- Kept the API Dockerfile, repository, `main` branch, root directory, Free plan, Oregon region, and `checksPass` auto-deploy policy unchanged in the Blueprint.
- This is a repository Blueprint correction only. It does not mutate the inaccessible live Render workspace, existing service settings, or deployments.
- Railway source/build alignment remains blocked by Railway account suspension. No service, source, volume, variable, or deployment changes were applied.
- Required exact-SHA CI/security checks, a recorded human approval, and explicit Push Deploy remain mandatory before any provider deployment.

- Fixed the missing `fetchSystemHealth` import in the browser fallback of `TauriBridge` and added a regression test for browser system-health checks.
- Corrected the disposable PostgreSQL notification/queue CI step to run with `NODE_ENV=test` and explicit disposable-database flags. The previous job imported the Prisma singleton with its production default and incorrectly required a hosted Supabase project mapping for loopback CI PostgreSQL.
- The duplicate `(user_id, key)` migration preflight is an intentional negative test; it passed. No production memory records were changed.
## 2026-11-26 — Frontend environment and operational truth increment

- Added a shared browser-environment validator used by Vite build configuration and the runtime API base URL resolver.
- Rejects server-only credentials under `VITE_*` names, permits only the explicitly browser-safe Supabase anon/publishable key names, rejects URL-embedded credentials, and requires HTTPS/non-loopback API endpoints in staging and production.
- Added focused regression tests for localhost/loopback, staging HTTPS, missing hosted API configuration, forbidden secret names, safe Supabase public keys, and URL normalization.
- Added `useRyanOperations` and browser contracts for the API routes that exist today: AgentRun task listing/dispatch, operational awareness, PA observer status, task approval/rejection, and PA delegation.
- The hook uses authenticated API requests, validates essential response fields, waits for backend-confirmed action results, preserves independent telemetry when one source fails, and polls only while runs are active.
- Added the standalone `RyanAI Frontend Verification Gate` and integrated its focused environment/health tests, explicit production web build, and compiled-bundle credential/loopback audit into the existing CI workflow so this PR receives pre-merge verification before the new workflow reaches main.
- Deliberately did not invent detailed health, agent/worker registry, MCP tool, Comms receipt, or capabilities endpoints: the proposed `/api/v1/*` paths are not the current API route contract. These require backend implementation and contract tests before the frontend can truthfully render them.
- No branch-protection rule was modified, no PR was merged, and no deployment, migration, credential change, provider configuration change, or production operation was performed. Exact-head CI evidence and independent review remain required.
## 2026-11-26 — GitHub Integration status refresh feedback

- Refreshing an already-loaded GitHub connection now re-enters a visible checking state and disables repeat refresh while the authenticated status request is pending.
- Added a deferred-response UI regression test for the pending/disabled state.
- This is status-feedback only; OAuth, repository permissions, review provenance, GitHub App installation, and authorization behavior are unchanged.
## 2026-11-26 — Reset Quant Lab state on account changes

- Keyed the Quant Lab page by the authenticated user ID so an account switch remounts the workspace and clears in-memory experiments, imported dataset selection, signals, backtest results, and related notices from the prior account.
- Added an application-level regression test that switches the authenticated session while remaining on the Quant Lab route and verifies the page is remounted for the new user.
- This is a frontend state-isolation safeguard; authenticated API scoping remains authoritative. No brokerage connection, live order capability, database migration, credential change, deployment, or production configuration was changed.
- Tests have not been executed locally; exact-head CI and security checks remain required before any merge or deployment.
## 2026-11-26 — Inference Console cancellation safety

- Added an explicit Cancel control to the Inference Console while a reasoning stream is running.
- Threaded an optional `AbortSignal` through `streamReasoning` into the authenticated API request and suppresses abort errors from being reported as provider failures.
- Aborts active inference on component unmount so a discarded console cannot continue an in-flight stream or update UI state after navigation.
- Added regression coverage proving the caller signal reaches authenticated transport and aborts do not trigger completion or error callbacks.
- This is a frontend/request-lifecycle safety repair only; model catalog, provider authorization, backend policy, database schema, credentials, deployment and production configuration are unchanged.
- Tests have not been executed in this environment; exact-head CI remains required. No merge, deployment, migration, credential change, or production modification.


## 2026-11-26 — Resume OpenRouter governance implementation

- Preserved the trusted Supabase actor type (`human`, `agent`, or `service`) in API-issued MCP delegation assertions and re-evaluated Gen-X using that signed actor classification at delegation, execution authorization, and provider dispatch.
- Removed the hard-coded `actorType: human` assumption from delegated reasoning. Explicit agent/service identities are denied by the existing human-only reasoning policy and cannot inherit owner permissions.
- Added regression coverage across API delegation, API provider gateway, HMAC token verification, and MCP token verification.
- OpenRouter remains optional and runtime-disabled pending the remaining catalogue, usage/cost, reliability, privacy, regional-data, and staging acceptance gates. No provider key, billing, hosted environment, deployment, migration, or external API call was changed.


## 2026-11-26 — Logic OpenRouter override routed through API gateway

- Replaced the Logic override's direct `ChatOpenAI` construction and direct endpoint/key resolution with `resolveSelectedReasoningModel` backed by the canonical provider registry and `invokeConfiguredProvider` shared API-owned adapter.
- The worker now requires a persisted approved AgentRun, revalidates its current worker lease immediately before provider dispatch, and evaluates Gen-X using the internal `approvedAgentRun` context. The worker-only context is distinct from route-only `ownerAuthorized` and is never accepted from model/tool input.
- The API MCP gateway and approved AgentRun worker now share the same provider request shaping, server-held credential resolution, HTTPS/allowlist checks, normalized text response, usage normalization, and no-tool-execution behavior.
- Existing `gpt-4o` and `gpt-4o-mini` selections continue to use the configured Logic provider. Only the two explicitly catalogued OpenRouter aliases may select the OpenRouter route.
- Added model selection, provider invocation, and Gen-X policy regression tests. Exact-head CI is still required; tests have not been executed locally in this workflow.
- OpenRouter remains runtime-disabled. No provider API request, secret/billing change, hosted configuration change, merge, migration, or deployment was performed.


## 2026-11-26 — PA delegation UI uses the operational contract hook

- Routed the shared PA/Darkside Copilot delegation creation action through `useRyanOperations().createPADelegation()` rather than maintaining a second raw POST implementation in the panel.
- Extended the hook to accept the panel's stable delegation UUID and send it with the objective and capability scope, preserving retry identity and avoiding duplicate delegation creation.
- The UI continues to wait for backend-confirmed `success`, `delegationId`, `taskId`, and `approved | pending_approval` before clearing the draft or displaying an accepted notice.
- Added hook regression coverage for stable ID propagation and a Gen-X/backend 403 denial; denied requests do not report success.
- This is frontend integration only. Server-side authorization and execution boundaries are unchanged; no deployment, migration, credential change, or production action.


## 9. Environment-example contract validator alignment (PR #953)

- Replaced the stale exact-three-variable assertion for `.env.example` with explicit checks for the active U2EB Supabase URL and Session Pooler host, while requiring `DATABASE_URL`, `DIRECT_URL`, `AUDIOBOOK_DATABASE_URL`, `AUDIOBOOK_DATABASE_URL_UNPOOLED`, and `VITE_SUPABASE_PUBLISHABLE_KEY` to remain blank in the committed template.
- This corrects the validator drift introduced when the example was expanded to document frontend and audiobook runtime configuration.
- The patch changes validation only; it does not populate credentials, alter provider configuration, run migrations, or deploy.
- PR #953 must pass all required exact-head CI/security checks and required review before merge. Vercel checks are currently failing with the team's Hobby build-rate limit; this is a provider/account capacity block, not a successful deployment.
## 2026-11-26 — Admin Console backend plugin capability catalogue

- Added a read-only Admin Console view backed by the authenticated `GET /api/plugins/registry` endpoint.
- Displays server-declared provider metadata, capability IDs, risk classifications, human-approval flags, data classifications, manifest versions and adapter registration state.
- Validates the response shape and visibly distinguishes API/contract failures from a confirmed empty catalogue.
- Explicitly does not infer user permissions, provider connection/health, or executable authority from catalogue metadata. No credentials, connection records or adapter methods are exposed by the route.
- Added component tests for authenticated loading, manifest rendering, invalid payloads and HTTP 403. Tests/build have not been run locally in this workflow; exact-head CI remains required.
- No backend authorization policy, provider credential, database schema, deployment, merge or production configuration was changed.
## 2026-11-26 — Command Cockpit AgentRun queue visibility

- Added a dedicated AgentRun queue panel to the Command Cockpit using the shared authenticated `useRyanOperations` hook.
- Exposes API-reported queued/running/failed/cancelled/total counters, recent persisted AgentRuns, approval state when present, last confirmed snapshot time, and manual refresh.
- Missing counters and approval state render as `Not reported`; an empty task response is not presented as proof of a healthy or empty queue.
- Reuses the hook's active-run polling behavior; no new API route, registry assertion, approval action, lease mutation, migration, deployment, or production change.
- Exact-head CI/build/security checks remain required; tests have not been run locally in this workflow.

## 2026-11-26 — OpenRouter optional configuration and gateway regression coverage

- Added optional server-only `OPENROUTER_API_KEY`, HTTPS endpoint, and explicit model allowlist entries to `.env.example`.
- Declared the same optional variables for the Render U2EB API service. The key remains `sync: false`; no credential value is committed or provisioned.
- Documented that Logic synthesis uses the shared API-owned provider adapter and requires an approved AgentRun plus a fresh live worker lease.
- OpenRouter remains runtime-disabled pending catalogue, versioned ZAR pricing, streaming/tool policy, reliability/failover, privacy/data-region, and staging acceptance evidence.
- No provider API call, secret change, billing change, hosted configuration change, deployment, migration, or production modification was performed by this configuration/documentation increment.


## Optional AWS ECS and Azure AKS staging workflows

Added two manual-only provider lanes on this repair branch:

- `.github/workflows/deploy-aws-ecs.yml`: exact-SHA open-PR validation, completed CI/security check gate, dedicated `aws-staging` environment, GitHub OIDC role assumption, immutable ECR image, ECS task-definition render/deploy, ECS stability wait, and HTTPS `/readyz` verification.
- `.github/workflows/deploy-azure-aks.yml`: exact-SHA open-PR validation, completed CI/security check gate, dedicated `azure-staging` environment, Azure federated login, immutable ACR image, Kustomize apply, named Deployment image update, rollout wait, and HTTPS `/readyz` verification.
- Updated `scripts/audit-deployment-readiness.mjs` and the CI readiness environment mapping to audit OIDC-based AWS configuration and the additional Azure staging deployment/health/isolation settings. Static AWS access keys are no longer the expected AWS identity mechanism.
- Updated README with the optional staging lane contract.

Both lanes are disabled unless their provider enablement and staging-isolation variables are explicitly set to `true`, and each manual dispatch requires `STAGE`. They are not part of the existing three-provider PUSH DEPLOY fan-out. No cloud account, role, registry, cluster, service, environment secret, production resource, or deployment was created or modified. Workflow execution and live provider readiness remain unverified.
## 2026-11-26 — Admin Console AI Inspector evidence

- Added a read-only Admin Console view over the existing authenticated AgentRun list and persisted evidence records; no new endpoint or database change.
- Accepts only `pa.capability.executed` events whose payload identifies `ai-inspector.inspect` and contains the report, source, SHA-256 digest, and documented exit code.
- Surfaces structured findings and the durable report with event ID/sequence and recorded digest.
- Distinguishes no recent task, task without report evidence, malformed evidence, API/source errors, completed-with-findings (exit code 1), and completed exit code 0.
- Explicitly does not equate exit code 0 with a clean audit, independently verify the hash chain, prove runtime health, launch audits, or perform remediation.
- No migrations, credential changes, deployment, or production modifications.

## 2026-11-26 — AgentRun read-only migration compatibility evidence

- Audited the canonical `main` source at `abcecd9c38787f83abcbd8d12eb754412df80b45` without connecting to the production recovery target.
- Corrected the recovery runbook: the 42-migration / 8-ledger-entry figures are dated 8 November observations, not current production state; the repository currently contains 61 primary Prisma migration directories.
- Cross-checked the `AgentRun` Prisma model against `database.yml` and the ordered base, execution-scope, trace-context, runtime-contract, queue-classification, lease-heartbeat, and fail-closed approval migrations.
- Recorded that the runtime-contract migration performs row reclassification as well as DDL, and must not be manually replayed after recovery.
- Full compatibility remains unverified: the latest exact-SHA database/CI workflows were cancelled, and no isolated clone of the exact production migration ledger was inspected. No production connection, SQL execution, migration, deployment, credential change, or gate bypass was performed.


## Optional AWS ECS and Azure AKS staging workflows

Added two manual-only provider lanes on this repair branch:

- `.github/workflows/deploy-aws-ecs.yml`: exact-SHA open-PR validation, completed CI/security check gate, dedicated `aws-staging` environment, GitHub OIDC role assumption, immutable ECR image, ECS task-definition render/deploy, ECS staging-tag verification and stability wait, and HTTPS `/readyz` verification.
- `.github/workflows/deploy-azure-aks.yml`: exact-SHA open-PR validation, completed CI/security check gate, dedicated `azure-staging` environment, Azure federated login, immutable ACR image, Kustomize apply in an explicit staging namespace, named Deployment image update, rollout wait, and HTTPS `/readyz` verification.
- Updated `scripts/audit-deployment-readiness.mjs` and the CI readiness environment mapping to audit OIDC-based AWS configuration and Azure staging deployment/health/isolation settings. Static AWS access keys are no longer the expected AWS identity mechanism.

Both lanes are disabled unless their provider enablement and staging-isolation variables are explicitly set to `true`, and each manual dispatch requires `STAGE`. They are not part of the existing three-provider PUSH DEPLOY fan-out. No cloud account, role, registry, cluster, service, environment secret, production resource, or deployment was created or modified. Workflow execution and live provider readiness remain unverified.


## 2026-11-26 — Docker API and Studio Worker runtime parity guard

- Extended deployment-contract validation to compare the root multi-target Dockerfile and standalone API Dockerfile runtime healthcheck, entrypoint, and startup command.
- Added required-runtime-artifact checks for package metadata, database configuration, dependencies, server output, source/scripts, quant engine, startup backup, and CA verification wrapper.
- Added parity checks for the Studio Worker target's disabled HTTP healthcheck and exact worker process command.
- Static contract assertions only; Docker builds and runtime behavior remain subject to exact-SHA CI verification. No image publishing, deployment, migration, secret change, or production access.


## 2026-11-26 — Compose startup and optional gateway credential boundary

- Added static Compose contract checks for API dependencies on healthy local PostgreSQL and Redis, web/MCP health ordering, local-only opt-in migrations, loopback-only database/cache host ports, and opt-in MCPJungle/Cloudflare profiles.
- Made the optional MCPJungle PostgreSQL password mandatory at Compose interpolation time for both database initialization and the gateway connection string; removed the empty-password fallback.
- Compose remains a local development topology. No production database, credential, deployment, image publication, or migration was changed. These are source-level checks pending exact-SHA CI.


### Compose follow-up — credential symmetry and health semantics (2026-11-26)

- Removed the remaining empty-password fallback from the MCPJungle PostgreSQL initializer, matching the gateway connection requirement.
- Extended static contracts to protect API liveness (`/livez`, `/health`) from dependency readiness (`/readyz`), MCP's liveness-based startup ordering, its explicit API readiness target, and local-only migration URL routing.
- CI's Docker workflow includes `docker compose --file docker-compose.yml config --quiet`; execution on the exact PR SHA is pending. No local Docker daemon/runtime validation is claimed.


### AWS ECS and Azure AKS staging gate alignment (2026-11-26)

- Expanded both staging workflows to require the full configured application, database compatibility, dependency, static-analysis, secret-audit, image-scan, and SBOM check set on the candidate commit before credentials, image publication, or cluster/service mutation can occur.
- Existing explicit `STAGE` confirmation, disabled-by-default provider flags, staging-isolation confirmation, OIDC authentication, immutable SHA image tags, and runtime `/readyz` verification remain in place.
- This is workflow-level defense in depth; it does not activate AWS/Azure, configure cloud credentials, deploy, or replace repository branch protection.
### Governed release exact-SHA gate (2026-11-26)

- Added a fail-closed preflight to the manual staging/production release workflow. It verifies the dispatched commit is still current `main` and requires every configured application, database, dependency, code-scanning, secret-scanning, image-scan, and SBOM check context to exist and have completed successfully on that exact SHA.
- Both staging and production release jobs now depend on this preflight. The production migration approval input remains an additional independent requirement.
- The preflight does not wait for checks or alter branch rules; if evidence is pending, missing, stale, or unsuccessful, the operator must not release. No deployment or migration was run as part of this patch.


### Exact-SHA latest-attempt check selection (2026-11-26)

- Centralized the required release check names in `scripts/ci/required-release-checks.json` and the validator in `scripts/ci/require-latest-exact-sha-checks.mjs`.
- Release, AWS ECS staging, and Azure AKS staging gates now select the newest check run for each required context by start time (check-run ID breaks timestamp ties), then require that selected run to be completed successfully and to reference the exact candidate SHA.
- Older failed/cancelled attempts no longer permanently block a context after a newer successful rerun; a newer pending/failed/cancelled attempt still blocks. Missing contexts and mismatched SHAs remain fail-closed.
- Added automated tests for reruns, pending latest attempts, missing contexts, SHA mismatch, and duplicate timestamps. No deployment, cloud authentication, image publication, migration, or branch-ruleset change is performed by this patch.

# CI execution completeness

The release-check catalogue is now treated as an execution contract, not only a list of names.

`CI execution completeness` runs on every main push and pull request and waits for the catalogue contexts to appear for the candidate SHA. For each context it selects the newest check attempt by `started_at` (check-run ID as the tie-breaker), then requires:

- the check exists for the candidate SHA;
- the newest attempt is completed;
- the conclusion is `success`;
- the check's `head_sha` exactly matches the candidate SHA.

A missing workflow, a workflow that never starts, a pending check, a failed/cancelled/skipped check, or a check attached to another SHA therefore remains a release blocker.

This verifier does not deploy, publish images, run migrations against shared/production databases, change credentials, or modify branch rulesets. It is diagnostic/gating evidence for CI execution itself.


## 2026-11-26 — Canonical CI release-check producer inventory

- Added `scripts/ci/required-release-check-producers.json` as the canonical producer map for all 19 release-gate contexts, including workflow and job ownership.
- Added `scripts/ci/validate-release-check-producers.mjs` to reject duplicate contexts, missing producer workflows, undeclared check names, and drift between the producer inventory and `required-release-checks.json`.
- Updated the manual PUSH DEPLOY gate to read the canonical producer inventory instead of maintaining a second hard-coded 19-context list.
- Added independent Docker CI producers named `Scan api image` and `Scan web image`; they build the non-published API/web images and run Trivy HIGH/CRITICAL vulnerability scans before release evidence can pass.
- No deployment, image publication, migration, credential change, or branch-ruleset change was performed. Exact-SHA CI execution remains required.

## 2026-11-26 — Release-gate validator normalization

- Normalized Render staging, Railway staging, production migration, and guarded Render repair workflows to use the canonical `scripts/ci/require-latest-exact-sha-checks.mjs` validator instead of maintaining smaller, divergent required-check lists.
- Those gates now require the complete 19-context release evidence contract on the exact target SHA. The gates remain fail-closed and no provider deployment, migration, credential change, or ruleset change was performed.



## 2026-11-26 — Docker CI fan-out deduplication

The PR Docker workflow no longer runs a separate application/MCP/Compose validation job. Those checks duplicated authoritative CI work already produced by `ci.yml` (`Validate (typecheck, lint, test, build)` and `MCP server and workflow worker`). Docker PR scanning now consumes the images built by `build-pr` directly. The required `Scan api image` and `Scan web image` contexts remain unchanged; the release gate still obtains application validation from the canonical CI producers.


## 2026-11-26 — Container security duplicate scan removal

- Audited the PR-triggered container security fan-out and confirmed that its api and web matrix entries rebuilt and scanned the same runtime images already built once by the canonical Docker workflow and scanned by the required `Scan api image` and `Scan web image` producers.
- Removed only those two duplicate matrix entries from `container-security.yml`; standalone API, MCP, and migration image scans remain intact.
- The canonical 19 release-check contexts are unchanged and continue to be produced by their designated workflows.
- No image publication, deployment, migration, credential change, or ruleset change was performed.


## 2026-11-26 — RyanAI application layer integrity baseline

- Established a canonical eight-layer application contract covering Experience, Application/API, Identity/Security/Governance, Orchestration/Workforce, Reasoning/Intelligence, Tools/Integrations, Data/Persistence, and Runtime/Platform.
- Documented intended dependency direction, Gen-X authority boundaries, the PA objective end-to-end lifecycle, evidence semantics, and the distinction between static inventory and live runtime proof.
- Added a bounded read-only audit that inventories declared layer roots, counts source files, maps resolvable relative-import edges, and reports unresolved relative imports and unclassified source files.
- Added focused Node tests for layer discovery, cross-layer dependency reporting, unresolved imports, ignored dependency directories, repository-root confinement, and cancellation.
- Added `audit:application-layers` and `test:application-layers` package scripts and wired the focused tests into `npm run validate`.
- The audit does not execute discovered code, read environment values, make network calls, inspect credentials, connect to services, run migrations, or claim runtime health. Static baseline output is not a clean-architecture or production-readiness certification.
- No speculative source-module moves, authorization-policy changes, database/schema/migration changes, credential changes, provider changes, production mutations, merges, or deployments.


## 2026-11-26 — Bind Studio owner approval to exact task content

- Added a versioned SHA-256 digest over each Studio task's execution-relevant identity, objective, task type, priority, required capabilities, assigned worker, dependencies, and input.
- Owner approval now records that digest in the append-only `task.human_approved` event and uses a conditional task-state update to avoid recording approval after a concurrent status/approval change.
- Gen-X's `REQUIRE_APPROVAL` path now accepts only a well-formed approval event whose digest exactly matches the task being claimed for execution. Legacy events, unsupported digest versions, missing evidence, and stale task-content approvals fail closed.
- Gen-X `DENY` remains absolute; runtime state, leases, timestamps, and output are excluded from the digest.
- Added canonicalization and regression coverage for changed execution fields, legacy/malformed approvals, and DENY precedence.
- No database migration, production data change, merge, deployment, credential change, or ruleset modification.
- Local test execution and exact-SHA CI/security evidence remain pending.


## 2026-11-26 — Self-Patch exact-head approval request issuance

- Added an authenticated owner-only endpoint to request a review of an open pull request targeting `main` in the canonical RyanAI repository.
- The API reads the live PR through the scoped GitHub App installation and records the observed head SHA in a 15-minute pending approval row. Closed PRs, non-main targets, cross-repository heads, invalid PR numbers, and unavailable GitHub App access fail closed.
- Added a Gen-X rule that permits only a verified human owner to create the pending request record. This permission does not authorize GitHub review submission, merge, deployment, or Self-Patch promotion; promotion remains `REQUIRE_APPROVAL`.
- The issuance flow creates an idempotent internal Comms AgentRun for PA to coordinate the owner decision. Its objective explicitly prohibits external WhatsApp/SMS/voice/email dispatch. If task creation fails, the pending approval is marked blocked.
- Added regression tests for eligible PR issuance, ineligible PR rejection, Comms task creation failure, and Gen-X owner-scope enforcement.
- The existing inbound approval command still fails closed for `APPROVE` until independent Gen-X authorization evidence is available. No GitHub review is submitted by this change.
- No migration, production data change, credentials change, ruleset change, merge, or deployment. Local test execution and exact-SHA CI/security results are pending.


## 2026-11-26 — Remove hard-coded MongoDB connectivity target

- Replaced the optional `test_mongo.py` example's embedded Atlas hostname and username with the server-side `MONGODB_URI` environment variable.
- Added a clear missing-configuration failure, bounded server-selection/connect timeouts, and guaranteed client closure.
- Kept MongoDB as a distinct optional integration; this change does not assign collection ownership, alter Neon/Supabase PostgreSQL schemas, or add a production MongoDB dependency.
- No credentials, production data, database migrations, deployment settings, or governance rules were changed.
- Exact-SHA CI validation is pending.

## 2026-11-27 — Sanitize the tracked environment template

- Removed malformed legacy connection-string fragments and credential-looking MongoDB/Neon values from `.env.example`.
- Restored a single blank `DATABASE_URL` / `DIRECT_URL` contract and retained blank optional external database variables.
- Kept `CORS_ORIGINS` explicit for local frontend origins and the U2EB web origin; no secrets, production environment values, or provider settings were changed.
- Follow-up: rotate any credential that was live and previously committed; removing it from the repository does not revoke it. Exact-head CI/security checks are required before merge; no deployment or migration is authorized by this patch.

## 2026-11-27 — Reconcile names-only base environment contract

- `.env.example` now contains variable names with blank values only, matching the dedicated names-only CI guard and preventing public routing values or secrets from being mistaken for runtime credentials.
- Public U2EB routing values, including `CORS_ORIGINS`, remain in `.env.u2eb.example`; deployment-contract validation now checks that overlay separately while asserting every base template value is blank.
- This is a template/contract correction only. No platform environment values, credentials, domains, migrations, or deployments were changed.

- Split exact-SHA staging evidence from main/release evidence with scripts/ci/required-staging-checks.json. Render and Railway PR-staging gates now validate the PR-compatible 18-context catalogue instead of requiring the main-only Render configuration audit.
- Extended the exact-SHA validator to accept an explicit catalogue while preserving the release catalogue as the default.
- Added regression coverage proving the staging catalogue excludes the main-only Render audit and contains unique contexts.
- Expanded Docker PR path coverage so deployment-readiness changes trigger the API/web image build and scan producers required by the staging evidence contract.

## 2026-11-28 — Agent UI approval dialog keyboard accessibility

- Added initial focus to the safe Decline action when an agent UI approval request opens.
- Added keyboard focus containment, Escape-to-decline behavior, and focus restoration to the invoking control when the dialog closes.
- Added `aria-describedby` linkage for the exact approval summary and visible focus indicators on both decision controls.
- Added regression coverage for initial focus, Escape dismissal, and focus restoration while preserving the server-authoritative authorization boundary.
- This is a frontend accessibility repair only. Local test execution and exact-head CI/security evidence remain pending; no merge, deployment, migration, credential change, or authorization-policy change is included.

## 2026-11-28 — PA Agent terminology consistency

- Replaced the legacy visible “Alex” persona label across Profile Settings, Darkside Copilot, the PA delegation desk, PA Agent capability copy, and the neural identity display with the product-facing name “PA Agent”.
- Updated the Darkside milestone documentation and added regression assertions for Profile Settings, Copilot status labels, and the accessible neural identity name.
- Preserved the persisted `showAlexStatus` preference key, `alex` identity lookup key, and existing backend handoff identifiers for compatibility; these are internal contracts, not user-facing labels. No API schema, authorization, persistence, deployment, or runtime behavior was changed.
- Exact-head CI and test execution remain pending.

## 2026-11-28 — Command Center mobile drawer accessibility

- Hardened the conversation-history and live-telemetry mobile drawers with a shared keyboard Tab focus-trap utility and a `focusin` guard that returns escaped focus to the active drawer.
- Added explicit `aria-controls` relationships from both drawer triggers to their corresponding modal panels; opening one drawer closes the other so only one modal is active.
- Added unit coverage for forward/backward wrapping and focus that escapes the drawer. The existing Escape-close and trigger-focus restoration behavior is preserved.
- Frontend interaction/accessibility only. Local test execution and exact-head CI/security checks remain pending; no backend, infrastructure, credential, migration, or deployment changes.


### Operator Console offline outbox account-switch safety (2026-11-28)
- Scoped outbox reads and sync UI updates to the account and request generation that initiated them; late IndexedDB/network completions are ignored after an auth-account change.
- Clear prior-account queue/error presentation on account changes and filter rendered records by the active owner as a final UI boundary. Existing stable task IDs and server acceptance rules remain unchanged.
## 2026-11-28 — Operations Center stale approval safety

- Prevent previously loaded administrator approval actions from remaining actionable when the latest approval-queue refresh fails or is still in progress.
- Display an explicit warning that the old queue is hidden until a fresh queue response can be verified; retain the request error and retry path.
- Added a regression test proving an approval action is not visible/actionable after the refresh endpoint returns an error.
- Frontend-only safety behavior. Backend administrator authorization remains authoritative and unchanged. Test execution and exact-head CI/security checks remain pending.
## 2026-11-28 — PhoneLink async refresh and inbox error states

- Fixed the Comms inbox refresh path so a failed inbox request no longer clears the last successfully loaded events or presents a false “No queued mobile updates” empty state.
- Added a visible, accessible inbox-specific error with a retry action and a truthful unavailable-state message; a successful refresh clears the inbox error.
- Changed periodic refreshes to avoid re-entering the initial device-loading state after the first load, preventing the device list from flashing its loading placeholder every 15 seconds.
- Added a regression test proving the last known inbox events remain visible after a subsequent inbox failure. Test execution and exact-head CI/security checks remain pending.


### Operator Console replay outcome truthfulness (2026-11-28)
- Offline outbox entries retain an explicit delivery state: queued, rejected, or uncertain. Transport failures and malformed/missing per-task acknowledgements are uncertain because the server may have committed the stable task ID before the response was lost; explicit per-task negative acknowledgements are rejected.
- Retries always reuse the original task ID. The API's AgentRun primary key plus owner/objective match is the idempotency boundary; an existing same-owner/same-objective run is returned rather than creating a second execution, while mismatched owner or objective reuse is rejected.
- Local records are removed only after an explicit positive acknowledgement for that exact task ID. Uncertain and rejected records remain retryable and are presented distinctly; worker execution state remains separate in task history.


### Offline task replay reconciliation (2026-11-28)
- Replay dispatch exceptions are reported as `uncertain`, never as definite rejection, because persistence may have committed before a connection failure.
- Authenticated `POST /api/agent/ops/tasks/reconcile` accepts batches of 1–20 stable task IDs plus objectives and queries only records owned by the authenticated user.
- Exact ID + matching objective confirms the existing run; same-owner objective mismatch is a conflict; missing or cross-owner IDs remain unresolved without disclosing another account's record.
- Local outbox entries are removed only after explicit exact-ID acceptance. Unresolved and uncertain entries remain retryable with the same task ID.


### Operator Console reconciliation wiring (2026-11-28)
- The reconnect flow now invokes exact-ID reconciliation for every replay item that was not explicitly accepted or definitively rejected by the sync response.
- A reconciliation response can clear an outbox record only when it explicitly confirms the same task ID; unresolved, missing, or failed reconciliation keeps the task locally retryable.
- Regression tests cover successful reconciliation after ambiguous dispatch and retention when exact-ID lookup remains unresolved.


## 2026-11-28 — CI completeness exact PR-head SHA repair

- Corrected `.github/workflows/ci-execution-completeness.yml` to resolve pull-request candidates from `github.event.pull_request.head.sha`, rather than `github.sha` (which is the synthetic pull-request merge ref for `pull_request` events).
- Manual `workflow_dispatch` runs continue to validate the selected workflow SHA.
- The candidate SHA is validated as a 40-character lowercase hexadecimal commit before checkout and is passed explicitly to the 19-context verifier.
- This repairs the false “all required contexts missing” result caused by comparing PR-head checks against a synthetic merge SHA. It does not waive any required check or certify a PR; all contexts must still complete successfully on the exact candidate SHA.
- Validation status: code change proposed; CI execution and exact-SHA green status remain pending.


## 2026-11-28 — Dialog focus tests use a DOM runtime

- The dialog keyboard-focus regression suite creates DOM nodes and asserts active-element behavior; the repository-wide Vitest default is Node.
- Added a file-scoped `@vitest-environment happy-dom` directive to `src/lib/dialogFocus.test.ts`. The existing `happy-dom` development dependency is already declared, so no dependency or lockfile change is required.
- This isolates browser-DOM requirements to the relevant UI test file without changing the environment for server-side Vitest suites.
- Validation remains pending on the PR head SHA.
## Render U2EB explicit deployment authorization

- Changed the primary `render.yaml` U2EB API, Web, and MCP services from CI-triggered automatic deployment to `autoDeployTrigger: off`. A passing CI run is necessary but does not itself authorize a provider deployment; the separate explicit PUSH DEPLOY gate remains required.
- Aligned the primary U2EB API health check with the live API liveness endpoint `/health` and the standalone U2EB blueprint.
- Updated deployment-contract assertions so automatic deployment cannot silently return to the primary U2EB blueprint.
- This is a source-controlled proposal only. It does not change Render's live service settings, trigger a deployment, consume build minutes, or authorize production changes. Validation must pass on the exact PR SHA before merge.


## 2026-11-28 — MCPJungle CI bearer-token environment repair

- The isolated gateway workflow wrote `MCP_AUTH_TOKEN` to the Compose `.env` file, but then expanded `$MCP_AUTH_TOKEN` in the runner shell without sourcing that file. Compose could read the value while the CLI received an empty `--bearer-token`, causing MCPJungle to attempt OAuth dynamic client registration and fail with `OAuth error: Not found`.
- The workflow now exports the disposable `.env` values into its own shell and fails immediately if `MCP_AUTH_TOKEN` is absent, before calling the registration CLI.
- No production credentials are read or changed; the fixture token remains CI-only. Runtime verification must pass on the exact PR SHA.


## 2026-11-28 — Operator Console offline-sync test contract

- The Agent API regression run on merge commit `014724fe9a69b02f6c55cb8ad165519cfc114c09` exposed a test-only mock defect: `replayOfflineTaskBatch` was mocked with no resolved value, while the component correctly consumes its `acceptedIds`, `rejectedIds`, and `error` outcome contract.
- Updated `src/pages/OperatorConsole.test.tsx` to return an explicit empty sync outcome from the mock before each test. This preserves the account-ownership assertion and prevents the test harness from simulating an impossible undefined sync result.
- No production behavior, provider configuration, database, credentials, or deployment state was changed. Validation is pending on this repair branch's exact SHA.


## 2026-11-28 — Stack validator fixture completeness

- The repository stack manifest correctly declares `Dockerfile.database` for its local PostgreSQL/pgvector service, and the Dockerfile exists in the repository. The validator test fixture omitted that file, so its positive-path test failed with a false missing-Dockerfile error.
- Added `Dockerfile.database` to the isolated fixture. The negative-path tests still exercise missing/unsafe paths through their own mutations; no production Dockerfile or deployment configuration changed.
- Exact-SHA CI rerun is required before this repair can be considered verified.


## 2026-11-28 — MCPJungle delegated-token registration and Render gate assertions

- The MCPJungle CI registration targeted the MCP proxy but supplied `MCP_AUTH_TOKEN`, which authenticates the MCP server itself. The Caddy proxy intentionally replaces the incoming Authorization header with the short-lived `MCP_PROXY_DELEGATION_TOKEN`; passing the server token to the gateway therefore produced an unauthorized proxy response and MCPJungle incorrectly attempted OAuth dynamic client registration.
- Registration now supplies the generated short-lived delegated JWT to `--bearer-token`, matching the Caddy proxy contract. The JWT remains limited to the `platform_health` scope and is generated only inside the disposable CI job. The MCP server's own token remains separate and is not passed to the proxy registration.
- Updated Render readiness-audit tests to match the committed U2EB Blueprint: `/health` is the configured health endpoint, and `autoDeployTrigger: off` preserves the explicit Push Deploy policy. No provider setting or live deployment was changed.
- Exact-SHA CI rerun is required; these code changes are not considered verified until the MCPJungle auth/ACL job and full required checks pass.


## 2026-11-28 — MCPJungle CI delegation claim completeness

- The gateway registration now correctly uses the short-lived `MCP_PROXY_DELEGATION_TOKEN`, distinct from the MCP server's own `MCP_AUTH_TOKEN`.
- A subsequent exact source audit found the CI JWT fixture still omitted `actorType`, which `mcp-server/delegation.js` requires and validates against `human`, `agent`, or `service`.
- Added `actorType: "human"` to the disposable CI-only JWT. The token remains HMAC-signed, short-lived, and restricted to the read-only `platform_health` scope.
- This is a CI fixture correction only. The MCPJungle authentication/ACL job and all required exact-SHA checks must pass before the repair is considered verified.
## 2026-11-28 — Landing Page health and navigation regression coverage

- Added a dedicated `happy-dom` page test for the Landing Page.
- Covered the API-connected state, pending health-check state, and API-failure guidance state.
- Asserted that the primary workspace, dashboard, and cockpit destinations remain available when the API is online or unavailable.
- The test mocks the platform-health hook so it does not depend on a live API or external service.
- Validation status: test source added; local execution and exact-head CI remain pending. This coverage addition does not change runtime behavior, authentication, API contracts, provider configuration, or deployment state.

## 2026-11-28 — Trading Terminal safety and navigation regression coverage

- Added page-level coverage for the default overview, Forex research state, Wallet deposit/withdrawal presentation, and Risk Center.
- Asserted that the terminal remains explicitly paper-only, does not imply live quotes, and keeps real-money funding/withdrawal actions disabled until a provider is connected.
- Asserted that risk limits are presented as server-enforced and that emergency-stop reset requirements remain visible.
- Mocked the paper-trading child panels to keep the page tests isolated from their own API and component contracts.
- Validation status: test source added; local execution and exact-head CI remain pending. No runtime trading, payment, API, authentication, or provider behavior was changed.
\n\n## 2026-11-28 — Complete Prisma AgentRun runtime schema gate\n\n- The earlier startup guard checked only the 18 base queue columns. A source-to-source audit found that Prisma and worker claim/approval flows also depend on 14 additional AgentRun columns, including the immutable approval hashes, plan snapshot, cancellation marker, model selection, trace context, and execution scope.\n- Expanded the authoritative `database.yml` AgentRun required-column contract to all 32 mapped Prisma columns. Expanded the read-only startup inspection to require the same 32 columns and added regression assertions for the approval-plan fields and full count.\n- The guard remains read-only; it performs no DDL and does not run migrations. No database, credentials, provider configuration, deployment, or production state was changed.\n- Exact-head CI and security checks remain required; this source change is not runtime or deployment certification.\n

## 2026-11-28 — Align migration audit with the full AgentRun contract

- Expanded the Prisma migration-readiness schema audit from 15 AgentRun columns to all 32 columns declared by the Prisma model, database.yml, and startup readiness gate.
- Expanded the complete-schema test fixture to all 32 columns so the audit cannot pass with a partial AgentRun table.
- This is source/test coverage only. Local execution and exact-head CI/security validation remain pending; no live database migration or deployment was run.


## 2026-11-28 — AgentRun operational index readiness audit

- Extended the read-only migration/schema audit to require the four AgentRun indexes used by queue selection, lease recovery, worker lease lookup, and approval filtering.
- Added regression assertions that a missing AgentRun operational index is reported and that the complete-schema fixture includes all required indexes.
- Local test execution and exact-head CI/security checks remain pending. No live database or deployment was changed.


## 2026-11-28 — Complete AgentRun index readiness parity

- Expanded the read-only Prisma migration-readiness audit to require all eight operational `agent_runs` indexes, matching the structural-contract audit and the migration definitions.
- Updated the readiness test fixture and missing-index assertions to cover the complete eight-index contract.
- The audit remains read-only; it does not create indexes or apply migrations.
- Verification is source-level only until the Node test suite and live database audit are executed.

- AgentRun index structural validation now explicitly rejects unique indexes where Prisma declares non-unique indexes, in addition to checking B-tree type, ordered columns, and absence of partial predicates. Regression coverage includes an unexpectedly unique `agent_runs_user_id_created_at_idx`.

## 2026-11-28 — Command Center mobile drawer integration coverage

- Added page-level `happy-dom` coverage for the Command Center mobile conversation-history and live-telemetry drawers.
- Verified modal semantics, close controls, focus restoration after close/Escape, and the single-active-drawer behavior when switching between history and telemetry.
- Kept the shared `trapDialogTabKey` helper isolated behind its existing utility tests; this page test verifies the actual Command Center state transitions and focus lifecycle.
- No runtime behavior, API contract, authentication, provider configuration, deployment, migration, or credential state was changed.
- Validation status: source committed on the repair branch; exact-head test execution is still required before this patch is considered verified.

## 2026-11-28 — PR CI catalogue and Docker scan producer alignment

- Updated CI execution completeness to select `required-staging-checks.json`
  for pull requests and non-main manual runs. Manual runs on main retain the
  release catalogue, keeping the main-only Render audit out of PR validation.
- Removed the Docker workflow's restrictive PR path filter. API/web image
  build and scan contexts now run for every pull request, including
  documentation-only and workflow-only changes. PR validation does not publish.
- The Railway source contract remains `railway.json`: Dockerfile builder with
  `Dockerfile.api`. The observed live Railway source/builder drift is not
  changed here; relinking or changing a live service requires authorization.
- No provider relink, live configuration change, production deployment,
  database operation, or credential change is included. Exact-SHA CI/security
  verification is required before any merge or deployment.
## 2026-11-28 — Studio canonical repository handoff repair

- Fixed the RyanAI Studio VS Code Web handoff to open the canonical repository `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main` instead of the retired `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat` source.
- Added page-level `happy-dom` coverage for the repository handoff and Studio runtime boundary messaging.
- No backend, authentication, credential, deployment, database migration, or provider configuration changes.
- Exact-head CI/security execution remains required before this patch is considered verified.

## 2026-11-28 — UI integration resilience: GitHub provider refresh

- Preserved the last verified GitHub account/repository identity in the Plugin & Integrations centre when a later status refresh fails.
- Failed refreshes now mark the snapshot `unverified` instead of falsely replacing verified identity with `connected: false`.
- Added regression coverage for the refresh-failure path.
- No credential, provider configuration, backend, database, deployment, or production changes.

## 2026-11-28 — PhoneLink account-switch isolation

- Clear the previous mounted account's PhoneLink devices, capabilities, inbox events, pairing state, and transient messages when the authenticated `userId` changes.
- Reset the refresh generation and loaded-state marker so stale in-flight requests cannot repopulate the newly selected account's view.
- Added a regression test that switches the mounted PhoneLink workspace from one synthetic owner to another and asserts the prior owner's inbox event is no longer rendered.
- No native Android, backend, provider, credential, database, deployment, or production changes. Physical-device validation remains separate.

## 2026-11-28 — Operator Console account-switch isolation

- Clear task history, selection, offline outbox snapshot, refresh metadata, and transient messages when the authenticated app `userId` changes.
- Invalidate in-flight task-history and outbox reads and reset the current outbox owner/sync snapshot so prior-account data is not displayed while the next account loads.
- Added a regression test that holds the next account's task-history request open and verifies the previous account's task objective disappears immediately before the new response resolves.
- No backend, database, credential, provider, deployment, or production changes.


## 2026-11-28 — Operations Center account-switch isolation

- Clear prior-account task history, administrator approval actions, objective draft, confirmation/acting state, errors, and notices immediately when the authenticated app identity or admin UI scope changes.
- Invalidate outstanding task and approval reads and guard task-submission/approval mutation completions with an account-generation token so late responses from the previous identity cannot update the newly mounted account's UI.
- Added a deferred-response regression test proving previous task and approval content disappears while the next account's task and approval requests are still loading, then only the new account's results appear.
- Frontend-only isolation and stale-response safety. Backend authorization remains authoritative; no credentials, database, provider, deployment, or production state changed. Test execution and exact-head CI/security evidence remain pending.


## 2026-11-28 — RyanAI Comms account-switch isolation

- Clear the prior account's private conversation list, selected thread, channel configuration snapshot, draft message/recipient/subject, attachment selections, approval state, conversation intelligence output, filters, and transient notices when the authenticated app identity changes.
- Invalidate the previous refresh generation before the next account's Comms status and conversation requests run, preventing an older inbox refresh from repopulating the newly selected account's view.
- Added a deferred-response regression test: the previous owner's phone number and email conversation must disappear while the next owner's inbox is still loading; only the next owner's thread appears after its response resolves.
- This is a frontend privacy boundary; server-side owner authorization remains authoritative. Test execution and exact-head CI/security evidence remain pending. No dispatch, backend, database, credential, provider, deployment, or production state changed.


## 2026-11-28 — RyanAI Comms delivery-state presentation

- Replaced raw internal message-state strings in the conversation timeline and latest-status panel with explicit, user-readable distinctions for pending_send, in_flight, uncertain, accepted, sent, delivered, read, answered, suppressed, failed, bounced, undelivered, received, and processing.
- Provider acceptance is explicitly labelled as delivery-unconfirmed; uncertain outcomes instruct operators to reconcile before retrying; delivered/read labels require the corresponding provider receipt state supplied by the API.
- Added regression coverage that checks accepted, uncertain, and delivered remain distinct in the Comms UI.
- This is a presentation-only change; it does not manufacture receipts or alter AgentRun state. Test execution and exact-head CI/security evidence remain pending. No provider dispatch, backend, database, credential, deployment, or production state changed.


## 2026-11-28 — Comms dispatch receipt race protection

- Fixed a confirmed race in outbound dispatch state updates: a delayed provider-send response or timeout could previously overwrite a faster provider callback and downgrade an already delivered/failed dispatch.
- Acceptance and uncertainty updates now use conditional atomic updates; acceptance cannot overwrite terminal receipt states and uncertainty only applies while the dispatch is still in flight.
- Receipt advancement now uses atomic allowed-state predicates. Delivered evidence can supersede an earlier failed callback, while later accepted/failed callbacks cannot downgrade delivered or reconciled state.
- Added unit coverage for conditional acceptance, in-flight-only uncertainty, and atomic receipt transition predicates. No AgentRun fields are written by these dispatch-state functions.
- Test execution and exact-head CI/security evidence remain pending. No provider dispatch, database migration, credential, deployment, or production state changed.


## 2026-11-28 — Comms PA receipt event replay identity

- Reused the immutable CommsDeliveryReceipt UUID as the PA event ID instead of generating a fresh UUID for every Twilio webhook delivery.
- Authenticated provider retries can still re-emit evidence if a prior callback was persisted before a process interruption, but every replay now carries the same event identity so downstream consumers can deduplicate it.
- Added regression coverage for stable PA event identity across a repeated callback. Test execution and exact-head CI/security evidence remain pending; no provider dispatch, AgentRun state, database migration, credential, deployment, or production state changed.

## 2026-11-28 — Comms approval/receipt race reconciliation

- Closed a callback-ordering gap between the provider dispatch record and the separate owner approval record. A fast Twilio callback could be persisted before the approval row received its provider message ID; the callback would then update delivery evidence but miss the approval row, after which the delayed send response could leave the approval with stale provider status.
- Send finalization now reconciles the latest immutable receipt for the provider message before finalizing the approval. The callback path likewise derives approval status and provider status from the latest receipt, allowing later delivered evidence to supersede an earlier failed callback without letting an older callback downgrade the current state.
- Approval status remains a coarse authorization/dispatch lifecycle; detailed provider delivery events remain append-only in `CommsDeliveryReceipt`. AgentRun state is not modified.
- Added regression assertions for receipt-based reconciliation. Test execution and exact-head CI/security evidence remain pending. No provider dispatch, migration, credential, deployment, or production state changed.

## 2026-11-28 — Comms idempotency provider binding

- Tightened outbound dispatch replay validation so an idempotency key cannot be replayed against a different provider, even when message, recipient, channel, and AgentRun attribution match.
- The existing reservation lookup now retrieves and compares the provider as part of the immutable dispatch identity.
- Added a regression case for cross-provider idempotency-key reuse.
- Validation status: regression test authored; execution remains pending.

## 2026-11-28 — Comms approval expiry projection

- Corrected the owner approval-status read path so a pending approval whose expiry timestamp has passed is presented as `expired`, rather than remaining visually pending until another write happens.
- This is a read-time projection only: it does not mutate approval rows, and it does not expire or interrupt an already-claimed `dispatching` action.
- Added pure-function regression coverage for pending, unexpired, dispatching, and accepted states.
- Validation status: regression test authored; execution remains pending.

## 2026-11-28 — Comms conversation delivery projection

- Extended the owner-scoped conversation-history read to include the outbound dispatch's monotonic state and the latest append-only provider receipt details.
- The API exposes additive `deliveryStatus`, `deliveryProviderStatus`, and `deliveryOccurredAt` fields. Dispatch state remains the authoritative lifecycle projection; receipt details are evidence, not a mutable replacement for the receipt log.
- Updated the Comms timeline and latest-status panel to show the dispatch projection and provider-reported status while preserving the original communication-message `status`.
- Added a route regression test confirming that delivered evidence is visible even when the legacy message status remains `accepted`, and that the read path does not mutate communication messages or AgentRun state.
- Validation status: regression test authored; execution and exact-head CI/security verification remain pending. No provider dispatch, AgentRun mutation, migration, credential, deployment, or production state changed.

## 2026-11-28 — Comms dispatch-state UI contract alignment

- Aligned the Comms status-label map with the actual outbound dispatch lifecycle values: `reserved`, `dispatching`, and `reconciled`, in addition to existing provider and delivery states.
- The message timeline now shows the provider receipt occurrence time separately from the original communication-message creation time.
- Added a component regression test for the three dispatch-only states and provider receipt timestamp visibility.
- Validation status: test authored but not executed; exact-head CI/security checks remain subject to verification. No dispatch, provider, AgentRun, migration, credential, or production state changed.

## 2026-11-28 — Comms provider callback lifecycle semantics

- Prevented `queued` and `unknown` provider callbacks from promoting an outbound dispatch to `accepted`; these callbacks remain append-only evidence without claiming provider acceptance.
- Kept voice `completed` mapped to `accepted_by_provider`, not `delivered`. A completed call is not proof that a recipient heard or read the message.
- Added regression tests for queued/unknown no-op transitions and voice completion advancing only to accepted dispatch state.
- Added explicit UI labels for queued, unknown, and accepted-by-provider states.
- Validation status: tests authored but not executed; exact-head CI/security verification pending. No provider dispatch, AgentRun mutation, migration, credential, deployment, or production state changed.
## 2026-11-28 — UI and integration regression repair

- Updated mobile Command Center drawer tests to wait for Framer Motion exit completion before asserting the dialog has left the DOM; focus restoration assertions remain in place.
- Aligned the Operator Console account-switch loading assertion with the rendered loading label while retaining the check that account A task history is removed immediately.
- Tightened the database inspection read-only assertion to match standalone DDL keywords, avoiding false positives on identifiers such as `created_at`.
- Made the plugin registry refresh test deterministic by keeping the initial registry snapshot successful until the explicit refresh action, then simulating a transient failure.
- Preserved the last known GitHub identity during a failed status refresh and surfaced the backend error as an accessible alert instead of silently discarding the failure detail.
- No provider configuration, credentials, production data, database migrations, deployments, or release settings were changed. Exact-SHA CI and security checks must pass before any merge or deployment.


## 2026-11-28 — Integration initial-load race and deterministic drawer tests

- Removed the zero-delay timer around initial plugin registry, provider-connection, and GitHub status reads. The deferred initial read could race a user-triggered refresh and overwrite a newer verified snapshot or error state.
- Initial status requests now start immediately on mount; request-generation guards still prevent stale responses from updating state after newer requests or unmount.
- Mocked Framer Motion's presence/transition layer in Command Center component tests so drawer open/close, Escape handling, and focus restoration are tested deterministically without depending on browser animation-frame completion. Production animation behavior is unchanged.
- Exact-SHA CI must verify these corrections; no production/provider configuration, credentials, database migrations, deployment, or release settings were changed.


- Follow-up test correction: the GitHub identity-refresh regression now clicks the GitHub card's own Refresh control, not the separate registry/connection refresh control. The latter does not invoke /api/github/status.
- The Framer Motion test double strips animation-only props from the rendered DOM while preserving ordinary dialog props and refs.

## 2026-11-28 — Comms out-of-order callback protection

- Kept the monotonic outbound dispatch state authoritative when reconciling send approvals: a late `failed` receipt cannot reverse a dispatch already confirmed as `delivered`.
- Retained append-only receipt history and latest-received callback details for operator inspection; receipt ordering remains based on provider event time when explicitly supplied, otherwise database receipt time.
- Added callback SQL regression assertions for the delivered-dispatch guard.
- Validation status: tests authored but not executed; exact-head CI/security verification pending. No provider dispatch, AgentRun mutation, migration, credential, deployment, or production state changed.

## 2026-11-28 — Inbound Comms owner and provider-event isolation

- Removed implicit owner reassignment from the channel/address conversation upsert.
- Added a conditional ownership claim: an unowned legacy conversation can be claimed once, while a conversation already assigned to another owner cannot be transferred by an inbound webhook.
- A globally duplicated provider event ID is accepted as a replay only when the existing message has the same owner, channel, and body. Reuse across owners, channels, or changed content is rejected.
- Added regression coverage for owner-transfer prevention, cross-owner provider-ID collision, and changed-content collision.
- Validation status: tests authored but not executed; exact-head CI/security verification pending. No inbound provider request, outbound reply, AgentRun mutation, migration, credential, deployment, or production state changed.

## 2026-11-28 — Inbound SMS and WhatsApp reply idempotency

- Bound generated WhatsApp and SMS reply-history rows to deterministic synthetic provider IDs derived from the inbound provider event ID. A webhook retry that resumes an already-completed AgentRun now upserts the same outbound history record instead of creating a second logical reply row.
- Kept provider delivery separate: these identifiers are internal history idempotency keys and do not trigger a second provider send or claim provider acceptance.
- Added route regression assertions for stable WhatsApp and SMS reply IDs on the completed/replay paths.
- Validation status: tests authored but not executed. Exact-head CI/security checks remain unpassed; no provider dispatch, merge, deployment, migration, credential, or production changes were made.

## 2026-11-28 — Inbound recovery avoids reclaiming linked AgentRuns

- Stale inbound-message recovery now refuses to reclaim a message once its durable `agentRunId` is linked. The conditional update also requires `agentRunId: null`, so a concurrent link wins over a stale webhook retry.
- This keeps an active or completed durable run as the recovery authority and prevents a provider replay from re-entering attachment/claim processing for a message already assigned to that run.
- Added regression coverage for an old `processing` message with a linked run; the retry is returned as an existing event and does not attempt a lease reclaim.
- Remaining limitation: unlinked messages still use immutable `createdAt` as their five-minute fallback lease because the current `CommunicationMessage` schema has no renewable lease field. A renewable lease needs a schema-level field and a reviewed migration; none was created or applied in this repair.
- Validation status: tests authored but not executed; exact-head CI/security checks remain unpassed. No migration, provider dispatch, merge, deployment, credential, or production change was made.


## 2026-11-29 — Inbound conversation ownership claim fence

- Corrected the inbound conversation lookup so its upsert no longer writes the requested owner into an already-existing conversation.
- Ownership is now changed only by the conditional claim that permits an unowned conversation or the same owner; an inbound webhook therefore cannot silently transfer a conversation from one owner to another before the ownership check runs.
- This closes the remaining source-level gap behind the owner-transfer regression contract already covered by history.test.ts.
- Validation status: regression test is present but has not been executed in this environment. Exact-head CI/security verification remains required. No migration, credential, provider dispatch, deployment, merge, or production change was made.


## 2026-11-29 — Attachment recovery run-link fence

- Tightened inbound `attachment_failed` recovery so it can reclaim only an unlinked `CommunicationMessage`.
- The atomic recovery predicate now requires `agentRunId: null` for both stale-processing and attachment-retry paths, preventing a later webhook retry from re-entering attachment ingestion after a durable AgentRun has become the execution authority.
- Added regression coverage for an `attachment_failed` email message that already has a linked AgentRun.
- Validation status: regression test authored but not executed in this environment. Exact-head CI/security verification remains required. No migration, provider dispatch, deployment, credential, merge, or production change was made.
## 2026-11-28 — Preserve verified plugin adapter status during transient registry failures

- Kept the last verified adapter registration visible when a subsequent plugin-registry refresh fails; the separate registry error still communicates that the latest refresh is unavailable.
- This prevents a transient transport/API failure from masking a previously verified adapter state as if it had disappeared.
- Regression coverage: `PluginIntegrationsSettings.test.tsx` asserts the registered adapter remains visible after a failed refresh.
- No production/provider configuration, deployment, database write or migration, credential change, or provider relinking was performed.

### 2026-11-28 — Bind outbound Comms idempotency to provider identity
- When an outbound dispatch idempotency key collides, the replay lookup now includes the original provider and rejects a replay that attempts to switch providers.
- Added a focused regression case for a Twilio reservation replayed with a different provider.
- This change is isolated to outbound dispatch reservation identity; it does not send communications or alter provider configuration, credentials, database schema, or AgentRun state.
## 2026-11-28 — Comms receipt state transitions are concurrency-safe

- Replaced the read-then-unconditional-write delivery-state update with a conditional database update keyed by the dispatch's permitted prior states.
- Late accepted/failed callbacks can no longer overwrite a delivered or reconciled dispatch; an authoritative delivered receipt may still supersede a prior failed receipt.
- Added regression coverage for late accepted receipts and delivered-after-failed ordering.
- Append-only receipt records remain unchanged; this updates only the dispatch summary state. No provider calls, AgentRun state changes, database schema changes, migrations, credentials, production configuration, or deployments.
- Exact-SHA CI and security verification are required; this change is not merged.


## 2026-11-28 — Repair merged CI regressions: schema query, Comms transitions, plugin snapshot

- Corrected the read-only agent_runs schema inspection query: removed a duplicated SELECT and stale 18-column list, restoring one valid COUNT(*) = 32 contract check.
- Rebuilt the Comms dispatch receipt transition as one conditional update, eliminating a malformed duplicate update block and retaining monotonic callback handling.
- Repaired the corresponding regression test block after duplicate/malformed test content was present on main.
- Keep a previously verified plugin adapter label visible while a refresh is loading or fails; only show checking/unavailable when no verified snapshot exists.
- No database migration or write, provider call, outbound message, credentials, production configuration, or deployment. Exact-head CI/security validation remains required.
## 2026-11-28 — AgentRun approval default and bootstrap migration parity

- Corrected the structural audit's current AgentRun approval default to `pending`, matching Prisma, `database.yml`, and the later fail-closed migration. The historical `approved` default remains migration chronology only.
- Expanded migration-source checks for AgentRun/AgentHandoff and CodingTask foreign-key actions, lifecycle timestamp precision, and the fail-closed approval migration.
- Added exact single-copy parity checks for five embedded Prisma migration blocks in the Supabase bootstrap snapshot and explicitly verified that the snapshot predates the fail-closed migration.
- Updated the runtime schema review to distinguish the initial migration's temporary `approved` default from the current `pending` default.
- Regression tests are authored but have not yet been executed; no live database state is asserted. No migration, deployment, credential, or production change was performed.


## 2026-11-28 — Repair GitHub integration status loader syntax

- Removed a malformed duplicated response-parsing fragment from `PluginIntegrationsSettings` that caused TypeScript parser errors and prevented the API/UI regression workflow from reaching its tests.
- The loader now parses the response once, validates HTTP status and payload shape, clears the status error on success, and retains the last known connection identity while marking the status unverified on failure.
- Exact-SHA build and regression verification are pending; no provider configuration, credentials, production data, deployment, or PR readiness state was changed.


## 2026-11-29 — In-app Comms completed-run replay regression

- Added route-level regression coverage for a duplicate in-app chat request whose inbound message is already linked to a completed AgentRun.
- The replay must reuse the linked run, avoid creating/enqueueing another AgentRun, and upsert the deterministic `inapp-reply:<messageId>` history identity rather than creating a second logical reply.
- The test also verifies that the original conversation and reply are returned with `replayed: true`.
- Validation status: regression authored but not executed in this environment. Exact-head CI/security verification remains required. No production data, provider dispatch, migration, credential, merge, or deployment changed.


## 2026-11-29 — In-app finalization metadata race

- In-app reply finalization previously read the inbound message's JSON metadata and later wrote the entire stale snapshot back while changing status.
- Concurrent finalizers or another metadata writer could therefore have newer metadata overwritten.
- Finalization now updates only the inbound status. The AgentRun link is already persisted in the dedicated `agentRunId` column, the source marker remains untouched, and the reply remains discoverable through its deterministic `inapp-reply:<messageId>` provider identity.
- Added a route-level assertion that finalization performs a status-only update.
- Validation status: regression authored but not executed here. Exact-head CI/security checks remain authoritative. No migrations, production data, provider dispatch, credentials, merge, or deployment changed.


## 2026-11-29 — Deterministic in-app reply first-write consistency

- Audited concurrent in-app finalizers sharing `inapp-reply:<messageId>`.
- `recordCommunication` already uses a unique provider identity and its upsert update deliberately omits `body`; the first persisted reply body therefore remains authoritative while retries can refresh status/metadata.
- Added a focused history-layer regression that simulates two finalizers proposing different answer bodies and asserts the second upsert cannot replace the first.
- No production source change was needed; this was a test-coverage gap. Regression authored but not executed here.


## 2026-11-29 — In-app Comms polling endpoint coverage

- Audited the authenticated GET /api/comms/chat/:messageId polling route used by the Communications Center.
- Added route-level regression coverage for the completed AgentRun path: owner-scoped lookup, bounded one-second wait, deterministic persisted reply retrieval, and inbound status finalization.
- Added a pending-run regression asserting the endpoint returns HTTP 202 with the linked run and does not fabricate or persist a reply before completion.
- The UI's background poll and the send flow can overlap briefly, but backend finalization is protected by the deterministic reply identity and first-write body behavior; no production code change was justified by this audit.
- Regression tests are authored but not executed in this environment. No database migration, provider dispatch, credentials, production data, merge, or deployment changed.


## 2026-11-29 — Deterministic Comms history ordering

- The conversation history endpoint previously ordered conversations only by updatedAt and messages only by createdAt. Equal timestamps therefore left row order dependent on database query plans, which could make the UI timeline appear to reorder between refreshes.
- Added stable ID tie-breakers to both orderings: conversations by updatedAt descending then ID descending; messages by createdAt descending then ID descending before the API reverses the selected message window into chronological display order.
- Added a route regression asserting both ordering clauses.
- The client refresh already invalidates older overlapping responses by request ID and invalidates prior-account requests on cleanup; no additional client state change was justified by this inspection.
- Regression authored but not executed in this environment. No provider dispatch, database migration, credentials, production data, merge, or deployment changed.


## 2026-11-29 — Comms partial-upload retry and missing scan-row recovery

- Attachment status previously mapped every absent scanner row to `missing`. If Storage had accepted an object but the scan row was not yet visible, the UI treated that object as not uploaded and retried its one-use signed upload URL with `upsert: false`, which could fail on the already-existing object.
- Status resolution now checks the exact owner-bound object path in the private Comms bucket when a scan row is absent. Existing objects report `uploaded_pending_scan`, so the client skips re-upload and continues to fail closed until a scanner row reaches `clean`; genuinely absent objects remain `missing` and retryable.
- Existing scanner states, including `failed` and `infected`, are preserved and never promoted to clean. Storage-list errors fail closed instead of guessing.
- Added regression coverage for uploaded-without-scan-row, missing-object retry, preserved failed status, and storage lookup failure.
- Validation status: tests authored but not executed in this environment. No storage objects, database rows, migrations, provider dispatch, credentials, production configuration, merge, or deployment were changed.


## 2026-11-29 — Terminal recovery for exhausted attachment scans

- The durable scan claim RPC stops claiming jobs after five attempts. An object whose fifth worker lease expired could therefore remain in `scanning` indefinitely, without an actionable retry and without an explicit terminal state.
- Added a service-role-only migration RPC that marks exhausted pending rows and expired final scanning leases as `failed`, clears stale lease credentials, records a bounded explanatory error, and returns the number of rows finalized. It never marks an object clean.
- The scanner invokes this recovery before claiming the next job. If recovery fails, the polling cycle stops before claiming work rather than proceeding with an uncertain queue state.
- Added worker-helper regression coverage for successful recovery, empty results, and fail-closed RPC errors.
- Migration authored but not applied. Tests authored but not executed in this environment. Existing Storage objects, scan rows, production database, credentials, provider dispatch, merge, and deployments were not changed.


## 2026-11-29 — Coordinated attachment scanner and orphan-cleanup leases

- Closed the race where orphan cleanup could delete an object while a malware scan was actively processing it. A forward-only migration adds a token-fenced, 15-minute cleanup lease and makes scanner claims exclude active cleanup leases; cleanup claims exclude active scanner leases.
- Replaced the cleanup claim RPC with a bounded, owner/path/message-validated claim across both private attachment buckets. It preserves the seven-day default grace period, six-hour retry spacing, five-attempt ceiling, and 100-row batch cap.
- Cleanup completion and failure now finalize through a service-role RPC requiring the exact claim token. Failed Storage removal releases the lease while retaining an error and attempt record; worker crashes leave an expiring lease for safe retry. Storage deletion continues through the Storage API and scan rows remain as audit records.
- Added regression assertions for both bucket scopes, active-lease exclusion, token fencing, function privileges, and migration return-type compatibility. Updated the orphan-cleanup operational guide.
- Validation status: regression tests authored but not executed; migration authored but not applied. No Storage objects, scan rows, production database, credentials, provider dispatch, merge, or deployment were changed. Exact-SHA CI/security checks remain unconfirmed.


## 2026-11-29 — Leased per-object quarantine retention purge

- Replaced the unleased read-then-delete query with a service-role claim RPC that uses row locks and SKIP LOCKED, a 25-object batch cap, per-object 15-minute lease tokens, six-hour retry spacing, and a five-attempt ceiling across both private attachment buckets.
- The worker now deletes each eligible infected object separately through the Storage API and finalizes that exact scan row with its claim token. A failed Storage deletion records a bounded error and releases the lease; a failed audit finalization leaves the lease to expire so the operation can be retried idempotently. The infected scan record is retained as audit evidence.
- Added regression coverage for migration scope/privileges/lease fencing, one-object-at-a-time deletion, partial failures, finalization failures, claim RPC failure, and invalid retention configuration. Updated the malware-scanning operations guide and migration order.
- Validation status: tests authored but not executed; migration authored but not applied. No Storage objects, scan rows, production database, credentials, provider dispatch, merge, or deployment were changed. Exact-SHA CI/security checks remain unconfirmed.


## 2026-11-29 — CI audit: UI, Comms, and build blockers

- Repaired the GitHub integration status loader in `PluginIntegrationsSettings.tsx`: the duplicated nested catch/response fragment caused a parser failure that blocked frontend tests, typechecking, and every API Docker build that compiles the application.
- Removed a duplicated receipt-transition update in `outboundDispatch.ts`. The transition now performs one conditional update, reads the current dispatch once when no row changed, and preserves the existing terminal-state protection.
- Corrected malformed/duplicated test fragments in the integration settings and outbound dispatch regression suites; preserved the original Prisma collision error as the cause of the domain-level Comms conflict.
- Added failure detail to the structural migration-contract assertion so the next exact-SHA run identifies the specific mismatched migration invariant instead of reporting only a count.
- Validation status: these changes are committed to the audit branch; no local test runner was available in this session. The previously completed workflow batch is for the pre-repair SHA and is diagnostic only. Fresh exact-SHA CI/security evidence is still required. No migration was applied, no production database or Storage data was changed, and no merge or deployment was performed.


## 2026-11-29 — Exact-head CI verification kickoff

- Opened follow-up PR #1128 against main after the earlier audit PR had already merged at its older SHA. The new PR is ready for review and remains unmerged.
- The initial PR-created event produced only the pull-request-target triage run; the normal pull-request CI matrix had not appeared at the first two checks. A follow-up branch synchronization is being used to request fresh workflow execution against the current exact head.
- Vercel's GitHub integration explicitly reported `api-deployments-free-per-day` (more than 100 deployments; retry window 24 hours). Vercel is therefore blocked independently of code correctness; no deployment retries or provider deployments were initiated.
- Render and Railway have not been triggered. The exact-SHA Push Deploy workflow remains gated on all required CI/security checks and an explicit Push Deploy choice. No merge, production migration, credential change, or provider dispatch occurred.
## 2026-11-29 — Repair CI syntax blockers and align migration parity regression

- Repaired malformed conditional-write syntax in `src/server/comms/outboundDispatch.ts` so receipt transitions compile and retain the intended atomic state guard.
- Removed the duplicate `refresh` binding in the GitHub integration regression test.
- Changed the migration parity regression fixture to read the canonical five Prisma migration sources and the canonical bootstrap snapshot directly, eliminating drift between hand-copied test fixtures and the sources the audit is intended to compare.
- These are source/test repairs only; no provider calls, production database writes, migrations, credentials, deployment or governance settings were changed.
## 2026-11-29 — MCPJungle 0.4.7 and delegated-auth preflight

- Updated the optional Compose gateway image default and isolated CI fixture from MCPJungle 0.4.6 to 0.4.7, the upstream latest release, which includes Go module security updates.
- Added a direct Streamable HTTP initialize preflight through the Caddy proxy before Enterprise registration. It asserts HTTP 200 and emits proxy/MCP server diagnostics on failure, separating delegated-token/host routing faults from MCPJungle's registration/OAuth fallback behavior.
- The preflight does not bypass delegated authentication or expose a credential. It uses the short-lived CI-only delegated token already injected by the proxy.
- MCPJungle registration and ACL checks remain mandatory; this is diagnostic hardening, not a claim that upstream issue #289 is fixed. Exact-SHA CI must prove the behavior.
## 2026-11-29 — Re-repair GitHub integration status loader

- The exact-SHA API regression and AI Inspector workflows exposed a recurrence of the malformed duplicated GitHub response-parsing fragment in `PluginIntegrationsSettings`; TypeScript parsing stopped before service readiness and regression tests.
- Replaced the loader with one response parse/validation path, retained the last known account and repository identity as unverified on failure, and clear the status error after a successful refresh.
- Added a component regression case for a failed status refresh that checks the visible error and retained identity.
- Verification is pending on the repair PR's exact head SHA. No provider configuration, credentials, production data, database migration, deployment, or release setting changed.
## 2026-11-29 — Repair regressions reintroduced after PR #1117

- Repaired the malformed GitHub status refresh callback reintroduced on main by a subsequent UI integration merge; response parsing now occurs once and transient failures retain the last verified identity as unverified.
- Removed the duplicate GitHub refresh-test binding, the duplicate Comms receipt conditional-write block, and the stray malformed idempotency-test fixture fragment.
- Exact-SHA CI remains required. This repair does not merge the PR, deploy services, run production migrations, change credentials, or alter governance settings.

## 2026-11-29 — Restore Comms conversation upsert update clause

- Exact-head Docker logs exposed a TypeScript error in
  `src/server/comms/history.ts`: literal escaped newlines kept the
  `update` property inside a line comment, leaving an incomplete Prisma
  `upsert` argument.
- Replaced the escaped sequence with real source line breaks, restoring the
  `updatedAt` clause without changing conversation ownership semantics.
- Exact-head CI must verify the repair. No database migration, production
  write, provider call, deployment, or credential change was performed.


## 2026-11-29 — Align Twilio callback SQL with the Prisma dispatch table

- PostgreSQL integration exposed a `42P01` error: the callback's approval projection queried `public.outbound_comms_dispatch`, while Prisma and the migration create `public.outbound_comms_dispatches`.
- Updated the callback projection to use the canonical plural table name and changed the callback unit regression assertion to require that exact relation and reject the singular typo.
- The immutable `comms_delivery_receipts` ledger, monotonic dispatch transition, and AgentRun execution state boundaries are unchanged.
- Exact-head PostgreSQL integration and full CI/security reruns remain required; no production migration, data write, provider configuration, merge, or deployment was performed.


## 2026-11-29 — Post-merge CI follow-up for PR #1119

- GitHub merged PR #1119 while its exact-head frontend verification and database structural-contract checks were still failing; the merge was not initiated in this continuation and no deployment was triggered.
- Frontend failure is a stale assertion: the Operator Console renders the existing loading copy `Loading tasks…`, while the account-switch regression expected the nonexistent text `Loading task history`. Updated the assertion to match the rendered UI while retaining the privacy assertion that account A's task is removed immediately.
- The structural migration-contract test still reports one missing finding. Improved the assertion to print the exact missing contract; the underlying migration-source mismatch remains to be identified and fixed from the diagnostic.
- No production database, provider configuration, credentials, deployment, or governance settings were changed. All CI/security checks on the resulting exact head remain mandatory.


## 2026-11-29 — Correct MCPJungle delegated-auth preflight target

- The Docker runtime-auth job's preflight sent its request to host port 8080. Compose publishes that port for MCPJungle, while the Caddy mcp-proxy intentionally has no host port; the test therefore received MCPJungle's pre-initialization 403 instead of testing delegated authentication through Caddy.
- Changed the preflight to execute Node inside the API container and call http://mcp-proxy:8080/mcp over the private Compose network, explicitly passing only the short-lived CI delegated token to that one process.
- This keeps the proxy unexposed on the host and tests the intended Caddy-to-MCP route with the existing delegated JWT and Host rewrite. Enterprise registration and ACL smoke tests remain required.
- Fix is committed to a fresh repair branch for exact-SHA CI verification. No production deployment, database migration/write, provider configuration, production credential, or governance setting was changed.
## 2026-11-29 — Three-database and provider infrastructure audit

- Extended the canonical `database.yml` contract to declare the Neon audiobook pooled/direct URL pair and the optional MongoDB Atlas document-store URI. The TypeScript manifest loader now recognizes the MongoDB adapter and validates the Supabase/PostgreSQL, Redis cache, Neon PostgreSQL, and optional Atlas declarations in staging and production. Added manifest regression assertions.
- Aligned the duplicate Kubernetes database manifests to the Redis 7 image already used by Compose, the database CI service, and the canonical local topology. Neon and MongoDB Atlas remain managed external services; they are not to be represented as local Docker containers. The Atlas manifest is now declared, but an application-level MongoDB client lifecycle and health integration are still missing.
- Read-only Railway inventory found Production and Staging both mount the same PostgreSQL volume ID on the same `ryanai-api` service. The service source points to `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat`, not the canonical `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`. This is a release-blocking data-isolation and source-of-truth mismatch. No volume, service source, or provider setting was changed.
- Read-only Render inventory found the U2EB API, web, and canonical MCP service's latest builds failed. API/web/MCP U2EB services currently use checks-pass auto-deploy, which is not the required explicit Push Deploy-only release behavior. The inventory also contains duplicate MCP and legacy API/web services, and no `ryanai-redis-u2eb` service was returned. No Render service settings or deploys were changed.
- Vercel's PR integration reported the workspace daily deployment API limit (>100 deployments) and a 24-hour retry window. Vercel remains minimum priority and opt-in; no retry was initiated.
- Verification status: database manifest and Redis alignment changes are committed, but no exact-head CI run is visible yet for PR #1128; only the triage workflow was returned. The older completed workflow batch predates these repairs. MongoDB runtime integration, the Railway source/volume isolation repair, Render auto-deploy/service inventory cleanup, and fresh CI/security results remain open. No migration, deployment, merge, provider setting change, credential change, or production data mutation was performed.


## 2026-11-29 — Post-merge database and release-documentation follow-up

- Extended `getDatabaseUrl` to resolve the optional MongoDB Atlas store through the same manifest API; added fake-URI tests for Neon direct migration URL resolution and Atlas URI resolution. This is configuration support only, not a live MongoDB connection.
- Aligned the duplicate Kubernetes database manifests to Redis 7, matching local Compose and database CI. Updated `README.md` and `architecture.md` to state the Render → Railway → Vercel priority order, Vercel opt-in minimum priority, and the current three-database/Docker boundaries.
- Exact main merge SHA `ce7e06b422a791518a404e5104a01bc4ec1b5d2d` has 16 workflow runs, but the required application, database, Docker, MCP, and security jobs remain pending/queued and no job logs are available yet. No pass is claimed.
- Additional CI/CD audit found a legacy manual `production-release.yml` path that couples database migrations with a generic rollout command, plus optional AWS/Azure staging workflows. These do not belong in the exact three-provider release path and need a controlled deprecation review; no workflow was deleted or disabled in this change.
- Follow-up branch changes after PR #1128 are not yet merged to main. No deployment, production migration, provider mutation, or credentials change was performed.


## 2026-11-29 — Render U2EB MCP hostname reconciliation

- The live Render inventory contains an existing MCP service at `ryanai-mcp-u2eb-u2eb`, while both checked-in U2EB Blueprints and the deployment-contract validator expected the extra-suffixed `ryanai-mcp-u2eb-u2eb-u2eb` hostname. Updated `render.yaml`, `render.u2eb.yaml`, and the validator to use the canonical two-suffix service name and hostname consistently.
- Removed stale `ryanai-web-authfix` and `ryanai-web` origins from the primary Render Blueprint allowlists; only the U2EB web origin remains.
- This is source-control alignment only. No Render Blueprint was applied and no live service, environment variable, or deployment was changed. The existing live duplicate MCP services still require a separately approved cleanup/reconciliation.


## 2026-11-29 — Audit evidence correction and verification limitation

- Correction to the earlier Render inventory note: `render.yaml` and `render.u2eb.yaml` both declare `ryanai-redis-u2eb` as a Key Value resource. The Render service-list action returned web/static services only, so its omission of the Redis resource is not proof that the live Key Value resource is missing. Its live state still needs a resource-specific read.
- Reconciled the U2EB MCP hostname to the existing canonical two-suffix name in both Blueprints and the deployment-contract validator. Removed stale web origins from the primary Blueprint.
- PR #1128 was merged by the repository owner at merge SHA `ce7e06b422a791518a404e5104a01bc4ec1b5d2d`. The follow-up Redis/README/architecture/Render hostname changes on this branch are later than that merge and are not yet in main.
- No local test execution was possible: the isolated container could not resolve github.com for a secret-excluding sparse checkout. GitHub's exact-main workflow batch remains queued/pending and has not produced job logs. Tests are authored, not reported as passing.


## 2026-11-29 — Production database manifest contract correction

- Follow-up audit found the staging `documents` store was declared as optional MongoDB Atlas, but the production environment block omitted it. Because `assertDatabaseManifestContract('production')` requires the store, the manifest test would fail before runtime integration could be assessed.
- Added the same optional `MONGODB_URI` document-store declaration to production. This restores staging/production manifest symmetry; it does not create an Atlas connection or imply the service is live.
- Regression assertions already check both environments' document-store optionality. Test execution remains pending.


## 2026-11-29 — Repair exact-main CI failures from completed workflow logs

- Retrieved completed GitHub Actions job logs for main SHA `ce7e06b422a791518a404e5104a01bc4ec1b5d2d`. CI and frontend lint both failed on a duplicated malformed JavaScript assertion in `scripts/audit-prisma-structural-contract.mjs`, a migration contract test using `await` in a non-async callback, and a no-useless-assignment in attachment quarantine purge handling.
- Removed the duplicated malformed assertion, made the migration-source test callback async, and refactored purge error capture to a single immutable result while preserving the Storage retry/finalization behavior.
- The focused attachment-security job also showed its lease-token count assertion was stale after quarantine purge began passing a third per-claim token. Updated the expected call count from two to three.
- API regression logs showed the production `documents` store was missing in the manifest, causing database contract failures and cascading 503 responses. Added the production Atlas declaration in the prior commit. The same API run exposed a stale Operator Console loading-copy assertion; updated it to match the current `Loading tasks…` UI.
- Added `npm run test:database-config` to the full `validate` script and a dedicated staging/production manifest-contract step to the database workflow, so this manifest contract is exercised in CI rather than remaining a dormant test.
- These changes are on the follow-up branch after PR #1128's merge; no fresh workflow batch has yet validated them. Tests are not claimed as passed. No production migration, provider change, merge, or deployment occurred.


## 2026-11-29 — Follow-up PR verification kickoff

- Opened PR #1130 against main for the exact-main lint, attachment, Operator Console, and database manifest fixes. The PR is ready for review and remains unmerged.
- Immediately after the ready-for-review event, GitHub exposed only the triage workflow for the new head; the normal CI/database/Docker/security matrix had not yet been scheduled. A follow-up branch synchronization will be used to request the standard pull-request workflow batch.
- The prior main run's CI and API failures remain historical diagnostics; they do not validate or invalidate the updated PR head. No merge or deployment is performed here.
## 2026-11-29 — PA owner-scope authorization and shared delegation UI

- Corrected PA capability evaluation so `ownerAuthorized` is derived from the authenticated server-side owner identity rather than being hard-coded true.
- Internal Comms task creation and Push Deploy delegation/approval now fail closed for authenticated non-owners; Push Deploy confirmation is passed to Gen-X only for a verified owner who supplied the explicit phrase.
- Added route regression coverage for non-owner denial and verified-owner policy context. Removed duplicate internal-Comms helper copy from the shared PA/Darkside Copilot delegation panel.
- Validation status: source changes committed to the review branch; exact-head CI, security, typecheck, and frontend tests are pending. No provider dispatch, outbound message, merge, deployment, production mutation, credential change, or governance change occurred.


## 2026-11-29 — Disqualify suspended Railway source repository

- Corrected the deployment runbook's official source to `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main` and explicitly disqualified the suspended `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat` account/repository.
- Corrected provider policy: Render, Railway and Vercel are all required targets, prioritized Render, Railway, then Vercel. Production release remains blocked until every required CI/security check passes on the exact current-main SHA and the user explicitly authorizes `PUSH DEPLOY`.
- Recorded the observed Railway production source mismatch and the access limitation preventing a live relink. No Railway settings, provider credentials, production data, deployments or domains were changed.
- This is a documentation-only correction; it does not claim the live Railway source has been repaired. A live source relink and exact-commit verification remain outstanding.


## 2026-11-29 — Align U2EB Render auto-deploy with CI-gated live configuration

- Corrected the read-only Render API audit: the live canonical U2EB API reports `autoDeployTrigger: checksPass`, not `off`. The audit now requires the CI-gated value while continuing to verify the exact repository, `main` branch, repository root, Docker context, Dockerfile, Docker command, and `/health` path.
- Aligned both U2EB Render Blueprints, the deployment-contract validator, and readiness regression test so API, Web, and canonical MCP deploy only after CI checks pass. Production remains manual (`off`) and continues to require the explicit exact-SHA `PUSH DEPLOY` workflow.
- No secrets, database mappings, production settings, provider service settings, or deployments were changed by this source-only repair.


## 2026-11-29 — Neon audiobook production migration and MongoDB runtime integration PR

- Applied the sole committed audiobook migration `20261105093000_initial_audiobook_store` to approved Neon project `ancient-frost-85604914`, production `main`, after successful validation on a temporary child branch.
- Verified all four expected public tables and 35 model columns. Created the Prisma `_prisma_migrations` table and matching migration row with the exact source migration checksum; verified the finished timestamp, checksum and applied step count. Deleted the temporary branch after apply. No existing audiobook rows were changed.
- Opened PR #1152 for optional MongoDB Node driver integration: URI resolution through `database.yml`, connection lifecycle, bounded ping-only health/readiness, graceful shutdown and URI contract tests. MongoDB remains optional; no CRUD, collection/document writes, migration or dual writes are included.
- The lockfile was generated successfully on a GitHub-hosted runner using npm 11 / Node 24 and committed to the PR branch. Resolved driver version is 6.22.0 under the declared `^6.20.0` range. The temporary CI lockfile helper is being removed; normal exact-head validation must now confirm the lockfile and implementation.
- The MongoDB API integration is not yet merged or deployed. Atlas production/staging cluster access was verified through read-only connector inventory only. No credentials were printed or changed.
- The audit checkpoint main SHA remains `92d4eec4564bcb950f6679e48b281f638db11ed2`: 40 successful Actions check-runs and 4 skipped; four Vercel commit-status contexts separately failed due to a deployment rate limit. No release is authorized or claimed.


## 2026-11-29 — PR #1152 merged; deployment and exact-SHA validation remain pending

- PR #1152, `Add optional MongoDB Atlas runtime connectivity`, is recorded as merged to canonical `main` at `cd4701904b7bf1f0e26faa6b6f22ace0a4efa2c5`.
- The merged code adds the official MongoDB Node driver (lockfile resolved to 6.22.0), resolves the optional URI through `database.yml`, initializes the client without making MongoDB a required startup dependency, performs bounded ping-only health/readiness checks, and closes the client on graceful shutdown.
- The integration does not implement collection CRUD, document writes, migrations, dual writes, or data movement. Administrative connector inventory of production/staging Atlas is not proof that the RyanAI API runtime can authenticate/connect.
- TruffleHog completed successfully on the merged SHA after the earlier branch scan found two unverified pattern matches. No scanner suppression or bypass was added.
- At the observation checkpoint, the merged SHA had 35 Actions check-runs: 7 successful, 3 skipped, 16 queued, and 4 in progress. Four separate Vercel commit-status contexts reported deployment-rate-limit failures. This is not a passed release gate.
- No Render, Railway, or Vercel deployment was triggered; no Atlas collection/document was modified; no credential or provider setting was changed. Runtime Mongo connectivity remains unverified pending a separately authorized deployment and health check.


## 2026-11-29 — Repair stale MCP readiness regression reference

- Updated `src/uiReadinessClaims.test.ts` after the retired, unregistered `src/api/mcpRoute.ts` was removed. The test now asserts that the API launcher explicitly marks the legacy MCP route unavailable and directs callers to the dedicated Streamable HTTP MCP service at `/mcp`.
- This preserves the intended fail-closed/readiness contract without restoring dead code or implying a live MCP connection from static configuration.
- Validation is pending on the repair branch; no merge, deployment, production change, database operation, or credential change was performed.


## 2026-11-29 — Keep the base environment example names-only

- The exact-main CI deployment-contract validator reported 90/91 checks: the base `.env.example` contained two non-secret local MCP defaults (`MCP_ALLOWED_HOSTS` and `RYANAI_MCP_ENABLED_TOOLS`) despite its explicit names-only contract.
- Cleared those two sample values while retaining the variable names and explanatory comments. Runtime Compose defaults and the dedicated `.env.u2eb.example` overlay remain unchanged; no credentials, provider settings, or live environment values were modified.
- This repair is isolated on `fix/ci-env-example-names-only`. The focused contract test and full CI/security checks must pass on the exact PR head before merge. No deployment or production change was performed.

## 2026-11-30 — Approval-bound goal integrity

- Added SHA-256 objective integrity validation against the approval-time AgentRun `plan_hash`.
- Enforced the check at the worker boundary before execution evidence, delegation processing, or reasoning begins; missing/malformed hashes and objective drift fail closed.
- Added regression tests for exact-match acceptance, post-approval objective drift, and missing/malformed approval hashes.
- No schema migration, deployment, production mutation, or governance change.

## 2026-11-30 — Gen-X gate for agent Memory Vault mutations

- Added a dedicated Gen-X rule for owner-scoped agent memory create/update actions. Both a separately confirmed owner request and approved AgentRun context are required; agent deletion remains denied/approval-gated.
- The API now revalidates the AgentRun against the same user, approved/running status, assigned worker, and live lease before an agent memory upsert reaches persistence.
- Added policy and tool regression cases for missing owner confirmation, missing live approval, and denied deletion. Scheduled agents receive no memory-write approval context and therefore fail closed.
- This is a security gate, not a complete provenance ledger: durable memory source attribution and hash-chained memory-write evidence remain a follow-on. No schema migration, deployment, production mutation, or governance change.
- Merged to canonical `main` in PR #1162 as `057cdab348dcbbd2ab7b5a1559e6e80e91153f58`. The focused names-only validation passed on the PR head.
- At the latest exact-main observation, 6 of 26 Actions check-runs had succeeded, 8 were in progress, 9 queued, and 3 skipped; no completed Actions check-run failure was present. Four Vercel commit statuses separately failed due to the provider deployment rate limit. The complete release gate therefore remains blocked.
- No Render, Railway, or Vercel deployment was triggered; no production change, database operation, credential change, provider setting change, or governance change was performed.


## 2026-11-29 — Reconcile provider release contract with Push Deploy workflow

- Audited `.github/workflows/deploy-platforms.yml` on canonical main. After the exact-SHA CI/security gate succeeds and the explicit `PUSH DEPLOY` dispatch is authorized, it defines three independent mandatory jobs: Render (priority 1), Railway (priority 2), and Vercel (priority 3/minimum).
- The legacy `deploy_vercel` dispatch input is explicitly deprecated and ignored; Vercel is never skipped. Updated README and architecture summaries that incorrectly described Vercel as opt-in so documentation now matches executable workflow behavior.
- Provider jobs depend only on the shared gate, not on each other; a provider failure therefore does not block attempts to the other two. No dispatch, deployment, provider setting, credential, production, database, or governance change was made.


## 2026-11-29 — Read-only provider runtime audit and blockers

- Render U2EB API, web, and MCP services are connected to the canonical GitHub repository on `main`, use `autoDeployTrigger: checksPass`, and are not suspended. Their latest attempted deployments on commit `4b96c25820f27fe8a5881cb42e2d6b45f54e07fb` all ended `build_failed`; Render event history identifies `pipeline_minutes_exhausted` for all three. The current free-plan build-minute exhaustion prevents a code-side repair or new image build. No paid upgrade or deploy retry was attempted.
- Railway project `RyanAI` exposes one service, `ryanai-api`. Its staging source is the obsolete `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat`, not canonical `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`. Its production and staging environments both mount the same `postgres-volume`; other PostgreSQL/Redis volumes are unattached. Both latest environment deployments are failed. Staging logs report PA API=true while database=false, Redis=false, checkpointer=false, and agentWorker=false; MCP and Neon audiobook DB are not configured.
- A staging-only, staged (not live) source correction to canonical `main` was attempted under the previously authorized staging-only scope. Railway rejected the request with `account suspended`; no source change was staged or applied. No volume, environment, production source, credential, or deployment was changed. The shared PostgreSQL volume is a data-isolation risk and must not be detached, remounted, or altered without a separately reviewed migration/backup plan.
- Vercel's runtime diagnostics could not be queried because the connected-account operation rejected the team link; four GitHub commit-status contexts continue to report deployment rate limiting. No Vercel deployment was attempted.
- This audit is diagnostic evidence only. It does not establish a live healthy runtime. Required next gates are: resolve Render free-plan build-minute exhaustion without a paid upgrade, restore Railway account access and review database-volume isolation before any staging source apply, restore authorized Vercel team diagnostics/access, then complete exact-SHA CI/security and explicit Push Deploy authorization before deployment.


## 2026-11-29 — PA delegation UI refresh lifecycle safety

- Made PA Agent handoff history refreshes abortable and sequence-guarded. Unmount cancels the active request; a late response from an older refresh cannot overwrite newer confirmed delegation state.
- Added component regression coverage for unmount cancellation and out-of-order refresh responses.
- This is a frontend request-lifecycle repair only. Server-side owner scope, Gen-X approval policy, deployment gates, outbound Comms, and provider behavior are unchanged. Exact-head CI and security verification remain pending.


## httpSMS gateway heartbeat evidence

- The httpSMS adapter now accepts authenticated `phone.heartbeat.online` and `phone.heartbeat.offline` CloudEvents in addition to SMS events.
- Heartbeat evidence remains separate from SMS delivery receipts and never marks a message failed.
- The Comms health endpoint reports gateway state as `online`, `offline`, `stale`, or `unknown`; an online heartbeat older than one hour is treated as stale.
- Heartbeat evidence is currently process-local; no database migration was introduced for this provider adapter.


## Provider-neutral SMS contract

Added a shared SMS provider contract and made the httpSMS adapter conform to it. The contract normalizes send results, webhook events, delivery states, provider status, and health evidence while preserving provider-specific authentication and gateway semantics inside the adapter.


## SMS provider-neutralization

Added the Twilio SMS adapter and routed outbound SMS through the shared `SmsProvider` contract. Added `/api/comms/sms/health` for owner-only normalized provider health. Twilio remains the default provider; httpSMS remains explicit opt-in via `RYANAI_SMS_PROVIDER=httpsms`.


## Twilio SMS adapter completion

Routed signed inbound Twilio SMS parsing through `TwilioSmsProvider` and delegated Twilio SMS delivery-status normalization to the same provider adapter. WhatsApp/voice status handling remains on the existing channel-aware callback path because those channels are still Twilio-specific.


## SMS webhook boundary consolidation

Centralized SMS webhook verification/parsing orchestration for Twilio and httpSMS. Removed the separate Twilio SMS route pre-handler in favor of the adapter contract, moved Twilio Account SID binding into the adapter, and retained the exact configured public callback URL for signature validation. WhatsApp and voice paths were not changed.


Extracted SMS webhook verification/parsing into `smsWebhookBoundary.ts`, corrected stale httpSMS tests that referenced a nonexistent authorization method, and added shared-boundary tests for signed httpSMS CloudEvents, signed Twilio form callbacks, and cross-provider credential rejection. Existing dispatch tests exercise duplicate receipt replay and monotonic delivery transitions.


## Inbound SMS reply single-winner finalization

Added `claimInboundCommunicationReply` and wired Twilio inbound SMS through the conditional `processing` → `replying` transition. Cached replies now replay as empty TwiML rather than another `<Message>`. Added tests for reply-claim contention and interrupted finalization, preserving the no-blind-resend rule. A `replying` message after an interrupted write requires reconciliation; it is not automatically retried.


## Durable Twilio inbound SMS reply dispatch

Replaced the TwiML `<Message>` auto-reply with a durable outbound dispatch flow: reserve communication, reserve and claim dispatch, submit via `TwilioSmsProvider`, persist provider message SID, and rely on signed status callbacks for receipts. Ambiguous sends are marked uncertain and not retried automatically. Added a guard to preserve provider-accepted dispatch state if subsequent history persistence fails. Twilio outbound sends now use `TWILIO_STATUS_WEBHOOK_URL`, separate from the inbound SMS webhook URL.


## Twilio callback and inbound reply recovery

Added signed `/api/webhooks/twilio/status` callback handling using the dedicated callback URL and Account SID validation. Delivery events append idempotent receipts and advance dispatch state; callbacks arriving before SID persistence receive a retryable response. Inbound SMS replay now repairs interrupted `replying` records from confirmed dispatch evidence, marks uncertain/failed dispatches for reconciliation, and leaves other ambiguous states fenced without resending.


## Inbound SMS `replying` receipt-driven recovery

- A retried Twilio inbound event in `replying` now resolves the existing dispatch by `twilio-inbound-reply:{MessageSid}` and reads its append-only `CommsDeliveryReceipt` rows.
- Recovery reconciles the existing dispatch from provider evidence, prioritizing delivered evidence over out-of-order failure callbacks, then updates the inbound message status and structured recovery metadata.
- Every recovery outcome returns empty TwiML. Missing, uncertain, or failed evidence remains explicitly flagged for reconciliation; no second outbound communication or dispatch is created, no Twilio send is invoked, and the linked AgentRun is not rerun or mutated.
- Added regression coverage for delivered-receipt recovery and missing-dispatch recovery, including explicit no-send/no-new-dispatch/no-AgentRun assertions. CI execution remains pending.

- Extended receipt-driven inbound SMS recovery so Twilio `undelivered` receipts reconcile the existing dispatch to `failed` (not `accepted`), with a focused regression test. This remains read-only with respect to provider sends and AgentRun execution; CI verification is pending.
### Memory Vault provenance receipts
Agent-originated Memory Vault upserts now run in one database transaction with their `memory.write` hash-chain receipt in `AgentRunEvidence`. The transaction locks and revalidates the owner-bound, approved AgentRun and its live lease before writing. The receipt records the source run, worker identity, memory key/category, authorization classification, and SHA-256 of the value; it deliberately excludes the plaintext value. If the evidence append fails, the memory upsert rolls back. This is an atomic provenance receipt for agent upserts, not a complete provenance ledger for every human/API memory mutation.


### Follow-up CI syntax and lint repair

The remaining Comms parser failure was caused by a duplicated `/api/comms/httpsms/health` route opener that left the first handler unclosed. The handler now has one owner-authenticated route boundary and returns the existing gateway heartbeat snapshot. The security control-plane test also reuses its top-level `node:crypto` import instead of a lint-forbidden `require()` call. Exact-SHA CI must verify both repairs; no merge or deployment is authorized by this change.


## 2026-11-30 — CI TypeScript follow-up

- Corrected the reserved authority-marker regular expression character class in `src/agent/securityControlPlane.ts`.
- Changed the httpSMS heartbeat validator call to its static class method in `src/server/comms/httpSmsProvider.ts`.
- Added validation and extraction of the parsed CloudEvent `data` payload before the inbound/delivery handler reads it in `src/server/comms/index.ts`.
- These changes address TypeScript diagnostics observed on PR #1183 head `fef620fa92cf7fad27dceaae95ebb23cb2f5f5fa`. They are submitted for CI verification; no test pass is claimed here.
## 2026-11-30 — Follow-up exact-SHA TypeScript build repairs

- The ephemeral PostgreSQL migration dry-run successfully reset the disposable Supabase stack, applied the committed Prisma migration chain, confirmed no Prisma-owned public-schema drift, and verified rollback of the AgentRun lease inverse DDL. Its later server build exposed four TypeScript issues: an incorrectly escaped authority-marker regex, an instance call to a static httpSMS heartbeat guard, and missing local binding of parsed CloudEvent data in the httpSMS route (reported at multiple use sites).
- Corrected the authority-marker regex to use escaped literal square brackets, called `HttpSmsProvider.isHeartbeatEvent` as a static method, and bound the validated `event.data` payload once before processing delivery and inbound message events.
- These are source corrections only. The failed exact-SHA job is historical evidence for the prior head; new CI/security checks must validate the updated head. No live database, provider, credential, deployment, merge, or governance action occurred.


### CI execution follow-up — 2026-11-30

The draft follow-up PR did not produce GitHub Actions workflow runs for its head SHA. A repair-branch push is being used to invoke the repository's configured `repair/**` push workflow, so the TypeScript corrections receive a fresh exact-SHA CI run. Results remain unverified until the workflow completes.

### httpSMS heartbeat payload ordering follow-up (2026-11-30)
- Process provider heartbeat events before validating message-event data. Heartbeats do not require a message payload; non-heartbeat events still require a non-array object payload.
- This follow-up is isolated in a draft PR because the earlier PR merge did not contain this ordering correction. Exact-SHA CI/security verification remains pending.
- No deployment or production operation is authorized.


### httpSMS heartbeat CloudEvent compatibility and route regression (2026-11-30)
- Accept authenticated `phone.heartbeat.online` and `phone.heartbeat.offline` CloudEvents even when the provider omits the optional `data` object; normalize missing heartbeat data to an empty object.
- Continue requiring a non-array object `data` payload for all message events.
- Add a route-level regression test proving an authenticated heartbeat without `data` is acknowledged and does not enqueue an inbound message or touch message persistence.
- CI/security verification is pending for this branch. No merge, deployment, production operation, or provider credential change is included.
## 2026-11-30 — CI regression fixture corrections

- Removed a duplicate Vitest import that prevented `src/server/comms/httpSmsProvider.test.ts` from compiling.
- Updated the shared-reasoning objective assertion to preserve the required human-objective trust-boundary wrapper rather than expecting raw ungoverned text.
- Corrected the memory-tool test to stub the transactional AgentRun lease lookup actually used by the memory service.
- Updated the Twilio inbound webhook fixture to include the configured `AccountSid`, which is part of the signed provider payload and account-binding check.
- Updated the voice Comms test to assert the explicit 2.5-second bounded AgentRun wait.
- Made manual API-spec validation a successful no-op when no OpenAPI/Swagger spec exists; push and PR path filters still restrict automatic runs to specification changes.
- All changes are test/CI contract corrections; no provider credentials, database migrations, deployments, or production runtime behavior were changed.

## Twilio inbound SMS reply recovery

- Replaying an inbound webhook for a message already in `replying` now prioritizes recovery from its existing `twilio-inbound-reply:{MessageSid}` dispatch, even if stale reply text is present in metadata.
- Recovery reconciles the append-only `CommsDeliveryReceipt` evidence into the existing dispatch lifecycle and projects the result onto the inbound `CommunicationMessage`.
- An accepted dispatch with no provider receipt remains `reply_dispatch_awaiting_evidence`; failed and uncertain states remain explicit and are never resent.
- Added regression coverage for accepted, failed, delivered, uncertain, missing-dispatch, no-receipt, and concurrent webhook replay paths. Recovery returns empty TwiML and asserts zero additional sends and no AgentRun re-enqueue/wait.
- Recovery is read/reconcile-only: it does not create an outbound message or dispatch, call `TwilioSmsProvider.send()`, generate a new reply, or mutate AgentRun execution status.


## 2026-11-30 — OrcaCyber Zero 1.5 security candidate governance proposal

- Added `specialist.orcacyber_zero_1_5` to the RIIP model registry as an evaluation-only defensive security analysis candidate, scoped to code review, vulnerability triage, and secure-design review.
- Bound evaluation to offline sanitized public or synthetic fixtures. The candidate has no authority, network access, or tool execution; secrets, credentials, private customer data, and production source are excluded absent separate approval.
- Documented the required promotion evidence: exact model revision, provider identity/licence/privacy review, held-out security benchmark, false-positive and missed-finding analysis, latency/failure measurements, ZAR cost analysis, rollback evidence, and human approval.
- This is governance/documentation metadata only. No OrcaRouter adapter, endpoint, credential, environment variable, live provider call, runtime routing, security scan, exploitation, code remediation, merge, or deployment was added or performed.
- Validation status: not executed in this environment. Exact-head CI/security checks must be observed before any merge consideration; this proposal remains a draft review item.


## 2026-11-30 — Benchmark statistical inference utilities

- Extended the existing mock-only benchmark contract rather than creating a parallel evaluation subsystem.
- Added Wilson score confidence intervals for binomial success rates, Newcombe-Wilson intervals for independent proportion differences, a pooled two-proportion z-test that withholds p-values when any expected cell count is below five, and ordinary least-squares descriptive regression.
- Added synthetic unit tests for boundary proportions, known interval values, independent-sample comparisons, small-sample blocking, regression recovery, and invalid inputs.
- Documented the assumptions and limitations: independent samples only for the two-proportion test; no inference for paired/clustered designs; regression is association, not causation; p-values are not effect sizes or posterior probabilities.
- No model invocation, provider/network access, provider spend, production data, database writes, routing changes, model promotion, merge, or deployment.
- Local validation: 7/7 new Node tests passed in the isolated tool runtime. Full repository CI/security checks have not yet run for the branch.
## 2026-11-30 — RyanAI security control-plane source correction

- Removed a duplicate local declaration in `assertNoAuthorityMarker` that prevented the security control-plane module from compiling.
- Retained one explicit, RyanAI-owned reserved-marker pattern and added regression coverage for RyanAI approval/execution markers while allowing ordinary user text.
- Corrected governed-context serialization to join boundary, disclaimer, and content with actual newline characters.
- Removed the Gen-X-specific marker and policy-source wording from this module's local contract; no external authorization authority or parallel approval service was introduced.
- Added regression assertions for newline serialization and marker false positives.
- This is a narrow source/test correction only. It does not implement invocation authorization, persist approvals, grant capabilities, alter runtime routing, or authorize model/provider calls.
- Exact-head CI/security validation is pending. No merge, deployment, production operation, database migration, or credential change is included.


## 2026-11-30 — Comms AgentRun objective integrity

- Persist the SHA-256 objective integrity hash when creating inbound communication, owner-authenticated Comms-assist, and approved PA-to-Comms child AgentRuns, matching the worker's existing `assertObjectiveIntegrity` requirement.
- Normalize Comms task objective serialization to actual newline separators so persisted objectives and deterministic replay comparisons use the same representation.
- Record the verified owner and approval timestamp for owner-authenticated inbound reasoning runs; outbound communication remains separately gated and is not authorized by this reasoning approval.
- Add focused hash assertions to the Comms-assist and PA child-task tests. No schema migration, provider invocation, outbound dispatch, production operation, merge, or deployment.
- Exact-SHA CI/security verification is required; no test pass is claimed until the workflows complete.


## 2026-11-30 — Isolated RyanAI evaluation approval boundary (PR #1208)

- Added an administrator-only `POST /api/agent/ops/evaluations/:id/approve` route for dedicated evaluation-queue AgentRuns.
- Added a transaction-scoped service that locks the AgentRun, validates the immutable offline evaluation manifest and its digest, verifies the complete existing AgentRunEvidence hash chain, and rejects owner self-review, cancellation, wrong queue/state, or digest drift.
- Approval state and the append-only `approval.approved` event are persisted in the same transaction. The event binds the exact manifest digest, `offline_benchmark` mode, and `model_evaluation` scope.
- Generic reasoning approval remains unable to approve non-reasoning AgentRuns. The evaluation route does not notify the reasoning worker or start inference.
- Added focused transaction tests for approval, self-review denial, queue/cancellation/hash drift, and corrupted evidence history.
- This is admission/approval only. No evaluation worker, provider adapter, model download, inference, schema migration, credential, infrastructure, or production activation.
- Validation status: tests have not been executed; the latest head has no reported GitHub Actions workflow runs and four Vercel build-rate-limit failures. PR #1208 remains draft and unmerged.


## 2026-12-01 — Evaluation pre-inference worker-lease fencing

- Strengthened the existing RyanAI pre-inference revalidation boundary so a future evaluator must present the current worker ID and attempt and the persisted AgentRun must still be running with a non-expired lease and no cancellation request.
- Revalidation continues to lock and reload the AgentRun and full evidence chain before checking the exact approved manifest digest and approval scope.
- Added focused tests for stale and wrong-worker lease rejection.
- No evaluation worker, provider adapter, model download, inference, schema migration, credential, infrastructure, merge, or deployment was added.
- Validation status: the new tests have not been executed; exact-SHA CI/security verification remains pending.
## 2026-11-30 — Worker approval-state fencing

- Extend the existing worker lease revalidation predicate to require the durable AgentRun approval state to remain `approved`, in addition to matching worker, attempt, live lease, and no cancellation.
- Stop lease heartbeats when approval is no longer active, and re-read the durable approval immediately before each provider/model invocation attempt so a claimed task cannot continue solely on stale claim-time approval.
- Add a regression test for approval loss at the execution boundary. This reuses AgentRun and AgentRunEvidence; no new authority registry, schema migration, provider call, production mutation, merge, or deployment.
- Exact-SHA CI/security verification is required; no test pass is claimed before workflow completion.
## 2026-11-30 — AgentRun approval revocation fencing

- Extend the existing AgentRun execution-boundary predicate and heartbeat update to require the durable `approvalStatus` to remain `approved`, while preserving the base worker/attempt/lease predicate for the cancellation finalizer to release revoked runs cleanly.
- Re-read the durable lease and approval state inside every model invocation retry attempt, including the default configured brain adapter path (not only the selected-model override path).
- Add regression coverage proving that the boundary predicate includes current approval and fails closed when it is no longer active.
- This is the worker-side fence only. An authenticated, atomic revocation endpoint and append-only revocation evidence are still to be added. No schema migration, external provider invocation, production mutation, merge, or deployment.


## 2026-11-30 — Revocation endpoint and regression coverage

- Add an authenticated owner/admin endpoint that atomically changes an approved queued or running AgentRun to revoked and records append-only `approval.revoked` evidence.
- Queued runs become cancelled immediately; running runs retain their worker lease with a durable cancellation request so the owning worker can finalize safely.
- Add coverage for administrator authorization, idempotent repeat requests, and a lost compare-and-set race; correct the duplicate lease-test declaration present in the current main test file.
- Preserve the existing approval/lease fence and cancellation-finalizer behavior. No schema migration, provider invocation, production mutation, merge, or deployment.
- CI/security and test execution remain unverified until exact-SHA workflows complete.

## 2026-12-01 — Verification CI baseline syntax repair

- Exact-SHA CI for the isolated AgentRun revocation verification branch exposed pre-existing TypeScript syntax corruption in the Comms/httpSMS files that was unrelated to the revocation changes: duplicated declarations, an unterminated conditional, and a duplicated webhook/provider call.
- Repair only restores the existing intended control flow; no new authorization path, provider behavior, database migration, credential change, deployment, or production operation was introduced.
- The repair is required for the branch's CI build/test jobs to reach the AgentRun verification coverage.
- Exact-SHA CI remains the source of truth; no pass is claimed until the new workflow completes.


## 2026-12-02 — Unified release control plane (proposed implementation; not yet applied)

**Objective:** establish one fail-closed release authority across CI, artifact production, security, Gen-X authorization, Render, Railway, Vercel, and append-only evidence. This section is a remediation contract, not a claim that the implementation or deployment has completed.

### Confirmed design requirements

- Bind every candidate to one full 40-character source SHA, repository, branch, environment, release ID, and explicit human/Gen-X approval reference.
- Generate an immutable manifest only after every required exact-SHA check passes. Missing, stale, queued, skipped, neutral, cancelled, or failed required checks block manifest creation and every provider job.
- Add all release-produced container scan targets (API, web OCI image if used, MCP, studio-worker, migrate) to the canonical required-check producer inventory. A scan workflow that is not required by the release gate is not a gate.
- Remove or hard-gate alternate publishing paths in `docker.yml`, `ci-cd.yml`, and any production release/migration workflow. No workflow-dispatch path may publish or deploy artifacts outside the canonical authorization and provenance contract.
- Pin OCI artifacts by registry digest and bind them to the candidate SHA, SBOM, vulnerability report/SARIF, build provenance, and scan verdict. Vercel is not an OCI image deployment: record its immutable deployment identity and source SHA as a separate artifact kind.
- After the shared gate, run Render, Railway, and Vercel as independent jobs. Attempt all three even when one fails; capture deployment ID, exact artifact/source identity, health result, and error separately. Overall success is derived only after all provider results are known.
- Require explicit environment/project identity validation for database migrations. Reconcile the production Supabase project reference with the approved environment map; do not treat a generic Supabase pooler hostname as proof of target identity. Keep production migrations held until this is verified.
- Keep Railway staging blocked until it has isolated project/service/database-volume resources from production.
- Use immutable action commit references where supported, and pin reusable workflow references. Do not mass-rewrite action versions without checking compatibility and maintenance policy.

### Minimal data contracts

**Release manifest (immutable, versioned):** schema version; release ID; created-at UTC; source repository/SHA/branch; target environment; approval actor/reference; provider order; gate verdict and exact required-check run IDs/conclusions; migration verification; artifact inventory; per-artifact immutable identity; SBOM and scan report digests; provenance/attestation references; canonical manifest SHA-256.

For OCI artifacts, require `registry/repository@sha256:<64 lowercase hex>`. A mutable tag may be recorded for readability but is never the deployment selector. For Vercel, record immutable deployment ID/URL, project/team identity, source SHA, and build metadata rather than inventing an OCI digest.

**Append-only release evidence:** evidence ID; release ID; manifest hash; source SHA; provider/control-plane; event type; actor; recorded-at UTC; details; previous evidence hash; record hash. The event vocabulary includes gate evaluation, provider deploy start, health verification, deploy failure, rollback trigger, and Comms receipt. Provider events include deployment ID and deployed artifact identity. Health evidence includes endpoint, HTTP status, observation time, and latency where measured.

Canonical JSON must be specified once and shared by writer and verifier. Normalize timestamps to UTC once, sort object keys recursively, preserve array order, reject unsupported JSON values, and hash the exact canonical envelope. Serialize append operations per release in a database transaction (advisory transaction lock or equivalent), read the latest predecessor, compute the next hash, insert, and commit. The database must reject UPDATE/DELETE on evidence rows. The manifest is immutable after insertion as well. Hash chaining detects modification only when the chain head is anchored or independently retained; it does not by itself prevent a privileged database owner from rewriting the entire chain.

### Important correction to rollout semantics

Do **not** stop Railway and Vercel merely because Render health verification fails. That would violate the established independent-provider requirement. The three provider jobs must all be attempted after the shared gate; each provider records its own result. A later promotion/overall-release decision can remain failed until every required provider is healthy. Rollback is provider-specific and must target a previously recorded known-good release; do not infer rollback targets.

### Implementation sequence and acceptance tests

1. **Contract/schema:** add versioned JSON Schema or TypeScript/Zod types for manifest and evidence; deterministic canonical JSON and hash helpers; reject malformed SHA, unpinned OCI refs, invalid provider order, missing approval, or incomplete required-check evidence.
2. **Gate inventory:** make every release artifact build and security scan an exact-SHA required producer. Validate that every producer name exists exactly once and is actually emitted by the owning workflow. Test that a missing or failing MCP/migrate scan prevents manifest generation.
3. **Artifact build/provenance:** build once, publish immutable artifacts, capture digests, SBOMs, scan reports and provenance. Test that provider deployment consumes the manifest's exact artifact identity and does not rebuild source independently.
4. **Manifest generation:** create only after all checks pass; upload as immutable workflow artifact and persist its digest. Test failed, missing, stale, skipped, neutral, or mismatched-SHA checks block it.
5. **Evidence persistence:** add migration-backed manifest/evidence tables, immutable triggers/permissions, transactional per-release append, and chain verifier. Test concurrent appends serialize, predecessor linkage is continuous, and UPDATE/DELETE fail.
6. **Provider fan-out:** require manifest hash and approval reference; independent Render/Railway/Vercel jobs; record deploy-started and health-verified/deploy-failed events. Test one provider failure does not prevent attempts to the other two.
7. **Target safety:** test Supabase project-ref/pooler identity and Railway staging isolation; production migration remains disabled until exact target proof and separate authorization.
8. **Alternate path closure:** contract-test every workflow_dispatch/publish/release path; attempts to publish or deploy without a valid manifest and gate verdict must fail before credentials or provider APIs are used.
9. **Documentation and operations:** update README, patches, architecture, and runbooks with actual implemented schema, workflow names, required check contexts, recovery behavior, and evidence queries. Keep planned work explicitly labeled until verified.

### Verification checklist

- [ ] One full exact source SHA is used throughout gate, manifest, image provenance, provider deployments, and evidence.
- [ ] Every required check is present, unique, completed, successful, and attached to that SHA.
- [ ] API, web OCI (when applicable), MCP, studio-worker, and migrate images have immutable digests and passing scans.
- [ ] SBOM, scan report, provenance, and migration verification are bound to the manifest.
- [ ] Gen-X/human approval is explicit, unexpired, scoped to this SHA/environment/provider set, and consumed according to policy.
- [ ] No alternate publish/deploy workflow bypasses the canonical manifest gate.
- [ ] Evidence chain verifies end-to-end; UPDATE/DELETE are rejected.
- [ ] Render, Railway, and Vercel are each attempted independently and report their own health evidence.
- [ ] Production project identity and Railway staging isolation are proven before those lanes are enabled.
- [ ] README and patches reflect only what is implemented and verified; no deployment is claimed from CI success alone.

**Safety status:** no production migration, secret change, provider mutation, deployment, auto-merge, or release authorization is implied by this plan. Keep the release gate RED until all acceptance tests pass on one exact candidate SHA.


### Gen-X release approval API increment

- [x] Add a separate `ReleaseApproval` record; do not repurpose phase-1 `SecurityApproval`.
- [x] Require a verified human owner for request and decision routes; requester and decider must differ.
- [x] Bind the request to the exact SHA, main branch, target environment, canonical Render/Railway/Vercel order, request hash, and expiry.
- [x] Require a request-specific typed approval/rejection phrase and Gen-X decision rule.
- [x] Commit approval state and append-only audit-chain event in one transaction; use conditional update to reject replay/concurrent decisions.
- [ ] Add disposable-PostgreSQL route and concurrency integration tests; validate schema generation/typecheck.
- [ ] Wire manifest issuance and exact-main dispatch to the approved record; provider workflow/evidence integration remains outstanding.

The API is deliberately non-dispatching. Approval does not bypass exact-SHA CI/security gates or the separate `PUSH DEPLOY` request. No migration has been applied and no deployment has been triggered.


### Release workflow approval preflight

- [x] Require a Gen-X approval UUID as a Push Deploy workflow input.
- [x] Verify approval status, expiry, unused state, exact SHA, production environment, main branch, provider order, request hash, and independent approver before CI/security release gate.
- [x] Add offline contract tests for fail-closed verifier behavior.
- [ ] Atomically claim/consume the approval through immutable manifest insertion before any provider deployment.
- [ ] Build and record digest-pinned artifacts, then bind Render/Railway/Vercel jobs and evidence to the manifest.
- [ ] Run disposable PostgreSQL replay/concurrency tests and exact-SHA workflow validation.

The new preflight is read-only and does not close the single-use/replay gap. No hosted migration or deployment has been run.


### Workflow dispatch input correction

- [x] Allow `approval_id` to be omitted for a `NO` / non-deploy workflow run.
- [x] Keep approval UUID validation fail-closed whenever `PUSH DEPLOY` is selected.
- [x] Add a workflow contract test proving CI + approval gate precede all three independent provider jobs.
- [ ] Complete manifest creation/atomic consumption and digest-pinned provider artifact binding before release activation.


### Attachment worker lease-fencing follow-up — 2 December 2026

- [x] Reconcile live Supabase catalog against the current attachment scanner contract: lease columns, v2 scan RPCs, cleanup lease RPCs, quarantine purge RPCs, and immutable Storage object-generation trigger are absent from the hosted schema.
- [x] Confirm the three legacy scan/cleanup RPCs remain executable by `anon` and `authenticated`; trigger functions are not treated as direct client RPCs.
- [x] Identify that PR #1271 grants `service_role` to legacy scan claim/finish functions despite the v2 scanner using lease-token RPCs.
- [x] Identify that orphan-cleanup and quarantine-purge finalizers accept an unexpired token after its lease deadline if no replacement claim has yet rotated the token.
- [ ] Apply the proposed follow-up migration only after exact-SHA CI and migration dependency review; it revokes service-role access to the legacy scan claim/finish RPCs and rejects expired cleanup/purge leases.
- [ ] Validate the follow-up SQL and focused security-schema contract test on the exact PR head SHA.
- [ ] Reconcile all pending attachment migrations against the live ledger and schema before any hosted migration.
- [ ] Verify the post-migration function signatures, lease columns, Storage trigger, and role privileges using read-only catalog queries.
- [ ] Do not enable or describe the scanner as operational until the hosted schema and worker deployment are verified together.

**Safety boundary:** this follow-up branch changes repository files only. No hosted SQL was executed, no migration was applied, and no deployment or credential change was made. Exact-SHA CI evidence is still required.


### Attachment worker lease-fencing correction — 2 December 2026

- [x] Keep legacy scan claim/finish RPCs revoked from `service_role`; the current worker uses the v2 lease-token claim/finalize contract.
- [x] Keep the legacy orphan-cleanup claim service-role-only where the deployed cleanup contract still uses it.
- [x] Require matching token **and** unexpired deadline in orphan-cleanup and quarantine-purge finalizers.
- [x] Add regression assertions for final RPC privileges and both expiry predicates.
- [ ] Run the focused Node contract test and the complete required CI/security producer set on the exact PR head SHA.
- [ ] Reconcile hosted migration ledger versions and schema before considering any Supabase migration; no hosted migration or deployment is authorized by this patch.

The SQL change is a forward-only candidate. Do not infer hosted application from repository presence or PR merge status.


### Live Supabase migration ledger reconciliation — 2 December 2026

Read-only comparison against project `omqavyppdoniehseokvx` found 24 live ledger entries and 34 repository migration files (excluding `seed.sql`). Ten repository migrations are absent by exact migration name:

- `20261119000100_profile_backfill_and_jarvis_search_path`
- `20261119150000_shared_rooms_rls_and_creator_membership`
- `20261119160000_memory_entries_user_key_unique`
- `20261119170000_langgraph_checkpoint_writes_six_column_pk`
- `20261126100000_secure_attachment_worker_leases`
- `20261129120000_finalize_exhausted_attachment_scans`
- `20261129130000_coordinate_attachment_cleanup_leases`
- `20261129140000_quarantine_purge_leases`
- `20261129150000_immutable_attachment_object_generations`
- `20261202193000_restrict_attachment_scan_worker_rpcs`

The repository bootstrap file `20261122000000_prisma_runtime_schema_bootstrap.sql` does not match a live ledger name; the ledger instead contains `prisma_runtime_schema_bootstrap_20261122` at version `20261122212158`. Treat this as a possible historical alias, not as proven content equivalence, until its effects are verified.

The live schema independently confirms the attachment lease columns/RPCs and immutable Storage trigger are absent. This is a read-only finding. Do not use `db push`, `migration repair`, `migration up --include-all`, or any other hosted write to paper over the mismatch. First establish file-to-ledger equivalence, migration dependencies, and a safe ordered reconciliation plan.


## 2026-12-02 — Attachment lease wall-clock expiry fencing

- Added a forward-only migration that replaces the orphan-cleanup and quarantine-purge completion RPCs with atomic UPDATE predicates using `clock_timestamp()`.
- This closes a subtle PostgreSQL timing gap: `now()` is fixed at transaction start, so a transaction that starts before lease expiry but waits on a row lock could otherwise pass an expiry check after the lease deadline.
- Completion now requires the matching token and a lease deadline later than wall-clock time evaluated by the database write; completion timestamps also use wall-clock time.
- Added a security-schema contract assertion that both predicates use `clock_timestamp()` and neither expiry predicate falls back to `now()`.
- Forward-only follow-up merged in PR #1273; prior migrations were not rewritten. The merge-SHA Actions snapshot contained three skipped provider workflows and one cancelled Shared Rooms replay, with no successful required CI/security evidence. A follow-up corrects over-escaped regex assertions in the new contract test. No hosted SQL, migration, credential, provider, or deployment operation was performed. Isolated PostgreSQL concurrency tests remain required.
- Forward-only follow-up; prior migrations are not rewritten. No hosted SQL, migration, credential, provider, or deployment operation was performed. Exact-SHA CI and isolated PostgreSQL concurrency tests remain required.


## 2026-12-02 — Trigger-function search-path hardening

- Added a forward-only Supabase migration to pin seven trigger-only functions to `search_path = pg_catalog`.
- Revoked direct `EXECUTE` privileges from `PUBLIC`, `anon`, and `authenticated` while preserving the existing `service_role` grants and all trigger definitions.
- Kept every function `SECURITY INVOKER`; no function body, trigger attachment, trigger timing, or cascade behavior is changed by the migration.
- Added a static security-schema contract test for all seven functions.
- Status: committed to a draft PR for exact-SHA CI. Disposable PostgreSQL trigger/cascade regression tests remain outstanding. No hosted SQL or migration was executed.


## 2026-12-05 governance credential boundary correction

- The routine `ryanai-self-patch-audit` no longer receives `GH_ADMIN_TOKEN`; its governance field explicitly reports `not_inspected` rather than attempting privileged API reads.
- The manual ruleset updater is scoped to the `main-governance` GitHub Environment and sets the required approving-review count to zero. The `Single-owner release gate` remains the automated owner-controlled release gate.
- Before the updater is used, configure the `main-governance` environment to allow deployments from `main` only, move `GH_ADMIN_TOKEN` into that environment, and remove the repository-level copy. No environment settings or live ruleset were changed by this code patch.
