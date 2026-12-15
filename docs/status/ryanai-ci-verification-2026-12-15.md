# RyanAI CI blocker repair and evidence — 15 December 2026

**Snapshot date:** 15 December 2026.
**Base:** `main` at `bfab9ecc0b6887d10f549406837d394beb36fbf2` (the SHA in the attached full-systems report).
**Branch:** `fix/release-blockers-2026-12-15`.
**Status of this document:** dated evidence snapshot. It records what was run and observed in this change. It is not a claim that CI is green, that a release is cleared, or that any runtime path works.

This document records only commands actually run and results actually observed.

---

## 1. Scope

**In scope**

- Reproduce the observed failures on `bfab9ec` and repair the two that are local to repository contracts:
  - the audiobook migration URL contract (`docker-local-stores-contract.node-test.mjs`);
  - the Docker CI teardown and the artifact-manifest required-file inventory.
- Add regression tests for each repaired failure.
- Record the remaining blockers and the decisions that need a human.

**Explicit non-goals**

- No change to production source, readiness logic, AgentRun, providers or Comms.
- No change to migration history, `prisma/schema.prisma`, or any migration file. No `db push`, reset or baseline was run.
- No change to GitHub Actions required checks, branch protection, rulesets or Codacy configuration. No suppression was added.
- No secret was created, read or changed. Scratch credentials were generated only for local `docker compose config` and kept outside the repository.
- No merge, auto-merge, deploy, `PUSH DEPLOY`, or production database write.

---

## 2. CI state observed on `bfab9ec`

Source: `gh run list` and `gh run view --log-failed` against `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`, filtered to `headSha = bfab9ec`.

| Workflow | Run ID | Observed conclusion |
|---|---|---|
| CI - Build, Test, and Integrate | 49360391904 | failure |
| Docker CI - Build and Scan Only | 49360391943 | failure |
| Codacy Security Scan | 49360391983 | failure |
| CI execution completeness | 49360392084 | failure |
| RyanAI Self-Patch CI/CD Audit | 49450050189 | failure (newer run; not examined) |
| Agent API Regression Tests | 49434330944 (newer) and 49360392047 | success |
| Validate Docker Images | 49360392088 | success |
| Desktop - Build Tauri Installers | 49360392010 | success |
| Netlify-only hosting and Docker boundary | 49360391998 | success |
| Supply Chain Provenance (ART-201) | 49360391981 | success |
| Software Bill of Materials (SBOM) | 49360392091 | success |
| Secret Scanning (TruffleHog) | 49360391997 | success |
| Security - Scan and Audit | 49360391750 | success |
| CodeQL Security Analysis | 49360391958 | success |
| Database Schema Validation | 49360391979 | success |
| Disposable Prisma and pgvector Upgrade Test | 49360391994 | success |
| Container Security Scan | 49360391908 | success |

Of the failed runs, only the logs of `CI - Build, Test, and Integrate`, `Docker CI - Build and Scan Only` and `Codacy Security Scan` were read in detail. `CI execution completeness` and `RyanAI Self-Patch CI/CD Audit` were observed as failed, but their logs were not examined.

---

## 3. Root causes and repairs

### 3.1 Audiobook migration URL contract (observed in CI run 49360391904)

- **Observed:** `explicit three-store startup migrates local audiobook storage before API readiness` failed.
- **Cause:** the assertion rejected any `${` in `migrate-audiobook`'s URL. That URL legitimately interpolates the local `AUDIOBOOK_DB_PASSWORD`. The intended invariant is that no hosted override such as `AUDIOBOOK_DATABASE_URL` or `NEON_DATABASE_URL` is interpolated.
- **Repair:** the test now replaces the local password interpolation with a placeholder and then requires no remaining `${`. Hosted-override interpolation still fails the test; the local password does not.
- **Reproduced locally:** `node --test scripts/docker-local-stores-contract.node-test.mjs` failed at line 87 with `expected: false, actual: true` before the change.

### 3.2 Readiness step label (observed in CI run 49360391904)

- **Observed:** `Docker CI boots all three local database targets…` failed.
- **Cause:** the test searched the joined `run:` scripts for the step label, but the label is the step's `name:` field.
- **Repair:** the test now asserts that a step with that exact name exists. The workflow step name is unchanged.
- **Reproduced locally:** failed at line 114 before the change.

### 3.3 Teardown and failure logs omit optional-store profiles (Problem B)

- **Observed:** Docker CI run 49360391943 logged `service "api" depends on undefined service "mongodb": invalid compose project` and `… "audiobook-postgres": …`.
- **Cause:** the overlay `docker-compose.local-stores.yml` makes `api` and `comms` depend on profile-gated `audiobook-postgres` and `mongodb`. Teardown and log commands ran without `--profile optional-stores`, so Compose rejected the project. Because `rm -f .env` followed `down` in the same `set -e` shell, scratch credentials were not removed after a failed teardown.
- **Repair:** teardown and failure logs now pass `--profile optional-stores --profile migrations`. Teardown runs under `set +e`, always removes `.env`, and then exits with the teardown status.
- **Reproduced and verified locally** with CI-style generated credentials and `docker compose config`:
  - without the profiles: exit 1, `service "api" depends on undefined service "audiobook-postgres": invalid compose project`;
  - with `--profile optional-stores --profile migrations`: exit 0.
- **Regression test:** `Docker CI cleanup and failure logs select the optional-store profiles…` (new; red before the change, green after).
- Runtime teardown is not verified here because no Docker daemon is reachable from this environment.

### 3.4 Artifact manifest requires a workflow the repository no longer contains (observed in CI run 49360391943)

- **Observed:** `Error: Required RyanAI artifact is missing: topology/.github/workflows/docker-publish.yml`.
- **Cause:** the legacy manual GHCR publishing workflow has been removed. Three governance checks already assert that it stays absent (`netlify-only-hosting-contract`, `docker-provider-isolation`, and the absent `.disabled` variant). `Dockerfile.ryanai_artifact` never copies it. The manifest generator and the bundle validator still required it, so they could never pass.
- **Repair:** the stale entry is removed from `requiredFiles`, from the `supply_chain` component, and from `validate-ryanai-artifact-bundle.mjs`. Validation of every remaining required path is unchanged. A new inventory test (`scripts/artifact-manifest-inventory.node-test.mjs`) requires each required bundle path to be copied by `Dockerfile.ryanai_artifact` and each workflow named by the artifact tooling to exist in the repository.
- **Reproduced with the real generator:** on a synthetic bundle, the `HEAD` generator exits 1 with the same message as CI. The repaired generator exits 0 (166 files, `commit_sha` set to the exact SHA, `provenance_status: exact-source-sha`, `supply_chain` = 2 files).
- **Governance consequence:** see decision D2 in section 5.

---

## 4. Verification run in this change

| Command | Result |
|---|---|
| `node --test scripts/docker-local-stores-contract.node-test.mjs` (before) | 6 pass, 2 fail (lines 87 and 114), matching CI |
| `node --test scripts/docker-local-stores-contract.node-test.mjs` (after the assertion fixes, before the workflow fix) | 8 pass, 1 fail (the new cleanup regression test) |
| `node --test scripts/docker-local-stores-contract.node-test.mjs` (after all fixes) | **9 pass, 0 fail** |
| `node --test scripts/artifact-manifest-inventory.node-test.mjs` (before) | 0 pass, 2 fail (`docker-publish.yml`) |
| `node --test scripts/artifact-manifest-inventory.node-test.mjs` (after) | **2 pass, 0 fail** |
| `node --test scripts/netlify-only-hosting-contract.node-test.mjs` | 7 pass, 0 fail |
| `node --test scripts/docker-provider-isolation.node-test.mjs` | 5 pass, 0 fail |
| `node --test scripts/docker-up-contract.node-test.mjs` | 9 pass, 0 fail |
| `node scripts/validate-github-workflows.mjs` | exit 0, `PASS 78 GitHub workflow files validated` |
| `node --check` on the two edited artifact scripts | syntax ok |
| `create-ryanai-artifact-manifest.mjs` on a synthetic bundle, `HEAD` version | exit 1, `docker-publish.yml` missing |
| `create-ryanai-artifact-manifest.mjs` on the same synthetic bundle, repaired version | exit 0, manifest and `SHA256SUMS` written to a scratch directory |
| `docker compose config` with the teardown profiles (CI-style generated credentials) | exit 0; without profiles: exit 1 |

The synthetic bundle was assembled in a scratch directory from repository sources laid out as `Dockerfile.ryanai_artifact` lays them out. Build outputs under `api/`, `web/` and `mcp/` were placeholders, because `npm ci` and the Docker build cannot run from this environment. The generator checks presence and hashes only, so this exercises its inventory and component logic, not the built artifacts.

**Not run:** the full `npm test` and `validate` chains; Vitest suites; Docker image builds; the artifact-export Docker stage; Prisma migration against any database; the three-store runtime readiness probe; AgentRun end-to-end; frontend, desktop and Android functional checks.

---

## 5. Decisions required before further implementation

### D1 — Prisma P3005 on the local disposable PostgreSQL (implemented for the local stack only; owner-approved 15 December 2026)

- **Decision status (15 December 2026):** the repository owner approved the implementation as it stands on `main`, for the non-production path only. Option 1 below remains the recommended long-term fix and is not approved for implementation. No independent reviewer sign-off is recorded for this change.
- **What was implemented:** option 2 below, scoped to the non-production branch of `src/db/migrate.ts` (`NODE_ENV !== 'production'`, which the compose `migrate` service uses). Before `prisma migrate deploy`, the runner checks for the exact bootstrap-only state: `auth.users` exists, `public._prisma_migrations` does not, and `public` has no tables. Only in that state it runs `prisma migrate resolve --applied 20261014000000_supabase_platform_baseline`. The marker is no-op SQL (`SELECT 1;`, no DDL, enforced by a contract test). The production branch is unchanged and never records the marker.
- **Why this option and not option 1:** my earlier recommendation was option 1 (narrow the datasource schemas). The reply "Yes please" did not choose between the options, so I proceeded with the repo's own disposable-job procedure (`prisma-pgvector-upgrade.yml` runs the same `migrate resolve` before `migrate deploy`). Option 1 remains the better long-term fix if the owner prefers it, and it still needs a fresh-database prototype.
- **Why not a compose `command:` override:** the image CMD runs `scripts/verify-node-ca.sh` before the runner. Overriding `command:` would bypass that wrapper, so the guard lives in the runner.
- **Evidence actually observed:**
  - Strict guard verified on local PostgreSQL 16.15: `t` on a database built from `scripts/docker-init/01-supabase-auth-compat.sql` with no ledger; `f` after a `_prisma_migrations` table exists; `f` on an empty database.
  - `node --test` passes 11/11 in `scripts/docker-local-stores-contract.node-test.mjs`, including the new ordering test. A mutation that moved the baseline call after `migrate deploy` made that test fail, then the file was restored byte-for-byte.
  - `scripts/artifact-manifest-inventory.node-test.mjs` 2/2 and `scripts/docker-up-contract.node-test.mjs` 9/9 pass.
  - Type-check of `src/db/migrate.ts` reports no errors on the new code. The sandbox lacks `@types/pg`, so five errors on pre-existing lines are environmental.
- **Not run here:** the Prisma CLI, Docker daemon and `pg` are not installed in this sandbox. The runner has not been executed end to end. The proof is the Docker CI and the disposable Prisma job on this branch.
- **Risk:** the non-production path runs against any database the runner is pointed at. On a non-empty database that matches the bootstrap shape, the marker is recorded. That is the state the baseline header describes, and it contains no DDL.
- **Original analysis (before implementation):**
- **Observed (CI run 49360391943):** `Datasource "db": PostgreSQL database "ryanai_db", schemas "auth, public"`, then `75 migrations found in prisma/migrations`, then `Error: P3005 The database schema is not empty`.
- **Likely cause:** `prisma/schema.prisma` declares `schemas = ["public", "auth"]`. The Compose bootstrap (`scripts/docker-init/01-supabase-auth-compat.sql`) creates `auth.users` and `auth.uid()` before migrations run. Prisma therefore sees a non-empty schema with no `_prisma_migrations` history. This is consistent with the log, but was not confirmed by running Prisma against a database here.
- **Why not fixed here:** the repair changes either the migration-history contract or the datasource schema contract. `AGENTS.md` requires explicit approval for that, and forbids `db push`, reset or edited historical migrations to conceal drift.
- **Options:**
  1. Limit the datasource `schemas` so the migration engine does not see the Supabase-owned `auth` schema. Two migrations reference `auth.*` (`20261102123000_supabase_auth_identity_bridge`, `20261119160000_align_supabase_shared_schema`), so this must be proven on a fresh disposable database. It also changes a deliberate comment in `prisma/schema.prisma` about introspecting Supabase FK targets.
  2. An explicit, approved baseline recorded in migration history. This should be reserved for databases that already contain the schema, not for the disposable CI database.
- **Recommendation:** option 1, prototyped on a disposable CI database only, with all 75 migrations applied to a fresh database and the two `auth.*` migrations succeeding. Requires the owner's approval first.

### D2 — Retire the artifact requirement for `docker-publish.yml` (implemented; owner-approved 15 December 2026; reviewer sign-off not recorded)

- **Why this is a governance change:** the requirement that was removed belonged to ART-202 ("Signed manifest and immutable API digest … GHCR digest attestation"). The publishing workflow it required is deliberately absent under the Netlify-only policy, and the existing `netlify-only-hosting-contract` test enforces that absence.
- **What remains required for supply-chain evidence:** the SBOM workflow and the supply-chain provenance workflow are still required, and still present.
- **Decision status (15 December 2026):** the repository owner approved the retirement of ART-202's GHCR publish and digest-attestation portion under the Netlify-only policy. Independent reviewer sign-off is still required and is not recorded.
- **Register update:** both ART-202 rows in `docs/compliance/RYANAI_ARTIFACT_REGISTER.md` and `docs/CI-CD_githubworkflows/RYANAI_ARTIFACT_REGISTER.md` now state that the GHCR publish step is retired under D2 (15 December 2026). The retirement is not reversed.

---

## 6. Remaining blockers (not addressed here)

- **Codacy Security Scan** (run 49360391983): 233 issues, 18 errors. The observed breakdown was 17 Semgrep errors and 1 Trivy error, plus a Checkov tool-spawn error (`spawn checkov ENOENT`). Triage is not started; no rule, suppression or threshold was changed.
- **Image vulnerability scans:** the report's claim that several image scans failed was not re-verified here. Individual Trivy findings still need review before deciding whether each is an application, base-image or policy-threshold issue.
- **Three-store runtime readiness** (`/readyz` with PostgreSQL, audiobook PostgreSQL, MongoDB, Redis, AgentRun queue and PA runtime): not established by any observed run on `bfab9ec`.
- **AgentRun end-to-end, provider routing for the primary, secondary and logic brains:** not verified.
- **Frontend functional verification** (authentication, dashboard, agent modes, Comms, PhoneLink, audiobook, settings): not verified.
- **Android APK:** not verified. Memory from 14 December records the Firebase secret as an owner action.
- **Open Dependabot PRs** (#2117–#2125 in the report): not re-observed here.

---

## 7. Release state

- No production deployment. No `PUSH DEPLOY`.
- No production database migration. No hosted database write.
- No merge of this branch. It is intended as a draft pull request for human review.
- No secret created, rotated or read.
- The release gate remains closed.
