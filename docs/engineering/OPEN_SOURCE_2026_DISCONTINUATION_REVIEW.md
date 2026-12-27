# 2026 Discontinued Open-Source Project Review

**Repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Reviewed base:** `1171c760b001ab53c25f89eff36a4d2efd1df727`  
**Review date:** 2026-12-27  
**Scope:** Dependency and architecture relevance only. This review does not add replacement services, alter runtime configuration, or authorize deployment.

## Decision summary

The eight projects in the supplied 2026 discontinuation article are not eight RyanAI dependencies to replace. The repository review found no direct integration requirement for most of them. Introducing all eight (or their suggested forks) would add unrelated software and operational risk.

| Project | RyanAI evidence at reviewed SHA | Decision |
|---|---|---|
| Siemens OpenRadioss | No direct package, source import, container, or workflow reference found in the targeted repository searches. RyanAI is not currently an engineering simulation product. | No integration or replacement. Revisit only if simulation becomes a defined product capability. |
| MinIO | No MinIO runtime/config reference found. `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` are declared in `package.json`, but targeted searches found no S3 client, presigner, endpoint, or object-operation implementation. | Do not deploy MinIO. Trace the two declared SDK packages before removing them. |
| Mbed OS | No Mbed OS dependency or firmware target found in targeted searches. | No integration or replacement. |
| LLM Guard | No `llm-guard` dependency found. RyanAI already has `src/agent/providerPayloadPrivacy.ts` and `src/agent/brainPrivacyGuard.ts`, with tests for PII/credential redaction, text-only input rejection, tool arguments/results, and tool-bound models. | Keep the native privacy boundary; do not add Gorget without a measured gap and security review. |
| Apache Petri | No direct package or runtime integration found in targeted searches. | No integration or replacement. |
| Pattern Lab | No Pattern Lab dependency found. The app uses its existing React/Vite UI architecture. | Keep the current UI stack; no migration. |
| Orion browser | No Orion dependency or browser-runtime integration found. Puppeteer appears in the repository's tooling/dependency inventory, but it is not an Orion replacement. | Keep supported browser automation; no Orion migration. |
| GITenberg | No direct dependency or content pipeline integration found. | No integration or replacement. |

## Storage findings: MinIO is not the current storage contract

At the reviewed SHA, RyanAI's Comms attachment flow uses Supabase Storage:
- Browser uploads use a short-lived signed upload intent and verify the current Supabase-authenticated user before uploading to the private `ryanai-comms-attachments` bucket (`src/lib/commsApi.ts`).
- Server-side attachment scanning downloads objects from Supabase Storage, validates file signatures, and records scan outcomes through database RPCs (`src/server/attachments/scanner.ts`).
- Orphan cleanup removes expired/unreferenced objects through Supabase Storage and finalizes a leased database cleanup record (`src/server/attachments/orphanCleanup.ts`).
- Database migrations establish private bucket ownership, signed-upload reservations, scan queues, quarantine and lease handling.

The architecture therefore has a real storage implementation for attachments, but the Studio artifact-storage adapter is still described as future work in `docs/studio/NATIVE_CORE.md`. Do not substitute MinIO or another service for the existing attachment store. If Studio artifacts need a provider-neutral storage abstraction, design it as a separate, explicitly approved increment with owner scoping, checksums, malware scanning, retention/deletion, and restore tests.

## Model privacy findings

The existing guard is not LLM Guard or a drop-in equivalent. It is RyanAI-owned, deterministic defense-in-depth:
- `sanitizeProviderPrompt` scrubs common credential formats, email addresses, phone numbers, South African ID-shaped numbers, IP addresses and selected identifiers.
- `guardBrainModel` wraps LangChain `invoke`, `stream`, `streamEvents`, `batch`, and `bindTools` paths, rejecting unsupported or multimodal message inputs.
- The canonical brain constructors in `src/config/brains.ts` and `src/config/llm.ts`, the ReAct graph, and the WebSocket streaming route use the guarded model.
- Other governed inference paths use `src/agent/providerInvocation.ts`, which independently sanitizes provider-bound messages and tool arguments.

This is pattern-based redaction, not a general PII classifier. Do not claim full privacy coverage from the presence of these wrappers alone. Continue testing every provider-bound entry point and new model adapter, including evaluation-only scripts.

## CI evidence at reviewed SHA

A fresh push-event snapshot for `1171c760b001ab53c25f89eff36a4d2efd1df727` showed:
- 7 workflows completed successfully.
- Codacy Security Scan completed with failure.
- Container Security Scan and Agent API Regression Tests were in progress.
- Remaining listed workflows were pending or queued.

Codacy's job log reported 113 findings and 19 analyzer errors. The analyzer pipeline recorded a Trivy error, Semgrep partial-scan errors, and ESLint findings; the job exited non-zero. SARIF post-processing/upload steps ran, but this does not turn the analyzer job green. The Codacy run must be repaired/re-run and all pending exact-SHA gates must finish before release evidence can be considered complete.

## Safe follow-up sequence

1. Trace all references and lockfile consumers of the declared AWS S3 SDK packages; remove them only if a complete repository inventory proves they are unused.
2. Keep Supabase Storage as the current Comms attachment backend; separately specify the missing Studio artifact adapter before selecting any S3-compatible implementation.
3. Extend privacy tests whenever a new provider/model entry point is introduced; do not add a replacement guard library without a demonstrated coverage gap.
4. Repair the Codacy analyzer execution errors and review the reported findings; do not suppress findings merely to make the gate green.
5. Re-poll every workflow against the exact commit SHA after fixes. Do not infer success from queued, pending, skipped, or partial SARIF results.

## Governance

This review is audit-only. It does not deploy, change secrets, modify repository settings, write to production databases, merge to `main`, or introduce Vercel/Render/Railway deployment targets. Any implementation work must use a separate branch and remain a draft PR for independent human review.
