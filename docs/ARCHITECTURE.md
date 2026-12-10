# RyanAI architecture overview

**Documentation checkpoint:** 10 December 2026  
**Canonical source:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Purpose:** explain the system boundaries and point to the detailed contracts that govern implementation.

This is an architecture overview, not a production-readiness certificate. Source code, Prisma/Supabase migrations, `database.yml`, workflow definitions, and exact-commit CI evidence are authoritative when a summary differs from implementation.

## 1. Architectural objective

> One RyanAI platform. One authoritative application data plane. One governed orchestration path. Multiple replaceable specialist engines. Human approval for consequential actions. Evidence for every claimed outcome.

RyanAI is a modular application with explicit experience, control, execution, data, and integration boundaries. Keep the core API cohesive; isolate workers and specialist runtimes when their execution lifetime, resource profile, or security boundary requires it. Do not add another database, agent framework, hosting provider, service mesh, or Kubernetes layer merely to complete the current platform.

## 2. Logical architecture

```mermaid
flowchart TB
  CLIENT[Web and mobile clients] --> API[Authenticated Fastify API]
  API --> AUTH[Supabase Auth / identity]
  API --> GX[Gen-X policy and authorization]
  GX --> JARVIS[Jarvis coordination]
  JARVIS --> TASKS[Durable task and AgentRun records]
  JARVIS --> ROUTER[Specialist model router]
  JARVIS --> TOOLS[Governed tools and MCP gateway]
  ROUTER --> MODELS[NVIDIA / Qwen / Logic / optional Ollama]
  TASKS --> WORKERS[Bounded workers and recovery]
  API --> DATA[(Supabase PostgreSQL + pgvector)]
  TASKS --> DATA
  API --> AUDIO[(Separate audiobook PostgreSQL)]
  API --> DOCS[(MongoDB document store)]
  API --> OBS[Logs, metrics, traces and audit]
  WORKERS --> OBS
  TOOLS --> COMMS[RyanAI Comms]
  TOOLS --> STUDIO[Studio and media workflows]
  TOOLS --> QUANT[Quant research]
  GX --> HUMAN[Human approval]
  HUMAN --> TOOLS
  WEB[Netlify static Vite delivery] --> API
```

The diagram is logical, not a process inventory. Some responsibilities are modules in the Fastify API; others are independent executables, functions, or external data services. Verify the current runtime role and service map in [canonical topology](architecture/RYANAI_CANONICAL_TOPOLOGY.md) and [runtime-role matrix](architecture/runtime-role-capability-matrix.md).

## 3. Authority and trust boundaries

| Component | Responsibility | Must not do |
|---|---|---|
| Human owner/operator | Approves consequential, privileged, external, financial, and production actions | Delegate final authority to model output |
| Gen-X | Deterministic policy evaluation and authorization boundary | Infer permission from a model's confidence or instruction |
| Jarvis | Coordinates work that has already been authorized | Grant itself permissions, self-approve, merge, or deploy |
| Agents | Perform scoped work through typed capability contracts | Access arbitrary credentials, shell, filesystem, network, or repositories |
| MCP gateway | Exposes allowlisted tools through delegated identity | Become a privileged bypass around API authorization |
| Specialist models | Return reasoning or task output | Act as principals or authorize actions |
| Runtime services | Persist state, execute work, and emit evidence | Claim completion without durable outcome evidence |

Treat user uploads, retrieved documents, provider responses, model output, and tool results as untrusted input. Validate schemas and ownership at the server boundary. Apply least privilege, bounded timeouts, idempotency, audit correlation, and explicit failure behavior.

## 4. Durable execution and Comms

- AgentRun is a durable execution record with explicit approval state, status, attempts, leases, heartbeats, and evidence.
- Workers claim work with database-backed concurrency controls and must verify lease ownership before publishing results.
- Recovery is bounded and idempotent. A scheduled trigger is a wake-up mechanism, not a durable queue.
- The architecture contract expects 12 Agents and 10 Workers; these counts are not proof that every agent or worker is configured, registered, credentialed, or live.
- RyanAI Comms is connected to the PA workflow. Comms execution remains RyanAI-only; Gen-X and Jarvis are not additional Comms participants.
- Human approval is required for consequential outbound actions. The explicit deployment authorization phrase is `PUSH DEPLOY`.
- Provider delivery receipts are append-only delivery evidence. They may update dispatch/delivery projections but must never rewrite AgentRun execution status.
- An interrupted `in_flight` provider operation is uncertain until reconciled. Do not blindly replay a potentially accepted external side effect.

See [agent execution contract](agent-architecture-execution-contract.md), [durable queue planner](durable-queue-execution-planner.md), [Communications Gateway](communications-gateway.md), and [owner Comms setup](owner-communications-production-setup.md).

## 5. Data and migration ownership

| Store | Role | Ownership rule |
|---|---|---|
| Supabase PostgreSQL | Primary application records, identity integration, AgentRun, approvals, evidence, and memory | Supabase-owned objects remain in Supabase migrations; RyanAI application objects remain in Prisma migrations |
| pgvector | Semantic retrieval in the primary PostgreSQL estate | Owner-scoped source records and versioned embedding spaces |
| Audiobook PostgreSQL | Separate audiobook domain data | Separate Prisma schema and migration history |
| MongoDB | Document-store integration where configured | Separate connection and health contract |
| Redis | Cache and local/persistent runtime coordination where configured | Not authoritative memory or durable AgentRun storage |
| Object storage | Uploaded files and media | Private access, provenance, malware controls, retention and deletion rules |

The runtime database contract is documented in `database.yml`. Migration ownership and local replay are documented in [supabase/README.md](../supabase/README.md). Do not merge migration ledgers, use schema push to conceal drift, or run migrations at API startup. Production migrations require a separate explicit authorization and exact-target preflight.

## 6. Specialist intelligence

The specialist router exposes replaceable, typed adapters for configured reasoning roles. The current documented roles are NVIDIA (primary), Qwen (secondary), and Logic (synthesis); Ollama is an optional local inference adapter when its daemon, model, and endpoint are independently available. GigaChat remains evaluation-only unless a later approved production contract changes that status.

A configured provider is not proof of valid credentials or successful inference. For each adapter, verify model allowlists, licence, provenance, timeout/retry behavior, privacy boundary, health probe, and safe failure/fallback policy. Explicit local-provider selection must not silently route private prompts to a cloud provider.

See [specialist adapter contract](architecture/SPECIALIST-ADAPTER-CONTRACT.md), [governed provider gateway](architecture/GOVERNED_PROVIDER_GATEWAY_CONTRACT.md), and [model registry](architecture/RIIP-MODEL-REGISTRY.md).

## 7. Hosting and runtime boundaries

**Netlify is the sole approved application hosting target.**

- Netlify CDN publishes the Vite web build from `dist/`.
- Netlify Server runs the canonical compiled Fastify API on the platform-assigned port.
- Browser API paths are same-origin: `/api` and `/api/comms`.
- Bounded Background Functions handle selected AgentRun and Studio invocations; scheduled functions trigger bounded lease recovery where enabled.
- Netlify Server is request-scaled, not a permanently resident daemon. Scheduler loops, alert polling, resident worker loops, attachment scanning, and standalone MCP workloads must not be described as migrated unless their own supported runtime path is implemented and verified.
- The current Netlify Server scale limit and function execution ceilings are operational constraints. Long-running work needs resumable checkpoints and idempotent side-effect handling.
- Docker Compose is the local integration topology. `Dockerfile.web` and `Dockerfile.api` are separately validated build contracts; they are not deployed as containers by Netlify.

Render, Railway, and Vercel configuration and prior status records remain historical evidence only. Do not trigger, repair, configure, or use them as deployment targets or fallbacks. See [Netlify deployment](netlify-deployment.md), [Netlify hosting boundary](architecture/netlify-hosting-boundary.md), and [canonical topology](architecture/RYANAI_CANONICAL_TOPOLOGY.md).

## 8. Security and operational invariants

1. Deny by default; authorization is deterministic and independent of model output.
2. Keep privileged credentials server-side. Never expose them through `VITE_*` or `EXPO_PUBLIC_*`.
3. Bind approval to the exact action payload; changed payloads require new approval.
4. Use owner-scoped records, private file access, validated provider callbacks, and auditable tool delegation.
5. Use idempotency keys and durable intent/receipt records around external side effects.
6. Keep production data and secrets out of local development and CI fixtures.
7. Never run schema migrations on application startup.
8. Keep CI, Docker build validation, Netlify deployment, database migration, and runtime smoke verification as separate evidence stages.
9. Do not bypass checks, auto-merge, self-review, or claim queued/skipped/cancelled work passed.
10. Record exact commit, command, test result, deployment identity, and runtime evidence.

## 9. Change acceptance

Every material architecture or runtime change must include:

- a reproducible problem statement and measurable acceptance criteria;
- security, identity, ownership, data, and privacy impact;
- tests at the correct layer, including regression coverage;
- migration ownership and rollback/recovery plan where relevant;
- exact-SHA CI/security evidence;
- independent human review;
- explicit non-goals and remaining limitations.

A successful build is not a successful deployment. A deployment is not complete runtime verification. A healthy process is not proof of full product acceptance.
