# RyanAI canonical topology and deployment contract

**Status:** Approved target architecture; documentation-only contract.
**Baseline inspected:** canonical `main` and the Netlify-first runtime contract as of 10 December 2026.
**Authority:** This document defines service ownership and migration gates. It does not assert that target hosting is already implemented or healthy.

## 1. Architectural objective

> One RyanAI platform. One authoritative memory. One orchestration authority. Multiple specialised intelligence engines. Independently deployable services. End-to-end operational reliability.

RyanAI is a modular platform with explicit control, execution, and data planes. Keep the core API cohesive; split out workloads only when their runtime, scaling, security, or availability requirements justify independent deployment. Do not introduce Kubernetes, a service mesh, another database, another agent framework, or another infrastructure provider as part of this completion effort.

## 2. Logical topology

```mermaid
flowchart TB
  U[Web and mobile clients] --> EDGE[Experience delivery]
  EDGE --> API[Authenticated RyanAI API]
  API --> GX[Gen-X policy and authorization]
  GX --> J[Jarvis / single orchestration authority]
  J --> WF[Durable workflow and task dispatcher]
  J --> MR[Specialist model router]
  J --> MEM[Memory and private RAG]
  J --> TOOLS[Governed tool and MCP gateway]
  MR --> NVIDIA[NVIDIA specialist]
  MR --> QWEN[Qwen specialist]
  MR --> LOGIC[Logic specialist]
  MR --> LOCAL[Ollama local inference]
  WF --> WORKERS[Isolated persistent workers]
  WORKERS --> TOOLS
  MEM --> PG[(Supabase PostgreSQL + pgvector)]
  API --> PG
  WF --> PG
  API --> CACHE[(Redis / Valkey - ephemeral)]
  WF --> CACHE
  TOOLS --> COMMS[Communications]
  TOOLS --> STUDIO[Studio and media workflows]
  TOOLS --> QUANT[Quant Lab - paper-only]
  GX --> APPROVAL[Human approval checkpoint]
  APPROVAL --> TOOLS
  API --> OBS[Logs, metrics, traces and audit]
  WF --> OBS
  WORKERS --> OBS
```

The diagram is logical, not a claim that every box is a separate deployed service. The API, Gen-X enforcement adapter, orchestration entry point, and memory access layer may remain modules in the core API process where that preserves clear boundaries. Persistent workers and heavyweight specialist runtimes are isolated processes.

## 3. Non-negotiable ownership

| Concern | Authoritative owner | Contract |
| --- | --- | --- |
| User experience | RyanAI web/mobile clients | Clients call the canonical API; no direct privileged database access |
| Authentication and identity | Supabase Auth | Verified principal and tenant/owner scope are established server-side |
| Authorization and policy | Gen-X enforcement boundary | Deny by default; independent of model output and orchestration |
| Orchestration | Jarvis through the RyanAI orchestration service | One task coordinator; no model self-authorization or self-approval |
| Durable application data and memory | Supabase PostgreSQL | One canonical relational source of truth |
| Semantic retrieval | pgvector in the same authoritative PostgreSQL estate | Owner-scoped, provenance-aware and versioned embedding spaces |
| Ephemeral coordination | Redis / Valkey | Cache, short-lived coordination and queue acceleration only; never authoritative memory |
| Model selection | RyanAI specialist router | NVIDIA, Qwen, Logic and Ollama behind typed, versioned adapters |
| Tool execution | Governed tool registry and MCP gateway | Explicit capability allowlist, scoped identity, validated arguments and audit |
| Long-running work | Durable task records plus independently supervised workers | Leases, idempotency, bounded retries, dead-letter handling and restart recovery |
| Human authority | Authenticated owner/operator approval | Approval binds to the exact action payload; changed payload requires fresh approval |
| Operational evidence | Shared observability and audit contracts | Correlated task, actor, policy, model, worker and outcome identifiers |

Models are untrusted service dependencies, not principals. They cannot grant permissions, select a broader identity, bypass Gen-X, read secrets, approve actions, merge code, or deploy.

## 4. Deployment ownership: Netlify-first target and transition state

### 4.1 Approved hosting responsibility map

| Runtime | Target responsibility | Boundaries |
| --- | --- | --- |
| Netlify static delivery | Publish the Vite frontend from `dist/` | No privileged browser credentials; frontend API paths remain same-origin |
| Netlify Server | Run the canonical compiled Fastify API, including authenticated API routes, PhoneLink endpoints, Comms routes/webhooks, health/readiness and supported WebSocket routes | One API authority; no assumption of permanent process residency, unlimited concurrency or unrestricted connection lifetime |
| Netlify Functions | Handle bounded request/response integrations where a Server route is not the appropriate execution model | Stateless invocation contract; durable state belongs in managed data stores |
| Netlify Background Functions | Execute bounded AgentRun and Studio task work through explicit handlers and durable PostgreSQL claims | Platform execution ceiling applies; no permanent worker loops or unbounded jobs |
| Netlify Scheduled Functions | Trigger bounded lease-recovery and maintenance checks where implemented | Schedules are wake-up mechanisms, not durable queues or proof of a continuously running worker |
| Existing managed data stores | Preserve Supabase PostgreSQL/Auth, the separate audiobook PostgreSQL store, MongoDB where configured, and existing object storage | No automatic data migration, schema replacement, hosted write or store consolidation |
| Local/CI Docker topology | Validate reproducible service images, database contracts and local integration | Docker images are build/test artifacts; they are not assumed to run as hosted Netlify containers |

Netlify is the approved application hosting foundation. The static site and canonical Fastify API are already represented in the checked-in Netlify configuration and Server entrypoint. Netlify-native Background and Scheduled Function adapters cover selected bounded workloads. This is a staged runtime conversion, not a claim that every RyanAI process has been ported or is operational.

### 4.2 Repository-observed implementation

The following describes committed source contracts, not live Netlify deployment health:

- `netlify.toml` builds the Vite frontend first and the compiled Fastify server second, publishes `dist/`, declares runtime assets, and configures a single Netlify Server instance while cross-instance worker ownership is constrained.
- `netlify/server/index.mjs` starts the canonical compiled Fastify launcher on the platform-provided port and awaits server startup.
- `netlify/functions/agent-run-background.mjs` and `netlify/functions/studio-task-background.mjs` provide bounded worker entrypoints. Recovery handlers and scheduled configuration are separate.
- `src/agent/queueNotifications.ts` can wake the AgentRun Background Function. PostgreSQL task rows remain the durable queue of record; a function invocation is not itself proof that a task completed.
- The Netlify Server deliberately does not host resident AgentRun listeners, scheduler loops, Studio worker loops, alert pollers, or attachment scanners. These remain disabled or separately gated unless an explicit Netlify-compatible invocation path is implemented and tested.
- `scripts/netlify-server-contract.node-test.mjs`, `scripts/readiness-audits.node-test.mjs`, and the deployment-contract validator cover selected source-level contracts. Passing these tests does not prove a live deploy, external callback delivery, database connectivity, or physical PhoneLink operation.
- `.github/workflows/deploy-platforms.yml` defines the Netlify-only governed release path. It requires the exact candidate SHA, CI/security gates, immutable release evidence, the explicit `PUSH DEPLOY` phrase and health verification. This document does not authorize a release.

The Docker Compose topology remains the local integration and CI reference. Docker build validation remains independent of provider deployment. Existing Render, Railway and Vercel configuration/history is retained as historical evidence only; it is not an active deployment target and must not be retried, repaired, synchronized or used as a fallback.

### 4.3 Data and migration safety

1. Keep Supabase PostgreSQL/Auth, audiobook PostgreSQL, MongoDB where configured, and object storage as separate existing data services. Netlify hosting does not replace them.
2. Keep durable tasks, approvals, receipts, checkpoints, leases and recovery state in PostgreSQL. Redis may accelerate local/legacy coordination but is not the authoritative queue or memory store.
3. Package primary Prisma, Audiobook Prisma and Supabase SQL migrations with the explicit `package-only-no-apply` policy. Builds, function bundling and artifact exports must never execute migrations or mutate hosted data.
4. Reconcile U2EB, staging and production schemas only through the approved commit → CI → deployment process. Preserve hosted data and require explicit authorization for each environment-specific migration or write.
5. Validate Netlify runtime environment bindings against the intended project and role. Variable presence alone is not proof of database connectivity or correct environment targeting.
6. Do not deploy, change production routing, create/rotate secrets, provision paid resources, bypass gates, or modify hosted database state without the established separate authorization.

### 4.4 Runtime conversion order

1. Preserve and verify the canonical Fastify Server, same-origin API routing, health/readiness and PhoneLink/Comms endpoints.
2. Prove AgentRun and Studio Background Function execution, durable claim/fencing/idempotency, bounded retries and recovery on the exact candidate SHA.
3. Convert remaining scheduled work only where an invocation-based design is safe; leave resident-only work explicitly disabled until redesigned.
4. Design MCP protocol hosting and gateway access as a separate Netlify-compatible boundary. Do not assume the current standalone MCP/MCPJungle processes can be copied into a short-lived function unchanged.
5. Remove Redis runtime coupling only after every consumer has a tested PostgreSQL-backed or supported Netlify-native replacement. Do not fake Redis semantics.
6. Validate each journey in a controlled non-production environment before proposing any production cutover.

## 5. Data and memory contract

- PostgreSQL is the single authoritative store for user, conversation, task, approval, audit, and memory records.
- pgvector is the semantic retrieval capability within that same database authority; vectors must be scoped to the same owner/tenant permissions as source records.
- Every derived memory item must retain provenance: source record/reference, owner scope, timestamps, transformation/model version, and deletion lineage.
- Redis/Valkey may accelerate coordination but durable task state, checkpoints, approvals, and memory must survive its loss.
- Supabase Auth remains the identity authority. A provider move must not create a second identity system.
- Object/media storage must use owner-scoped access and explicit retention/deletion propagation; uploads remain disabled until scanning, quarantine, and access checks are proven.
- Staging migrations and restore tests precede any production migration proposal. Production migration requires separate explicit approval.

## 6. Execution and orchestration contract

- One orchestrator coordinates tasks and delegates to typed specialist adapters or governed tools.
- Gen-X makes deterministic authorization decisions at the execution boundary, using verified identity and current policy.
- Jarvis is a restricted orchestration/engineering capability, not an independent security authority.
- Every task has a durable identifier, owner/tenant, validated input schema, idempotency key, state, attempt count, timestamps, and outcome/provenance.
- Workers claim jobs with expiring leases; retries are bounded and classified; poison jobs reach a dead-letter state; restarts recover from durable task state.
- A tool call rechecks authorization immediately before execution. Consequential actions require human approval bound to a canonical action digest.
- Comms outbound dispatch remains human-reviewed and disabled until provider callback, destination verification, and explicit test authorization are demonstrated.
- Quant Lab remains isolated virtual paper trading only; no brokerage credentials, order routing, or real-money execution.
- A model outage or invalid output must produce a bounded failure/abstention or an explicitly approved fallback, never an unannounced cloud fallback from local-only mode.

## 7. Service interface contract

Every independently deployed service must publish and maintain:

1. Stable service name, owner, repository path, runtime, deployment target, and data dependencies.
2. Versioned request/event schemas and backwards-compatibility policy.
3. Authentication mechanism and caller identity propagation; no trust in caller-supplied owner IDs.
4. Readiness and liveness endpoints with distinct semantics; readiness must test required dependencies without exposing secrets.
5. Timeout, concurrency, retry, cancellation, idempotency, and graceful-shutdown behaviour.
6. Structured logs, metrics and traces carrying request/task/correlation IDs.
7. Data classification, retention, deletion, and secret ownership.
8. Failure modes, fallback policy, recovery steps, and rollback owner.

Do not split a module into a new service solely to make the diagram look distributed. Split only when isolation, independent scaling, release cadence, or failure containment has a demonstrated benefit.

## 8. End-to-end reliability acceptance

Topology is not complete until evidence demonstrates the following on the exact reviewed commit and a controlled non-production environment:

- Browser/client → canonical API → verified Supabase identity → Gen-X authorization → application operation.
- API → PostgreSQL read/write and owner-scoped pgvector retrieval with provenance.
- API → durable task creation → worker claim → execution → persisted result → restart/recovery without duplicate side effects.
- Orchestrator → each configured model adapter, with real readiness/inference probe, timeout, abstention, and tested fallback.
- Orchestrator → MCP tool → authorization recheck → audit record; denied calls have no side effects.
- Human approval → exact action digest → single permitted dispatch; changed payload invalidates approval.
- Module journeys across Memory Vault, Studio, Audiobook, Comms and Quant Lab use the same identity, task, memory and audit contracts.
- Telemetry correlates request, task, worker, model, policy decision and outcome.
- CI and security checks complete successfully for the exact head. Queued, skipped, cancelled, missing, stale, or provider-blocked checks are not passes.

## 9. Change-control boundaries

This contract does not authorise production deployment, production database migrations, secret creation/modification/rotation, credential disclosure, paid upgrades, live external communications, auto-merge, or bypass of human review. Each requires the established separate authorization. PRs remain separate branches with exact-head CI/security evidence and human review.

## 10. Implementation backlog

See [RyanAI topology integration backlog](./TOPOLOGY_INTEGRATION_BACKLOG.md) for the scoped PR B and PR C work packages, dependencies, acceptance evidence, and explicit exclusions.


---

## 11. Netlify-first API and MCP hosting contract — 10 December 2026

This section supersedes the 7 November Render hosting assignment and the 8 December static-only/API-host-pending amendment wherever they conflict with the approved Netlify-first decision. The older provider configuration remains historical repository evidence; it is not an active runtime or deployment target.

### 11.1 Netlify runtime ownership

| Netlify surface | RyanAI responsibility | Execution boundary |
| --- | --- | --- |
| Static publish | Vite browser application | CDN-delivered `dist/`; browser calls same-origin API paths |
| Netlify Server | Canonical Fastify API, identity/policy boundary, orchestration admission, PhoneLink and Comms HTTP routes | Node.js 24 entrypoint starts `dist/server/server/launcher.js`; process lifetime and scaling are platform-managed |
| Background Functions | Bounded AgentRun and Studio task handlers | One invocation performs bounded work against durable task records; no infinite polling loop |
| Scheduled Functions | Bounded recovery/wakeup work where explicitly implemented | Trigger only; task ownership and recovery state remain durable outside the schedule |
| Other Functions | Small, bounded integrations that do not require the canonical long-lived HTTP server | Must preserve authentication, idempotency, audit and timeout contracts |

The Netlify Server is the canonical API runtime target, not merely a compatibility experiment. The repository contains the entrypoint and build contract; live deployment, runtime configuration, account eligibility, database connectivity and operational health remain separate evidence gates.

### 11.1.1 Platform constraints

- Netlify Server is subject to Netlify's current availability/early-access, plan, instance, concurrency, scaling and usage constraints. Confirm the RyanAI Netlify account's actual eligibility and limits before release; do not assume a plan feature is enabled.
- Netlify can scale server instances down when idle. No resident in-memory queue, scheduler, lease owner, cache, or worker registry may be treated as durable.
- Background Function execution is bounded by the platform's maximum invocation duration (currently up to 15 minutes). Design each invocation to finish comfortably within the limit, persist progress and release/renew leases safely; do not extend a lease beyond the platform execution ceiling.
- Scheduled Functions are short bounded triggers, not a substitute for a durable queue or an always-on worker.
- WebSocket and streaming routes require explicit verification against Netlify's current Server runtime behavior, idle limits, reconnect behavior and client timeout handling. Source-level route support is not proof of production transport reliability.
- No paid upgrade, quota bypass or plan-gate workaround is authorized. If an essential workload cannot fit the available Netlify runtime, redesign it or leave it blocked rather than silently reintroducing another host.

### 11.2 API plane and contract

The API is the only application-facing authority for:
- Supabase Auth token verification and server-derived owner/tenant identity.
- Gen-X deterministic authorization and policy decision recording.
- Jarvis orchestration admission, task creation/status, and human-approval state.
- Owner-scoped PostgreSQL/pgvector access, provenance, correction/deletion and audit records.
- Versioned model-routing requests and MCP service-to-service identity assertions.
- Correlation IDs, idempotency keys, structured errors, rate limits, request budgets and audit.

The API must distinguish liveness (`/health`) from readiness (`/ready`). Liveness reports that the process is responsive. Readiness reports required dependency state (database, auth verification capability, and any mandatory internal service) without exposing connection strings, tokens, hostnames containing credentials, or personal data. Optional model providers and optional workers must not make core API liveness fail.

### 11.3 MCP plane and contract

The MCP service owns protocol adaptation, discovery, schema validation, capability allowlisting, bounded execution, and tool-result normalization. It does not trust MCP client-supplied user IDs, roles, tenant IDs, approval flags, or model claims.

For every user-scoped or consequential tool call:
1. MCP authenticates the calling service/client.
2. The caller supplies a short-lived, verifiable delegated identity assertion issued by the API (or an equivalent signed, audience-bound context); the shared MCP bearer token alone is service authentication, not an end-user identity.
3. MCP validates tool name, schema, size, deadline, idempotency and capability scope.
4. Gen-X/API authorization is rechecked immediately before execution using the verified principal and exact action.
5. Consequential actions require a fresh human approval bound to a canonical action digest.
6. MCP emits a structured audit result with correlation, actor, policy, tool, outcome and timing identifiers.

Until delegated identity and policy recheck are implemented and tested, the hosted MCP service is restricted to explicitly allowlisted non-sensitive platform diagnostics. No private memory, arbitrary file, shell, deployment, GitHub write, communications dispatch, or trading tools may be exposed.

### 11.4 Canonical model-role mapping

The external reasoning contract uses four stable role identifiers; provider/model names are implementation details:

| Canonical role | Intended responsibility | Adapter mapping |
| --- | --- | --- |
| `nvidia` | Primary specialist reasoning | NVIDIA endpoint; Nemotron is a selectable model implementation, not a separate reasoning role |
| `qwen` | Secondary reasoning and independent comparison | Qwen endpoint/model |
| `logic` | Structured logic, verification and critique | Logic adapter; current repository configuration points to the OpenAI-compatible endpoint and `LOGIC_REASONING_MODEL` |
| `ollama` | Local/private inference foundation | Local Ollama endpoint; local-only mode must never silently fall back to a cloud provider |

The MCP public schema and router must use the same role enum. OpenAI, Nemotron, DeepSeek and TorchTPU must not appear as competing top-level brain roles. OpenAI-compatible transport is an adapter detail for Logic or the API-owned model gateway. DeepSeek and TorchTPU remain experimental, disabled-by-default provider adapters until separately approved and benchmarked. The current MCP router does not yet meet this contract: it exposes `openai`, `nemotron`, `qwen`, `deepseek`, and `torch_tpu`, while its advertised enum omits Ollama and Logic. This is a code-level PR B/C blocker, not a documentation-only pass.

All adapters require typed request/response contracts, explicit timeout and cancellation, model/version provenance, token/cost budgets, safe error classification, no provider-side tool execution, and tested abstention/fallback. Provider availability does not imply permission to route data to that provider.


### 11.5.1 MCP unified registry implementation — 25 November 2026

The canonical MCP tool contract is now represented by `src/mcp/canonical-tool-registry.json`. It is the authoritative metadata source for tool identity, owner, risk, capability, execution class, approval requirement, audit requirement, timeout, idempotency, production access, secret access, description, and input schema.

The TypeScript MCP servers consume this contract through `src/mcp/canonicalToolRegistry.ts`. The standalone MCP HTTP/stdio runtime consumes the same JSON contract; its Docker images package that exact file rather than maintaining a second tool-policy definition.

Runtime implementations may expose only a subset of canonical tools when a capability is unavailable, but they may not add a tool, widen a capability, change its approval requirement, or silently redefine its schema outside the canonical registry. Availability and enablement remain separate states: present in the registry does not mean executable, and operator enablement does not bypass Gen-X authorization.

The registry contract is covered by tests for duplicate identity, policy parity, runtime schema sourcing, and Docker packaging. This is a code-level completion of the first part of PR C; delegated identity, per-user authorization and live gateway evidence remain separate gates.

### 11.5 One tool registry and legacy-server disposition

The canonical registry is the single source of truth for tool identity, owner, risk, input/output schema, capability, availability, enablement, approval requirement, timeout, and audit policy. MCP Manager, RyanMCPServer, SystemMcpServer, MCPJungle and Jarvis client groups must consume generated views/adapters of that registry; they must not independently define or widen permissions.

- MCP Manager's current `mcp-server/tool-registry.js` is the initial registry candidate, but it is operator-wide and does not yet implement per-user delegated authorization.
- `src/mcp/ryanMcpServer.ts` and `src/mcp/systemServer.ts` currently register separate tool lists and Gen-X checks. They must be migrated behind the canonical registry/policy adapter or explicitly retired after parity tests; no silent removal.
- MCPJungle server/client JSON files are declarations only. Server registration, transport reachability, tool exposure, and each client's effective grant must be verified from the running gateway before claiming integration.
- Jarvis read-only and diagnostics groups are distinct capability profiles. Diagnostics execution remains disabled unless separately approved; no inherited write capability.
- Unknown tools, unknown client groups, missing identity, unavailable policy, invalid schemas, and unverified approvals fail closed.

### 11.6 MCP and gateway boundary

MCP protocol hosting must be adapted to Netlify's supported request/response and connection lifecycle. The standalone MCP HTTP process and MCPJungle gateway are not automatically deployable as resident processes on Netlify.

- Keep the canonical MCP registry, schema validation, capability allowlisting, delegated identity and Gen-X reauthorization contracts.
- Evaluate a bounded Netlify-compatible MCP transport only after protocol streaming, session behavior, authentication, concurrency, timeout and reconnect requirements are demonstrated.
- Do not expose private memory, arbitrary file/shell, GitHub write, deployment, external Comms dispatch or trading tools through an unverified transport.
- Do not claim MCPJungle registration, client grants or tool availability from JSON declarations alone.
- Keep the standalone Docker MCP and gateway targets for local/CI compatibility until an approved Netlify-native implementation passes parity and negative-authorization tests. They are not a reason to operate a legacy hosting provider.

### 11.7 Durable worker contract

- PostgreSQL is the durable queue of record for AgentRun and Studio work. Each task requires owner scope, validated payload, idempotency key, state, attempt count, timestamps, lease/fencing data and durable outcome.
- A Background Function invocation must claim work transactionally, execute a bounded unit, persist its result and release or expire its lease. Duplicate wakeups must be harmless.
- Recovery functions must reconcile expired leases and retry only according to bounded, classified policy. A schedule may wake recovery but must not become the source of truth.
- AgentRun execution status remains separate from Comms delivery receipts. PhoneLink inbox fan-out remains metadata-only and idempotent; delivery updates must not mutate AgentRun execution status.
- The Netlify Server must not start resident pollers or background loops merely because an environment variable is present. Each workload must have a dedicated, tested invocation contract.
- Redis remains optional/ephemeral. No durable state, task ownership or correctness property may depend on Redis availability.

### 11.8 PhoneLink and Comms acceptance

The canonical Fastify API owns PhoneLink pairing/session exchange, authenticated inbox polling and acknowledgement, voice-ticket authorization, Comms routes and provider callbacks. The Android companion remains a client of the canonical API.

Acceptance requires evidence for the complete controlled journey: approved Netlify host → API health/readiness → intended database target → QR pairing and one-time exchange → capability-scoped inbox polling → Comms dispatch acceptance → provider delivery callback → idempotent PhoneLink inbox update → Android notification/in-app acknowledgement. No end-to-end claim is valid from source inspection alone; the Android build, real device, callback, database and deployed host must all be verified.

External Comms dispatch remains human-approved and separately authorized. No test message or real external dispatch is implied by this architecture change.

### 11.9 Release and provider governance

- `.github/workflows/deploy-platforms.yml` is the only active application provider release workflow and targets Netlify.
- Release is permitted only for the exact candidate SHA after required CI/security checks pass, an immutable release manifest is produced, and the owner explicitly supplies `PUSH DEPLOY`.
- Docker image builds, artifact exports and contract validation remain separate from Netlify deployment.
- Render, Railway and Vercel workflows/configuration are historical, non-operational outcomes. Do not trigger, retry, repair, migrate, synchronize secrets or use them as fallback targets.
- A successful GitHub workflow does not prove the Netlify runtime is healthy; post-deploy health/readiness and service-specific acceptance evidence are still required.
- A blocked, queued, skipped, cancelled, missing, stale or provider-blocked required check is not a pass.

### 11.10 Netlify-first completion gates

1. **API contract:** Fastify startup, same-origin routing, health/readiness, authentication, Gen-X authorization, Comms callbacks and PhoneLink routes are verified on Netlify.
2. **Database contract:** runtime connections are proven against the explicitly intended U2EB/staging/production data target without schema writes.
3. **Worker contract:** AgentRun and Studio invocation, idempotency, fencing, bounded execution, recovery and failure handling pass exact-SHA tests.
4. **MCP contract:** Netlify-compatible protocol behavior, delegated identity, tool allow/deny, audit and reconnect/timeout behavior pass before exposure.
5. **Mobile/Comms contract:** Android build and real-device pairing, inbox delivery, callback fan-out and acknowledgement pass without changing AgentRun execution state.
6. **Release contract:** all required exact-SHA CI/security gates pass; human release authorization remains separate.

No PR merges itself. No deployment, database migration, permission change, paid upgrade, external message, or governance bypass is authorized by this architecture contract.
