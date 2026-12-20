# RyanAI CI failure repair and evidence — 20 December 2026

**Snapshot date:** 20 December 2026.
**Base:** `main` at `ebb20a3861408dbe722f241fa57ace32347eef80` (`Fix WebView generic props resolution in Android TypeScript (#2274)`).
**Branch:** `fix/ci-fixtures-env-contract-2026-12-20`.
**Status of this document:** dated evidence snapshot. It records what was run and observed in this change. It is not a claim that CI is green, that a release is cleared, or that any runtime path works. Nothing in this change has been merged or deployed.

This document records only commands actually run and results actually observed. Where a result was reasoned from source rather than executed, it is labelled that way.

---

## 1. Scope

**In scope**

- Repair the Agent API Regression failures that are defects in test fixtures or in a checked-in example file, where the source behaviour is already the intended contract.
- Record each remaining failure with its root cause and the decision it needs.

**Explicit non-goals**

- No change to production source behaviour, Comms authorization, HumanGate logic, readiness logic, AgentRun, providers, or the Netlify/Docker release path.
- No change to migrations, `prisma/schema.prisma`, GitHub Actions required checks, branch protection, rulesets, or Codacy configuration.
- No secret was created, read, or changed. `.env.example` keeps every variable name; only the populated values were removed.
- No merge, auto-merge, deploy, `PUSH DEPLOY`, or production database write.

---

## 2. CI state observed

Source: `gh run list` and `gh run view --log-failed` against `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`, filtered to `main`.

Completed failures on `main` from earlier SHAs this morning (all predate `ebb20a3`, which was pushed at 05:51 UTC):

| Workflow | Run ID | Head SHA | Observed |
|---|---|---|---|
| Agent API Regression Tests | 50577339142 | `3f0b7074` | 19 failed tests in 9 files (`2946 passed`, `13 skipped`) |
| Docker CI - Build and Scan Only | 50577339001 | `3f0b7074` | 1 failed test: `docker-provider-isolation.node-test.mjs` |
| Android - Build RyanAI APK | 50577480744 | `56df47f4` | TypeScript TS7016 on `react-native` declarations, plus WebView generic-prop errors |

Runs for `ebb20a3` itself (CI - Build, Test, and Integrate; Agent API Regression; Docker CI; Android; Security; CodeQL; SBOM; Container Security; Desktop installers) were still queued or pending at the time of inspection. No conclusion is available for them, so none is claimed here.

The `gh` CLI reported its configured token as invalid in this sandbox. Run listing and log retrieval still returned data; this does not affect the evidence above but should be checked before any PR is opened from here.

---

## 3. Changes in this branch

### 3.1 Environment example is names-only (`.env.example`)

- Root cause: `scripts/validate-env-contract.ts` requires every value in `.env.example` to be empty and every key to be unique. The file had populated values for `RYANAI_PHONE_LINK_HOST`, `VITE_RYANAI_PHONE_LINK_HOST`, `COMMUNICATIONS_ENABLED`, `RYANAI_COMMS_TEST_AUTHORIZED`, and `RYANAI_SMS_PROVIDER=twilio`, and a duplicate `RYANAI_SMS_PROVIDER`.
- Fix: the five values are blank; the populated duplicate is removed. The documented empty `RYANAI_SMS_PROVIDER=` entry, with its "Default is Twilio" comment, remains. Netlify and Docker set the real values through their own configuration, so this changes no runtime value.
- Verified locally: the validator's exact line rule (`/^([A-Z][A-Z0-9_]*)=(.*)$/`) run against the edited file yields 168 keys, 0 malformed lines, 0 populated values, 0 duplicates.
- Fixes: 2 tests in `scripts/__tests__/validate-env-contract.test.ts` (the Docker Compose variable-coverage test and the Netlify release-workflow coverage test both read this file).

### 3.2 Lifecycle mocks return Promises (`governedProviderLifecycle.test.ts`)

- Root cause: the test's `finish` and `uncertain` mocks were bare `vi.fn()`, returning `undefined`. The source awaits these helpers and, on its error path, calls `.catch(...)` on them. The `TypeError` replaced the real error, so the assertions saw `Cannot read properties of undefined (reading 'catch')`.
- Source is unchanged. The helpers are `async` in production, so the mocks now return resolved Promises.
- Fixes: 3 tests.

### 3.3 Twilio status callback has a transaction client (`twilioStatusCallback.test.ts`)

- Root cause: `linkReceiptToAgentRun` calls `prisma.$transaction(...)` to append AgentRun evidence whenever a dispatch has an `agentRunId`. The test's Prisma mock did not provide `$transaction`, so every callback that passed signature and dispatch checks threw, and the unguarded handler returned 500 instead of 202.
- Fix: the mock provides `$transaction`, executing its callback with a transaction client that supplies `$queryRaw`, `agentRunEvidence.findFirst`, and `agentRunEvidence.create`, the only methods `appendRunEvidence` uses. Raw SQL on the transaction stays on `$queryRaw`, so the existing assertion that exactly two `$executeRawUnsafe` statements run, and that none touch `agent_runs`, still applies.
- Fixes: 7 tests (expected; to be confirmed by CI).

### 3.4 HumanGate continuation reason is the sixth argument (`paHumanGateContinuationWorker.test.ts`)

- Root cause: `finish` calls `$executeRawUnsafe(COMPLETE_SQL, id, leaseToken, status, now, reason)`. The reason is argument index 5. Two assertions destructured index 4 (the `now` Date), so they could never see the reason.
- Fix: both assertions read index 5. The expected reasons are unchanged. Source is unchanged.
- Fixes: 2 tests.

### 3.5 Revalidation assertions are not contradictory (`paHumanGateRevalidation.test.ts`)

- Root cause: each of two tests asserted `db.query` call counts twice, with contradictory values (`2` then `3`; `1` then `2`). The second line in each could never pass.
- Source performs exactly two queries on the success path (binding at line 117, destinations at line 187) and exits after one when the gate is invalidated at line 172. The first assertion in each test matches that; the second was removed.
- Fixes: 2 tests. This is a removal of a stale assertion, not a relaxation: the first assertion still pins the call count.

### 3.6 Lease-loss test reaches the checkpoint it names (`paHumanGateCommsResume.test.ts`)

- Root cause: `paHumanGateCommsResume.ts` checks the lease three times: after revalidation (line 89), after attachment preparation (line 98), and immediately before provider invocation (line 129). The test queued only `true, false`, so the loss fired at the second check and threw `human_gate_continuation_lease_lost` instead of parking the dispatch at the third.
- Fix: the test queues `true, true, false`, so the loss occurs at the checkpoint the test is named for.
- Fixes: 1 test.

---

## 4. Verification run in this sandbox

| Check | Result |
|---|---|
| All 73 workflow YAML files in `.github/workflows` parse | Pass (0 parse errors) |
| Every `npm run <script>` referenced by a workflow exists in `package.json` | Pass. The one target a root-level check could not match, `test:bridge`, is defined in `apps/mobile/package.json` and its workflow step runs with `working-directory: apps/mobile`, so it is not a defect |
| Every script file path in root `package.json` exists | Pass |
| Env-contract validator rule applied to edited `.env.example` | Pass (168 keys, no malformed, populated, or duplicate entries) |
| `node --check` (native TypeScript type stripping, on copies outside the repo) for the five edited test files | Pass (syntax only) |

Not run:

- Vitest, TypeScript (`tsc`), ESLint, Docker builds, the Android build, and the Playwright or UI suites. The sandbox does not permit package installation, so `node_modules` is absent. **No test in this change has been executed.** The fixes in §3 are verified by reading source and by the failure messages in the CI logs, and must be confirmed by CI on the head SHA.

---

## 5. Audit findings re-checked against `ebb20a3`

| Earlier finding | State at `ebb20a3` |
|---|---|
| PA worker implements only `comms.task.create` | **Stale.** `PA_WORKER_IMPLEMENTED_CAPABILITIES` contains `repository.inspect`, `diagnostics.run`, `ai-inspector.inspect`, and `comms.task.create`, and `agentRunExecution.test.ts` asserts that exact list. |
| `PhoneLinkWorkspace.test.tsx` has literal `\n` escapes (Agent API transform error) | **Stale.** The file on `main` has real line breaks. The failing run predates that correction. |
| Vercel is still referenced | Only in four historical Prisma migrations, which must not be edited. No live workflow or configuration references Vercel. |
| MongoDB `schemaReady: false` blocks three-database readiness | **Still true and not changed here.** `launcher.ts` computes `mongoReady = mongoConnected && schemaReady`, and `RYANAI_REQUIRE_THREE_DATABASES=true` is set for production. The audit correctly says this must be fixed by a real schema inventory, not by flipping the flag. |

---

## 6. Remaining failures and decisions for the owner

1. **Voice turns persist before the authorization gate** (`comms/index.test.ts`, "hangs up before persistence or AgentRun work without explicit communications test authorization"). The source claims an inbound voice message before checking `RYANAI_COMMS_TEST_AUTHORIZED`, and its comment says this is deliberate, so PA human-gate responses can be recorded as evidence. The test says nothing should be persisted first. These cannot both hold. **Decision needed:** should an unauthorized inbound call persist a message record, or hang up before any write (and only persist human-gate replies)? Not changed here.

2. **Docker `workflows-service` target is structurally incomplete** (`docker-provider-isolation.node-test.mjs`). `workflows-ryanai/` has a `Dockerfile` and `tsconfig.json` (with `rootDir: src`) but no `package.json`, `package-lock.json`, or `src/`. The Dockerfile copies those files from the repository root, so the image only builds with the repo-root context. The workflows use the root context. The test and `scripts/create-ryanai-artifact-manifest.mjs` expect `context: workflows-ryanai`, which would break the `COPY` steps. The runner stage also executes `dist/main.js`, which the root build may not produce; this could not be verified. **Decision needed:** either make `workflows-ryanai` a self-contained service (its own package manifest and source), or retire the image and its matrix entries. Not changed here.

3. **Android TypeScript** (`apps/mobile`): TS7016 "Could not find a declaration file for module 'react-native'" was recorded on `56df47f4`. The WebView generic fix is already in `ebb20a3`. Whether the declaration error persists at `ebb20a3` needs one re-run of the Android workflow. `apps/mobile/package.json` pins `react-native` 0.88.2 with no `@types` package. Not changed here.

4. **`mcpDelegation.test.ts`** ("reports independent database connectivity using the selected database.yml environment"): returned `status: 'degraded'` and did not match the expected object. This depends on the selected `database.yml` environment and needs an isolated run to classify. Not changed here.

5. **MongoDB schema readiness** (`mongoRuntime.ts`, `launcher.ts`): requires the producer/consumer schema inventory described in the audit before `schemaReady` can be set honestly. Not changed here.

6. **Branch protection** (`main-protection` ruleset, per the audit): zero required approving reviews and no required status checks. `AGENTS.md` requires independent human review and passing checks before merge. Changing the ruleset is an owner action, outside this change.

---

## 7. Release status

- Not deployed. Production deployment requires the exact `main` SHA, the explicit `PUSH DEPLOY` input, and passing exact-SHA CI and security gates. Per `AGENTS.md`, those gates cannot be met from this branch until it is reviewed, merged by a human, and the resulting SHA has green checks.
- Items 1–4 in §6 must be resolved or explicitly accepted before the Agent API Regression and Docker CI workflows can be green on a release SHA.
- Netlify deploy previews, the `Push Deploy - Netlify` workflow, and runtime health (`/health`, `/readyz`) were not exercised.

---

## 8. Handoff

- Repository: `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`
- Base SHA: `ebb20a3861408dbe722f241fa57ace32347eef80`
- Head SHA: recorded in the pull request after commit.
- Changed paths: `.env.example`; `src/server/comms/governedProviderLifecycle.test.ts`; `src/server/comms/twilioStatusCallback.test.ts`; `src/server/comms/paHumanGateContinuationWorker.test.ts`; `src/server/comms/paHumanGateRevalidation.test.ts`; `src/server/comms/paHumanGateCommsResume.test.ts`; `docs/status/ryanai-ci-verification-2026-12-20.md`.
- Source behaviour changed: none.
- Reviewer action: independent human review of the test-fixture corrections in §3 and of the decisions in §6.
