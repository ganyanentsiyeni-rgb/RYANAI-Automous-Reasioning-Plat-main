# RyanAI full-stack evidence reconciliation — 27 December 2026

## Purpose and scope

This is an evidence reconciliation snapshot for the morning audit and the subsequent Android/Firebase repair sequence. It separates merged source changes from exact-SHA CI evidence, artifacts, runtime verification, and release authorization.

Base commit: `93087d68e69f2274532a31a5a9ffbe2afc9cd165`  
Base branch: `main`  
Snapshot: 27 December 2026 (GitHub Actions state observed during this review)

This document is not a release approval. It does not authorize deployment, production database writes, secret changes, paid resources, or repository policy changes.

## Confirmed merged repairs

| PR | Change | Evidence state |
|---|---|---|
| [#2498](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/2498) | Audit of eight discontinued open-source projects; records existing Studio and Comms storage adapters and test coverage | Merged; documentation-only |
| [#2511](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/2511) | Firebase Android configuration Base64 fallback with strict project/package validation | Merged |
| [#2512](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/2512) | Correct Firebase release-gate API-origin assertion | Merged |
| [#2513](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/2513) | Remove hard-coded React Native type declaration path override | Merged |
| [#2514](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/2514) | Generate portable APK SHA-256 manifest and verify it before artifact upload | Merged |

These merges establish source history only. They do not establish that the latest Android workflow has built, signed, uploaded, or had an APK independently verified.

## Exact-SHA workflow evidence

Candidate SHA: `93087d68e69f2274532a31a5a9ffbe2afc9cd165`.

Observed push-triggered workflow runs:

| Workflow | Run ID | Observed state | Interpretation |
|---|---:|---|---|
| Configuration Validation | 52120560506 | Completed / success | Validates configuration files only |
| Supply Chain Provenance (ART-201) | 52120560468 | Completed / success | Provenance workflow passed; not a full release gate |
| Android - Build RyanAI APK | 52120560475 | Queued | No APK artifact; signing and checksum steps not reached |
| Desktop - Build Tauri Installers | 52120560483 | In progress | x64 and x86 jobs had reached locked dependency installation; packaging and installer tests pending |
| Database Schema Validation | 52120560466 | Queued | Migration and schema checks not yet run |
| CI - Build, Test, and Integrate | 52120560414 | Pending; no jobs exposed at read time | No conclusion |
| Agent API Regression Tests | 52120560541 | Pending; no jobs exposed at read time | No conclusion |
| Codacy Security Scan | 52120560444 | Pending / queued jobs | No conclusion or fresh findings |
| Netlify-only hosting and Docker boundary | 52120560537 | Pending / queued | No conclusion |
| CodeQL Security Analysis | 52120560433 | Queued | No conclusion |
| Security - Scan and Audit | 52120560657 | Queued | No conclusion |
| SBOM | 52120560403 | Queued | No conclusion |
| Secret Scanning (TruffleHog) | 52120560542 | Pending | No conclusion |
| Container Security Scan | 52120560516 | Pending | No conclusion |
| Docker CI - Build and Scan Only | 52120560409 | Pending | No conclusion |
| Validate Docker Images | 52120560582 | Pending | No conclusion |
| CI execution completeness | 52120560439 | Pending | No conclusion |
| Disposable Prisma and pgvector Upgrade Test | 52120560498 | Queued | No conclusion |
| RyanAI SHA CI Evidence Ledger | 52120560472 | Queued | No conclusion |
| GitHub Workflow Maintainer | 52120560435 | Queued | No conclusion |

Queued, pending, missing, skipped, cancelled, and stale-SHA checks are not passes. This snapshot must be refreshed before any release decision.

## Android release gate

Firebase project: `ryanai-5f5fc`  
Android application ID: `co.ryanganyane.ryanai`  
Workflow run: [52120560475](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/actions/runs/52120560475)

At the time of this review, the Android job was queued and exposed no executed steps or artifacts. Therefore the following remain unverified:

- Presence and usability of all persistent Android signing credentials (secret values must never be exposed).
- Release APK build and application ID.
- APK signature verification with `apksigner`.
- SHA-256 manifest verification after artifact extraction.
- Publication and independent download verification of APK plus checksum.

The older debug APK hash is historical evidence only and must not be represented as the signed production release.

## HumanGate uncertain-outcome semantics

The current PA HumanGate continuation worker deliberately treats an explicit provider outcome of `uncertain` as terminal completion of the continuation, while retaining the outbound dispatch record as uncertain for reconciliation. This prevents a worker retry from blindly resending a request that the provider may already have accepted.

The corresponding test asserts no transition back to `pending`. Do not change this to an ordinary retry or mark it as a simple pre-dispatch failure without a provider-reconciliation design: doing so could create duplicate external communications. The correct follow-up is to verify that uncertain dispatch records have an owner-visible reconciliation path and append-only receipt/evidence linkage.

## Provider validation reconciliation

The current source separates the three brain roles from the broader provider registry. Ollama is an explicitly selectable local inference adapter for primary, secondary, and logic roles. Candidate validation checks the same runtime resolver and provider registry allowlist; it does not activate or persist the candidate.

A historical Agent API regression asserted that secondary Ollama with `http://127.0.0.1:11434/v1` and model `qwen3:8b` validates when explicitly allowlisted. Current source contains the corresponding selector, resolver, and registry handling. This source inspection is not a test result: the exact-SHA Agent API regression run remains pending and must decide whether the historical failure is resolved.

No cloud fallback should be introduced when local Ollama is selected. Do not weaken provider allowlists, endpoint restrictions, or credential boundaries to force a test green.

## Historical findings — not certified as current failures

Earlier audit snapshots reported provider-inventory/health failures, Codacy analyzer installation/errors and findings, container dependency vulnerabilities, and HumanGate/database integration failures. Those reports are useful investigation leads, not proof that the same defects remain on SHA `93087d68`.

The latest exact-SHA runs must be inspected for current failures before code changes are made. In particular:
- Reconcile provider health and provider inventory from the actual Agent API job logs.
- Reconcile skipped test counts between test-runner output and workflow-level completeness evidence.
- Triage current Codacy analyzer errors separately from source findings.
- Review current container scan results and update vulnerable dependencies only with compatibility tests.
- Verify the three database migration owners and disposable migration paths; do not write to production.
- Verify HumanGate, Comms, AgentRun and provider callback behavior with integration evidence, not source declarations alone.
- Verify Studio artifact lifecycle and integrity beyond the existing storage adapter/upload-download-isolation test.

## Release and governance constraints

- Netlify is the only approved application deployment target.
- Production deploy remains manual through the exact-SHA `Push Deploy - Netlify` workflow with explicit `PUSH DEPLOY` input and human approval.
- Do not deploy, merge, push directly to `main`, alter secrets/settings, or perform production database writes as part of this audit.
- Keep `RYANAI_NETLIFY_WORKERS_ENABLED=false` and `RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED=false` unless the owner explicitly changes that policy.
- Preserve `RYANAI_COMMS_TEST_AUTHORIZED=true`.
- A release requires all required checks to pass on the exact candidate SHA, independent human review, a verified Netlify revision, and runtime health evidence.

## Next actions

1. Refresh all workflow runs for the candidate SHA and inspect every failed job's logs before editing source.
2. Repair only demonstrated defects on focused branches, with regression tests.
3. Complete Android signing, APK verification, checksum verification, artifact upload and independent artifact verification.
4. Complete Windows x64/x86 installer validation and artifact verification.
5. Complete database, Agent API, CI, security, SBOM, Codacy and Netlify-boundary gates.
6. Request independent human review for each repair PR; do not self-merge or enable auto-merge.
7. Publish a new dated reconciliation snapshot only after fresh exact-SHA evidence is available.

## Validation performed for this snapshot

- Read repository `AGENTS.md` and README from current `main`.
- Read current provider configuration, provider registry, Agent Operations route and PA HumanGate worker/test source.
- Read PR metadata for #2498 and #2511–#2514.
- Queried push-triggered workflow runs and job lists for SHA `93087d68e69f2274532a31a5a9ffbe2afc9cd165`.
- No repository tests were run by this documentation-only change.
