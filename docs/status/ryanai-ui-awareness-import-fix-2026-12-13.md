# RyanAI UI-awareness collaboration import fix (2026-12-13)

Status: draft PR, not merged. Evidence date: 2026-12-13. Base commit: `79e8c4eb93b303c01a55f526c2ccdbe4bb09c191` (main, PR #2086).

## Scope

Fixes one confirmed compile-time defect that fails the frontend verification gate at the base commit: two pages call `publishRyanAiCollaborationEvent` without importing it from `src/lib/uiAwareness.ts`.

This is a narrow fix. It does not close the wider readiness gaps listed under Non-goals.

## Evidence of the defect (observed, not inferred)

Failed-step log of `RyanAI Frontend Verification Gate`, run `48949419460` at `79e8c4e`, fetched with `gh run view --log-failed`:

- `src/pages/DarksideCopilot.tsx(59,7): error TS2304: Cannot find name 'publishRyanAiCollaborationEvent'.`
- `src/pages/PAAgent.tsx(117,11): error TS2304: Cannot find name 'publishRyanAiCollaborationEvent'.`
- Process exited with code 2. These are the only three error lines in that log.

Local grep at `79e8c4e` confirmed the helper is exported from `src/lib/uiAwareness.ts` (line 183) and that neither page imports it.

## Changes

| Path | Change |
| --- | --- |
| `src/pages/DarksideCopilot.tsx` | Add `import { publishRyanAiCollaborationEvent } from '@/lib/uiAwareness';` (+1 line) |
| `src/pages/PAAgent.tsx` | Add the same import (+1 line) |
| `scripts/ui-awareness-import-contract.node-test.mjs` | New dependency-free static regression guard (red, then green) |
| `package.json` | New script `test:ui-awareness-contract`; the long `test` chain is unchanged |
| `docs/status/ryanai-ui-awareness-import-fix-2026-12-13.md` | This note |
| `.gitignore` | `.gitignore` is an allowlist (`*` then `!` entries). Adds narrow `!` entries for the new test, `docs/`, `docs/status/` and this note only. Unrelated new docs stay ignored (checked with `git check-ignore`). |

## TDD record (commands actually run)

Red, before the source change:

    node --test scripts/ui-awareness-import-contract.node-test.mjs
    # tests 2 / pass 1 / fail 1
    # DarksideCopilot.tsx calls publishRyanAiCollaborationEvent() without importing it from lib/uiAwareness
    # PAAgent.tsx calls publishRyanAiCollaborationEvent() without importing it from lib/uiAwareness

Green, after the two import lines:

    node --test scripts/ui-awareness-import-contract.node-test.mjs
    # tests 2 / pass 2 / fail 0

Call-shape check by reading source: the pages pass `collaborator` (`'copilot'` / `'pa-agent'`), `phase` (`'observation'`) and `summary` (string). These match `RyanAiCollaborator`, `RyanAiCollaborationPhase` and `Omit<RyanAiCollaborationEvent, 'id' | 'occurredAt'>` in `src/lib/uiAwareness.ts`.

## Not run (and why)

- `tsc -p tsconfig.app.json --noEmit`, `vitest`, `eslint`, `vite build`, Docker builds: not run. There is no `node_modules` in this workspace, and package installs are disabled for this session. The typecheck result for this change is therefore inferred from the CI log and the call-shape check, not observed.
- CI ran on the pushed head after the push. See "CI observed after push" below.

## CI observed after push (head `a8b62b4`, draft PR #2087; read-only GitHub API queries)

- `RyanAI Frontend Verification Gate` (run `49068101006`): the typecheck no longer reports TS2304 for the two pages. The gate still fails in `Frontend environment and health contract tests`: `src/pages/PhoneLinkWorkspace.test.tsx` ("PhoneLink account-scoped requests") fails with `Expected control was not found.` That test has no import path to the changed files. At base the tests step was skipped because typecheck failed first, so this failure was not observable there.
- `CI - Build, Test, and Integrate` (run `49068100999`): 49 TypeScript errors, all in `src/lib/uiAwareness.ts` (`window`, `HTMLElement` and related DOM types), reported by the API typecheck. Base run `48949419354` shows the same 49 errors, so this predates this PR. Cause: `tsconfig.server.json` sets `"lib": ["ES2022"]` (no DOM), while `src/server/launcher.ts` and `src/agent/invoke.ts` import types from `lib/uiAwareness`.
- Not fixed by this PR. Decision needed for the API typecheck: (a) add the DOM lib to `tsconfig.server.json`, or (b) move the server-used types out of `uiAwareness.ts` into a DOM-free module.
- Other failing runs on the head, not investigated in this PR: Agent API Regression Tests (`49068100966`), Database Schema Validation (`49068101004`), Docker CI - Build and Scan Only (`49068101041`), Android - Build RyanAI APK (completed failure; also failed at base).
- Overall: this PR is not green. It removes one failure and exposes the next two.

## Live CI state at the base commit (read-only GitHub API query, 2026-12-13)

Workflow runs for `79e8c4e`: 26 total, 11 success, 15 failure. This does not match the "7 / 19" figure in the 2026-12-13 readiness report, so the report's count should not be relied on without re-checking.

Failed workflows at `79e8c4e`: RyanAI Self-Patch CI/CD Audit; Agent API Regression Tests; Docker CI - Build and Scan Only; CI - Build, Test, and Integrate; AI Inspector & Audit; Desktop - Build Tauri Installers; Codacy Security Scan; Database Schema Validation; Android - Build RyanAI APK; RyanAI Frontend Verification Gate; Container Security Scan; Validate Docker Images; CI execution completeness.

Only the frontend typecheck failure is addressed by this PR. The others are unchanged and unverified here.

## Non-goals

- Duplicate `memory_entries (user_id, key)` reconciliation. This needs data inspection and an approved staging plan; it is not changed here.
- Prisma migration ledger, notification validation, and queue/integration dry-run failures.
- Production Supabase access, MongoDB index reconciliation, Neon baseline verification.
- Branch protection, required status checks or approval rules. The live ruleset weakening noted earlier is not changed here.
- The four non-Netlify deployment-provider status failures. Per the Netlify-only contract they are not release blockers and are not retried.
- Live three-brain inference, PA/AgentRun end-to-end execution, Observer verification, authenticated cross-device event transport, Android and desktop runtime checks.

## Risks and rollback

- Risk: low. The change adds two import lines and a static test. It alters no runtime logic and no data.
- Rollback: revert the commit on this branch, or close the draft PR.

## Next actions

1. CI on the PR branch must reach a terminal result for the exact head SHA, including `RyanAI Frontend Verification Gate`.
2. Independent human review is required before any merge. This change must not be self-merged.
3. Deployment remains governed by the separate manual Netlify release workflow and is out of scope here.
