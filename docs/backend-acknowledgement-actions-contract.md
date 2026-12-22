# RyanAI Backend Acknowledgement and Actions Contract

- Status: Draft proposal; implementation and CI evidence required
- Scope: Agent API, AgentRun worker, action lifecycle receipts, authorization, idempotency, audit evidence, readiness
- Deployment boundary: Netlify only

## 1. Contract invariants

1. Receipt, validation, acceptance, queueing, execution, and completion are distinct states.
2. An acknowledgement never implies that an action completed.
3. Completion is emitted only after the authoritative operation and required evidence are persisted and verified.
4. Authorization is evaluated before side effects. A policy allow does not replace required human approval.
5. Retries use stable idempotency identity and cannot create duplicate effects.
6. Worker lease ownership fences stale workers from committing transitions.
7. Notifications are secondary delivery; a notification failure cannot rewrite a committed durable action state.
8. Readiness is based on live dependency probes and required worker capabilities, not process startup alone.
9. Database readiness is independently reported for each configured store.
10. No production writes, migrations, secret changes, or deployment are authorized by this contract.

## 2. State model

The canonical AgentRun state remains authoritative. Do not introduce a competing state machine or merge AgentRun/Jarvis and StudioTask state.

| External meaning | Required interpretation |
| --- | --- |
| received | Request reached the API; no acceptance implied |
| validated | Schema and request invariants passed |
| pending_approval | Proposal persisted; execution not authorized |
| accepted / queued | Existing durable run was accepted and enqueued |
| executing | Worker owns a valid lease and has begun work |
| completed | Durable completion and required evidence verified |
| failed | Terminal failure recorded |
| retry_pending | Retry is scheduled; not completed |
| cancelled / rejected | Existing cancellation or rejection transition committed |

Do not add an external status that cannot be mapped to a persisted source of truth.

## 3. Acknowledgement envelope

Proposed additive response envelope (field names must be reconciled with current API clients before implementation):

```json
{
  "requestId": "stable-request-id",
  "actionId": "durable-agent-run-id",
  "acknowledgementId": "unique-acknowledgement-id",
  "status": "pending_approval",
  "accepted": false,
  "executionState": "not_started",
  "correlationId": "trace-id",
  "createdAt": "ISO-8601 timestamp"
}
```

Rules:
- `accepted` is true only after the existing acceptance/queue transition commits.
- `pending_approval` must use `accepted: false` and `executionState: not_started`.
- `completed` requires authoritative persisted completion; never infer it from a successful enqueue, provider response, or notification.
- Preserve backwards compatibility or version the endpoint if existing clients depend on current response fields.
- Do not expose secrets, raw connection strings, or private provider errors.

## 4. Action request and idempotency

Every mutating request must have a stable request identity and an idempotency key scoped to authenticated actor, operation, and resource. Replays with the same key and same canonical payload return the existing action receipt. Reuse with a materially different payload must be rejected as a conflict.

Idempotency must be enforced atomically at the durable store boundary. A process-local cache is insufficient. Queue publication must be recoverable when persistence succeeds but notification delivery fails.

## 5. Authorization and approval

- Authenticate the actor and validate resource ownership before action admission.
- Apply the existing Gen-X policy and capability allowlists.
- Policy ALLOW is necessary but does not substitute for explicit approval where required.
- Keep proposal creation separate from approval and execution.
- Re-check authorization and approval at execution time where the existing security model requires it.
- Keep deployment, production database mutation, migration, and secret-management actions gated by explicit authorization.
- The owner has explicitly authorized `RYANAI_COMMS_TEST_AUTHORIZED=true` for the communications test gate. This setting does not replace owner authentication, payload-bound approval, destination verification, idempotency, or provider delivery reconciliation. Do not initiate live provider sends as part of CI or this documentation change.

## 6. Worker and evidence requirements

- Acquire work using the existing durable lease mechanism.
- Fence every state-changing write with the current worker identity and lease/attempt identity.
- Renew leases during execution and stop committing if lease ownership is lost.
- Retry only classified transient failures, with bounded attempts and backoff.
- Persist terminal failure and retry scheduling separately.
- Require the relevant evidence chain/digest verification before reporting evidence-backed completion.
- Treat realtime notifications as best-effort projections of committed state.

## 7. Database readiness

Keep the existing three-store readiness contract and report each store independently:
- Primary Supabase/PostgreSQL: configured, connected, and required schema ready.
- Audiobook Neon/PostgreSQL: configured, connected, and required schema ready.
- MongoDB Atlas: configured and connected; application CRUD/schema capability remains a separate gate where defined by the current contract.

A three-store aggregate may be true only when all required component checks pass. Do not manufacture a Redis alias in PostgreSQL runtime-state mode. Do not mark a worker ready without successful durable queue claim and required listener subscription.

## 8. Error semantics

Errors must be stable, non-sensitive, and distinguish malformed request, unauthenticated or unauthorized, approval required, idempotency conflict, unavailable dependency, lease lost, retryable execution failure, terminal execution failure, and evidence verification failure.

Return request/action/correlation identifiers when available. Never include credentials or sensitive database details.

## 9. Required tests before implementation is accepted

1. Request schema rejects unknown fields and malformed identifiers.
2. Unauthenticated and unauthorized requests cannot enqueue work.
3. Proposal creation remains pending approval and does not execute.
4. Duplicate same-key/same-payload requests resolve to one durable action.
5. Same key with different payload is rejected.
6. Queue publication failure is recoverable without duplicate execution.
7. Worker lease expiry fences stale worker writes.
8. Retryable and terminal failures map to distinct durable states.
9. Completion is impossible when required evidence is missing or invalid.
10. Notification failure does not roll back or rewrite committed state.
11. Supabase, Neon, and MongoDB readiness are independently tested.
12. Any required dependency failure makes aggregate readiness false.
13. Existing Agent API, AgentRun, PA delegation, and Comms regressions remain green.
14. Contract tests verify exact-string feature-flag behavior (`true` enables the explicit test gate; empty, `false`, or `TRUE` do not) without initiating live provider calls.

## 10. Acceptance and release gates

This proposal is accepted only after API compatibility review, implementation and isolated regression tests, exact-PR-head CI passes, security review of authorization/idempotency/lease fencing, evidence-backed three-store readiness verification, and reviewer approval.

No direct push to main, no bypass of failed checks, and no production deployment or database mutation is authorized by this draft.

## 11. Implementation sequence

1. Add contract tests around existing routes and AgentRun state transitions.
2. Implement only additive, backwards-compatible acknowledgement mapping.
3. Enforce durable idempotency at the existing persistence boundary.
4. Verify lease fencing and completion evidence.
5. Extend readiness tests for each independently required store.
6. Run the complete regression suite and exact-SHA CI before requesting merge.
