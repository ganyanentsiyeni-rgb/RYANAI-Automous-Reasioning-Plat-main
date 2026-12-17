# Historical CI fix snapshot: vitest collection of a node:test file

Audit date: 2026-12-12
Repository: ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main
Base commit: `14ed06dcf564ee36923d54b9a350d6ac9a79bbc0` (main, "Fix MongoDB driver contract and artifact overlay export (#2074)")
Branch: `fix/vitest-exclude-node-test-reconcile-2026-12-12`
Scope: one config patch and this evidence note, from a focused branch and draft PR.

This is a historical snapshot tied to base `14ed06d`. It is not evidence of current main, release readiness, or production health. No production migrations, deployments, provider calls, credential changes, database writes, or infrastructure mutations were performed.

## Observed failure on the base commit

Exact-head run evidence for `14ed06d`, read from the GitHub Actions API:

| Run | Workflow | Conclusion | Job |
| --- | --- | --- | --- |
| 48872746156 | Agent API Regression Tests | failure | 150293313631 "Test agent API contracts" |
| 48872746150 | CI - Build, Test, and Integrate | failure | 150293313684 "Validate (typecheck, lint, test, build)" |

The vitest run in job 150293313631 reported:

- `Test Files  6 failed | 379 passed | 4 skipped (389)`
- `Tests  6 failed | 2883 passed | 13 skipped (2902)`
- `Failed Suites 1`: `scripts/ci/reconcile-supabase-migration-history.test.mjs` failed with `No test suite found in file`.

The one suite-level failure is the target of this patch. The six failed tests are separate assertion failures and are not addressed here (see "Not fixed").

## Root cause

`scripts/ci/reconcile-supabase-migration-history.test.mjs` is a Node-native test file. It imports `node:test`. `vite.config.ts` lists every other node:test file in the vitest `exclude` array, with a comment that names its real runner. This file was missing from that list, so vitest collected it and found no vitest suite.

The file is still executed where it belongs. `.github/workflows/supabase-agent-run-staging.yml` runs `node --test scripts/ci/reconcile-supabase-migration-history.test.mjs` at lines 60 and 157. That workflow was not changed.

## The patch

One file changed, two lines added (`vite.config.ts`):

- Adds `'scripts/ci/reconcile-supabase-migration-history.test.mjs'` to the vitest `exclude` array, with a comment that points to the `node --test` runner in the Supabase workflow.

No test assertions, no workflow, no migration, and no production configuration changed.

## Verification actually run

| Command or check | Result |
| --- | --- |
| `gh api .../actions/runs?head_sha=14ed06d...` (read-only listing) | Succeeded and returned 22 runs. `gh auth status` reports the `GH_TOKEN` as invalid, so `gh` writes were not attempted. |
| `gh api .../actions/jobs/<id>/logs` for jobs 150293313631 and 150293313684 | Succeeded. Used to read the failure detail above. |
| `git clone --depth 1` of the repository | Succeeded at `14ed06d`. |
| `node --test scripts/ci/reconcile-supabase-migration-history.test.mjs` in the clone | Failed with `ERR_MODULE_NOT_FOUND: Cannot find package 'pg'`. This is environmental: the sandbox has no `node_modules`. |
| Same test in a scratch copy with a stub `pg` module (only the two files copied, no repository changes) | 8 of 8 passed. The assertions are valid, so excluding the file from vitest hides no failing logic. |
| TypeScript syntactic parse of the edited `vite.config.ts` | 0 diagnostics. |
| `git diff --stat` | `vite.config.ts | 2 ++`, one file, two insertions. |

## Not run

- `vitest run` (no `node_modules`; dependencies cannot be installed in this sandbox).
- Full test suite, lint, typecheck, and `vite build`.
- The exact-SHA CI run for the candidate commit. The PR's required checks have not been observed yet.
- Human review. None is recorded.

## Not fixed

These six tests still fail on `14ed06d`. Each needs its own investigation:

1. `src/lib/phoneLinkQr.test.ts`: canonical pairing-URL symbol hash mismatch.
2. `src/pages/PhoneLinkWorkspace.test.tsx`: native device-token inbox events not rendered.
3. `src/server/comms/index.test.ts`: interrupted reply finalization returns 503 where 200 is expected.
4. `src/server/comms/twilioStatusCallback.test.ts`: owner approval on an unbound inbound automated reply returns 400 where 202 is expected.
5. `src/server/comms/twilioStatusCallback.test.ts`: provider callback returns non-success when the PhoneLink inbox is unavailable.
6. `src/server/routes/phoneLink.test.ts`: inbox events are not filtered against device capability scopes.

Merging this patch does not make the API regression job green. It removes one of the seven failing units from the vitest run.

## Risks and rollback

- Risk: a future node:test file in `scripts/` could be excluded from vitest without a runner. The comment and the exclude-list convention mitigate this; no automated check was added.
- Risk: none for runtime behavior. The change only affects which files vitest collects.
- Rollback: revert the single commit on the branch. No data, schema, or deployment state is involved.

## Observed, out of scope

- A patch file, `0001-Fix-validation-scripts-and-add-inventory-contract-te.patch`, is tracked at the repository root. It is a historical artifact and was left untouched.

## Non-goals

- Not a release readiness assessment.
- Not a fix for the six failing tests above.
- Not a change to the Netlify release gate, branch protection, or the `PUSH DEPLOY` workflow.
- Not an authorization to merge. Independent human review is required before merge.
