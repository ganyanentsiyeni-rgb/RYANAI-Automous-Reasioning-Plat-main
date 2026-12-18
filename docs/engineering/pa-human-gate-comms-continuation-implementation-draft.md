# Draft implementation: PA HumanGate → Comms continuation

> **Status: design draft only.** This branch deliberately does not claim that dispatch extraction or a continuation worker is implemented. The current source was inspected and the implementation boundary is documented here so the code change can be completed and tested without weakening the existing owner-approval boundary.

## Confirmed source state

- `src/server/comms/index.ts` owns `POST /api/comms/send`. It validates an authenticated owner session, communications feature flags, optional owner-scoped `agentRunId`, provider configuration, HTTPS callback configuration, attachment scan state, the exact `CommsActionPayload`, and its approval. It atomically reserves the outbound message and dispatch row, consumes the one-time approval inside the transaction, then calls the provider after commit.
- `src/server/comms/authorization.ts` exports `buildCommsActionPayload`, `hashCommsActionPayload`, `assertCommsActionAuthorized`, `claimCommsAction`, `finishCommsAction`, and `decideCommsApprovalFromHumanGate`. Destination verification is private to this module. The dispatch authorization is owner-, approval-, destination-, expiry-, and payload-hash-bound.
- `src/server/routes/humanGates.ts` persists `PaHumanGateContinuation` when an agent-requested HumanGate is approved or rejected. Approval continuations are `pending`; rejected continuations are terminal `closed`. It emits `pg_notify('pa_human_gate_continuation', ...)` after inserting the durable row.
- `prisma/schema.prisma` already defines `PaHumanGateContinuation` with `leaseToken`, `leaseExpiresAt`, `attemptCount`, `availableAt`, `lastError`, and terminal `completedAt`. The continuation row currently stores the HumanGate ID, owner, originating AgentRun, delegation, decision, and HumanGate binding hash. The exact Comms approval ID and payload hash are held by the immutable HumanGate binding and the referenced `CommsSendApproval`.
- `src/agent/operations.ts` has an AgentRun worker using database leases and `FOR UPDATE SKIP LOCKED`, but the existing AgentRun queue does not consume `PaHumanGateContinuation`.

## Required implementation

### 1. Extract the existing authorized dispatch operation

Create a server-only service, e.g. `src/server/comms/dispatchService.ts`, and move the complete governed dispatch operation out of the Fastify route. The route becomes an adapter that:
1. authenticates the request and obtains the verified owner principal;
2. performs HTTP input validation and maps service outcomes to HTTP responses;
3. invokes the service with the principal and normalized request.

The service must accept a trusted owner principal (not a caller-supplied owner ID or a PA identity proof), and reject principals that are not authenticated owners. It must preserve, without omission or weaker alternatives:

- `isCommunicationsEnabled()` and `isCommunicationsTestAuthorized()`;
- owner-scoped AgentRun lookup whenever an AgentRun ID is supplied;
- exact canonical `CommsActionPayload` construction and `hashCommsActionPayload` matching;
- verified, non-revoked destination check;
- current, unexpired, approved `CommsSendApproval` for that owner and exact hash;
- attachment ownership and clean malware-scan status;
- outbound message + dispatch reservation and one-time approval claim in one database transaction;
- provider I/O only after the reservation/claim transaction commits;
- existing idempotency/replay and uncertain-outcome behavior;
- provider receipt/status persistence and `finishCommsAction` handling.

The PA continuation worker must call this same service with a narrowly scoped trusted server principal derived only after it has revalidated the persisted HumanGate, owner, originating run, delegation, approval and payload. It must not call the HTTP route with forged request objects, call provider SDKs directly, or bypass the service. Do not add a boolean such as `skipOwnerAuth` or a generic `internal=true` bypass.

The service should return a typed result (accepted, replayed, uncertain, rejected, or retryable failure) rather than depending on Fastify's `reply` object. Provider adapters remain the only code that performs external I/O.

### 2. Claim continuations with database leases

Add a dedicated continuation processor (e.g. `src/server/comms/paHumanGateContinuationWorker.ts`). Claim one eligible row atomically in a short transaction using a CTE with `FOR UPDATE SKIP LOCKED`, then set a fresh unpredictable lease token, lease expiry, incremented attempt count and processing status. A claim must include:

- `status = 'pending'` and `available_at <= NOW()`; or an expired processing lease eligible for recovery;
- bounded attempt count and deterministic backoff;
- ordering by `available_at, created_at, id`;
- `RETURNING` the continuation identity and lease token.

All later writes must be compare-and-set updates matching continuation ID, `status = 'processing'`, and the exact lease token. A worker that loses its lease must not complete, retry, or dispatch. Notifications are wake-up hints only; startup drain and periodic recovery polling must discover committed rows even if NOTIFY is lost.

The claim SQL should follow the established pattern in `claimNextAgentRun`, but use the continuation table and its own lease. Keep the transaction short; never hold a row lock across provider I/O.

### 3. Revalidate before resuming

Before invoking dispatch, reload and verify all of the following from the database:

1. Continuation owner equals HumanGate owner, AgentRun owner and delegation owner.
2. HumanGate ID equals continuation HumanGate ID; scope is `comms`; status is `approved`; it is not expired or invalidated.
3. Recomputed canonical HumanGate binding digest equals both `human_gates.binding_hash` and continuation `binding_hash`.
4. HumanGate binding's `agent_run_id` equals continuation AgentRun ID and the requester/originating AgentRun is still owned by the same owner.
5. The matching delegation belongs to the same owner and originating AgentRun and is still approved.
6. HumanGate binding contains a valid `comms_approval_id` and 64-character `payload_hash`.
7. The referenced `CommsSendApproval` belongs to the same owner, is `approved`, is unexpired, and has exactly the same payload hash.
8. Reconstruct and normalize the canonical `CommsActionPayload` from the persisted approval payload; recomputed hash equals both the approval row hash and HumanGate binding hash.
9. Destination remains verified and non-revoked immediately before the one-time claim.

Never infer approval from inbound SMS/WhatsApp replies, provider receipts, delivery callbacks, notification payloads, or a PA delegation approval. Only the separately authenticated HumanGate owner approval plus the exact Comms approval can authorize dispatch.

### 4. Terminal and retry behavior

- **Approved and valid:** dispatch exactly once through the extracted governed service; persist the provider outcome; mark continuation completed only if the lease token still matches.
- **Rejected:** close without dispatch. Do not create a provider reservation.
- **Expired, invalidated, mismatched owner, stale binding, missing run/delegation, wrong approval ID/hash, revoked destination, or non-approved approval:** close as blocked/invalidated/expired with an audit reason; do not call a provider.
- **Transient database/provider preparation failure before the provider request:** release to pending with bounded exponential backoff, preserving the same idempotency key.
- **Provider outcome uncertain after request may have been accepted:** mark the outbound dispatch/approval uncertain and close or park the continuation in a non-dispatchable reconciliation state. Never automatically retry an uncertain provider request.
- **Lease lost:** no further writes and no dispatch unless the lease was revalidated immediately before the atomic approval claim. A stale worker must not be able to claim a second time.

Use an explicit terminal reason and append AgentRun evidence against the originating run. Do not turn rejected or invalidated actions back into pending work.

### 5. Provider receipt linkage

Pass the originating AgentRun ID through the service to the outbound communication reservation and persisted communication history. Provider message IDs and delivery receipts must resolve to that same outbound message/AgentRun. Keep provider acceptance distinct from final delivery; a webhook receipt is evidence of provider state, never an approval signal.

### 6. Runtime integration

- Subscribe to `pa_human_gate_continuation` as a wake-up signal where a persistent worker is available.
- Add startup drain and periodic recovery to the worker lifecycle.
- For Netlify, use a bounded Background Function/invocation to claim and process one continuation per invocation; do not assume a permanent process or timer survives serverless recycling.
- Do not add a new host. Netlify remains the only RyanAI deployment target.
- Do not perform production migrations or dispatch provider messages as part of implementation or CI.

## Required tests

Add focused unit/integration coverage for:

| Area | Required assertion |
|---|---|
| Service extraction | HTTP and worker call the same service; no weaker worker-only dispatch path |
| Authorization | unauthenticated/non-owner principal, owner mismatch, unverified/revoked destination and disabled feature flags all reject before provider I/O |
| Binding | wrong gate, wrong owner, wrong AgentRun, wrong delegation, wrong approval ID, changed binding hash and changed payload hash all close without dispatch |
| Expiry | expired HumanGate and expired Comms approval close without dispatch |
| Decisions | approved resumes; rejected closes; inbound reply/receipt/NOTIFY alone never resumes |
| Claim concurrency | two workers racing with `SKIP LOCKED` claim at most one lease |
| Lease fencing | expired lease can be recovered; old lease token cannot complete or dispatch |
| Replay | duplicate notification and repeated invocation produce one provider dispatch; accepted/reconciled replay returns persisted result |
| Uncertain provider result | uncertain result is never automatically resent |
| Commit ordering | provider adapter is not called until reservation and one-time approval claim transaction commits |
| Receipts | provider receipt and outbound communication remain linked to the originating AgentRun |
| Recovery | lost notification, worker restart, retry backoff and max-attempt terminal behavior are covered |

## Acceptance gates

- TypeScript typecheck and the focused Comms/HumanGate/worker tests pass.
- Existing Comms authorization and dispatch tests remain green.
- New negative authorization tests prove no provider calls for all rejected paths.
- CI evidence must be for the exact PR head SHA.
- This draft does not authorize production database migration, provider dispatch, merge, or deployment. Netlify deploy remains separately gated by the project's exact-SHA release policy.
