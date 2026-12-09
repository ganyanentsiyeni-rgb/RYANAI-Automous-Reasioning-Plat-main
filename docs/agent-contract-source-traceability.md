# RyanAI Agent Contract — Source Traceability Audit

**Review baseline:** `main` at `73577d0a890b058f69aaa16abe88b444a4ae6c3e`  
**Related contract:** `docs/agent-architecture-execution-contract.md`  
**Scope:** committed source and documentation inspection only. No live service, database, provider, queue, or worker was queried. This report does not certify runtime health or production readiness.

## Classification

- **Implemented (source-level):** the inspected code contains a concrete control or behavior for the stated requirement.
- **Partial:** a relevant control exists, but the full contract is not established or is explicitly incomplete.
- **Unverified:** repository evidence is insufficient to establish the behavior, or it requires live/runtime evidence.
- **Absent (in inspected scope):** the inspected source/documentation explicitly says the capability is not implemented. This is not a repository-wide proof of absence.

## Traceability matrix

| Contract area | Classification | Source evidence | Finding / remaining proof |
|---|---|---|---|
| Trust classification for retrieved, memory, tool and model content | Implemented (source-level) | `src/agent/securityControlPlane.ts`; `src/agent/operations.ts`; `src/agent/memoryContext.ts` | Context types distinguish system, human request, retrieved data, memory data, tool output, model output and external events. Non-system context receives no authority; memory/tool/model output is explicitly non-authoritative. Verify every reasoning/tool entry path uses the governed wrapper. |
| Capability intersection | Implemented (primitive); partial (end-to-end coverage) | `src/agent/securityControlPlane.ts` | `intersectCapabilities` computes requested ∩ persisted-approved ∩ handler-implemented, and `assertCapabilitySubset` rejects widening. Audit every executor/adapter to prove these primitives are applied at the final side-effect boundary. |
| PA delegation admission and Gen-X decisions | Implemented (source-level) | `src/server/routes/agentOperations.ts`; `src/agent/paJarvisHandshake.ts`; `src/agent/paDelegationService.ts` | Authenticated route validates objective/capability list, owner requirements for Comms/deployment, explicit `PUSH DEPLOY` phrase, and evaluates requested capabilities through Gen-X before persisting delegation. Verify persistence, replay and approval binding with tests and runtime evidence. |
| Durable AgentRun queue, approval and leases | Implemented (source-level); runtime unverified | `src/agent/operations.ts`; `src/agent/agentRunLease.ts`; `prisma/schema.prisma`; `database.yml`; `docs/operations/agent-runs-runtime-recovery.md` | Queue claim, lease filter/heartbeat, retry/recovery, execution-scope and fail-closed approval contract are represented in source/schema/docs. The runbook explicitly distinguishes repository compatibility from live DB attestation. No current DB schema or worker liveness was checked in this audit. |
| Studio native task lifecycle | Implemented (separate execution path) | `src/server/engineering/studioNativeCore.ts`; `docs/studio/NATIVE_CORE.md` | Studio owns separate project/task/artifact/event records, row-lock/lease claims, dependency checks and Gen-X task authorization. Its documentation says it is separate from legacy AgentRun/Jarvis intake; do not conflate Studio task execution with AgentRun worker execution. |
| Worker roster and 12-module accountability | Partial | `src/agent/workerRegistry.ts`; `docs/architecture/RYANAI-12-MODULE-AGENT-WORKFORCE.md`; `src/agent/moduleAgentRegistry.ts` | Source roster declares 10 shared specialist workers; the workforce document defines 12 module-agent assignments as an ownership model and explicitly says it is not proof twelve model processes are running. Runtime dispatch, active availability, scheduling and telemetry need separate verification. |
| Memory Vault persistence and account scoping | Implemented (source-level) | `src/server/memory/memoryService.ts`; `src/agent/tools/memoryTools.ts`; `src/agent/memoryContext.ts` | API-owned service requires verified principal IDs and scopes queries by user. Agent memory mutations require Gen-X checks plus server-verified AgentRun context and owner confirmation. Retrieval is governed as memory data, not authority. Verify all HTTP and agent write paths remain behind this service. |
| Memory writes are separate from model reasoning | Implemented (source-level) | `src/agent/tools/memoryTools.ts`; `src/server/memory/memoryService.ts` | `remember_fact` and `forget_memory` use guarded service methods; direct model-provided principal IDs are not accepted by the persistence boundary. Check transaction-level approval/lease locking and evidence behavior with targeted tests. |
| Comms authorization and durable message history | Partial | `src/server/comms/authorization.ts`; `src/server/comms/history.ts`; `src/server/comms/index.ts` | Gen-X and verified-destination checks, exact-action approval lookup, idempotent outbound reservation and provider-message reconciliation are present. The inspected history module is provider-neutral CommunicationMessage history; this audit did not establish that every channel uses the newer append-only `OutboundCommsDispatch` / `CommsDeliveryReceipt` contract end-to-end. |
| AI Inspector deterministic audit and evidence UI | Partial | `scripts/ai-inspector-audit.mjs`; `docs/AI_INSPECTOR_AUDIT_AGENT.md`; `src/components/admin/AIInspectorEvidencePanel.tsx`; `src/agent/workerRegistry.ts` | A deterministic read-only audit and a report evidence panel/task type exist. Static audit output is not live runtime health. Confirm the task handler, persisted evidence chain, report digest verification and exact CI invocation on the current head. |
| MCP tool governance | Partial | `docs/architecture/AGENT_GOVERNANCE_ENGINE.md`; `mcp-server/TOOL_REGISTRY.md` | Registry metadata and execution-time API reauthorization are documented. The governance document explicitly states runtime agent-profile binding, durable audit persistence, SIEM streaming and sandbox isolation are not implemented in that phase. |
| Durable append-only audit for all consequential actions | Unverified / partial | `src/agent/engineeringEvidence.ts`; `docs/architecture/AGENT_GOVERNANCE_ENGINE.md` | AgentRun evidence and Comms receipt paths exist, but the governance document explicitly disclaims a universal durable audit store/SIEM. Do not claim one complete cross-system append-only audit ledger without proving every consequential path and retention semantics. |
| Independent postcondition verification | Partial | `src/agent/engineeringEvidence.ts`; `src/server/comms/history.ts`; `src/components/admin/AIInspectorEvidencePanel.tsx` | Several paths record evidence and distinguish provider status. This audit does not establish a uniform verifier contract across all task handlers. Map acceptance criteria to concrete verifier functions and negative tests. |
| Production release gate | Not enabled in the current PA AgentRun worker | `src/server/routes/agentOperations.ts`; `src/agent/agentRunExecution.ts`; `src/components/PADelegationPanel.tsx` | The API allowlist contains `deployment.execute`, but it is absent from `PA_WORKER_IMPLEMENTED_CAPABILITIES`; admission therefore rejects it before persistence, and the UI keeps it disabled pending the Netlify-specific release integration. No provider workflow was triggered. |

## Priority gaps to resolve

1. **Prove capability enforcement at the final side-effect boundary.** Inventory every worker handler and tool adapter; show the effective capability set is derived from persisted approval and the exact registered handler allowlist. Add negative tests for scope widening and stale approval.
2. **Reconcile the two durable task systems.** Document which objectives use AgentRun/Jarvis and which use StudioTask. Verify their ownership, cancellation, retry, evidence and approval semantics independently; avoid presenting one as proof of the other.
3. **Complete workforce identity-to-runtime mapping.** The 10-worker roster and 12-module ownership registry are definitions, not liveness evidence. Establish how worker IDs, module-agent IDs, task types and execution identities are bound at runtime.
4. **Prove Comms dispatch/receipt consistency.** Trace each channel from inbound provider ID through AgentRun, outbound idempotency reservation, provider response, append-only receipt and reconciliation. Keep task completion separate from delivery state.
5. **Define the Inspector evidence trust chain.** Pin the audit script version and input commit; verify report digest, source paths, exit status and persisted AgentRun evidence. Distinguish repository audit findings from live provider/runtime health.
6. **Close governance gaps deliberately.** Runtime agent-profile binding, universal durable audit/SIEM, and sandbox isolation are explicitly not claimed by the current governance phase. Treat each as a separate design and test item, not an assumed feature.
7. **Verify live state separately.** Current queue depth, lease freshness, worker availability, DB schema, provider health and deployed version require authenticated live evidence. Source inspection cannot establish them.

## Recommended test additions

- Unit: requested/approved/implemented capability intersection; empty intersection; duplicate requests; reserved authority markers; objective-hash drift.
- Authorization: missing, stale, wrong-owner, wrong-objective and wrong-capability approval; Gen-X deny/unavailable; owner confirmation mismatch.
- Queue: concurrent claim, lease expiry, heartbeat loss, cancellation, worker restart, retry exhaustion and duplicate notification.
- Studio: dependency cycle, missing/failed dependency, approval-required task, lease fencing and cross-owner access.
- Memory: cross-owner read/write/delete denial; agent write without live approved AgentRun; missing owner confirmation; retrieval cannot elevate authority.
- Comms: duplicate inbound webhook, duplicate outbound idempotency key, ambiguous provider acceptance, callback replay, missing receipt and concurrent recovery.
- Inspector: malformed report, digest mismatch, stale source commit, missing evidence file and static report incorrectly presented as live health.
- Release: exact-SHA required-check failure/queued/skipped state blocks dispatch; provider jobs remain independent after the gate; no provider dispatch without explicit owner trigger.

## Audit limits and next step

This is a source-traceability review of committed code and documentation at the baseline SHA above. It is not a full static-analysis run, test execution, code-coverage report, database inspection, or runtime audit. No findings here authorize changing production behavior.

The next implementation should be narrow: first add tests around confirmed high-risk gaps, starting with capability enforcement and the distinct AgentRun/StudioTask execution paths. Do not add a new framework or dependency until the existing contracts are reconciled.


## Focused worker-boundary follow-up (source audit)

The AgentRun worker revalidates the owner-scoped PA delegation record, approved run/delegation status, delegation ID, and equality between persisted requested capabilities and the run's persisted execution scope before entering capability handlers. The admission and approval routes reject any requested capability without a concrete handler. The worker's Gen-X-checked implemented set is exactly `repository.inspect`, `diagnostics.run`, `ai-inspector.inspect`, and `comms.task.create`. Repository inspection, read-only diagnostics, AI Inspector execution, and internal-only Comms task creation are implemented in this AgentRun path; Comms remains internal-only and does not dispatch external messages.

The broader capability allowlist also names `patch.propose`, `tests.run`, `evidence.record`, and `deployment.execute`, but none is in `PA_WORKER_IMPLEMENTED_CAPABILITIES`. Those requests fail closed at admission/approval rather than being treated as completed work. The PA delegation panel correctly keeps patch proposals, isolated tests, separate evidence actions, and deployment disabled; it exposes diagnostics, repository inspection, AI Inspector, and the required internal Comms capability. `DarksideCopilot` embeds this shared PA delegation panel and separately polls the PA observer status endpoint. These are source-level wiring facts, not proof of a live worker heartbeat or successful execution.

The deployment API policy still recognizes the explicit `PUSH DEPLOY` phrase and owner/Gen-X checks, but that policy entry is not a worker implementation. Deployment remains unavailable until the Netlify-specific release integration is validated and deliberately enabled. This audit did not trigger Render, Railway, Vercel, Netlify, or any provider workflow.

AI Inspector has a deterministic read-only audit, a Studio task handler, persisted report evidence, a digest-verification read path, and an evidence UI. Digest and event-chain verification establish consistency of stored evidence; they do not independently establish source authenticity or provenance. The panel's presence does not prove a live audit has run.

Limits: this is static source inspection. It does not prove live worker liveness, provider availability, hosted database parity, source authenticity, CI completion, or deployed SHA. No deployment, hosted database operation, or production change was performed.

### Follow-up: PA AgentRun admission capability boundary

The PA delegation create route checks requested capabilities against the concrete `PA_WORKER_IMPLEMENTED_CAPABILITIES` registry before Gen-X evaluation or persistence. Unsupported scopes are rejected with HTTP 400 and the unsupported capability list; the route does not create a PA delegation or AgentRun. The approval route repeats the check for previously persisted pending delegations and returns HTTP 409 before Gen-X evaluation or approval. Regression tests cover both rejection boundaries and a supported `repository.inspect` admission path. This guard is scoped to the AgentRun/Jarvis worker path and does not claim that the broader PA capability catalogue has handlers or that other execution paths implement these capabilities.
