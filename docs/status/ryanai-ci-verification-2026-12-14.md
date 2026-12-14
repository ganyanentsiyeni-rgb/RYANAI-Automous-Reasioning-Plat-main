# RyanAI CI verification and launcher test repair — 14 December 2026

**Snapshot date:** 14 December 2026, observed 16:47–16:51 UTC (18:47–18:51 Africa/Johannesburg).
**Base:** `main` at `78b85aaac8dbcce7fe609d99e6c9f3401808aedd` (`fix(readiness): validate mode-aware runtime state store (#2112)`).
**Branch:** `fix/launcher-redis-mock-export-2026-12-14`.
**Status of this document:** dated evidence snapshot. It supersedes the run-state statements in the "RyanAI — Full systems report" dated 14 December 2026 that was attached to the session. Those statements were accurate at an earlier point and are now stale (see section 4).

This document records only commands actually run and results actually observed. Nothing here is a claim that a test passed locally or that a release is green.

---

## 1. Scope

**In scope**

- Triage of the one demonstrated failing test on `main` (`Agent API Regression Tests`).
- A test-fixture repair in `src/server/launcher.test.ts`.
- This evidence note.

**Explicit non-goals**

- No change to production source (`src/server/launcher.ts`, `src/server/readiness.ts`, `src/server/connectRedis.ts`) or to the readiness contract.
- No change to GitHub Actions workflows, branch protection, or required checks.
- No Firebase or other secret was created, changed, or read.
- No Codacy suppression or rule change.
- No merge, no auto-merge, no deploy, no `PUSH DEPLOY`.
- No production database migration, write, or provider switch.

---

## 2. CI state observed on `main` at `78b85aa`

Source: `gh run list --branch main`, filtered to `headSha = 78b85aa…`, at 16:51 UTC. Run identifiers below are GitHub workflow-run database IDs. They are not the `#NNNN` run numbers used in the attached report.

| Workflow | Run ID | Observed state |
|---|---|---|
| Agent API Regression Tests | 49338489784 | **failure** |
| Android - Build RyanAI APK | 49338489691 | **failure** |
| Codacy Security Scan | 49338490321 | **failure** |
| CI - Build, Test, and Integrate | 49338489870 | queued |
| CI execution completeness | 49338489791 | pending |
| RyanAI Frontend Verification Gate | 49338489773 | in progress |
| Database Schema Validation | 49338490020 | in progress |
| Docker CI - Build and Scan Only | 49338489702 | queued |
| Validate Docker Images | 49338489676 | queued |
| Software Bill of Materials (SBOM) | 49338490196 | queued |
| Container Security Scan | 49338489583 | queued |
| Desktop - Build Tauri Installers | 49338489607 | success |
| Netlify-only hosting and Docker boundary | 49338489811 | success |
| Secret Scanning (TruffleHog) | 49338489628 | success |
| Supply Chain Provenance (ART-201) | 49338489860 | success |
| CodeQL Security Analysis | 49338489731 | success |
| Security - Scan and Audit | 49338489783 | success |
| Disposable Prisma and pgvector Upgrade Test | 49338489688 | success |
| AI Inspector & Audit | 49338489735 | success |
| Aerial AI-RAN contract | 49338489585 | success |

---

## 3. Triage of the failing test

### 3.1 Observed failure

Failed job: `Test agent API contracts` in run 49338489784. The failed-step log (1,125 lines) was saved locally for this review.

- Vitest result: `Test Files 1 failed | 386 passed | 4 skipped`; `Tests 1 failed | 2913 passed | 13 skipped`.
- Failing test: `src/server/launcher.test.ts > audiobook readiness propagation > revokes readiness for an incomplete schema and restores it only after the authoritative probe recovers`.
- Assertion at `launcher.test.ts:220`: expected `services` to contain `runtimeStateStore: true`, `runtimeStateStoreBackend: 'redis'`, `redis: true`. Received `runtimeStateStore: false` and `redis: false`. The database probe was `true`.

Startup log lines in the same job show both runtime-state verification and Redis verification failing:

- `✗ Runtime-state store connection failed`
- `✗ Redis connection failed`

Both messages appear only when `fastify.hasDecorator(...)` is false or `ping()` throws. Both decorations are set inside `registerPlugins()`.

### 3.2 Root cause (high confidence, not yet executed)

`src/server/launcher.ts` imports `isRedisReady` from `./connectRedis.js` and calls it in the Redis branch of `registerPlugins()` (line 1113) to decide whether to register the Redis plugin and decorate `runtimeStateStore`.

`src/server/launcher.test.ts` mocks `./connectRedis.js` with a factory that returns only `connectRedis`. Vitest throws when a missing export is accessed on a factory mock. The throw happens inside `registerPlugins()`. The caller at line 1238 catches it and logs only a generic message, so neither `runtimeStateStore` nor `redis` is decorated. Both startup probes then fail, and the recovered `/readyz` response reports both as `false`.

Supporting evidence from the log:

- The mocked `connectRedis` was called during startup (`state.events` recorded `redis`, and the `launcher startup dependency order` test passed).
- Plugin registration began (`🔧 Registering plugins and health routes...`), and the core `/readyz` route responded, so registration failed after `registerCoreRoutes()` and before the Redis decorations.
- `connectRedis.js` is the only module in `src` or `scripts` mocked without `isRedisReady`. A repository search confirmed this.

The generic catch means the underlying Vitest error does not appear in the log. That is why this is recorded as a high-confidence root-cause hypothesis rather than a confirmed result.

### 3.3 Change

File: `src/server/launcher.test.ts` (test fixture only, 17 insertions and 9 deletions).

The `./connectRedis.js` mock now uses `importOriginal`, which keeps the real module exports (including `isRedisReady`) and overrides only `connectRedis`. This matches the pattern the same file already uses for `./routes/auth.js`, and it prevents the same drift for any other export the launcher adds later.

Red evidence: run 49338489784 on `78b85aa` (above).
Green evidence: **pending**. It will come from CI on this branch's PR. See section 5.

---

## 4. Corrections to the attached systems report

The attached report was accurate when written but is stale for the following points, based on the observations in section 2.

| Attached report said | Observed now |
|---|---|
| Agent API Regression #6247 "in progress" | **completed, failure** (run 49338489784; cause in section 3) |
| Desktop Installers #701 "build running" | **completed, success** (run 49338489607) |
| CodeQL "running" | **completed, success** |
| Secret Scanning and Supply Chain "passed" | confirmed passed |
| Codacy not listed | **failure** (see section 6) |
| Frontend Verification "queued" | in progress |
| Database Schema Validation "queued" | in progress |

---

## 5. Verification status (per AGENTS.md states)

| State | Status |
|---|---|
| Implemented | Yes, test fixture only, on branch `fix/launcher-redis-mock-export-2026-12-14` |
| Locally tested | **No.** `node_modules` is not installed and package installs are disabled for this environment. Only a TypeScript parse of the edited file was run (no syntax diagnostics). |
| CI-passed | **Not yet.** The branch's CI has not run. |
| Reviewed | **No.** Requires independent human review. |
| Merged | **No.** |
| Deployed | **No.** |
| Runtime-verified | **No.** |

Expected CI proof on the PR: `Test agent API contracts` in the Agent API Regression workflow must complete with `launcher.test.ts` green. If it still fails, the root-cause hypothesis in section 3.2 is wrong and must be re-triaged from that job's log.

---

## 6. Other observed failures (not patched here)

- **Android APK (run 49338489691): failure.** The required main-branch secret `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON_BASE64` is absent. Only the repository owner can supply it through the protected GitHub secret store. Agents are not permitted to create or change secrets. Packaging, signing and checksum steps have not run.
- **Codacy Security Scan (run 49338490321): failure.** This is a quality-gate result with findings across many files, including Checkov container and workflow rules (for example, 20 issues on digest-pinned images and 16 on read-only filesystems) and ESLint rules (for example, 8 explicit-`any` issues). It is not a single defect and was not triaged or suppressed in this change. It needs its own triage and owner decision.
- **Pending gates:** CI - Build, Test, and Integrate; Frontend Verification Gate; Database Schema Validation; Docker CI; Validate Docker Images; SBOM; Container Security Scan. None has a terminal result for `78b85aa`.

---

## 7. Deployment decision

**BLOCKED.** Per the repository contract:

- Netlify is the sole deployment target. A production deploy requires the exact `main` SHA, every required check passing on that SHA, independent human review, and an explicit `PUSH DEPLOY` input to the manual **Push Deploy - Netlify** workflow.
- None of those conditions is met. Nothing in this change deploys.

---

## 8. Risk and rollback

- **Risk:** low. The change touches only the test fixture for one suite. It does not alter production behavior, the readiness contract, or any workflow.
- **Rollback:** revert the single commit on the branch. No data, secret, schema, or provider state is affected.

---

## 9. Next actions

1. Let CI run on the draft PR. Confirm `Test agent API contracts` in the Agent API Regression workflow passes with `launcher.test.ts` green. Record the observed result here.
2. Human reviewer to review the fixture change and this note. Do not self-merge.
3. Repository owner to supply the Firebase secret through the protected store, or to decide the Android gate's status explicitly. The agent will not handle the secret.
4. Triage the Codacy findings as a separate work item with an owner decision on which rules are gating.
5. Wait for the pending gates to reach terminal results on the exact candidate SHA before any release decision.
