# Main-branch governance and CI enforcement

**Purpose:** close the review and required-check gaps exposed by the unreviewed merge of PR #2347.

**Scope:** this document and the companion workflow are repository-side controls. They do not modify GitHub rulesets, branch protection, account integrations, deployment settings, or production systems.

## Observed baseline

The read-only GitHub inspection on 2026-12-24 found the active `main-protection` ruleset with:

- zero required approving reviews;
- no required status-check contexts;
- stale approvals not dismissed after new commits;
- review-thread resolution not required;
- no bypass actors configured.

The branch API also reported status-check enforcement disabled. An active ruleset alone therefore did not establish an effective merge gate.

## Proposed administrator-side ruleset configuration

An authorized repository administrator must update the existing `main-protection` ruleset for `main`:

1. Require at least **one approving review** from a non-author human reviewer.
2. Dismiss stale approvals when new commits are pushed.
3. Require all review conversations to be resolved before merging.
4. Require status checks to pass before merging, including the exact check context **`Human approval and review resolution`** from `.github/workflows/pr-human-approval-gate.yml`.
5. Require the canonical exact-head CI/release checks identified by `scripts/ci/validate-release-check-producers.mjs` and the release workflow contract. Select the stable check contexts emitted by those workflows; do not substitute preview or older-SHA evidence.
6. Keep bypass actors empty. Do not grant coding agents, bots, or deployment automations a bypass.
7. Do not permit merge queue, auto-merge, or administrative bypass to substitute for the human approval and exact-SHA checks.

The exact CI context inventory must be confirmed from successful workflow runs before it is selected in the ruleset. Do not guess check names or mark missing checks as satisfied.

## Companion workflow behavior

The workflow uses `pull_request_target` only to read pull-request metadata, reviews, and review threads from GitHub. It does **not** check out or execute pull-request code. Its token is read-only (`contents: read`, `pull-requests: read`).

It fails closed unless all of the following hold:

- at least one non-author human reviewer has an `APPROVED` review bound to the exact current PR head SHA;
- no latest non-author human review requests changes on that current SHA;
- every review thread is resolved.

An approval on an earlier commit does not count. A bot review or the PR author's own approval does not count. The workflow reruns after new commits and review submissions/edits/dismissals.

**Important:** this workflow is not an enforced merge gate until an administrator adds its check context to the `main-protection` ruleset. The PR itself cannot make that account/repository setting change.

## HumanGate remains separate

This GitHub review gate protects repository merges only. It does not replace RyanAI's in-app Human Review / Human Approval flow through PA Agent and Comms, nor does it authorize provider dispatch, production database writes, worker activation, or deployment.

## Deployment boundary

Netlify remains the only authorized deployment target. This change adds no deployment workflow and does not dispatch `Push Deploy - Netlify`. Production worker flags remain disabled unless explicitly changed through a separate authorization.


## Additional observed exception: PR #2358 (25 December 2026)

A subsequent read-only inspection found that PR #2358, titled `[DRAFT] Register OpenFrogNano-4B as Qwen coding specialist evaluation`, was merged into `main` at 2026-12-25 05:26:35 UTC. GitHub returned zero submitted PR reviews and zero review threads for that PR. Its own description required independent human review and exact-SHA CI before merge. The merge commit is `09ba43e9c0ddffbe0f28040185531002a0fe6786`.

For that merge SHA, GitHub returned no combined status contexts. The associated push workflow-run query returned a mixture of successful and cancelled workflows; cancelled checks are not passes. A Netlify Deploy Preview notification reported failure for earlier PR head `8c246844bdb0a214743df5172a2e9359c2d7646d`; preview failure is not evidence of a production deployment. No production deployment was initiated as part of this investigation.

This is a second observed example of the documented enforcement gap. The companion workflow exists on `main`, but the available GitHub connector does not expose ruleset/branch-protection mutation or readback. Therefore the administrator-side `main-protection` configuration remains **unverified and unresolved**. Do not describe the merge gate as enforced until the live ruleset confirms required approvals, required status contexts, stale-review dismissal, resolved conversations, and an empty bypass list.


## Follow-up exception: PR #2362 and direct ruleset verification (25 December 2026)

PR #2362, `[DRAFT] Add HumanGate merge-policy regression checks and incident evidence`, was merged by repository owner `ganyanentsiyeni-rgb` at 2026-12-25 06:16:18 UTC as merge commit `b4aaff63e85bfeac0fba2000195826b42e4cd2c5`. The PR's REST review collection returned an empty array; the review API also returned no submitted reviews or review threads. The Codex review comment reported `status: failed`, unresolved findings, and inability to complete review due usage limits. That bot comment is not an independent human approval.

The PR head SHA immediately before merge was `b676c1f0aeedb6fc2facbdee167a8da7d77773d4`. Its `PR Human Approval Gate` run (`51738072350`) completed with conclusion `startup_failure` and zero jobs. The same workflow had also returned `startup_failure` with zero jobs for PR #2358 head `8c246844bdb0a214743df5172a2e9359c2d7646d` (`51731820755`). Thus the workflow file being active did not produce a functioning review gate for either observed PR. The reason for the startup failures was not exposed by the available run/job APIs and must not be guessed.

A direct read of the active `main-protection` ruleset (ID `27357206`) confirmed its effective configuration:

- `required_approving_review_count: 0`;
- `dismiss_stale_reviews_on_push: false`;
- `required_review_thread_resolution: false`;
- no `required_status_checks` rule or contexts;
- `bypass_actors: []`.

The ruleset is marked active and targets `refs/heads/main`, but the configured pull-request rule requires zero approvals. The ruleset readback therefore conclusively confirms that independent review and required CI are not currently enforced. The separate branch-protection endpoint returned HTTP 403 to the connected integration, so its state remains unreadable from this connection.

For merge commit `b4aaff63e85bfeac0fba2000195826b42e4cd2c5`, workflow runs were still queued or pending at the time of inspection; no green exact-SHA CI result was established. No combined status contexts were returned. Do not report the newly added regression test as passing until its exact-SHA run completes successfully.

**Required containment:** an authorized repository administrator must update and verify `main-protection` so that at least one independent human approval, stale-review dismissal, resolved review conversations, and the verified HumanGate plus canonical exact-SHA CI contexts are required. The HumanGate workflow must also be repaired so its `pull_request_target` runs create a job and finish with a real pass/fail result rather than `startup_failure`. Do not guess check contexts. Keep bypass actors empty. Until both are verified, treat `main` as lacking an effective merge gate.

No ruleset, branch-protection, production, secret, database, or deployment setting was changed during this investigation.

## Ruleset proposal for owner decision (25 December 2026, draft)

**Status: proposal only.** This section changes no GitHub setting. Ruleset `main-protection` (ID 27357206) is unchanged. The manual workflow `Enforce reviewed main protection` (`.github/workflows/enforce-main-protection.yml`) has not been dispatched, and no secret, environment or branch-protection setting was touched.

### Live state (read-only, 25 December 2026)

- `main-protection`: active, targets `refs/heads/main`, `bypass_actors` empty.
- Pull-request rule: 0 required approving reviews, stale approvals not dismissed, review threads not required to resolve, no required status checks.
- Rule types present: `deletion`, `required_linear_history`, `pull_request`, `copilot_code_review`, `code_quality` (severity all). There is no `non_fast_forward` rule.
- The branch-protection endpoint is not readable from the connected integration (HTTP 403 in the earlier inspection). Check it in the web UI.

### What the owner's existing workflow would apply

`enforce-main-protection.yml` is manual (`workflow_dispatch`). It runs in the `main-governance` environment with the `GH_ADMIN_TOKEN` secret and a confirmation string. On dispatch it replaces the ruleset with:

- 1 required approving review; stale approvals dismissed on push; review threads resolved; `require_last_push_approval` false;
- allowed merge methods `squash` and `rebase` (this drops `merge`);
- a `non_fast_forward` rule added;
- strict required status checks: `Human approval gate`, the 27 names in `scripts/ci/required-release-checks.json`, and the entries in `scripts/ci/required-release-status-contexts.json` (currently an empty list).

### Defects to fix before this workflow is dispatched

1. **The gate context name is wrong.** The workflow requires `Human approval gate` in three places (lines 117, 178 and 192). The HumanGate job in `pr-human-approval-gate.yml` has job id `human-approval` and name `Human approval and review resolution`. No job reports `Human approval gate`. Applied as written, every PR waits forever on a context that never arrives. The post-apply verification step checks against the same wrong string, so it passes and hides the mismatch. Fix: use `Human approval and review resolution` in all three places, and derive the expected name from a successful run rather than hard-coding it.
2. **HumanGate has not produced a real result on recent PRs.** The evidence above records `startup_failure` with zero jobs for PR #2358 (head `8c246844bdb0a214743df5172a2e9359c2d7646d`, run `51731820755`) and PR #2362 (head `b676c1f0aeedb6fc2facbdee167a8da7d77773d4`, run `51738072350`). A required check that fails at startup blocks every PR. The cause has not been established, so it must be found and fixed first. Do not guess it.
3. **Some required checks do not run on every PR.** `Build api` and `Build web` come from `docker-build.yml`, whose `pull_request` trigger has a `paths:` filter (`Dockerfile*`, `src/**`, `prisma/**`, `package*.json` and others). A PR that touches none of those paths, for example a docs-only or `scripts/ci/`-only change, never reports those two names and stays blocked. Before requiring them, either remove the path filter from that trigger or make the skipped path report success under the same names. In both cases, confirm on a PR to `main` that each of the 27 names reports a pass or fail result.
4. **A single human owner cannot satisfy the review rule alone.** GitHub does not let an author approve their own pull request. With approvals set to 1 and no second human reviewer account, no PR can merge. This is an owner decision: name a second human reviewer, or accept that merges stay blocked until one exists. Do not add a bypass actor. `AGENTS.md` forbids self-merge and bypass by agents and bots, and the bypass list is empty by design.
5. **The merge-method change is unconfirmed.** The payload removes `merge`. Confirm this is intended.

The required release-check inventory has **27** unique names, not 28 as an earlier summary stated.

### Recommended order (owner-applied, one step at a time)

- **Step 0, no ruleset change.** Fix defects 1 to 3 in a focused PR with independent human review. Obtain one HumanGate run that completes with a real pass and a real fail on test PRs. Confirm all 27 names report on a PR to `main`. Choose the second reviewer (defect 4).
- **Step 1.** Set approvals to 1, dismiss stale reviews, require thread resolution, and add `non_fast_forward`. Leave required status checks empty. Read back.
- **Step 2.** Add `Human approval and review resolution` as a required check. Read back. Test one PR without a non-author approval (must be blocked) and one with it (gate must pass).
- **Step 3.** Add the 27 release checks, each only after it has a green result on an exact-head PR. Read back.

Before each step, save the current ruleset JSON (`GET /repos/{owner}/{repo}/rulesets/27357206`). To roll back, PUT the saved JSON back.

### Read-back checklist after each step

- Ruleset `27357206`: enforcement active, `bypass_actors` empty, the `pull_request` rule matches the intended step, and the `required_status_checks` context list equals the intended list exactly.
- A test PR with no approval cannot merge.
- A test PR with a non-author approval turns the HumanGate check green.

### Non-goals

- No ruleset, branch-protection, environment, secret or workflow-dispatch change.
- No edit to `enforce-main-protection.yml` in this change. The fixes above are proposed, not applied.
- No deployment, no `Push Deploy - Netlify` dispatch, no production database change.

### Decisions needed from the owner

1. Name a second human reviewer account, or accept a merge freeze until one exists.
2. Confirm whether dropping the `merge` method is intended.
3. Approve Step 0 as the next piece of work.

## Governance exceptions: merges without independent review (25 December 2026)

AGENTS.md requires independent human review on every PR. The pull requests below were merged to `main` with zero recorded reviews. Each record is an exception, not an approval. No review or approval is implied by this section.

The agent opened each of these as a draft. The agent did not merge any of them. Each was marked ready and merged by the repository owner account.

| PR | Title (at merge) | Merge commit | Merged (UTC) | Merged by | Recorded reviews |
| --- | --- | --- | --- | --- | --- |
| #2365 | [DRAFT] Complete HumanGate independent human review functions | `3e74fc24` | 2026-12-25 06:36:29Z | owner account | 0 |
| #2366 | [Draft] fix(ci): align MongoDB service pins and guard image and queue drift | `62f662d1` | 2026-12-25 06:36:57Z | owner account | 0 |
| #2367 | [Draft] docs(status): reconcile 25 December CI evidence with PR #2366 merge | `8e8bf843` | 2026-12-25 06:40:34Z | owner account | 0 |
| #2369 | docs(governance): propose main ruleset for owner decision | `b0554d7a` | 2026-12-25 06:47:36Z | owner account | 0 |
| #2368 | test(ci): structural contract tests for queue keys and MongoDB pins | `824dbec6` | 2026-12-25 06:48:24Z | owner account | 0 |
| #2370 | fix(governance): require the HumanGate check name and unfilter docker-build PR runs | `75a057c5` | 2026-12-25 06:51:38Z | owner account | 0 |
| #2371 | test(humangate): include the PR number in the current-pull fixture | `3301ef38` | 2026-12-25 06:57:55Z | owner account | 0 |
| #2372 | docs(governance): record zero-review merges as exceptions for retrospective review | `7c1be907` | 2026-12-25 06:58:39Z | owner account | 0 |

Status of each record:

- **Retrospective independent review:** requested by this record. No reviewer has been assigned, and no review has been recorded. The reviewer must be a human who did not author the change and is not the merging account.
- **Reverts:** none made. Keeping or reverting each merge is an owner decision.
- **Commit SHAs and merge records:** preserved in the table above, and the earlier sections of this note.

Related findings recorded after these merges:

- HumanGate `pull_request_target` runs have failed at startup with zero jobs since about 19:20Z on 24 December. The reason GitHub reports is not visible through the integration used for this investigation. Investigation notes are in PR #2370's body, now merged.
- The evaluator test on `main` failed 8 of 10 cases because its fixture omitted `currentPull.number`. PR #2371 added `number: 7` to the fixture and was merged at 06:57:55Z as `3301ef3848067d6a751032e04599b10cc71c64d1`. Its review collection returned zero submitted reviews. The fixture-only change does not repair the separate `pull_request_target` startup failure.

Authorization boundary: no ruleset change, no dispatch of `enforce-main-protection.yml`, no deployment and no production database change has been made under this record.

## Governance exceptions: merges without independent review (26 December 2026)

AGENTS.md requires independent human review on every PR. The pull requests below were merged to `main` with zero recorded reviews. Each record is an exception, not an approval. No review or approval is implied by this section.

These six PRs changed HumanGate approval logic, its tests, or the agent tooling. #2408 changed this governance record. #2409 changed a contract test and the governance policy. #2409 put the `openai_web_search` policy declaration on `main`, and its posture has not been confirmed by an owner review. The merge facts below come from the GitHub REST API on 26 December 2026. Whether each was opened as a draft is not verified for every row, so the table does not say.

| PR | Title (at merge) | Merge commit | Merged (UTC) | Merged by | Recorded reviews |
| --- | --- | --- | --- | --- | --- |
| #2399 | [Draft] fix(humangate): evaluate approval expiry at lock time | `9e9ff2b` | 2026-12-26 04:57:28Z | owner account | 0 |
| #2401 | [Draft] fix(humangate): compare persisted text IDs as text | `095382d` | 2026-12-26 04:59:57Z | owner account | 0 |
| #2402 | Fix/humangate independent reviewer approval | `ad7fabb` | 2026-12-26 05:01:24Z | owner account | 0 |
| #2404 | feat(agents): add RyanAI Git and PR specialist agent | `5711079` | 2026-12-26 05:09:12Z | owner account | 0 |
| #2403 | [Draft] test(humangate): follow guarded review state transitions | `882e2f8` | 2026-12-26 05:10:04Z | owner account | 0 |
| #2405 | [Draft] test(humangate): isolate PA continuation fixtures and fix cleanup | `a9ab2ba` | 2026-12-26 05:10:30Z | owner account | 0 |
| #2408 | docs(governance): record zero-review merges as governance exceptions | `7d5d68a` | 2026-12-26 05:18:51Z | owner account | 0 |
| #2409 | test(governance): fix false-red contract test and declare openai_web_search | `563ee5f` | 2026-12-26 05:18:14Z (marked ready for review at 05:18:05Z) | owner account | 0 |

Status of each record:

- **Retrospective independent review:** requested by this record and by a comment on each PR. No reviewer has been assigned, and no review has been recorded. The reviewer must be a human who did not author the change and is not the merging account.
- **Reverts:** none made. Keeping or reverting each merge is an owner decision.
- **Test evidence for #2403 and #2405:** `node --check` passed on the script. The PostgreSQL integration test has not been run anywhere, because the session that produced #2405 had no PostgreSQL and no installed dependencies.
- **CI for #2403 and #2405:** the check runs on their heads were queued at the last observation. The repository had 390 queued Actions runs at that time, on GitHub-hosted runners.

Authorization boundary: no ruleset change, no dispatch of `enforce-main-protection.yml`, no deployment and no production database change has been made under this record.


## Governance exceptions: additional zero-review merges (26 December 2026)

A follow-up read after the preceding section found three more PRs merged to `main` with empty GitHub review collections. These are additional exceptions, not approvals. The merge commit IDs and timestamps are from the GitHub commit and pull-request search records.

| PR | Title (at merge) | Merge commit | Merged (UTC) | Recorded reviews |
| --- | --- | --- | --- | --- |
| #2407 | feat(agent): track CI evidence across all relevant commit SHAs | `28126a5cc9726ba001a482a3ef21fac6ea135c89` | 2026-12-26 05:12:22Z | 0 |
| #2409 | test(governance): fix false-red contract test and declare openai_web_search | `563ee5febfc44cd887d77a6d6b37d1ae15af7468` | 2026-12-26 05:18:14Z | 0 |
| #2408 | docs(governance): record zero-review merges as governance exceptions | `7d5d68a4d4e3ea0c76dff8cf225f71686b3f2c2f` | 2026-12-26 05:18:51Z | 0 |

The review API returned an empty review list for each PR. The commit workflow-run query and combined-status query returned no records for each of these merge commits; this is missing CI evidence, not a passing result. In particular, #2408 is itself a zero-review merge of the governance record and does not constitute independent review of the exceptions it documents.

- **Retrospective review:** requested as a follow-up for all three PRs; no review is implied by this record.
- **Reverts:** none made. No revert PR is proposed under the standing owner direction.
- **CI:** exact-SHA workflow/status evidence remains unavailable for these merge commits through the connected GitHub API.

Authorization boundary: no ruleset change, workflow dispatch, deployment, secret change or production database write was made.

## Governance exception: PR #2569 merged without recorded independent review (30 December 2026)

AGENTS.md requires independent human review on every PR. PR #2569 was merged to `main` with no review this environment could verify. This record is an exception, not an approval. No review or approval is implied by this section.

| PR | Title (at merge) | Merge commit | Merged (UTC) | Merged by | Recorded reviews |
| --- | --- | --- | --- | --- | --- |
| #2569 | chore(repo): remove stale root DB generator that overwrites src/database/db.ts | `5a68b69f53f396a1c175ce4d557bceb5963c763d` | 2026-12-30 04:35:24Z | owner account (squash) | Not verified |

What happened, from git and the agent session:

- The agent pushed branch `fix/remove-stale-root-db-generator-2026-12-30` at commit `f3bb31b`, committed 2026-12-30 04:32:00Z. The session had no PR tool and no working GitHub token, so the agent did not open a PR for it.
- PR #2569 was squash-merged to `main` at 04:35:24Z as `5a68b69`, about three minutes after the branch commit. The agent did not open, mark ready or merge PR #2569. Who opened the PR is not verified from this environment.
- The agent could not read the PR's review list, its checks, or the exact-SHA CI results for `5a68b69`. Its GitHub token was invalid. Recorded reviews are therefore not verified, and the record does not state zero.

What the change does, for the retrospective reviewer:

- Deletes `write-db.js` from the repository root. Nothing referenced it. If it were run, it would overwrite `src/database/db.ts` with an older, unguarded copy that defaults to a hard-coded localhost connection string.
- Adds a guard test to `scripts/repo-root-artifacts.node-test.mjs`. It fails if a root-level script writes into `src/`, `scripts/` or `apps/`. On the branch the test was red before the deletion and green after (2/2 with `node --test`).

Status of this record:

- **Retrospective independent review:** requested by this record. No reviewer is assigned. The reviewer must be a human who did not author the change and is not the merging account. The agent cannot assign reviewers.
- **Reverts:** none made. A revert is possible (`git revert 5a68b69`). Keeping or reverting is an owner decision.
- **CI on `5a68b69`:** not verified.
- **Branch:** `fix/remove-stale-root-db-generator-2026-12-30` remains on origin and was not deleted.

Authorization boundary: no ruleset change, workflow dispatch, revert, deployment, secret change or production database write was made under this record.
