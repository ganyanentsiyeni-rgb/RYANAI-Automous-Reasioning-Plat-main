# Historical PR audit — #986–#995

**Repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Audit scope:** PR metadata, changed-file patches, and workflow runs attached to each exact PR head.  
**Mode:** Read-only historical audit. This report does not certify current `main`, live branch protection, hosted services, or production health.

## Executive summary

All ten PR records report merged. All ten exact PR heads had at least one failed workflow run. The batch contains **166 workflow runs: 76 failed, 75 successful, and 15 cancelled**. Individual successful jobs are not equivalent to a fully green required-check set.

| PR | Change | Exact-head workflow runs (failed / successful / cancelled) |
|---|---|---:|
| [#986](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/986) | Deployment-readiness output formatting | 5 / 8 / 0 |
| [#987](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/987) | Trivy action update to v0.36.0 | 8 / 8 / 0 |
| [#988](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/988) | Offline migration dependency suite in CI | 8 / 7 / 1 |
| [#989](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/989) | Fail-closed GitHub PR approval without Gen-X authorization | 9 / 7 / 1 |
| [#990](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/990) | Docker workflow dependency repair | 8 / 7 / 2 |
| [#991](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/991) | Repair corrupted recovery-report implementation | 9 / 7 / 1 |
| [#992](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/992) | Follow-up Admin Resilience TypeScript repair | 6 / 6 / 5 |
| [#993](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/993) | Malformed migration-directory inventory tests | 4 / 7 / 3 |
| [#994](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/994) | Exact-head review gate in main protection workflow | 7 / 7 / 1 |
| [#995](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/995) | Eight-layer application architecture and static audit | 12 / 11 / 1 |

## Findings

### #986 — deployment readiness output

The one-line change appears to replace a newline escape with a double-escaped sequence. In a JavaScript template literal this can print the literal characters `\\n` rather than starting a new line. Confirm the output and restore the intended formatting if the merged source contains the double escape. This is a presentation defect, not an AWS/Azure deployment implementation.

### #987 — Trivy action update

Updates the API and web image scan steps from `aquasecurity/trivy-action@0.28.0` to `@v0.36.0`. This is a CI dependency update; it does not remediate earlier secret exposure or prove that all images are currently scanned successfully.

### #988 — offline migration audit in CI

Adds `npm run test:offline-migration-dependencies` to CI after the read-only Prisma ledger audit. It also inventories every migration directory so malformed identifiers are reported instead of silently excluded. Tests use repository-local fixtures; they do not connect to a database or execute migration SQL.

### #989 — GitHub PR approval fails closed

Removes fabricated `ownerAuthorized: true` and `ownerConfirmed: true` values from the WhatsApp GitHub PR approval path. Approval now fails with `genx_authorization_unavailable` before any database write until an independent Gen-X authorization adapter exists. Rejection remains available and does not authorize a GitHub review.

This is the correct safety posture. The path is intentionally unavailable for approvals until independent authorization is wired and tested.

**Governance discrepancy:** the PR body says draft-only and no merge requested, while GitHub metadata reports merged. Reconcile the PR timeline, merge actor, review history and exact-head approval evidence; do not infer authorization from merged status alone.

### #990 — Docker workflow dependency repair

Removes duplicate `needs` keys and a dangling `validate` dependency, makes image scans depend on the image build matrix, and allows that matrix to run on manual dispatch.

**Release concern:** the publish job now depends on `build-pr`. Verify whether the full validation/security gate is still a prerequisite to image publication. A successful image build alone must not become sufficient authorization to publish. The PR body also says draft-only/no merge while GitHub metadata reports merged; reconcile governance evidence.

### #991 and #992 — Admin Resilience recovery-report repair

#991 consolidates duplicate imports in the recovery route and removes a duplicate, truncated backup-verification implementation. It restores one verifier and connects the route to source-schema/migration artifact inspection.

#992 further consolidates the recovery response and removes duplicate object members. It changes artifact mapping to use a single verification result per backup.

These are repairs to a previously corrupted implementation, not proof that backup artifacts are restorable. Required validation includes server TypeScript build, route/service tests, bounded download behavior, checksum mismatch, interrupted download, malformed manifest, and evidence-incomplete behavior. No production restore or migration was performed.

### #993 — malformed migration-directory inventory

Extracts `migrationDirectoryIds()` and adds tests showing that every directory is inventoried, malformed migration identifiers are retained and non-directory entries are excluded. The offline audit reports malformed identifiers as incomplete. This is a useful regression test; static analysis still does not prove PostgreSQL migration execution compatibility.

### #994 — exact-head review gate

Adds the `Single-owner release gate` as the twentieth required context alongside the nineteen canonical CI/security contexts. It also verifies that the live ruleset read-back includes this independent-review gate and restricts merge methods to squash/rebase with linear history.

**Live state remains unverified:** the PR explicitly states that no workflow dispatch or live ruleset update was performed. The source workflow is not evidence that the live GitHub ruleset was changed.

### #995 — application layer integrity baseline

Adds an eight-layer logical architecture contract and a bounded read-only dependency-topology scanner. It inventories declared roots, source files, relative-import edges, unresolved relative imports and unclassified files. Focused Node tests are wired into `npm run validate`.

The report explicitly treats cross-layer edges as review evidence, not automatic defects. The scanner does not execute code, read environment values, contact services, inspect credentials, run migrations or establish runtime health. This is an architecture inventory, not proof that boundaries are enforced or the system is production-ready.

## Priority follow-ups

1. Verify and correct #986's escaped newline if present in merged source.
2. Inspect #990's final dependency graph to ensure image publishing still requires the full validation/security gate.
3. Verify #991/#992 merged recovery source compiles and the route/service tests cover real byte re-hashing edge cases.
4. Keep GitHub PR approval fail-closed until an independent Gen-X adapter is implemented.
5. Run the offline migration suite and separate it from disposable PostgreSQL fresh-install/upgrade validation.
6. Independently read back the live main ruleset and compare its twenty required contexts, review settings, bypass list and merge methods.
7. Run the application-layer audit and review its findings; do not treat its static baseline status as runtime certification.

## Change and safety boundary

This audit created no source-code repair, database migration, backup restore, provider invocation, deployment, ruleset update, or infrastructure change. The report itself is an audit artifact. It must be reviewed and pass the repository's applicable CI checks before merge.
