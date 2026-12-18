# Comms Human Gate Desk — shared governance contract

Status: proposed implementation contract. This document does not enable approvals, dispatch, merge, migrations, or deployment.

## Channel boundaries

Human review and approval are RyanAI application functions. PA Agents create a decision request; RyanAI Comms dispatches the request to the intended human and returns that human's response to the originating PA Agent.

- **Comms** is the external human communication path: SMS, WhatsApp, and voice calls (plus existing supported email where configured). Use the existing Comms provider adapters, verified destinations, owner authorization, payload-bound approvals, idempotency keys, and provider delivery receipts.
- **PhoneLink** is separate: QR-based pairing between RyanAI and a paired Android APK, followed by scoped communication with that paired device. It is not the transport for human review/approval requests and must not be used as a substitute for SMS, WhatsApp, or voice.
- A Comms provider acceptance or delivery receipt is only evidence that a notification was sent/delivered. It is never the human's review or approval. The human's authenticated decision must be returned through the Human Approval API to the originating PA Agent.

## Decision

Use one durable `HumanGate` lifecycle with a discriminated binding profile. Engineering and outbound communications share identity, review, approval, policy, expiry, audit, and invalidation semantics. They do not share action payload fields.

## Shared record

A HumanGate record should contain:

- `id`, `owner_user_id`, `requester_kind` (`human` | `agent`), and optional `requester_agent_run_id`.
- `scope` (`engineering` | `comms`), `action`, and `status` (`pending_review`, `reviewed`, `pending_approval`, `approved`, `rejected`, `expired`, `invalidated`, `blocked`, `executing`, `completed`, `failed`).
- A discriminated `binding` JSON payload, canonical `binding_hash`, `created_at`, `expires_at`, `invalidated_at`, and `consumed_at`.
- Independent immutable review and approval decision records (actor user ID, decision, note/evidence reference, policy rule, authenticated-session provenance, timestamp).
- An append-only audit/evidence trail. Never overwrite a prior decision to represent a new one.

The database must enforce owner scoping, one-time consumption, idempotency, and legal state transitions. Do not rely on the UI for authorization.

## Binding profiles

### Engineering

`binding = { kind: "engineering", repository, pull_request_number, action, target_env, candidate_sha }`

- `candidate_sha` must be a full 40-character commit SHA from the canonical repository.
- The PR must still be open, target the protected base, and have that exact head SHA at decision and execution time.
- Any head SHA change invalidates review and approval; a new request is required.
- Before execution, re-fetch the PR/head SHA and required checks. Every required check must be successful on the same SHA. Pending, cancelled, skipped, missing, or unknown checks are not green.
- Gen-X policy must independently authorize the exact action and environment at execution time. An earlier policy result is evidence, not a reusable authorization token.
- Environment/action policy determines TTL. Suggested starting ceilings: review 24 hours; approval 1 hour for merge, Netlify deploy, or production DB operations. High-risk production DB actions may require a shorter TTL and stronger policy.
- Netlify is the only deployment target. No other hosting provider may be selected as a valid `target_env` value.

### Outbound Comms

`binding = { kind: "comms", channel, recipient, payload_hash, agent_run_id }`

- Normalize the channel and recipient before hashing. Include message body, subject, content/template identifiers, content variables, and attachment identities in the canonical payload hash.
- Bind the exact owner-scoped AgentRun. Do not accept an AgentRun belonging to another owner.
- Any edit to recipient, body, subject, template variables, or attachments changes the hash and invalidates prior review/approval.
- Dispatch must re-check the current hash, expiry, verified destination, owner authorization, and Gen-X/Comms policy immediately before claiming the one-time dispatch.
- Provider acceptance, delivery, read receipts, and webhook callbacks are execution evidence only; none is a review or approval decision.

## Review and approval policy

Review and approval are distinct transitions and distinct records. The policy may require `reviewer_user_id != approver_user_id`; this is configurable per action/risk policy, not a global invariant. If policy permits a solo operator, the same authenticated human may perform both steps, with separate recorded decisions.

A review decision is not approval. A request, notification, delivery receipt, PA Agent action, or agent-generated signature is not a human decision.

## Human identity and PA Agent boundary

- Human decisions require a verified authenticated human session, server-side owner/role check, CSRF/origin protection where applicable, and an auditable session/user identity.
- The decision endpoint must reject agent credentials, PA/Jarvis identity proofs, tool-call context, service accounts, and requests without the human session. A PA tool call cannot create a human approval event.
- PA Agent may create a gate request, attach evidence, request review, notify the reviewer, and report status. PA Agent cannot review or approve on behalf of a human, alter a human decision, or execute around a blocked gate.
- Do not treat an authenticated owner ID supplied in a request body as proof of a human session.

## UI contract: Comms Human Gate Desk

Add a dedicated desk section to Communications Center with:

1. **Queue:** pending review, pending approval, expired, invalidated, blocked, and completed gates, filtered by Engineering / Outbound Comms.
2. **Evidence view:** immutable request details and the exact binding profile. Engineering shows repository, PR, candidate SHA, target environment, required-check evidence and Gen-X decision. Comms shows channel, normalized recipient, message preview, payload hash, attachments and AgentRun.
3. **Review action:** separate `Accept for approval` / `Request changes` decision with an optional rationale. This must not dispatch or authorize execution.
4. **Approval action:** separate explicit `Approve` / `Reject` action, enabled only after a review and policy checks. Show the exact action and binding before confirmation.
5. **Staleness:** show expiry countdown and a clear invalidated/expired state. Any changed binding requires a new gate.
6. **PA Agent activity:** show which AgentRun requested the gate and its coordination status; make clear that PA cannot decide.
7. **Execution receipts:** display merge/deploy/DB operation or provider delivery receipts in a separate section after approval. Receipts never mutate decision records.

All controls call authenticated API endpoints. No optimistic UI state may imply approval or dispatch before the server confirms it.

## API boundary

Suggested owner-scoped endpoints:

- `POST /api/human-gates` — create request (human or authorized PA requester); server derives requester identity.
- `GET /api/human-gates` and `GET /api/human-gates/:id` — list/read owner-scoped queue and evidence.
- `POST /api/human-gates/:id/review` — authenticated human review decision only.
- `POST /api/human-gates/:id/approval` — authenticated human approval/rejection only.
- `POST /api/human-gates/:id/execute` — internal execution claim after revalidation; never callable by the UI as a bypass.
- Internal invalidation on binding changes and scheduled/inline expiry resolution.

Existing Comms approval and GitHub PR review-request paths must be migrated behind adapters only after parity tests. Do not create a second dispatch path or bypass existing idempotency, destination verification, exact-SHA checks, or Gen-X policy.

## Required tests before enabling

- Human review cannot dispatch or approve.
- Approval cannot occur before review.
- Reviewer/approver separation follows per-policy configuration, including permitted solo-owner workflow.
- Agent/PA/Jarvis credentials cannot submit human review or approval.
- Requester-supplied owner IDs cannot impersonate authenticated users.
- Engineering SHA changes invalidate both decisions; same-SHA checks must all be green and revalidated at execution.
- Wrong repository, wrong PR, wrong environment, missing/unknown CI, stale policy, and expired TTL fail closed.
- Comms recipient/body/subject/template/attachment changes invalidate decisions.
- Cross-owner AgentRun and unverified recipient fail closed.
- Provider delivery receipts cannot create or alter approval.
- Duplicate requests/decisions/execution claims are idempotent and cannot execute twice.
- No production migration, merge, dispatch, or deployment occurs from tests or UI rendering.

## Rollout sequence

1. Contract and schema migration in a Draft PR; no runtime enforcement change until migration and rollback strategy are reviewed.
2. Server service and authenticated decision endpoints with adversarial tests.
3. Comms Human Gate Desk UI and PA request/status wiring.
4. Engineering adapter and exact-SHA/Gen-X execution gate.
5. Outbound Comms adapter and dispatch parity tests.
6. Enable one scope at a time only after exact-SHA CI is green and explicit human authorization is recorded.

## Current known integration constraints

- Existing outbound Comms approval logic already binds dispatch to a payload hash and verified destination; preserve it and adapt it rather than replacing it.
- Existing GitHub PR review-request issuance records an expected head SHA, but the current inbound approval function explicitly fails closed for `approve` because its independent Gen-X authorization adapter is unavailable. Do not bypass that failure.
- Existing PA delegation has its own approval lifecycle. Do not silently reinterpret that approval as a HumanGate decision; integrate through an explicit adapter and preserve the human-session boundary.
- The current Comms UI has a draft review-before-send flow and provider execution reports. Keep draft review, human gate review, human approval, dispatch, and provider receipt as separate concepts.
