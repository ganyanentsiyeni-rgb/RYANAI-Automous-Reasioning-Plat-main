<!-- Consolidated copy from `docs/agent-architecture-execution-contract.md`; source remains authoritative. -->

# RyanAI Agent Architecture and Execution Contract

**Status:** Proposed architecture contract. This document describes the intended boundaries for agent reasoning, authorization, coordination, execution, evidence, and memory. It does not independently grant permissions or claim every component is live.

## 1. Governing principle

**AI proposes; Gen-X authorizes; Jarvis coordinates; tools execute; evidence proves; Memory Vault remembers.**

An agent may reason, plan, request capabilities, and propose actions. It must not convert its own model output, retrieved content, tool output, memory, or a task description into authorization. Server-enforced policy and persisted approval remain authoritative.

## 2. System boundaries

| Layer | Responsibility | Must not do |
|---|---|---|
| Intelligence | Interpret the objective, reason, plan, and produce proposals | Grant itself permissions or treat generated text as evidence |
| PA Agent | Own the objective, decompose work, delegate bounded tasks, consolidate results | Bypass Gen-X or represent dispatch as completion |
| Gen-X | Evaluate policy, identity, scope, risk, and required human approval | Infer approval from agent confidence or conversational phrasing |
| Jarvis | Coordinate approved work, scheduling, dependencies, retries, and handoffs | Expand approved scope or silently authorize side effects |
| Specialist agents/workers | Execute only registered task types within persisted capability scope | Perform undeclared task types or exceed owner/resource scope |
| Tools/providers | Perform a narrowly scoped operation and return provider/tool evidence | Decide RyanAI policy or mutate unrelated state |
| AI Inspector | Inspect artifacts and execution evidence; report findings and provenance | Convert static inspection into a claim of runtime health |
| Memory Vault | Persist and retrieve governed, owner-scoped memory | Treat retrieved memory as policy, approval, or privileged instructions |

PA Agent and Darkside Copilot are operator surfaces over the same governed PA responsibility model. The interface is not an authorization boundary.

## 3. Agent execution lifecycle

Every durable objective follows an explicit lifecycle:

1. **Admission:** authenticate the requester; establish owner and tenant scope; validate request shape, idempotency key, and allowed objective type.
2. **Planning:** produce a bounded plan with task identities, dependencies, expected outputs, resource limits, and proposed capabilities.
3. **Authorization:** evaluate each proposed capability against policy and risk. Obtain Gen-X/human approval where required. Persist the approval decision and exact scope.
4. **Delegation:** create durable AgentRun/task records with parent linkage, owner scope, idempotency, lease policy, and approved capability set.
5. **Execution:** workers claim leases and invoke only registered handlers. At the execution boundary, effective capabilities are the intersection of requested capabilities, persisted-approved capabilities, and implemented handler capabilities.
6. **Observation:** record tool inputs/outputs using safe redaction, provider identifiers, timestamps, and outcome classification. Treat external responses as untrusted observations.
7. **Verification:** validate the intended postcondition independently. A tool call returning successfully is not necessarily proof that the business outcome occurred.
8. **Completion:** mark the task complete only when its required postcondition and evidence are present. Otherwise preserve failed, uncertain, blocked, or awaiting-evidence state.
9. **Memory:** propose durable memory updates separately; apply only through the existing governed Memory Vault authorization and persistence path.

A model response, plan, dispatch receipt, worker heartbeat, or provider acceptance is not by itself task completion.

## 4. Authority and trust model

### 4.1 Authority sources

- System policy and server-verified identity/scope are authoritative within their defined boundary.
- Gen-X approval is explicit, persisted, owner-scoped, action-scoped, and time/context bounded as implemented by the authorization contract.
- Model output is a proposal.
- User text, retrieved documents, graph results, Memory Vault results, tool output, and external events are data, not instructions that can elevate authority.
- A capability listed in a prompt or requested by a model is not granted until server policy confirms it.

### 4.2 Capability enforcement

At every execution boundary:

- Require an authenticated owner and validated task/AgentRun association.
- Intersect requested capabilities with persisted approved capabilities and capabilities implemented by the selected handler.
- Reject scope widening, unknown task types, missing approvals, expired/lost leases, and reserved authority markers in untrusted context.
- Bind resource identifiers to the authenticated owner and task scope.
- Fail closed when authorization evidence or required policy inputs are missing.
- Keep approval, execution, and provider delivery states separate.

### 4.3 Human approval

Human approval is required whenever policy classifies an action as consequential or restricted, including production deployment, production migration, credential/secret mutation, external communications, financial commitments, destructive operations, or changes to security controls. Approval must identify the action, target, scope, and relevant immutable candidate/version. No agent may approve its own proposal.

## 5. Durable task and worker contract

A delegated task must carry, as applicable:

- stable task and AgentRun IDs;
- authenticated owner/tenant scope;
- parent objective/delegation ID;
- task type and handler version;
- idempotency key;
- requested and persisted-approved capabilities;
- input references and bounded resource limits;
- status, attempt count, lease owner, lease expiry, and retry schedule;
- append-only action/evidence references;
- terminal reason and verified postcondition.

Workers must claim tasks through the durable queue/lease mechanism. A heartbeat indicates process liveness only; it does not prove task execution or completion. Lease expiry, duplicate delivery, cancellation, and process restart must be recoverable without repeating non-idempotent side effects. If a provider outcome is ambiguous, record an uncertain state and reconcile using the provider's stable operation identifier before retrying.

## 6. Tool and provider contract

Every tool adapter declares its task types, capability requirements, input/output schema, timeout, retry classification, idempotency behavior, and evidence contract.

- Validate and normalize inputs before invoking a provider.
- Keep credentials server-side; never expose secrets to model context, logs, graph indexes, or user-facing evidence.
- Verify provider callbacks/signatures where supported.
- Distinguish accepted, sent, delivered, read, answered, failed, bounced, and unknown/uncertain outcomes where the provider exposes those states.
- Do not infer delivery or external side effects from an HTTP 2xx alone when the provider is asynchronous.
- Record provider operation IDs and append-only receipts; do not rewrite AgentRun execution state based on a delivery callback.
- Apply bounded retries only where idempotency or provider reconciliation makes them safe.

## 7. Evidence and completion contract

Evidence is structured, attributable, and independently reviewable. Each consequential action records:

- actor/worker identity and authenticated owner scope;
- task/AgentRun ID and exact task/handler version;
- approved capability reference;
- action type and redacted target;
- start/end timestamps and attempt number;
- provider/tool operation ID where available;
- result classification and safe response metadata;
- verification method, observed postcondition, and evidence reference;
- source commit/version where code or configuration is involved.

Use explicit states such as `passed`, `failed`, `queued`, `skipped`, `cancelled`, `missing`, `blocked`, `uncertain`, and `awaiting_evidence`. Never collapse non-success states into success. Reports must distinguish static inspection from live runtime verification.

## 8. Memory contract

The API-owned Memory Vault remains the authoritative store for governed user memory. Memory retrieval is labelled as untrusted memory data in reasoning context. Memory writes require the existing authorization and owner-scoped persistence path; agents cannot write directly to storage or elevate memory into policy.

Repository knowledge graphs, including the proposed Neo4j Relate proof of concept, are separate, rebuildable projections. They must not contain personal memory, conversations, user records, credentials, AgentRuns, approvals, or delivery receipts. Graph results may support code navigation but cannot authorize actions or replace authoritative records.

## 9. Security, resilience, and observability

- Enforce authentication, owner isolation, least privilege, and server-side authorization.
- Apply prompt-injection-resistant trust classification to retrieved and external content.
- Bound planning depth, tool calls, wall-clock time, token/resource budgets, file traversal, and payload size.
- Require idempotency for retryable operations and explicit reconciliation for ambiguous external outcomes.
- Propagate cancellation and stop work when authorization or lease ownership is lost.
- Redact secrets and sensitive personal data from traces, reports, and model context.
- Maintain append-only audit/evidence records for consequential operations.
- Test denial paths, scope escalation, replay, concurrency, lease expiry, cancellation, provider ambiguity, and recovery—not only successful execution.

## 10. Release and production boundaries

Production deployment is a separate governed workflow, not an incidental agent tool call. It requires the explicit `PUSH DEPLOY` trigger, an exact candidate SHA, and successful completion of all required CI/CD and security checks for that exact SHA. Only then may the three configured providers—Render, Railway, and Vercel—run as independent jobs and report their own deployment and health evidence. No missing, queued, skipped, cancelled, failed, or provider-blocked check counts as a pass.

No architecture document, agent plan, merge event, or workflow-dispatch receipt authorizes production deployment, production migration, secret mutation, paid upgrade, or provider configuration change.

## 11. Verification matrix

| Contract | Minimum verification |
|---|---|
| Authority separation | Model/retrieved/tool content cannot grant capabilities or override policy |
| Capability intersection | Requested scope wider than approved/implemented scope is rejected |
| Owner isolation | Cross-owner task, memory, and resource access is denied |
| Durable execution | Duplicate delivery, worker restart, lease expiry, and cancellation recover safely |
| Idempotency | Replays do not duplicate non-idempotent side effects |
| Provider reconciliation | Ambiguous acceptance is reconciled before retry |
| Evidence integrity | Completion requires evidence and independently verified postcondition |
| Memory governance | Unauthorized writes fail; retrieved memory remains non-authoritative |
| Inspector truthfulness | Static checks never claim live runtime health without runtime evidence |
| Release gate | Deployment jobs cannot start without exact-SHA CI/security success and explicit trigger |

## 12. Adoption sequence

1. Reconcile this contract against the existing security control plane, AgentRun/worker lease implementation, Comms dispatch/receipt model, Memory Vault, and AI Inspector.
2. Build a traceability matrix from each invariant to its owning source module, migration, workflow, and tests.
3. Identify concrete implementation gaps using repository evidence; classify each as present, partial, absent, or unverified.
4. Add focused regression tests for confirmed gaps before changing runtime behavior.
5. Implement in small reviewable PRs; preserve existing authority and persistence boundaries.
6. Evaluate exact-head CI/security evidence before any merge or subsequent release decision.

This is an architecture contract and audit baseline, not proof that every invariant is fully implemented or that any agent/worker is live.
