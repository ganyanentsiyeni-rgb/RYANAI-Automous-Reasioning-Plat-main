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
