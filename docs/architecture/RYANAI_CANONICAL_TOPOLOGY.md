# RyanAI canonical topology and deployment contract

**Status:** Approved target architecture; documentation-only contract.
**Baseline inspected:** canonical `main` and governed deployment policy as of 8 December 2026.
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

## 4. Deployment ownership: target and current transition state

### 4.1 Approved target responsibility map

| Runtime / provider | Target responsibility | Explicit exclusions |
| --- | --- | --- |
| Netlify | Sole application hosting platform: static Vite frontend, Fastify API on Netlify Server, and Netlify-native functions/background/scheduled workloads as their adapters are completed | No assumption that Docker Compose services run as hosted containers; no production cutover until each runtime is validated |
| Netlify | Sole application hosting platform: static Vite frontend, Fastify API on Netlify Server, and Netlify-native functions/background/scheduled workloads as adapters are completed | Docker Compose services are not hosted as containers; no production cutover until each runtime is validated |
| Existing managed data stores | Preserve current Supabase primary PostgreSQL/Auth, audiobook PostgreSQL, and optional MongoDB ownership | No automatic data migration, schema replacement, or hosted write |
| Netlify-native state and queues | Replace container-only Redis and gateway dependencies with supported Netlify primitives or a tested PostgreSQL-backed contract | No fake Redis compatibility and no loss of durable queue/lease semantics |

The Docker Compose topology remains the local and CI reference. Its application responsibilities are being mapped to Netlify Server, Functions, Background Functions, and Scheduled Functions. The API adapter is the first slice; Redis, Studio Worker, MCP gateway, and always-on work remain migration blockers until their contracts and tests are complete.

A Netlify target assignment is not evidence of deployment, connectivity, capacity, or health. Production routing and database migration require separate explicit approval.

### 4.2 Repository-observed state at the inspected baseline

The following describes checked-in contracts, not live provider health:

- `netlify.toml` defines the static frontend build/publish contract. The governed release workflow has Netlify as its only active provider job and requires the exact candidate SHA, the explicit `PUSH DEPLOY` phrase, CI/security gates, an immutable manifest and health verification.
- `Dockerfile.api`, `Dockerfile.web`, `Dockerfile.database`, `Dockerfile.mcp`, `Dockerfile.studio-worker`, the root `Dockerfile` migration target and `Dockerfile.ryanai_artifact` are validated as Docker build contracts independently of provider deployment.
- `stacks/ryanai.stack.json` and its schema enumerate every local Compose service plus the separate profile-gated `migrate` job. Its deployment defaults select Netlify for the static frontend, leave API runtime compatibility under assessment and leave persistent workload hosting pending.
- `.github/workflows/deploy-platforms.yml` contains the Netlify static-web release path only. Render, Railway and Vercel deployment/repair/migration/secret-sync workflows are archived with a `.disabled` suffix; historical resources and outcomes are preserved, not modified.
- `scripts/validate-stack-manifest.mjs` validates the local stack manifest, the artifact-export target and package-only migration policy. `scripts/validate-deployment-contracts.mjs` validates the provider-neutral Docker and Netlify release contracts.

The API runtime and persistent workload host are intentionally unselected. A Docker build pass proves that an image can be built; it does not prove that a selected host can run it or that the hosted service is healthy.

### 4.3 Migration sequence and safety

1. Keep Docker build validation independent of all hosting-provider pipelines. Build `Dockerfile.api`, `Dockerfile.web`, `Dockerfile.database`, `Dockerfile.mcp`, `Dockerfile.studio-worker`, and the explicit migration target on the exact candidate SHA.
2. Build `Dockerfile.ryanai_artifact` as a non-published export. Include API, web, Comms, MCP, Studio Worker, topology/configuration, governance and all committed migration chains; bind the manifest and SHA-256 checksums to the exact source SHA.
3. Package primary Prisma, Audiobook Prisma and Supabase SQL migrations with an explicit `package-only-no-apply` policy. Building or exporting the artifact must never execute migrations or write to hosted databases.
4. Use Netlify only for the static frontend after the exact-SHA CI/security gates pass and the owner explicitly supplies `PUSH DEPLOY`. Rebuild with authorized production frontend values; CI placeholder endpoints are not production-deployable.
5. Select an API host only after a compatibility assessment of Fastify routes, streaming, WebSockets, runtime limits, connection pooling, filesystem assumptions, observability and rollback. The API host remains pending until the owner confirms the additional provider previously used.
6. Select persistent workload hosting separately for Comms, MCP and Studio Worker. Verify service identity, network reachability, health, durable state and secret handling before any deployment.
7. Reconcile hosted database schemas only through the approved commit → CI → deployment process for each environment. Preserve existing data; do not apply migrations, run a restore, or write to U2EB/staging/production without explicit authorization for that operation.

No Render, Railway or Vercel deployment, repair, migration, auto-deploy setting change or secret synchronization is authorized by this topology contract. No provider switch, resource provisioning, paid upgrade, gate bypass or production database change is authorized.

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

## 11. API and MCP hosting amendment — 7 November 2026

**Decision:** Render is the common hosting platform for the RyanAI web frontend, canonical API, and externally reachable MCP HTTP service(s). API and MCP are separate services with separate processes, deployable artifacts, health checks, resource limits, and least-privilege environment. "Same platform" does not mean duplicated purpose or shared unrestricted credentials.

### 11.1 Render service ownership

| Render service | Single responsibility | Public surface | Must not own |
| --- | --- | --- | --- |
| `ryanai-web` | Static web experience | Browser assets | Privileged database or model credentials |
| `ryanai-api` | Canonical application API, identity verification, Gen-X policy enforcement, orchestration entry point, memory/task APIs | Versioned `/api/*` and health/readiness | MCP tool registry duplication, worker-only workloads |
| `ryanai-mcp` (proposed) | MCP protocol endpoint and governed tool dispatch | Streamable HTTP `/mcp`; health/readiness | User identity authority, database authority, independent policy decisions |
| MCPJungle (optional gateway adapter) | Client registration/routing only if its runtime and access controls are proven | Private network only unless separately approved | Tool implementation, authorization authority, secret store |
| Persistent worker services (future) | Durable task execution | Private/internal only | Public API/MCP endpoints or authoritative task state |

The proposed `ryanai-mcp` service is not yet declared in the live Render Blueprint. Its deployment is blocked pending the port/host binding, service authentication, API identity propagation, and readiness contract described below. No Render Blueprint sync or deploy is authorized by this documentation decision.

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

### 11.6 Render deployment readiness gates

The current `mcp-server/http.js` defaults to loopback (`127.0.0.1`) and port `8765`; a Render web service needs a correctly bound interface and the platform-provided port. Its host allowlist defaults to localhost, and bearer authentication is optional when a loopback listener is used. Before a Render service is declared deployable, code and tests must prove:
- bind to the platform-assigned `PORT` on `0.0.0.0` without weakening local development defaults;
- require a strong service credential for non-loopback binding and reject missing/short credentials at startup;
- configure exact expected Host and Origin values without wildcard trust or confusing hostnames with `host:port`;
- use private service-to-service networking where possible; do not expose an unrestricted public MCP endpoint;
- health/readiness routes are bounded, unauthenticated only where safe, and disclose no secrets;
- API-to-MCP calls use an audience-bound service identity and delegated user context, not a shared bearer token as user identity;
- graceful shutdown, request limits, timeout/cancellation and concurrency limits are tested;
- Render Blueprint remains auto-deploy-off; a separate owner approval is required before any Blueprint sync or deployment.

### 11.7 Authoritative API/MCP service map

| Layer | Canonical owner | API contract | MCP contract |
| --- | --- | --- | --- |
| Edge and experience | Render web | Browser calls canonical API only | No direct browser-to-MCP calls |
| Identity | Supabase Auth, verified by API | Principal and tenant derived server-side | Consumes delegated verified context |
| Policy | Gen-X | Decision before data/action | Re-check before each tool execution |
| Orchestration | Jarvis via API | One task coordinator | No MCP-owned orchestration |
| Model routing | API specialist router | `nvidia`, `qwen`, `logic`, `ollama` | MCP may request approved API model operations; no independent brain map |
| Memory | Supabase PostgreSQL + pgvector | Owner-scoped durable APIs | No direct database credentials or bypass |
| Tool registry | Canonical registry package/API | Capability metadata and authorization | Protocol discovery and bounded invocation |
| Durable tasks | PostgreSQL task records | Create/status/cancel contracts | Dispatch only approved task types |
| Ephemeral coordination | Existing Redis/Valkey | Cache/coordination only | No durable authority |
| Observability | Shared telemetry/audit contract | Request/task/policy correlation | Tool/actor/outcome correlation |

### 11.8 Configuration ownership and prohibited drift

- `render.yaml` is the Render desired-state declaration; actual Render service state must be checked separately.
- `railway.json` is not evidence that a Railway service exists or is assigned to RyanAI. Railway remains read-only until the primary account exposes the intended project.
- `stacks/ryanai.stack.json` is a logical local/container development manifest, not a claim that PostgreSQL, Redis, API, web and MCP are all deployed as separate production services.
- `mcpjungle/*.json` are gateway/client declarations, not proof of registration or authorization.
- `.env.example` documents variable names and safe defaults; it must contain no real secrets.
- Render environment values must be referenced by name only in repository configuration (`sync: false` where applicable); no secret values in Git, logs, PRs or generated manifests.
- Provider topology validators must check one canonical service map and explicitly distinguish configured, deployed, healthy, and verified states.

### 11.9 Sequenced completion gates

1. **PR A — canonical topology:** update ownership and current-vs-target facts; documentation only.
2. **PR B — API/data plane:** canonical identity, Gen-X enforcement, API contracts, database TLS/pooler verification, readiness, API model-role router and provider configuration mapping. Staging only; no production migration or cutover.
3. **PR C — MCP/gateway:** shared registry, delegated identity, Gen-X reauthorization, Render HTTP binding, MCPJungle runtime registration/grant verification, legacy server adapter/retirement and API-to-MCP integration.
4. **PR D — deployment contract:** reconcile Render Blueprint, Dockerfiles, stack manifest and validators after PR B/C interfaces pass. Keep auto-deploy off; no Blueprint sync or deployment under this PR.
5. **PR E — acceptance:** exact-head CI/security, contract, auth-negative, tool allow/deny, API↔MCP, provider failure/fallback, worker recovery, observability and staging E2E evidence.

No PR merges itself, and no passing status may be inferred from missing, queued, skipped, cancelled, stale, or provider-blocked checks.


## 11. Updated hosting and artifact topology — 8 December 2026

This amendment supersedes the provider assignment and migration sequencing in sections 4.1–4.3 wherever they conflict with the current owner-approved policy.

### 11.1 Hosting boundaries

- **Netlify is the priority web delivery target.** The canonical web artifact is the Vite static output from `npm run build:web`; the repository's `netlify.toml` defines the static publish contract.
- **The API host remains unselected.** `Dockerfile.api` is the canonical container build contract and remains independently build- and security-validated. Netlify static hosting does not execute that Docker image. Netlify Server compatibility is an assessment only, not a production runtime assumption.
- **Persistent workloads remain host-pending.** MCP, Comms, Studio workers, model runtimes and other long-running processes retain their Docker boundaries until a compatible host is explicitly selected and verified.
- **Render, Railway and Vercel are excluded from new deployment execution.** Their prior failures remain historical provider outcomes and must not be reported as application or Docker build failures. No workflow in the artifact build path calls those providers.
- No paid upgrade, deployment quota bypass, manual provider deployment or provider secret synchronization is authorized by this topology amendment.

### 11.2 Canonical Docker and migration topology

| Component | Build contract | Role in the topology |
| --- | --- | --- |
| API and Comms | `Dockerfile.api` targets `api` and `comms` | Canonical API runtime; Comms remains a separately profiled, human-approval-gated process |
| Web container | `Dockerfile.web` target `web` | Containerized web parity/build validation; Netlify uses the static `dist/` output |
| Databases and gateway dependencies | `Dockerfile.database` targets `supabase-postgres`, `neon-postgres`, `mongodb`, `mcpjungle`, `mcp-proxy`, and `mcpjungle-db` | Local/test compatibility services and optional gateway dependencies; never replacements for hosted data |
| MCP | `Dockerfile.mcp` target `mcp-server` | Dedicated HTTP MCP process, sharing canonical identity, tool registry and network contracts |
| Studio worker | `Dockerfile.studio-worker` target `studio-worker` | Canonical independently supervised worker process; the legacy API target is compatibility-only and not used by CI |
| Migration runner | Root `Dockerfile` target `migrate` | Explicit migration execution in a separately authorized environment; never API startup |
| Complete artifact export | `Dockerfile.ryanai_artifact` target `artifact-export` | Builds and exports the exact-SHA topology artifact bundle; not a runtime service and does not publish an image |

The artifact bundle includes the API/server and Studio worker build outputs, static web output built with reserved CI-only `.invalid` endpoints (not production-deployable until rebuilt with authorized values), MCP source/lockfile, the primary Prisma migration chain, the Audiobook Prisma migration chain, Supabase SQL migrations, the stack manifest, Docker build contracts, provider matrix and zero-trust policy artifacts. It emits a per-file SHA-256 manifest and checksum list bound to the exact source SHA in CI.

### 11.3 Migration safety

The bundle **packages** every committed migration chain and reports its inventory. Its migration policy is `package-only-no-apply`: it does not connect to a database, execute SQL, alter a migration ledger, copy hosted rows, or mutate any hosted data.

The full Compose manifest includes the long-running services and a separate `migrate` job with `profile-gated-one-shot`, `local-compose-only` and `local-compose-only-explicit-profile` constraints. The artifact bundle records those service/job names and validates them against the packaged Compose file. The artifact build does not run that job.

The existing topology remains:
- Supabase PostgreSQL/pgvector is the authoritative application and memory store.
- The separate Audiobook PostgreSQL store remains configured through its own database contract.
- MongoDB remains the documents store where configured.
- Redis remains ephemeral coordination/cache, not authoritative memory.
- Local Compose volumes are disposable local/test resources and are not mounted as hosted U2EB, staging or production databases.

A hosted migration, data transfer, restore or schema write still requires a separately reviewed, environment-specific procedure and explicit authorization for that operation. No migration is run by artifact packaging, Docker image build, Compose startup, or API startup.


### 11.4 Complete Docker target inventory

The Docker CI matrix builds each canonical runtime and database target without publishing it. The artifact manifest records the exact Dockerfile/target pair for every component: migration runner (`Dockerfile:migrate`, build-only), API and API default runtime, API MCP target, Comms, Studio Worker (`Dockerfile.studio-worker:studio-worker` in both PR and main build/security matrices), web, primary PostgreSQL, Audiobook PostgreSQL, MongoDB, MCPJungle, MCP proxy, MCPJungle database, standalone MCP, and the unified artifact export. The legacy `Dockerfile.api:studio-worker` stage remains compatibility-only; CI and Compose use the dedicated worker Dockerfile. The obsolete `Dockerfile.mcp_server` path is retired in favor of `Dockerfile.mcp`.

