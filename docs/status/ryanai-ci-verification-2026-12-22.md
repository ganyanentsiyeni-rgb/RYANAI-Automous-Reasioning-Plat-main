# RyanAI CI contract repairs and evidence — 22 December 2026

**Snapshot date:** 22 December 2026.
**Base:** `main` at `febb17ca0dba48054497113c54fc4812c49b17fa` (HEAD observed when this branch was cut).
**Branch:** `fix/ci-contract-repairs-2026-12-22`.
**Status of this document:** dated evidence snapshot. It records what was run and observed in this change. It is not a claim that CI is green, that a release is cleared, or that any runtime path works.

> **Base mismatch.** The 21–22 December audit reports cite `d00c94c6d9b440af49a3df6d47a3a2dfe69b650e` as main. The HEAD observed here is `febb17c`. Findings from those reports were re-checked against this HEAD in source; CI status was re-read against this HEAD only.

This document records only commands actually run and results actually observed.

---

## 1. Scope

**In scope** — three failures reported in the audit, each repaired at the repository contract level:

1. **Netlify worker contract.** The contract test asserted that `RYANAI_NETLIFY_WORKERS_ENABLED` and `RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED` are set to `true` in the production deploy workflow. The workflow (correctly, per the release policy) sets both to `false`. The test now enforces the disabled state. Workers were **not** enabled.
2. **MCP delegation test.** The first database-health test expected `mongoAtlas.schema` to be `unavailable` when MongoDB is unconfigured. The runtime intentionally reports `application_contract_unverified` (fail-closed, constant), as the adjacent connectivity test already asserts. The test is aligned to the runtime.
3. **PA HumanGate continuation integration.** The test fails with `relation "public.pa_human_gate_continuations" does not exist`. Repository evidence: the disposable Supabase CI stack applies `supabase/migrations/` only, and `.github/workflows/ci.yml` applied two hand-picked Prisma migrations. `20261218150000_durable_human_gate` (creates `human_gates`) and `20261218160000_pa_human_gate_continuations` were never applied to that database. The CI step now applies both committed migrations, in order, before the integration test. **Root cause is inferred from repository configuration; it has not been confirmed against a CI log or a running database.**

**Explicit non-goals**

- No change to production source, readiness logic, AgentRun, providers, Comms or MongoDB runtime.
- No edit to any migration file, `prisma/schema.prisma`, or `supabase/migrations/`. No `db push`, reset, baseline or production migration.
- No secret creation, modification or rotation. `RYANAI_COMMS_TEST_AUTHORIZED` unchanged.
- No background worker enablement.
- No change to MongoDB 8.0 baseline; PR #2312 (MongoDB 9.0) untouched.
- No Netlify deployment, no merge, no direct push to `main`.

---

## 2. Changes

| Path | Change |
|---|---|
| `scripts/netlify-server-contract.node-test.mjs` | Asserts both worker flags are `false --context production`; adds a negative assertion that neither is set to `true`. |
| `src/server/routes/mcpDelegation.test.ts` | `mongoAtlas.schema` expectation for unconfigured MongoDB: `unavailable` → `application_contract_unverified`. |
| `.github/workflows/ci.yml` | In the disposable Supabase migration step, adds `psql -f` for `20261218150000_durable_human_gate` and `20261218160000_pa_human_gate_continuations` (with `ON_ERROR_STOP=1`) ahead of the PA continuation integration test. |
| `.gitignore` | Adds one allowlist line (`!docs/status/ryanai-ci-verification-2026-12-22.md`) following the existing per-note convention. The file ignores everything by default; no other rule changed. |
| `docs/status/ryanai-ci-verification-2026-12-22.md` | This note. |

Diff stat (excluding this note and the `.gitignore` allowlist line): 3 files, 13 insertions, 3 deletions.

---

## 3. Commands actually run and observed results

| Command | Observed result |
|---|---|
| `find . -maxdepth 1 -name '*:*'` (in clone parent) | No output. |
| `git clone --depth 1 https://github.com/ganyanentsiyeni-rgb/ryanai-automous-reasioning-plat-main …` | Exit 0. HEAD `febb17c`. |
| `node --test scripts/netlify-server-contract.node-test.mjs` | 20 tests, 20 pass, 0 fail, 0 skipped. |
| `grep -c "WORKERS_ENABLED true" .github/workflows/deploy-platforms.yml` | `0`. The previous assertion (`… true`) would therefore have failed against this workflow. |
| `python3 -c "yaml.safe_load(open('.github/workflows/ci.yml'))"` | Parsed OK; 5 jobs. |
| `gh api repos/…/commits/febb17c…/check-runs` (read-only) | 10 check-runs listed, all `queued` at snapshot time. `gh auth status` reported an invalid `GH_TOKEN`; the read still returned data. |

---

## 4. Not run, not verified

- **`src/server/routes/mcpDelegation.test.ts` (vitest).** Not run. Dependencies are not installed in this environment and package installs are refused. The edit is a single-line expectation change verified by reading the runtime code at `src/server/routes/mcpDelegation.ts` (line 261, constant `application_contract_unverified`).
- **SQL migrations.** `durable_human_gate` and `pa_human_gate_continuations` were **not executed** against any database in this session. No PostgreSQL instance was started.
- **`scripts/test-pa-human-gate-continuations.mjs`.** Not run.
- **Full CI on this branch.** Not run. The 10 check-runs on the base HEAD were `queued` at snapshot time.
- **Lint, TypeScript, frontend tests, production build.** Not run.
- **Netlify.** No deployment performed or attempted. No Netlify tool is available in this session.

---

## 5. Outstanding, not addressed here

- **Frontend startup assets.** The 30-second buffering clip and the "Hello My Baby" audio are **not present in the repository** (no matching files found under `src/`, `public/` or `scripts/`). They cannot be restored from source. They must be supplied by the owner. No substitute asset was created.
- **Docker topology manifest.** `workflows-ryanai/Dockerfile` exists and both `docker.yml` and `docker-build.yml` reference it. The artifact-manifest mapping in `scripts/create-ryanai-artifact-manifest.mjs` uses a `topology/` prefix. No run log is available here, so this mapping was not changed.
- **MongoDB application schema.** Still fail-closed (`application_contract_unverified`). Producers and consumers for the four unverified collections are not established.
- **Container vulnerability thresholds and Codacy.** Not triaged.
- **PR #2312 (MongoDB 8.0 → 9.0).** Not touched; requires compatibility evidence first.
- **Acknowledgement and Actions Contract v1.0.** Draft only; not implemented here.

---

## 6. Decisions

Owner direction received on 22 December 2026, in this order: decision 1, then decision 2.

1. **Test alignment vs runtime change (MCP delegation). Decided: keep test alignment.** The test expects `application_contract_unverified`, matching the constant runtime value at `mcpDelegation.ts` line 261. The runtime is unchanged. Recorded as an owner decision; it is not a reviewer approval.
2. **Disposable-database migration path. Decided: apply the two Prisma migrations to the disposable CI database** via the existing `ci.yml` step, as implemented in this branch. The Supabase stack migrations are unchanged, so the other migration owner is not affected. Scope is the disposable CI database only. No staging or production database is touched.
3. **Review and merge.** Still open. This branch is a draft. It requires independent human review. No agent merge. Required CI on the exact PR head must be terminal and green before any merge is considered.

---

## 7. Release position

- Production deployment: **not performed; not authorized by this change.** Netlify production promotion requires the manual `Push Deploy - Netlify` workflow on the exact `main` SHA, the explicit `PUSH DEPLOY` input, terminal-green required checks on that SHA, recorded human review, and runtime verification of the deployed revision.
- Background workers: **remain disabled** in the production deploy workflow.

## 8. Next action

Push the branch, open a draft PR, and record the exact-SHA CI results for the PR head in a follow-up evidence note. Do not treat queued or pending checks as passing.
