# RyanAI CI gap verification and repair — 25 December 2026

**Snapshot date:** 25 December 2026.
**Base:** `main` at `b2b07f9359fcfb88dbf1f5092e724cf980bfe83e` (`docs(governance): record HumanGate startup and ruleset findings (#2363)`).
**Branch:** `fix/ci-gaps-2026-12-25`.
**Status of this document:** dated evidence snapshot. It records what was run and observed in this change. It is not a claim that CI is green, that a release is cleared, or that any runtime path works. Nothing in this change has been merged, deployed, or dispatched to `Push Deploy - Netlify`.

**Superseded in part (25 December, later):** PR #2366 was marked ready for review and merged to `main` at 06:36:57Z by the owner account, with zero recorded reviews. The "not merged" statements above were accurate when the snapshot was written and are superseded by §9. Nothing in this document establishes that the merged change passes CI or runs correctly.

This document records only commands actually run and results actually observed. Where a result was reasoned from source rather than executed, it is labelled that way.

---

## 1. Scope

**In scope**

- Re-verify each gap listed in the 24 December note against the current `main` head, not the earlier `cd9cab9` snapshot.
- Fix the drift that is still present on `main`: MongoDB image pins that disagree with `Dockerfile.database`.
- Add a regression guard for that drift class and for duplicated `package.json` dependency keys.
- Correct one CI contract check that fails on a false positive.
- Record every remaining failure with its observed evidence and the decision it needs.

**Explicit non-goals**

- No merge, auto-merge, deploy, `PUSH DEPLOY`, or production database write.
- No secret was created, read, changed, or printed.
- No change to any migration, `prisma/schema.prisma`, Supabase grants, Comms authorization, readiness logic, providers, branch protection, rulesets, required checks, or Codacy configuration.
- No change to the retired-hosting audit. See §5.

---

## 2. Environment limits observed

- `gh auth status` reported the `GH_TOKEN` as invalid. CI run status on `main` could not be read from this environment.
- `npm view mongodb@7.10.1 version` failed with a proxy configuration error. No dependency install was possible. `node_modules` is absent, so Vitest, `tsc`, ESLint, Prisma, and Docker builds were not run.
- Two contract tests import the `yaml` package. It was not installed. They were run once against a temporary symlink to `/opt/npm-tools/node_modules` (version 2.9.0). The symlink was removed afterwards, and `git status` shows no `node_modules` entry.

---

## 3. Re-verification of the 24 December gaps against `main` `b2b07f9`

| Item from 24 December note | Observed on `main` | Status |
|---|---|---|
| Mongo driver expectations at `7.10.1` | `scripts/mongodb-driver-security.node-test.mjs` passes 1/1 | Resolved on `main` |
| Contract tests asserting `mongo:9.0` for `Dockerfile.database` | `docker-topology-contract` 21/21, `docker-up-contract` 10/10, `docker-local-stores` 9/9 pass | Resolved on `main` |
| HumanGate continuation worker writing `processing` | Worker source uses `claimed` for lease and claim transitions (grep of `src/server/comms/paHumanGateContinuationWorker.ts`) | Resolved on `main` (source grep only; the migration constraint was not re-read in this snapshot) |
| `workflows-ryanai/Dockerfile` `npm ci` peer conflict | Both `npm ci` lines carry `--legacy-peer-deps` (lines 6 and 18) | Resolved on `main` (source observed; no Docker build run) |
| Puppeteer `allowScripts` pin mismatch | `package.json` has `puppeteer@26.3.0: false`; dependency is `^26.3.0` | Resolved on `main` (source observed) |
| Duplicate `devDependencies` keys that broke typescript-eslint | Regex scan of `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`: no duplicate keys | Resolved on `main` (regex scan, now enforced by a test in §4) |
| Release governance wording on independent human review | `docs/release-control-plane.md` lines 3 and 17 state the requirement and that the workflow does not enforce it | Resolved on `main` |
| Mongo CI service containers | `ci.yml` used `mongo:7`; `agent-regression.yml` used `mongo:8.0` | **Still open. Fixed in this change (§4).** |
| MCPJungle distroless healthcheck (#2345) | `Dockerfile.mcp` line 63 uses a Node `fetch` probe; no evidence that #2345 merged | Unverified (no GitHub access) |
| Issue 435 grants assertions | Not re-investigated; no live database | Open (§5) |
| Codacy analyzer and findings | Not re-investigated; no dashboard access | Open (§5) |
| Hono PR #2328 | `hono` is not a direct `package.json` dependency (the 24 December note describes it as transitive); PR state not visible | Unverified (no GitHub access) |

---

## 4. Changes made

1. **CI MongoDB service image, `ci.yml`.** `mongo:7` changed to `mongo:9.0`. This is the disposable MongoDB service for the main `Build, Test, and Integrate` workflow. It is aligned with the canonical `Dockerfile.database` pin. No test asserted `mongo:7`. **This changes the server version used by main CI. It is unverified until CI runs on the head SHA.**
2. **Agent regression MongoDB service image, `agent-regression.yml`.** `mongo:8.0` changed to `mongo:9.0`, the same canonical pin.
3. **New drift guard, `scripts/ci/docker-image-pin-consistency.node-test.mjs`.**
   - Test 1: every `image: mongo:<tag>` in `.github/workflows/*.yml` and every `FROM mongo:<tag>` in `Dockerfile*` must equal the `FROM mongo:<tag> AS mongodb` pin in `Dockerfile.database`.
   - Test 2: no duplicate keys in `package.json` dependency sections. This guards the duplicate-key class that broke typescript-eslint in #2045. It passed when written, so it is a regression guard and was not demonstrated red first.
   - Red before fix: test 1 failed with `.github/workflows/agent-regression.yml: mongo:8.0` and `.github/workflows/ci.yml: mongo:7`. Green after fix: 2/2.
4. **Wiring, `package.json`.** The new file was added to the `test` chain. A named script `test:docker-image-pins` was added. The JSON parses, and `npm run -s test:docker-image-pins` passed 2/2.
5. **Tracking, `.gitignore`.** The repository ignores everything by default (`*`). Existing `scripts/ci` contract tests were force-added. The new file needed an explicit allow rule, following the convention already used in this file. Without it, the new test cannot be committed without `git add -f`.
6. **Queue contract, `scripts/ci/workflow-queue-contract.node-test.mjs`.** The check `!source.includes('github.run_id')` was a whole-file substring test. `ci.yml` uses `github.run_id` only in per-run ephemeral CI database passwords, not in the `concurrency:` group. The check now looks only at the top-level `concurrency:` block, which is the rule the test name describes.
   - Baseline on `HEAD` `ci.yml`: test 1 failed with `ci.yml must not create a unique queue per run`. This failure predates this change.
   - Negative control: a synthetic `concurrency` group containing `github.run_id` is detected (true). A run-ID use in job `env` is not flagged (false).
   - After the change: 3/3 pass on the real workflow files.
   - **Independent review needed.** This narrows an assertion. AGENTS.md says not to weaken governance checks, so the reviewer should confirm the narrowing matches the intended queue rule.

---

## 5. Verification actually run

| Command | Result |
|---|---|
| `node --test scripts/ci/docker-image-pin-consistency.node-test.mjs` | Before: 1 pass, 1 fail (2 drifts). After: 2/2 pass |
| `npm run -s test:docker-image-pins` | 2/2 pass |
| `node --test scripts/mongodb-driver-security.node-test.mjs scripts/ci/docker-topology-contract.node-test.mjs scripts/docker-up-contract.node-test.mjs` | 32/32 pass |
| `node --test scripts/ci/workflow-queue-contract.node-test.mjs` (baseline `HEAD` `ci.yml`) | Test 1 fails (pre-existing false positive) |
| `node --test scripts/ci/workflow-queue-contract.node-test.mjs` (after change) | 3/3 pass |
| Node-only test battery (below) | 17 of 17 files pass, after the `yaml` note in §2 |
| `node --test scripts/ci/deployment-workflow-contract.node-test.mjs` | 10/10 pass |
| `node --test scripts/ci/mcp-docker-import-contract.node-test.mjs` | 1/1 pass |
| `node --test scripts/ci/require-latest-successful-commit-statuses.node-test.mjs` | 6/6 pass |
| `node --test scripts/ci/fetch-check-runs.node-test.mjs` | 12/12 pass |
| `node --test scripts/netlify-server-contract.node-test.mjs` | 20/20 pass |
| `node --test scripts/netlify-functions-runtime-contract.node-test.mjs` | 5/5 pass |
| `node --test scripts/ci/validate-release-check-producers.node-test.mjs` (with temporary `yaml` link) | 6/6 pass |
| `node --test scripts/database-sync-workflow-contract.node-test.mjs` (with temporary `yaml` link) | 12/12 pass |
| `node --test scripts/docker-local-stores-contract.node-test.mjs` (with temporary `yaml` link) | 9/9 pass |
| `node --test scripts/retired-hosting-reference-audit.node-test.mjs` | **1 fail, 22 hits in 14 files (pre-existing; see below)** |

**Node-only battery (all passing):** `mongodb-driver-security` 1, `docker-image-pin-consistency` 2, `mongodb-index-migrations` 6, `ui-sdk-pin` 1, `script-syntax` 1, `release-approval-contract` 4, `verify-release-approval` 2, `release-workflow-contract` 4, `release-control-plane` 10, `release-evidence-schema` 3, `human-gate-schema-contract` 7, `supabase-port-config` 3, `docker-topology-contract` 21, `docker-up-contract` 10, `docker-provider-isolation` 5, plus the three `yaml`-linked files above.

**Not run in this environment:** Vitest, `tsc`, ESLint, Prisma validation, Docker image builds, any Supabase or Neon operation, and any live provider or Netlify request. These must be confirmed by CI on the exact PR head SHA.

---

## 6. Unresolved failures and decisions required

1. **Retired-hosting reference audit (pre-existing failure, not changed).** `scripts/retired-hosting-reference-audit.node-test.mjs` reports 22 hits in 14 files. Every hit was read in context:
   - English verb "render" with a capital R, in JSDoc, UI copy, nginx-template comments, error strings, and an identifier (`render()`): `AudiobookStudio.tsx`, `AgentControlPanel.tsx`, `ErrorBoundary.tsx`, `Sidebar.tsx`, `AuthPage.tsx`, `CommandCenter.tsx`, `AgentConsoleScreen.tsx`, `audiobookProjects.ts`, `audiobook-render-worker.ts`, `check-platform-wiring.mjs`, `docker-entrypoint.sh`.
   - An intentional guard that greps Dockerfiles for the retired names: `.github/workflows/docker.yml:198`.
   - A SQL comment in an immutable Supabase migration history: `supabase/migrations/20261122000000_prisma_runtime_schema_bootstrap.sql:870`. The audit excludes `prisma/migrations/` but not `supabase/migrations/`.

   None of the hits names a hosting provider in an active deployment path. Rewording product copy without running the UI tests would risk breaking strings those tests assert, and this sandbox cannot run them. Narrowing the audit would weaken a governance check, which AGENTS.md forbids without review. **Decision needed from the owner and an independent reviewer:** either narrow the audit to provider-specific forms (domains, environment prefixes, config files, deployment scripts), exclude immutable Supabase migrations with the same rule as Prisma migrations, or accept the findings with a recorded exception.
2. **Issue 435 grants.** Unchanged. The job fails on `anon` having `SELECT` on `profiles`, `authenticated` having `INSERT` on scan state, and a corrective migration remaining recorded before simulation. Root cause was not identified from source. Confirming it needs a live stack: `has_table_privilege`, `pg_auth_members`, and `pg_default_acl`. A security owner must review before any grant change.
3. **Codacy.** Not triaged. The 24 December note recorded 104 issues and 18 errors. A dashboard review is needed.
4. **Android typecheck.** Unverified. The 24 December note recorded `react-native` types not resolving through path mapping. Requires a dependency install.
5. **Agent API filter test.** Unverified. Possibly related to the `@ui-sdk/react` version. Requires a dependency install.
6. **Trivy image gates and `container-security.yml`.** Not re-investigated.
7. **MCPJungle healthcheck and topology bundle validator (#2345).** Merge status not visible. Required before any statement about them.
8. **Hono #2328 and superseded #2327.** Not modified here. #2327 should be closed by a human. #2328 needs its own review.
9. **Main CI status.** Not readable from this environment. The `ci.yml` mongo version change in §4 has no CI evidence yet.

---

## 7. Items for independent human review

- `ci.yml` MongoDB service `mongo:7` to `mongo:9.0`: changes the server version used by main integration CI.
- `workflow-queue-contract` narrowing to the `concurrency:` block.
- `.gitignore` allow rule for `scripts/ci/` and the new test file.
- Retired-hosting audit decision in §6.1.

---

## 8. Evidence and handoff

- Branch: `fix/ci-gaps-2026-12-25`, based on `main` at `b2b07f9`.
- Changed paths: `.github/workflows/ci.yml`, `.github/workflows/agent-regression.yml`, `package.json`, `.gitignore`, `scripts/ci/workflow-queue-contract.node-test.mjs`, `scripts/ci/docker-image-pin-consistency.node-test.mjs` (new), `docs/status/ryanai-ci-verification-2026-12-25.md` (new).
- Next action: open a draft PR, let CI run on the exact head SHA, and route it for independent human review. No merge, no `PUSH DEPLOY`.

---

## 9. Post-merge reconciliation (25 December 2026, after the snapshot)

Every fact below was read from the GitHub API on 25 December 2026 (read-only calls). Nothing was merged, approved, or deployed by this reconciliation.

**PR #2366 (`fix(ci): align MongoDB service pins and guard image and queue drift`)**

- Opened by this session as a draft from `fix/ci-gaps-2026-12-25` at head `ebd353f`, against `main`.
- `ready_for_review` by `ganyanentsiyeni-rgb` at 06:36:39Z.
- A GitHub web-flow merge commit `a800481` ("Merge branch 'main' into fix/ci-gaps-2026-12-25", parent `3e74fc2`, author `ganyanentsiyeni-rgb`) was added to the head at 06:36:45Z. The PR head moved from `ebd353f` to `a800481`. This session did not create that commit.
- Merged by `ganyanentsiyeni-rgb` at 06:36:57Z as squash commit `62f662d`. Its only parent is `3e74fc2`. The squash diff is the same 7 files, +247 / -4.
- Recorded reviews: 0. The Codex code-review bot reported a failed review (usage limit reached). It recorded no approval and no findings.
- Checks on `62f662d` at observation: 7 check runs, 5 queued, 2 skipped. None had completed.

**Base movement**

- `main` moved from `b2b07f9` to `3e74fc2` ("[DRAFT] Complete HumanGate independent human review functions (#2365)"). It merged at 06:36:29Z by the same account, with zero recorded reviews. This note does not review #2365's content.

**Repository configuration observed**

- Ruleset `main-protection` (id 27357206) is `active`, with no bypass actors. Its effective rules are: deletion, required linear history, pull request with 0 required approving reviews, no required reviewers, no code-owner review, copilot code review, and code quality at all severities.
- The effective rules include no required status-check rule.
- Classic branch protection on `main` is not configured (`Branch not protected`).

**What this establishes and does not**

- The merge was permitted by the repository configuration as it stands. Required CI did not block it, because no status check is required.
- It does not establish intent. Neither the PR description nor the evidence note asked for a merge. Both required independent review.
- It does not establish that the MongoDB 9.0 integration works. No completed CI run existed on `62f662d` at observation.

**Corrections to this note**

- The "not merged" statements in §1 and §8 were correct when written. They are superseded by this section.
- The CI status for `62f662d` is not established.

**Open items (not decided here)**

1. Exact-SHA CI results for `62f662d`, read from completed runs.
2. Independent review of the content of #2366 and #2365 by a reviewer other than the account that merged them.
3. A decision on whether the `main-protection` ruleset should require approving reviews and named required status checks. This is a governance decision for the repository owner.
4. Investigation of how the merge path was taken. The facts above are recorded, but they do not establish why.

**Release status:** not cleared. No deployment is established. No `Push Deploy - Netlify` run was dispatched. No production database change was made.
