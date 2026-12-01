# RyanAI release-readiness verification — 2026-12-01

Scope: verifies the 2026-12-01 status report's claims against live state, records gaps the report missed, and records the source repair, which merged to `main` through PR #1234 and its follow-up PR #1236. This document makes no change to any provider, database, branch protection rule, or secret. Nothing here is a deployment or release approval.

Legend: **Verified** = observed by a tool call in this session (time noted). **Not verified** = not checked, with the reason. **Decision** = needs an explicit owner decision before work continues.

## 1. Repository state

| Item | Observed | Status |
|---|---|---|
| Canonical repo | `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`. The push response reported the repo as moved to this capitalised name. | Verified |
| `main` at clone time | `958908689ae485b17427e3952d90af17834ceb54`, `build(deps): bump cross-spawn (#1232)`, committed 2026-12-01T06:46:21Z | Verified |
| Report's `main` SHA | `59a27c6a…` (PR #1218 merge) — **stale**. `main` has advanced past it. | Verified (correction) |
| Open PRs | REST `GET /pulls?state=open` returned `[]` at the time of the 2026-12-01 check. The report listed 7 open PRs (#1210–#1217); those are no longer open. | Verified (correction) |
| Check runs on `main` head at clone time | `Build image for AKS`, `Deploy to Amazon ECS`, `Deploy to AKS` skipped; `Validate configuration files` and `aerial-contract` queued. Most `push` workflow runs were `pending` or `queued` at 06:46–06:50Z. | Verified (snapshot, not a result) |
| `main` after PR #1234 and PR #1236 | PR #1234 merged 2026-12-01T07:05:16Z (merge commit `0b151138b58404ef6c3b114ca19354a719cf6c7e`). Its check runs were still queued, or had been cancelled after the owner's merge commit at 07:04:58Z, when it merged; no CI result was observed for it. PR #1236 merged 2026-12-01T07:13:27Z as squash commit `c55155aec8a20c9226df17dd3e501a974039c6b2`. Parser scan of `src/` at that commit: 0 diagnostics. All 13 CI and security workflow runs on `c55155a` were `pending` at the time of check; the 2 deploy workflows were skipped. | Verified (merge events and parser scan); CI **not** run |
| Automated code review (Codex) on PR #1234, #1236 and #1237 | Each Codex review summary reports `Failed` on its latest head because the usage limit for code reviews had been reached. No code-review result exists for those heads. Observed in PR comments at 07:04Z, 07:13Z and 07:25Z. | Verified (PR comments); **no review result** |
| Default-branch security alerts | GitHub push output reported 2 Dependabot vulnerabilities on the default branch: 1 critical, 1 moderate. Details were not retrieved. | Verified (count only); **Not verified** in detail |

## 2. Source defect on `main` (new finding) and repair

The TypeScript parser reported 16 syntax diagnostics across 5 files on `main` (`958908689`). These are merge-debris defects, not design choices:

- `src/server/comms/httpSmsProvider.ts` — 2 diagnostics: duplicated type aliases and a stray second class header.
- `src/server/comms/index.ts` — 8 diagnostics: a truncated duplicate SMS block, a duplicated `httpSms`/`client` block, a WhatsApp branch that returned 202 without calling a provider, and a stale `provider.parseWebhook(...)` call.
- `src/agent/securityControlPlane.ts` — 1 diagnostic: two `if` blocks missing their closing braces.
- `src/server/routes/agentOperations.ts` — 2 diagnostics: the evaluation approval route swallowed every later route registration.
- `src/agent/securityControlPlane.test.ts` — 3 diagnostics: an orphaned assertion, an unterminated `it(`, and a duplicate object key.

Effect on CI: `Validate (typecheck, lint, test, build)` cannot pass on any commit that contains these files, including `main`.

Repair: PR #1234 (merge commit `0b151138b58404ef6c3b114ca19354a719cf6c7e`, merged 2026-12-01T07:05:16Z) carried the repair from branch `fix/restore-main-typescript-parse` (commit `caef70944ac270b211208964900e46b9fa7ef1d9`) into `main`. The approval-boundary change in #1233 (`c1ae9736b`) left one stale owner-equals-principal check with an unclosed block, so `main` at `960412a` still had one parser diagnostic (`src/agent/securityControlPlane.ts:389`, TS1005). PR #1236 (squash commit `c55155aec8a20c9226df17dd3e501a974039c6b2`, merged 2026-12-01T07:13:27Z) removed that check and realigned two test expectations. At `c55155a` the parser scan of all 823 `.ts`/`.tsx` files under `src/` reports 0 diagnostics. The type check of the two files #1236 touched shows no grammar or duplicate-key errors; the remaining errors come from the absence of `node_modules` and Node type definitions in this session.

**Not run:** unit tests, lint, and build. Dependencies cannot be installed in this session, so CI is the first real test run. CI on `c55155a` had not produced a result when checked, so no test run is observed for `main`. The two test expectations changed in #1236 were reasoned from the check order and not executed.

## 3. Provider state

### Railway — Verified (2026-12-01)

- Project `RyanAI` (`df65d6c5-077a-4779-bb99-c6f520e8ee35`), service `ryanai-api`.
- Environment `9e27f37e…`: latest deployment `8b8f4946…` **FAILED** (2026-11-15). The report labels this production. The same environment also has an earlier `SUCCESS` (`3e67c270…`, 2026-11-11).
- Environment `418d4fcb…`: latest deployment `d0aea65f…` **FAILED** (2026-11-21). The report labels this staging.
- Failure reasons were not retrieved. The report's claim that Railway is blocked is consistent with this.

### Supabase — Verified (2026-12-01)

- Project `omqavyppdoniehseokvx`: `ACTIVE_HEALTHY`, Postgres 17.11, region `eu-central-1`.
- Security advisor counts:

| Finding | Count | Level | In report? |
|---|---|---|---|
| RLS enabled, no policy | 77 | INFO | yes |
| `anon` can execute SECURITY DEFINER function | 13 | WARN | yes |
| `authenticated` can execute SECURITY DEFINER function | 13 | WARN | yes |
| GraphQL visible to `anon` | 88 | WARN | partly (no count) |
| GraphQL visible to `authenticated` | 88 | WARN | partly (no count) |
| Function `search_path` mutable | 7 | WARN | **no** |
| Anonymous sign-in allowed by RLS policy | 15 | WARN | **no** |
| Leaked-password protection disabled | 1 | WARN | **no** |
| Insufficient MFA options | 1 | WARN | **no** |

- Performance advisors were not retrieved. The report's "11 unindexed foreign keys / 104 unused indexes" are **Not verified**.
- No remediation was applied. AGENTS.md forbids production migrations without separate approval.

### Neon — Verified (2026-12-01, read-only)

- Project `neon-byzantium-bucket` (`ancient-frost-85604914`), PostgreSQL 18, `aws-us-east-1`. Created via `vercel_marketplace`.
- Branches: `main` (default, primary, `restricted_actions` cites "vercel production branch"); `audiobook-staging` (`br-rapid-frog-bbi455gu`, matches the target in AGENTS.md); five other branches including `audiobook-migration-test-20261119`, `ryanai-dr-restore-20261109`, and a Vercel preview branch.
- The report omitted Neon entirely. This section closes that gap at inventory level only. No schema, data, or role was inspected or changed.

### MongoDB Atlas — Verified (2026-12-01, read-only)

Three clusters across three projects:

| Project | Project ID | Cluster |
|---|---|---|
| Project 0 | `6ace27aae570885cb0b8bc38` | Cluster0 |
| RyanAI | `6ad5d3021c2693ee12d8d744` | Cluster0 |
| RyanAI-Staging-Isolated | `6afaffec75f390637bf71ca6` | RyanAIStageM0 |

Collections, users, and access lists were not inspected. The report omitted MongoDB entirely, so this section is inventory only.

### Render — **Not verified**

`mcp__Render__list_services` requires an explicit workspace. The only workspace the account returned is `RyanAI-2` (`tea-dbteno6c6qcc7390gjlg`). Per tool guidance, that choice was not made without the owner's confirmation, so the U2EB service and deploy states are **not** verified.

### Vercel — **Not verified** by a Vercel tool; deployment failures seen in PR comments

No Vercel tool was loaded in this session. The Vercel evidence is the Neon `vercel_marketplace` provenance above, the report's own statements (not re-checked), and bot comments on the PRs. The bot comments show deployments failing on 2026-12-01 between 06:56Z and 07:23Z with `api-deployments-free-per-day` ("Resource is limited - try again in 24 hours"), and on 2026-11-23 with a `vercel.json` error ("Invalid vercel.json file provided"; "installCommand, buildCommand, outputDirectory cannot be used with services"). These are the bot's messages, not a Vercel API result.

## 4. Caveats on the original report

1. **Stale snapshot.** `main` moved past the report's SHA, and has since moved again to `c55155a` (section 1). The open PR count is now 0.
2. **Provenance unknown.** The report's links carry `utm_source=chatgpt.com`, so it was generated outside this session. Claims are either verified above or marked not verified.
3. **Vercel scope is inconsistent.** AGENTS.md (21 Nov) names Railway, Render, and Vercel as the required set. Vercel's Neon linkage is still present (section 3). Whether Vercel stays in the release gate is a **Decision**.
4. **Gaps closed:** Neon and MongoDB inventory (section 3); Supabase advisor counts beyond the report (section 3).

## 5. Decisions required (not implemented)

1. **Vercel in or out** of the required release set (see caveat 3).
2. **Security control-plane rule (owner-approved by comment).** `assertPersistedRyanAIEvaluationApproval` rejects an approval where the run owner is the authenticated reviewer, per #1233 (`c1ae9736b`). That is separation of duties. The stale owner-equals-principal check that conflicted with it was removed in #1236. The owner approved this rule by comment on PR #1237 (`Approved`, 2026-12-01T07:27:38Z, `ganyanentsiyeni-rgb`). That is a PR comment, not a formal review. The related tests were realigned to the check order but have not been executed.
3. **Branch protection.** The report says required status checks are off and the ruleset requires zero reviews. AGENTS.md makes human review and required checks mandatory. Restoring them is an owner action. PRs #1234, #1236 and #1237 were all merged before their CI checks had completed. #1237 was marked ready for review and merged about eight seconds apart, at 07:25:38Z and 07:25:46Z. Branch protection settings were not read in this session.
4. **Render workspace.** Confirm `RyanAI-2` (or name another) so Render can be verified.
5. **Supabase remediation.** The 13 SECURITY DEFINER grants, the 88 GraphQL exposures, the 15 anonymous-sign-in policies, and the mutable `search_path` functions need owner-approved changes. None were made.
6. **CI on `main`.** Confirm that the workflows on `c55155a` complete and pass before any release decision. Until then, no required check has passed on the current `main`.

## 6. Non-goals

No merge, no deploy, no secret read or write, no production database change, no branch protection change, no Neon or Atlas mutation, no Vercel or Railway change.
