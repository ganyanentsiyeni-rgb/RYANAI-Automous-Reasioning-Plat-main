# RyanAI CI repair and evidence — 24 December 2026

**Snapshot date:** 24 December 2026.
**Base:** `main` at `cd9cab9897154dd4d62c73fed060c59dae89dc72` (`[Draft] Repair backend CI contracts and PA continuation fixtures (#2326)`).
**Branch:** `fix/ci-repairs-2026-12-24`.
**Status of this document:** dated evidence snapshot. It records what was run and observed in this change. It is not a claim that CI is green, that a release is cleared, or that any runtime path works. Nothing in this change has been merged, deployed, or dispatched to `Push Deploy - Netlify`.

This document records only commands actually run and results actually observed. Where a result was reasoned from source rather than executed, it is labelled that way.

---

## 1. Scope

**In scope**

- Repair the CI failures on `cd9cab9` that are defects in test expectations, a stale policy pin, a lifecycle/install flag, or a code/schema mismatch with an existing migration.
- Align the release control-plane document with the independent-human-review rule in `AGENTS.md`.
- Record each remaining failure with its observed evidence and the decision it needs.

**Explicit non-goals**

- No change to any existing migration, `prisma/schema.prisma`, Supabase grants, Comms authorization, readiness logic, providers, or the Netlify/Docker release path.
- No change to GitHub Actions required checks, branch protection, rulesets, or Codacy configuration.
- No secret was created, read, or changed.
- No merge, auto-merge, deploy, `PUSH DEPLOY`, or production database write.
- The Hono update in PR #2328 is not included. Hono is a transitive dependency (`4.13.16` in the lockfile) and that bump belongs to #2328.

---

## 2. CI state observed

Source: `gh run list` and `gh run view --log-failed` against `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`. The `gh` token was reported invalid in this sandbox; read access still returned data.

Push runs on the current head `cd9cab9`:

| Workflow | Run ID | Failed job(s) observed | Root cause observed |
|---|---|---|---|
| CI - Build, Test, and Integrate | 50968875579 | Validate (typecheck, lint, test, build); Issue 435 migrations and attachment security | Mongo 8.0 assertion (Validate); RLS/grant assertions and a PA continuation constraint error (Issue 435) |
| Docker CI - Validate Compose | 50968875525 | Validate local Compose configuration | Mongo 8.0 assertion |
| Docker Build | 50968875394 | Build workflows-service | `npm ci --omit=dev` against the root lockfile fails on the OpenTelemetry peer conflict |
| AI Inspector & Audit | 50968875467 | Inspect release quality | HIGH `INSTALL_PUPPETEER`: `puppeteer@26.3.0` has no matching pinned `allowScripts` decision |
| CI execution completeness | 50968875435 | (gate) | Required contexts `missing`, `failed` or `queued`; largely downstream of the above |
| Codacy Security Scan | 50968875440 | (analyzer install) | Analyzer tools reported missing and attempted install; not triaged here |

Other observations from the same runs: the `Integration and end-to-end checks` and `PostgreSQL 19 compatibility` jobs are `missing`, consistent with being skipped behind the failing `Validate` job. Several required contexts were still `queued` at observation time, so no conclusion is claimed for them.

---

## 3. Changes made

Each change is mapped to the observed failure it addresses.

1. **MongoDB driver pin (test expectation).** `package.json` and `package-lock.json` both declare `mongodb` `7.10.1`. `scripts/mongodb-driver-security.node-test.mjs` still asserted `^7.10.0`, `7.10.0` and the `7.10.0` tarball. Expectations updated to `7.10.1`. The manifest and lockfile are unchanged.

2. **MongoDB image (test expectation).** `Dockerfile.database` specifies `FROM mongo:9.0 AS mongodb`. Two contract tests still asserted `mongo:8.0`: `scripts/ci/docker-topology-contract.node-test.mjs` and `scripts/docker-local-stores-contract.node-test.mjs`. Both updated to `mongo:9.0`. `.github/workflows/agent-regression.yml:66` still uses `mongo:8.0` as a CI service image; it is not asserted by any test and was left unchanged (see §5).

3. **workflows-service install (build flag).** `workflows-ryanai/Dockerfile` runs `npm ci` against the repository-root lockfile, whose OpenTelemetry packages conflict under strict peer resolution. Every other `npm ci` in the repository, including the root `Dockerfile` for the same lockfile, uses `--legacy-peer-deps`. Added that flag to both the builder and runner `npm ci` lines. The runner stage declaration, which `scripts/docker-provider-isolation.node-test.mjs` checks, is unchanged.

4. **HumanGate continuation status (code/schema mismatch).** The migration `prisma/migrations/20261218160000_pa_human_gate_continuations/migration.sql` constrains `status` to `pending`, `claimed`, `completed`, `closed`, `failed`. The worker (`src/server/comms/paHumanGateContinuationWorker.ts`) and its tests and integration script wrote and asserted `processing`, which the constraint rejects (SQLSTATE 23514, `pa_human_gate_continuations_status_check`). Consequence: every claim against the migrated schema would fail. The worker now uses `claimed`, the state the migration defines as the claimable/in-flight state. No migration was edited and no DDL was added.

5. **AI Inspector lifecycle policy (pinned decision).** `package.json` `allowScripts` pins `puppeteer@26.1.0: false`, while the lockfile resolves `26.3.0`. The inspector accepts only an exact-version decision, so the locked version has no decision and is reported HIGH. Replaced the pin with `puppeteer@26.3.0: false`. This is a deny decision: Puppeteer's install script stays disabled. Puppeteer has no references under `scripts`, `src`, `test` or `tests`. This is a lifecycle-script policy change and is flagged for human review (§6).

6. **Release governance document (alignment).** `docs/release-control-plane.md` said no second-person reviewer is part of the active release path. `AGENTS.md` requires independent human review on every PR and before any release. The document now states that requirement and says the workflow does not itself enforce or record it. No release gate was weakened or removed.

7. **This evidence note.**

---

## 4. Verification actually run

| Command | Result |
|---|---|
| `node --test scripts/mongodb-driver-security.node-test.mjs` | 1 of 1 passed |
| `node --test scripts/ci/docker-topology-contract.node-test.mjs` | 21 of 21 passed (baseline before change 2: 20 of 21, failing on `mongo:8.0`) |
| `node --test scripts/docker-provider-isolation.node-test.mjs` | 5 of 5 passed |
| `node --test scripts/human-gate-schema-contract.node-test.mjs` | 7 of 7 passed |
| `node scripts/ai-inspector-audit.mjs` | exit 0; no HIGH or CRITICAL findings (baseline: HIGH `INSTALL_PUPPETEER`, exit 1, per the CI log) |
| `node -e "JSON.parse(...)"` on `package.json` | valid JSON |
| `node --check` on `scripts/test-pa-human-gate-continuations.mjs` | passed |

**Not run in this sandbox** (`npm` installs are blocked here, and Docker and a Supabase/PostgreSQL stack are unavailable):

- Vitest, including `src/server/comms/paHumanGateContinuationWorker.test.ts`.
- `scripts/test-pa-human-gate-continuations.mjs` against PostgreSQL.
- `scripts/docker-local-stores-contract.node-test.mjs` (needs the `yaml` package, which is not installed here).
- Any Docker image build, including the workflows-service image.
- Any Supabase migration reset.

These must be confirmed by CI on the exact PR head SHA before any review or merge decision.

---

## 5. Unresolved failures and decisions required

1. **Issue 435 grants assertions (security-sensitive; not changed).** The job fails on `anon unexpectedly has SELECT on profiles`, `authenticated unexpectedly has INSERT on scan state`, and `corrective migration unexpectedly remains recorded before simulation`. The final migration `supabase/migrations/99999999999999_post_grants.sql` revokes table privileges from `anon` and `authenticated` and grants `authenticated` only `SELECT` on `ryanai_attachment_scans`, and `seed.sql` does not re-grant. The root cause was not identified from source. A candidate explanation is role membership or default ACLs that give these roles table rights despite the revokes. Confirming it needs a live stack: `has_table_privilege` results, `pg_auth_members`, and `pg_default_acl` after `supabase db reset --local`. Changing grants blind was judged unsafe, so none were changed.

2. **Codacy Security Scan.** Reports 104 issues and 18 errors, including analyzer tools reported missing and install attempts. These were not triaged. A Codacy dashboard review is needed.

3. **Comms integration PostgreSQL checks and `Integration and end-to-end checks`.** These are `missing` or skipped behind `Validate`. Their status cannot be assessed until `Validate` passes on the PR head.

4. **CI execution completeness.** Required contexts (`Build api`, `Build web`, `Scan api image`, `Scan web image`, `Validate local Compose configuration`, and others) are `missing` or `queued`. Most should clear once the upstream failures are fixed, but this is not verified.

5. **Mongo CI service image.** `.github/workflows/agent-regression.yml` uses `mongo:8.0` as a service container. Decide whether to align it with `Dockerfile.database` (`9.0`).

6. **Hono.** PR #2328 (`4.13.16` to `4.13.28`) is open and not draft. PR #2327 is marked superseded by #2326 and is still open as a draft. Neither was modified here. #2327 should be closed by a human, and #2328 needs its own review.

7. **Production health, worker and checkpointer.** The CI observer's `agentWorker=true` and `checkpointer healthy` are ephemeral-CI observations, not production evidence. Production worker heartbeat, production health, `eBPFPolicyEnforced=false`, `genXPolicyEngineAvailable=false`, and MCP `unavailable` remain open. This change does not touch them.

---

## 6. Items for independent human review

- **Puppeteer deny pin** (`package.json` `allowScripts`): lifecycle-script policy, per `AGENTS.md`.
- **HumanGate status vocabulary**: the worker now follows the migration rather than the reverse. Confirm that `claimed` is the intended in-flight state, and that no deployed row carries `processing`.
- **workflows-service `--legacy-peer-deps`**: confirm against a Docker build of `workflows-ryanai/Dockerfile`.
- **Release governance doc wording**: confirm that the operator-side review requirement is the intended control.
- **Issue 435 grants**: needs a security owner's review before any grant change.

---

## 7. Evidence and handoff

- Branch: `fix/ci-repairs-2026-12-24`, based on `main` at `cd9cab9`.
- Changed paths: see the PR file list. Source and tests: `src/server/comms/paHumanGateContinuationWorker.ts`, `src/server/comms/paHumanGateContinuationWorker.test.ts`, `scripts/test-pa-human-gate-continuations.mjs`, `scripts/mongodb-driver-security.node-test.mjs`, `scripts/ci/docker-topology-contract.node-test.mjs`, `scripts/docker-local-stores-contract.node-test.mjs`. Build and policy: `workflows-ryanai/Dockerfile`, `package.json`. Docs: `docs/release-control-plane.md`, this note.
- Next action: open a draft PR, let CI run on the exact head SHA, and route it for independent human review. No merge, no `PUSH DEPLOY`.
