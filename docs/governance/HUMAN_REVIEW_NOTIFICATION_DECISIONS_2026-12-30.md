# Human review notifications: decision record (2026-12-30)

Status snapshot dated 2026-12-30. This record covers branch `feat/owner-review-notifications-2026-12-30`.
It does not claim CI, review, merge or runtime verification.

## Owner decisions

Recorded from the owner's instructions on 30 Dec 2026, in order:

1. **Option 1.** When a PA agent requests a HumanGate, the review request is sent automatically to the
   owner's verified phone. The message states that it is not an approval. There is no per-message approval step.
2. **Option 2.** Email is also a channel for review requests, sent to the owner's verified email.
3. **Option 3.** A CODEOWNERS file so GitHub requests PR reviews from the owner. Separate branch, not part of this record.
4. **Option 4.** A governance exception record for the already-merged PR #2569, with an independent retrospective
   review request. Last in order. Separate branch, not part of this record.

Standing rule from the owner: a PR stays a draft until someone other than the merging account has reviewed it.
The agent does not merge.

## What this branch changes

- `POST /api/jarvis/internal/pa/human-gates` no longer returns `notification: 'pending'` with
  `dispatch: 'not_started'`. Nothing was created or sent in those cases, so the value was misleading.
- When the request names `whatsapp`, `sms` or `email`, the route plans one notice per channel to the
  owner's first verified destination of that kind. Voice is never used for a notice.
- Each notice is a fixed message: "RyanAI needs your review. Request: <gate id>. Open the HumanGate Desk
  to review it. This message is not an approval, and no action has been executed."
- A notice approval row is created already approved, under the policy rule
  `RYANAI-COMMS-OWNER-REVIEW-NOTIFY-001`, with a 10-minute expiry. It is consumed once, after the gate
  transaction commits, through the shared `reserveGovernedCommsDispatch` boundary.
- If the provider's outcome is ambiguous, the notice is marked `uncertain` for reconciliation and is not
  retried. A duplicate message is worse than a missing one here.
- Notices send only when `COMMUNICATIONS_ENABLED` and `RYANAI_COMMS_TEST_AUTHORIZED` are both `true`.
  Otherwise the response reports `comms_disabled` and nothing is sent.
- A replayed request (same idempotency key) returns `notification.status: 'not_repeated'` and sends nothing.

Response shape change: `201` now returns `notification: { status, channels: [{ channel, status }] }`.
The frontend does not read this field, per a static search. Scope of that search: `src/`, `scripts/`, `apps/`.

## What this does not do

- It does not approve the gate or any other comms action. The gate stays `pending_review` until the owner
  decides in the HumanGate Desk.
- It does not change the PR review gate or CODEOWNERS.

## Verification status

| State | Result |
| --- | --- |
| Implemented | Yes, on branch `feat/owner-review-notifications-2026-12-30`. |
| Locally tested | Planner tests 9/9; route contract tests 7/7 (5 red on the original route, green on the new one). |
| Type-checked | Partial. Pure planner module: clean under local `tsc --strict`. Route and dispatch: only errors caused by missing `@types/node`, Fastify and Prisma packages. The `$transaction` return typing needs CI's real Prisma types. |
| CI-passed | Not verified. The GitHub API token in this environment is invalid. |
| Runtime-verified | No. No Postgres, no provider sandbox, no live message. No live message has been sent. |
| Reviewed | No independent review yet. |
| Merged / deployed | No. |

Three contract tests in the CI `test` chain (`docker-image-pin-consistency`, `required-context-contract`,
`database-sync-workflow-contract`) cannot run here because the `yaml` package is not installed. They are
unverified, not passing.

## Open items for the owner

1. **WhatsApp template.** Business-initiated WhatsApp messages need an approved Twilio content template,
   set via `TWILIO_WHATSAPP_CONTENT_SID`. Without it, a freeform send can be refused outside the 24-hour
   session window. The send then reports `failed` or `uncertain`.
2. **Voice excluded.** Voice opens a speech prompt rather than a notice, so the agent left it out. Confirm this.
3. **PR author account.** The PR gate ignores approvals from the PR author. If agent PRs are authored by the
   owner's account, the owner's approval cannot satisfy the gate. The owner has not yet answered which
   account should author agent PRs.
4. **Crash between commit and dispatch.** If the process dies after the gate commits but before dispatch,
   the notice is not sent and the approval expires after 10 minutes. The gate remains pending in the Desk.
   A reconciliation or re-notify path is not built.
5. **No behavioural route test.** No test calls the create route end to end. The route tests are structural.
   An integration test with Postgres is needed before this is treated as runtime-verified.
6. **Policy path changed (for independent review).** The old path called `evaluateRyanAICommsAuthorization`
   for every notice and required per-message approval. The new path does not call it. Notices are approved
   under `RYANAI-COMMS-OWNER-REVIEW-NOTIFY-001`, which is defined in `humanGateReviewNotifications.ts` and is
   not in `authorizationPolicy.ts`. Its limits are the fixed message body, the owner's verified destinations
   only, no voice, the kill switches, and one send per channel per gate. The reviewer should decide whether
   this rule belongs in the policy module.

## Next action

Commit with the required trailers, push the branch, and open a **draft** PR for independent review.
The agent cannot open the PR from this environment, so the owner must open it from:
`https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pull/new/feat/owner-review-notifications-2026-12-30`
