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
