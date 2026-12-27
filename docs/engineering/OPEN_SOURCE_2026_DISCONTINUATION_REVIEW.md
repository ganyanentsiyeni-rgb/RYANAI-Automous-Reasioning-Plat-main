# 2026 Discontinued Open-Source Project Review

**Repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Reviewed source SHA:** `1171c760b001ab53c25f89eff36a4d2efd1df727`  
**Review date:** 2026-12-27  
**Scope:** Dependency and architecture relevance. No replacement services or deployment changes are authorized by this review.

## Decision summary

The eight projects in the supplied 2026 discontinuation article are not eight RyanAI dependencies to replace. The repository review found no direct integration requirement for most of them. Adding all eight or their suggested forks would introduce unrelated software and operational risk.

| Project | RyanAI evidence at reviewed SHA | Decision |
|---|---|---|
| Siemens OpenRadioss | No direct package, source import, container, or workflow reference found in targeted searches. RyanAI is not currently an engineering simulation product. | No integration or replacement. Revisit only if simulation becomes a defined product capability. |
| MinIO | No MinIO runtime/config reference found. `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` are declared in `package.json`, but targeted searches found no S3 client, presigner, endpoint, or object-operation implementation. | Do not deploy MinIO. Trace the two declared SDK packages before removing them. |
| Mbed OS | No Mbed OS dependency or firmware target found in targeted searches. | No integration or replacement. |
| LLM Guard | No `llm-guard` dependency found. RyanAI has its own `providerPayloadPrivacy.ts` and `brainPrivacyGuard.ts` boundary with tests. | Keep the native privacy guard; do not add Gorget without a measured gap and security review. |
| Apache Petri | No direct package or runtime integration found in targeted searches. | No integration or replacement. |
| Pattern Lab | No Pattern Lab dependency found. The app uses its existing React/Vite UI architecture. | Keep the current UI stack; no migration. |
| Orion browser | No Orion dependency or browser-runtime integration found. Puppeteer appears in the repository's tooling/dependency inventory, but it is not an Orion replacement. | Keep supported browser automation; no Orion migration. |
| GITenberg | No direct dependency or content pipeline integration found. | No integration or replacement. |

## Storage findings: Studio artifact storage already exists

An earlier draft of this report incorrectly described the Studio artifact-storage provider integration as future work. Repository source inspection shows that this is already implemented at the reviewed SHA. The report is corrected here.

### Implemented

- `src/server/engineering/studioArtifactStorage.ts` provides a Supabase Storage adapter for the private `ryanai-studio-artifacts` bucket.
- It enforces non-empty payloads up to 25 MiB and permits only JSON, plain text and Markdown MIME types.
- Object keys are scoped by owner, project, task, idempotency digest and content SHA-256.
- Uploads use the server-side Supabase admin credential; no storage credential is returned to clients.
- Download URLs are signed for a clamped 30–300 second lifetime.
- `src/server/engineering/studioWorker.ts` stores a coordination plan, then registers artifact metadata and provenance with `storageProvider: 'supabase-storage'`.
- `src/server/routes/engineeringEvidenceRoutes.ts` verifies artifact ID, project ID and authenticated owner in the database before issuing a signed download URL.
- `supabase/migrations/20261108020000_studio_artifact_storage.sql` creates a private bucket with a 25 MiB limit and owner-folder RLS policies for authenticated read, insert, update and delete.
- `scripts/test-studio-artifact-storage.integration.mjs` exercises service upload, signed URL creation, owner read/write, foreign-owner write denial, and cleanup against a disposable Supabase instance.

### Remaining verification and hardening

1. The CI workflow applies the complete Supabase migration chain to an isolated local Supabase stack, checks for migration version `20261108020000`, then runs the Studio artifact upload/signed-download/owner-isolation integration script. This is strong disposable-CI coverage, but the workflow result for the proposed PR SHA must be green before claiming it passed. It is not proof that the migration is applied to any deployed environment.
2. The storage helper's admin upload path bypasses user RLS by design. Continue to require the owner/project/task checks in the metadata registration path and owner-scoped metadata lookup before downloads.
3. Add/confirm a lifecycle policy for expiry, deletion, legal holds and orphan reconciliation for Studio artifacts. The helper exposes removal, but the inspected integration test does not establish a scheduled Studio-artifact retention workflow.
4. Test idempotent retry behavior for identical bytes and conflicting bytes under the same logical idempotency key, including cleanup if object upload succeeds but metadata registration fails.
5. Verify the checksum on download/read-back when evidence integrity is required; recording SHA-256 metadata alone does not prove the current stored object's bytes.
6. Confirm the bucket migration and RLS policies in disposable CI. Do not infer production schema state from the migration file.
7. Trace `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` usage across all package workspaces before removing them. Their declaration alone is not evidence that an S3 backend is active.

**Decision:** Keep Supabase Storage as the current Comms and Studio artifact backend. Do not introduce MinIO, SeaweedFS or Garage as a replacement without a separate architecture decision and migration/restore plan.

## Model privacy findings

The existing guard is not LLM Guard or a drop-in equivalent. It is RyanAI-owned, deterministic defense-in-depth:
- `sanitizeProviderPrompt` scrubs common credential formats, email addresses, phone numbers, South African ID-shaped numbers, IP addresses and selected identifiers.
- `guardBrainModel` wraps LangChain `invoke`, `stream`, `streamEvents`, `batch` and `bindTools` paths, rejecting unsupported or multimodal message inputs.
- Canonical brain constructors, the ReAct graph and WebSocket streaming use guarded model paths.
- Other governed inference paths use `src/agent/providerInvocation.ts`, which independently sanitizes provider-bound messages and tool arguments.

This is pattern-based redaction, not a general PII classifier. Do not claim full privacy coverage from wrapper presence alone. Continue testing every provider-bound entry point and new model adapter, including evaluation-only scripts.

## CI evidence at reviewed SHA

A push-event snapshot for `1171c760b001ab53c25f89eff36a4d2efd1df727` showed:
- 7 workflows completed successfully.
- Codacy Security Scan completed with failure.
- Container Security Scan and Agent API Regression Tests were in progress in the latest poll.
- Remaining listed workflows were pending or queued.

Codacy's job log reported analyzer findings and errors, including Trivy and partial-scan/analyzer execution errors. SARIF post-processing/upload steps ran, but this does not make the analyzer job green. Re-run the gate after fixing analyzer execution and reviewing findings. Pending workflows are not passing evidence.

The documentation-only PR created for this review has its own pull-request workflow set. Its initial snapshot showed all listed workflows queued; no pass is claimed.

## Safe follow-up sequence

1. Add deterministic unit tests for the Studio storage helper, including validation, size/MIME rejection, key safety, idempotency conflict and cleanup behavior.
2. Extend the disposable Supabase integration test to cover idempotent retries, conflicting payloads, read denial for another owner, signed URL expiry bounds, and orphan cleanup.
3. Verify the Studio artifact bucket migration/RLS contract in disposable CI and establish a retention/deletion workflow before claiming lifecycle completeness.
4. Trace all references and lockfile consumers of the declared AWS S3 SDK packages; remove them only if a complete repository inventory proves they are unused.
5. Re-poll every workflow against the exact proposed commit SHA after changes. Do not infer success from queued, pending, skipped, or partial SARIF results.

## Governance

This review is audit-only. It does not deploy, change secrets, modify repository settings, write to production databases, merge to `main`, or introduce Vercel/Render/Railway deployment targets. Any implementation work must use a separate branch and remain a draft PR for independent human review.
