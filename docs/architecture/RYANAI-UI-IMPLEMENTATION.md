# RyanAI Mission Operating UI — Implementation Boundary

**Status:** UI hardening increment complete; live backend integration remains contract-gated  
**Branch:** `feat/ryanai-mission-operating-ui-20261117`  
**Route:** `#/architecture`  
**Scope:** Frontend navigation and interactive architecture presentation only

## What this increment adds

- A dedicated, authenticated Mission Architecture workspace integrated into the existing React application shell.
- Four interactive architecture-plane views: Control, Intelligence, Execution, and Evidence.
- A selectable map of all twelve target architecture domains.
- A workspace directory covering Command Center, Operator Console, Admin Console, Cockpit, RyanAI Studio, Quant Lab, Audiobook Studio, Comms, PhoneLink, Memory Vault, GitHub Integration, and Inference Console.
- A Gen-X execution-gate presentation and explicit boundaries for production, database, secrets, infrastructure, communications, trading, and merge operations.
- A hybrid responsive visual system: dark operational command surface with light information-dense architecture/workspace panels.

## Architecture mapping

| Domain | UI representation in this increment |
|---|---|
| Mission & Experience | Mission-to-outcome flow and workspace map |
| Identity & Governance | Gen-X policy and execution-gate view |
| Ontology & Context | Domain map and semantic-plane placement |
| Intelligence Fabric | Intelligence plane and Inference Console workspace |
| Agent Orchestration | Jarvis coordination model |
| Execution Fabric | Capability-adapter and execution-gate model |
| Memory & Knowledge | Memory Vault workspace and governed retention boundary |
| Data Foundation | PostgreSQL, Prisma, pgvector, Redis and object-storage concepts |
| Evidence & Observability | Evidence plane, verification and receipt model |
| Application Workspaces | Twelve-workspace directory |
| Infrastructure & Delivery | Netlify Functions and CI-delivery architecture description |
| Learning & Optimization | Evaluation and benchmark domain |

## Authority and security contract

- Gen-X remains the policy decision authority. The UI does not issue authorization decisions.
- Jarvis is presented as a bounded coordinator. It cannot grant permissions, approve its own work, or bypass policy.
- Models are reasoning components, not permission authorities.
- Capability adapters must independently enforce current server-side policy and approval immediately before consequential execution.
- Human approval is bound to the exact action/resource/context when policy requires it.
- The UI is not an authorization boundary. Existing backend identity, owner/admin checks and route restrictions remain authoritative.
- Unknown or unavailable policy state must fail closed for consequential actions.
- Production deployment, production database migration, secret changes, paid upgrades, production infrastructure changes, outbound communications, live trading and automatic merge remain outside this increment and retain their separate approval gates.
- No schema, migration, credential, environment variable, provider activation or infrastructure change is included.

## Current implementation boundary

The architecture workspace remains a deliberately non-authoritative architecture surface: it does not fabricate live health, queue, approval, deployment or test statuses. The UI hardening increment now covers keyboard-focus visibility, responsive navigation behavior, explicit preview/live-state labeling, and protected workspace access presentation. Admin settings now distinguish owner-only Comms from administrator-accessible workspaces, and stale capability copy has been removed where protected APIs already exist.

Live mission, ontology, Gen-X decision, Jarvis queue, model registry, capability invocation, evidence-ledger and Memory Vault telemetry must be connected only through existing authenticated contracts. Before adding endpoints or persistence, reconcile existing API routes, Gen-X policy services, Jarvis orchestration, Prisma/Supabase ownership, current migrations, and existing evidence/memory implementations. Do not create parallel tables or shadow authorization services.

## Validation required before merge

- CI must run against the exact pull-request head SHA.
- Require lint, application typecheck, tests, build, and applicable security checks.
- Review the mobile navigation, keyboard focus, accessibility semantics, route authentication, role restrictions, and disabled-workspace behavior. The current UI increment includes explicit non-interactive states for inaccessible privileged workspaces and visible focus rings for architecture controls.
- Verify no existing route behavior or user preferences regress.
- Treat queued, skipped, cancelled, missing, or provider-blocked checks as non-passing.
- Human review is required. Do not auto-merge.

## Delivery boundary

This PR is documentation and frontend-only. It does not authorize production deployment, production database work, provider calls, live communication, infrastructure changes, secret operations, paid upgrades, or auto-merge. A later production release requires separate explicit approval.


## Agent UI approval dialog accessibility follow-up (2026-11-28)

The app-owned Agent UI approval dialog now places initial focus on Decline, contains keyboard Tab navigation, maps Escape to decline, restores focus to the invoking control after dismissal, and programmatically associates the approval summary with the dialog. These are interaction and accessibility safeguards only: the server remains authoritative for authorization, and approving the UI prompt does not grant server permissions. Regression tests cover initial focus, Escape dismissal, and focus restoration. Exact-head CI and security validation are still required before release.


## Command Center mobile drawer accessibility follow-up (2026-11-28)

The conversation-history and live-telemetry drawers now use mutually exclusive modal state, explicit trigger-to-dialog `aria-controls` relationships, shared keyboard Tab wrapping, a focus-in containment guard, Escape dismissal, and trigger focus restoration. `src/lib/dialogFocus.test.ts` covers forward/backward wrapping and focus that escapes the dialog. Exact-head tests and CI/security evidence remain required before release; this patch does not change backend or provider integrations.


### Operator Console offline outbox account-switch safety (2026-11-28)
- Scoped outbox reads and sync UI updates to the account and request generation that initiated them; late IndexedDB/network completions are ignored after an auth-account change.
- Clear prior-account queue/error presentation on account changes and filter rendered records by the active owner as a final UI boundary. Existing stable task IDs and server acceptance rules remain unchanged.
## Operations Center approval freshness (2026-11-28)

The administrator approval inbox now hides stale actions while a refresh is pending and after a refresh failure. This prevents a user from acting on a previously loaded queue that may no longer represent current pending approvals. The error and a specific stale-queue warning remain visible; decisions become available again only after a successful refresh. Regression coverage verifies stale actions and their controls are absent after a failed refresh. Backend authorization remains unchanged. Exact-head test and CI/security verification remain pending.
## PhoneLink async state follow-up (2026-11-28)

The PhoneLink Comms inbox now distinguishes a confirmed empty result from a failed request. On inbox failure, previously loaded events remain visible, an accessible error is shown with a retry action, and the interface states that inbox emptiness cannot be confirmed. A successful retry clears the error. Periodic polling no longer re-displays the initial device-loading placeholder after the first completed load. A regression test covers retention of the last known events after an inbox refresh failure. Exact-head test and CI/security results are still required before release.


### Operator Console replay outcome truthfulness (2026-11-28)
- Offline outbox entries retain an explicit delivery state: queued, rejected, or uncertain. Transport failures and malformed/missing per-task acknowledgements are uncertain because the server may have committed the stable task ID before the response was lost; explicit per-task negative acknowledgements are rejected.
- Retries always reuse the original task ID. The API's AgentRun primary key plus owner/objective match is the idempotency boundary; an existing same-owner/same-objective run is returned rather than creating a second execution, while mismatched owner or objective reuse is rejected.
- Local records are removed only after an explicit positive acknowledgement for that exact task ID. Uncertain and rejected records remain retryable and are presented distinctly; worker execution state remains separate in task history.


### Offline task replay reconciliation (2026-11-28)
- Replay dispatch exceptions are reported as `uncertain`, never as definite rejection, because persistence may have committed before a connection failure.
- Authenticated `POST /api/agent/ops/tasks/reconcile` accepts batches of 1–20 stable task IDs plus objectives and queries only records owned by the authenticated user.
- Exact ID + matching objective confirms the existing run; same-owner objective mismatch is a conflict; missing or cross-owner IDs remain unresolved without disclosing another account's record.
- Local outbox entries are removed only after explicit exact-ID acceptance. Unresolved and uncertain entries remain retryable with the same task ID.


### Operator Console reconciliation wiring (2026-11-28)
- The reconnect flow now invokes exact-ID reconciliation for every replay item that was not explicitly accepted or definitively rejected by the sync response.
- A reconciliation response can clear an outbox record only when it explicitly confirms the same task ID; unresolved, missing, or failed reconciliation keeps the task locally retryable.
- Regression tests cover successful reconciliation after ambiguous dispatch and retention when exact-ID lookup remains unresolved.


### Dialog focus test runtime (2026-11-28)
- `src/lib/dialogFocus.test.ts` explicitly selects Vitest's `happy-dom` environment because it creates DOM nodes and verifies keyboard focus. The repository default remains `node` for non-browser suites.
- `happy-dom` is already a declared development dependency; no additional package installation is needed.
- Exact-head CI is required to validate the regression suite.
