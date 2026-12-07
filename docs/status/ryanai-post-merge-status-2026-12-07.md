# RyanAI post-merge status — 7 December 2026

Snapshot taken from GitHub check runs, 05:53–06:01 UTC on 7 Dec 2026. Status below reflects only what was observed at those times. Anything still running at the end of the window is marked as not finished.

Companion documents:

- `docs/status/ryanai-full-status-report-2026-12-07.md`: the full status report, as supplied.
- `docs/status/ryanai-readiness-report-2026-12-07.md`: the readiness patch report from PR #1546.

## Merges

| PR | Merged (UTC) | Merge commit | Notes |
| --- | --- | --- | --- |
| #1546 | 2026-12-07 05:43:48 | `c777ea0` | Redis credential-consistency warning, configurable provider probe deadline, readiness report. |
| #1547 | 2026-12-07 05:47:35 | `7645ed3` (current `main`) | Head `e9aefaf` is a merge of `main` into the same branch, authored by the repository owner's account. Its tree is identical to `c4b392d`, and `7645ed3` has no content difference from `c777ea0`. |

`main` moved between the two merges. The Render configuration audit refused `c777ea0` because it was no longer `main`. That refusal is the gate working as designed.

## CI on current `main` (`7645ed3`)

Snapshot at 06:01 UTC: 36 checks succeeded, 4 were skipped, 1 failed, and 3 were still in progress.

**Passed (selected):**

- `Validate (typecheck, lint, test, build)`. This runs the repository's own typecheck, lint, test and build in CI on this code.
- `Frontend verification (lint, typecheck, tests, secure build)`, in the earlier snapshot for `c777ea0`.
- `Issue 435 migrations and attachment security`.
- `Test agent API contracts`.
- `Generate & Upload SBOMs`.

**Failed:**

- `SBOM, dependency audit and provenance`. `npm audit` reported 8 vulnerabilities: 2 high and 6 moderate. The gate fails on any high or critical finding. The same job also failed on base commit `375f43b`, before PR #1546, so it is not caused by the readiness change.

**Not finished at window end (do not treat as passed):**

- `Audit Render API configuration (read-only)`
- `Codacy Security Scan`
- `CI execution completeness`

On `c777ea0`, these showed: Render audit failed because the commit was no longer `main`; Codacy and CI completeness were cancelled. On base `375f43b`, all four jobs in the table above failed.

## Pre-existing deployment status

On both `375f43b` and `c777ea0`, four Vercel preview/production commit statuses showed failure. This was not re-checked on `7645ed3`.

## What this does not establish

- **Runtime readiness is not verified.** No Docker, API, Redis authentication, auth configuration, provider inference, MCP, agent worker, or end-to-end reasoning check was run as part of this snapshot.
- **Production deployment is not verified.** No provider deployment record or runtime health check exists for `7645ed3`.
- **The release gates are not complete.** Three required-looking checks were unfinished, and one dependency gate failed.

## Open items

1. Update the dependencies flagged by `npm audit` (2 high, 6 moderate) so the SBOM gate can pass on `main`. This needs owner review of the dependency change.
2. Record the final results of `Audit Render API configuration`, `Codacy Security Scan` and `CI execution completeness` on `7645ed3`.
3. Decide the three items in the readiness report: whether `REDIS_PASSWORD` must match `REDIS_URL` in every environment; the `PROVIDER_HEALTH_TIMEOUT_MS` value for local Ollama/Qwen; and the frontend Supabase build variables.
4. Run the runtime verification sequence from the full status report, and record each step with its timestamp.
5. Process note: `e9aefaf` was added to the readiness branch after the PR #1546 push. Its tree is identical to `c4b392d`. Future changes to a branch should be reviewed before a merge.
