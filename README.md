# RyanAI — Autonomous Reasoning Platform

## Documentation and execution baseline — 29 November 2026

> This addendum is the current operational correction to older historical notes below. Where a dated historical paragraph conflicts with this baseline, use the newer exact-commit evidence and the owning workflow/runbook.

- **Verified repository main at audit checkpoint (29 November 2026):** `057cdab348dcbbd2ab7b5a1559e6e80e91153f58` (PR #1162 merge). Its exact-SHA Actions check-run batch has 26 check-runs: 6 successful, 8 in progress, 9 queued, and 3 skipped at the latest observation. No completed failing Actions check-runs were present in that snapshot. Four separate Vercel commit-status contexts remain failed with `Deployment rate limited — retry in 24 hours`. Queued, in-progress, skipped, and provider-blocked statuses are not passes; the combined release gate is not green. No deployment or runtime health verification for this SHA is confirmed.
- **Latest read-only runtime audit (29 November 2026):** Render U2EB API, web, and MCP services are configured against canonical GitHub `main`, but their latest deploy attempts failed with `pipeline_minutes_exhausted`; no new runtime was built. Railway's `ryanai-api` staging source still points to `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat`, not the canonical repository, and the same PostgreSQL volume is mounted in both staging and production. The latest Railway production deployment is failed; staging is failed. Railway reports PA API healthy but PostgreSQL, Redis, checkpointer, and worker unhealthy, with MCP and Neon audiobook DB not configured. A staging-only source correction was attempted but Railway returned `account suspended`; no change was staged or applied. Vercel runtime diagnostics were unavailable because the linked-account operation was rejected; the four GitHub Vercel statuses remain rate-limit failures. This is an observed runtime/provider outage, not a green deployment. No database/volume, credential, provider, or production change was made.
- **Comms execution model:** inbound admission is durable and idempotent; a crash while an operation is `in_flight` must recover through an explicit uncertain/provider-reconciled path. AgentRun execution state is distinct from append-only provider delivery receipts. A callback may update dispatch/delivery projections but must not rewrite the AgentRun or message execution state as if delivery were execution.
- **Comms schema:** PR #652 removed duplicate legacy Comms Prisma model declarations and reconciled relations against committed migration history. Migration ownership and replay order remain authoritative; do not use schema push or rewrite historical migrations as a shortcut.
- **Deployment CI topology:** exact-head CI/security evidence covers UI, API, MCP, database, Docker images, and security. Production providers are **Render (priority 1), Railway (priority 2), and Vercel (priority 3/minimum, mandatory after the gate)**. MCP has separate build, authentication, and health gates; it is not a fourth deployment provider. A queued, skipped, cancelled, missing, or provider-blocked check is not a pass. A successful build is not proof of deployment. No auto-merge.
- **Release controls:** focused repair branches and PRs are permitted. Human review and required CI/security checks remain mandatory. Production deployment, production database migrations, secret changes, paid upgrades, and production infrastructure mutations remain separately approval-gated.
- **Communications safety:** provider configuration is not sender verification or delivery. Live WhatsApp/SMS/voice/email requires valid provider callbacks/signature checks, verified owner and destination, and explicit test authorization. Never publish credentials or claim delivery without provider evidence.
- **Documentation ownership:** README is the entry point; `AGENTS.md` is the engineering contract; `agent.md` and `RyanAI.agent.skills.md` define agent operating/skill boundaries; `test.md` defines verification; `RyanAI architecture, security and patches.md` records architecture and safe patch rules; `RyanAI Documents.md` is the canonical index. Detailed source, migrations, workflow files, and runbooks override summaries.
- **Current hosting responsibility mapping:** Render is priority 1, Railway priority 2, and Vercel priority 3/minimum. The governed Push Deploy workflow runs Render and Railway as independent provider jobs after the common exact-SHA gate; Vercel also runs independently after the same gate; it is not optional. MCP services have separate build, authentication, discovery, and health gates. The live service inventory must be audited separately from repository configuration.


RyanAI is an AI-assisted, human-governed engineering and operations platform. It brings together conversational assistance, agent orchestration, model routing, durable memory, software workspaces, communications, audiobook production, quantitative research, and operational controls behind authenticated APIs and reviewable workflows.

> **Authority principle:** AI proposes. Gen-X authorizes. Jarvis coordinates. Tools execute. Systems report. Evidence proves. Memory remembers. Humans retain approval authority wherever policy requires it.

This README describes the application and contracts present in this repository. It does not claim that every integration is connected, every workflow is passing, or every service is deployed. A source file, configured provider, queued job, green unit test, or healthy process is not by itself proof of end-to-end production readiness.

**Documentation baseline (21 November 2026):** implementation notes and links below are reconciled against the accessible canonical mainline through the latest verified repository commits. The README is an index and summary; the relevant source, migration, runbook, workflow, and pull-request evidence remains authoritative. Historical snapshot reference only; see the current documentation baseline below.

## Quick start — Windows PowerShell

Use the repository root (the folder containing the root `package.json`). The installation steps below are for local development; they do not deploy RyanAI or change production services.

### Prerequisites

Install Git, Node.js/npm using the version required by the project, and Docker Desktop with Docker Compose if you plan to run the containerized services. Obtain credentials for the external services configured in `.env.example`.

### Clone and configure

```powershell
git clone https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main.git
Set-Location RYANAI-Automous-Reasioning-Plat-main
$env:RYANAI_PROJECT_ROOT = (Get-Location).Path

if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
}
```

Edit `.env` and set the required values from `.env.example`. Use the exact Supabase pooler host shown in the Supabase **Connect** panel; do not guess it. From inside Docker, do not use `localhost` to reach a service running on the Windows host—use `host.docker.internal`. Keep `.env` private and confirm it is ignored by Git:

```powershell
git check-ignore .env
```

### Install dependencies

Run from the repository root:

```powershell
npm ci --include=dev --legacy-peer-deps
npm --prefix mcp-server ci --include=dev
npm --prefix workflows-ryanai ci --include=dev
```

### Start the services

The root command starts the API, web client, and MCP HTTP service concurrently:

```powershell
npm run dev
```

Or start an individual service in its own terminal:

```powershell
npm run dev:api
npm run dev:web
npm run dev:mcp
```

To run only API and web together:

```powershell
npx concurrently --kill-others --names api,web "npm:dev:api" "npm:dev:web"
```

### Validate Docker Compose

After configuring the required environment variables, run:

```powershell
docker compose config --quiet
```

This validates Compose configuration only; it does not build images or confirm that containers are healthy.

### Local endpoints

| Service | Address |
| --- | --- |
| Web client | http://localhost:1420/ |
| Development API | http://localhost:3001/ |
| MCP HTTP service | http://localhost:8766/ |
| Docker API test instance | http://localhost:3011/ |

Health routes used in local checks: API `/api/health`, API readiness `/readyz`, and MCP `/health`. Ports may differ if your local configuration has changed.

## Maintained RyanAI document set

## Current PA / Darkside / Comms release control plane

PA Agent and Darkside Copilot are two operator surfaces over the same governed capability model. The Admin Console exposes the same PA control plane for administrative operation; the UI is not an authorization boundary. Server-side scope checks and Gen-X policy remain authoritative.

The shared control plane covers internal Comms work as well as deployment orchestration. A PA objective can create a durable, owner-scoped internal Comms child task without requiring an existing Comms conversation. The child task is for internal coordination/reporting only and does not send WhatsApp, SMS, voice, or email.

### Push Deploy

`PUSH DEPLOY` is the explicit release trigger. The release workflow requires an exact 40-character candidate SHA and first requires the exact-SHA CI/CD and security gate to pass. Missing, queued, skipped, cancelled, stale, provider-blocked, or failed checks do not count as passed.

After the gate passes, **Render, Railway, and Vercel all run as independent provider jobs**. Render is priority 1, Railway priority 2, and Vercel priority 3/minimum; all three are required targets. One provider failure must not prevent attempts to the other two. Each provider records its deployment identifier/status, source SHA, and runtime health result. Release success requires all three providers to verify successfully.

PA may be governed to trigger and monitor this workflow. The deployment receipt records workflow dispatch acceptance separately from completed provider deployment; a queued PA receipt is not a deployment success. The durable internal Comms task receives the release outcome. No documentation or UI action alone authorizes production deployment.

Future Comms routing for `@RyanAI`, `@PA Agents`, `@Comms`, `@Security`, `@updates`, and `@self-patches` is treated as routing metadata only. Those conversations must still resolve to an authenticated owner-scoped request and the explicit `PUSH DEPLOY` release command before the exact-SHA release gate can run. This tagged-message trigger is a separate adapter and must remain idempotent and auditable.

### Optional AWS and Azure staging lanes

AWS ECS/Fargate and Azure AKS are separate, opt-in staging deployment workflows; they do not silently expand or replace the three-provider `PUSH DEPLOY` release contract. The workflows are manual-only, require an explicit `STAGE` confirmation, an open PR whose head matches the checked-out SHA, completed exact-SHA CI/security checks, a dedicated staging GitHub Environment, and an explicit provider enablement plus staging-isolation flag.

- **AWS:** build the API image from `Dockerfile.api`, publish an immutable SHA-tagged image to ECR, assume a narrowly scoped AWS role through GitHub OIDC, verify the ECS service is active and tagged `Environment=staging`, update the configured task definition/service, wait for service stability, and verify the configured HTTPS staging `/readyz` endpoint.
- **Azure:** build the same API image, publish an immutable SHA-tagged image to ACR using Azure federated identity, apply the configured AKS Kustomize overlay in a staging namespace, update the named Deployment container, wait for rollout, and verify the configured HTTPS staging `/readyz` endpoint.
- **AWS:** build the API image from `Dockerfile.api`, publish an immutable SHA-tagged image to ECR, assume a narrowly scoped AWS role through GitHub OIDC, update the configured ECS task definition/service, wait for service stability, and verify the configured HTTPS `/readyz` endpoint.
- **Azure:** build the same API image, publish an immutable SHA-tagged image to ACR using Azure federated identity, apply the configured AKS Kustomize overlay, update the named Deployment container, wait for rollout, and verify the configured HTTPS `/readyz` endpoint.
- **Credentials:** AWS uses `AWS_ROLE_TO_ASSUME` (no static access keys). Azure uses federated `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID`. Scope each identity to the staging registry and target service/cluster only.
- **Required configuration:** set the corresponding `AWS_ECS_DEPLOY_ENABLED` or `AZURE_AKS_DEPLOY_ENABLED` repository variable to `true` only after staging isolation, OIDC trust, registry permissions, task definition/manifests, health URL, and environment protection are verified. Until then, the lanes remain disabled or fail closed.
- **Evidence:** each workflow records candidate SHA, immutable image URI, workflow run, provider rollout result, and runtime health separately. A successful image build or control-plane rollout alone is not a health pass.

These optional staging workflows are not part of the main `PUSH DEPLOY` fan-out and do not authorize production cloud provisioning, database migrations, secrets changes, or live deployments.



- [Agent operating guide](agent.md)
- [Agent skills and boundaries](RyanAI.agent.skills.md)
- [Test and release verification plan](test.md)
- [Architecture, security and patch policy](RyanAI%20architecture,%20security%20and%20patches.md)
- [Canonical RyanAI document index](RyanAI%20Documents.md)

## Contents

- [Product overview](#product-overview)
- [Implementation record — 18–21 November 2026](#implementation-record--1821-november-2026)
- [Current readiness notes — 21 November 2026](#current-readiness-notes--21-november-2026)
- [Architecture](#architecture)
- [Mission-centric target architecture](#mission-centric-target-architecture)
- [Core workspaces](#core-workspaces)
- [Agent authority and execution lifecycle](#agent-authority-and-execution-lifecycle)
- [Models and inference](#models-and-inference)
- [Memory and data architecture](#memory-and-data-architecture)
- [Security and governance](#security-and-governance)
- [Technology stack and requirements](#technology-stack-and-requirements)
- [Local development](#local-development)
- [NPM commands and scripts](#npm-commands-and-scripts)
- [Environment configuration](#environment-configuration)
- [Database setup and migrations](#database-setup-and-migrations)
- [MongoDB Atlas connectivity and model key separation](#mongodb-atlas-connectivity-and-model-key-separation)
- [Testing and validation](#testing-and-validation)
- [WSL 2 Ubuntu and Docker Engine](#wsl-2-ubuntu-and-docker-engine)
- [Containers and deployment configuration](#containers-and-deployment-configuration)
- [Operational readiness and troubleshooting](#operational-readiness-and-troubleshooting)
- [Repository map](#repository-map)
- [Contribution workflow](#contribution-workflow)
- [Security reporting](#security-reporting)

## Product overview

RyanAI is a modular platform, not a single chat endpoint.

| Workspace | Purpose |
| --- | --- |
| Command / personal assistant | Authenticated conversational and voice-led assistance |
| Operator and operations | Task execution visibility, handoffs, status, and operational controls |
| Admin Console | Administrative visibility and governed configuration |
| Darkside Copilot / Cockpit | Mission-oriented command surface and operational awareness |
| RyanAI Studio | Project briefs, coding workbench, project history, workforce, handoffs, and evidence |
| Quant Lab | Historical-data research and simulated strategy analysis; not brokerage execution |
| Audiobook Studio | Audiobook production workflows and separately scoped persistence |
| Comms | Communication orchestration with explicit provider and action gates |
| PhoneLink | Mobile/device pairing and scoped device bridge |
| Memory Vault | Owner-scoped durable conversation, reasoning, and operational memory |
| GitHub / inference integrations | Governed repository workflows and model/provider access |

Some workspaces may be present in the frontend before their provider, adapter, database path, or device integration is operational. Check health endpoints, persisted state, workflow evidence, and provider callbacks before treating a capability as live.

## Architecture

RyanAI separates user experience, API execution, durable state, background work, model access, and external integrations.

~~~text
Web / mobile / desktop clients
            |
            v
   Authenticated application API
            |
    +-------+-------------------------------+
    |                                       |
    v                                       v
Gen-X policy and approvals           Application services
    |                                 (Studio, Comms, Quant,
    |                                  Audiobooks, Memory,
    |                                  PhoneLink, GitHub)
    v                                       |
Jarvis orchestration                         v
    |                                Durable queues / events
    v                                       |
Capability-scoped tools <-------------------+
    |
    +---- model/provider adapters
    +---- GitHub and connected services
    +---- communication providers
    +---- isolated research workers

Persistence: Supabase PostgreSQL + pgvector for core relational data; Neon PostgreSQL for separately scoped audiobook data; MongoDB Atlas as the optional third document store; and Redis for cache/queue transport. `database.yml` declares the Neon pooled/direct URL pair and optional `MONGODB_URI` store. The merged API implementation now creates an optional MongoDB Node client, performs bounded ping-only health/readiness checks, and closes it during graceful shutdown. No collection CRUD, document writes, migration, or dual-write path is implemented. Actual application-to-Atlas connectivity remains unverified until the updated API is deployed and health-checked.
~~~

### Authority boundaries

- **Gen-X** is the authorization and policy authority. Models and agents cannot grant themselves permissions.
- **Jarvis** coordinates approved work and delegates through bounded interfaces. Coordination does not confer authorization.
- **Ryan and specialist agents** can reason, propose plans, and execute only capabilities granted to their server-side identity and task.
- **Tools and adapters** enforce scopes, input validation, timeouts, idempotency, and audit requirements.
- **Human approval** remains mandatory for privileged or externally consequential actions as defined by policy.
- **Evidence** records what actually happened. Intent, configuration, queued work, skipped checks, and provider setup must not be reported as completed execution.

### Hosting and deployment boundaries

The repository contains Render, Railway, and Vercel deployment configuration. The checked-in Render Blueprint describes web and API services; railway.json describes a Docker API service and health check; Vercel is the minimum-priority third deployment target. These files are configuration contracts, not proof that a deployment is active or healthy.

RyanAI releases target exactly three production providers: Render, Railway, and Vercel. The `Push Deploy - Render, Railway, and Vercel` workflow governs production and requires the explicit `PUSH DEPLOY` choice, the exact current `main` SHA, and successful exact-head CI/security checks. Render and Railway are the priority-1 and priority-2 attempts; Vercel is the priority-3/minimum attempt. All three are mandatory independent jobs after the common exact-SHA gate and record their own health evidence. The separate U2EB Render API, Web, and canonical MCP services use `checksPass` auto-deploy and may deploy only after their configured GitHub checks pass; this does not authorize production deployment. A successful image build is not proof that any platform deployed or passed runtime health.

### RyanAI Hybrid OS v1

RyanAI's approved operating-system architecture combines three specialized environments under one security and recovery model. It is an operating model built from separate operating systems, not a new Linux distribution.

- **Ubuntu LTS — Core host target:** the baseline for an operator-managed Ubuntu host if RyanAI later runs on infrastructure where the OS is under operator control. It is not the currently evidenced OS of the managed Render/Railway hosting environment.
- **Kali Linux — Security Zone:** an isolated environment for authorized security assessment and defensive testing. It is not a production runtime dependency and receives no standing production credentials.
- **Raspberry Pi OS 64-bit — Edge:** controlled physical nodes for voice/audio, sensors, GPIO, cameras, local interfaces, and limited edge inference. Each device requires a unique identity and authenticated encrypted gateway connection.
- **Security Fabric:** shared identity, authentication, Gen-X authorization, encrypted transport, audit, and telemetry across trust zones.
- **Recovery Layer:** independently controlled integrity verification, backup restoration, isolation, and rebuild procedures.

The initial trust zones are **CORE**, **SECURITY**, **EDGE**, **MANAGEMENT**, and **RECOVERY**. Inter-zone traffic is default-deny and must be explicitly scoped and authenticated. No agent or model may self-authorize; consequential execution follows capability validation, Gen-X policy, human approval where required, exact-action execution, and an audit/evidence receipt.

Architecture approval is documentation approval only. It does not authorize hardware procurement, production deployment, production database changes, secret changes, infrastructure changes, or paid upgrades. Implementation must proceed through reviewed phases and evidence gates.

Current implementation distinction: Render and Railway manage their underlying hosts. The checked-in API Dockerfiles use `node:24-alpine`; this is a container base image, not an Ubuntu host. The CORE zone is therefore a logical trust boundary today. An operator-managed Ubuntu host remains a future target and would require a separately reviewed infrastructure decision.

Detailed specifications:
- [Hybrid OS v1 architecture](docs/hybrid-os-v1.md)
- [Ubuntu Core Phase 1 repository audit](docs/architecture/ubuntu-core-phase1-audit.md)
- [Security architecture](docs/security/hybrid-os-security.md)
- [Raspberry Pi edge platform](docs/hardware/ryanai-edge.md)
- [Recovery and integrity layer](docs/recovery/ryanai-recovery.md)
- [Implementation validation matrix](docs/implementation/hybrid-os-v1-validation.md)

## Mission-centric target architecture

RyanAI's proposed next-stage operating model is documented in the [Mission-Centric Operating Architecture](docs/architecture/mission-centric-operating-architecture.md).

The target architecture organizes the platform around twelve domains and four independently governed planes:

- **Control:** identity, Gen-X policy decisions, approvals, and capability authority.
- **Intelligence:** ontology, context, models, agents, memory retrieval, and Jarvis coordination.
- **Execution:** authenticated APIs, workers, capability adapters, integrations, and workspaces.
- **Evidence:** audit records, events, traces, CI/security results, verification, and provenance.

Its operating sequence is **Mission → Authority → Reality → Reasoning → Coordination → Authorized execution → Verification → Institutional memory**.

The architecture makes an important distinction between proposed target state and implemented repository behavior. It does not claim that every proposed service, API, table, policy, or workflow already exists. The ontology is a semantic layer over domain-owned records, not a replacement for PostgreSQL or existing migration ownership. Gen-X remains the authorization authority; Jarvis coordinates but cannot grant permissions. Consequential execution is performed through bounded capability adapters and independently verified.

The document also defines database ownership boundaries, canonical service contracts, event and memory governance, a threat model, architecture decision records, and a phased implementation roadmap. It does not authorize production migrations, deployments, infrastructure changes, secret changes, paid upgrades, automatic merges, or live external communications.

## Core workspaces

### RyanAI Studio

Studio owns project intake and lifecycle semantics. Its documented current execution adapter delegates to the existing Jarvis agent-run queue and reports that it is not an independent Studio runtime. A future independent runtime requires durable scheduling, dependency handling, leases/retries, cancellation, worker heartbeats, recovery, and persisted evidence.

A project request should contain an objective, deliverables, acceptance criteria, and constraints. The API persists the task and returns a durable identifier. Queued or running work is not completion. Repository changes require a proposal tied to an exact base commit and diff, review, required CI/security evidence, and human approval.

See [Studio architecture and lifecycle](docs/studio/README.md).

### Quant Lab

The Quant Engine is a dependency-free Python research component. Its documented strategies include deterministic historical SMA crossover, RSI mean-reversion, AR(1) trend, and volatility research baselines (EWMA, fixed-parameter GARCH and EGARCH). It uses caller-supplied historical bars; it is not a market-data feed, broker, or live trading system.

- Paper/research outputs are simulations, not investment advice or evidence of profitability.
- No brokerage connection or real-order execution is implied by the engine.
- Strategy validation requires out-of-sample evidence and explicit risk controls.
- Run tests with: python3 -m unittest discover -s quant-engine/tests -v

See [Quant Engine documentation](quant-engine/README.md).

### Communications and attachments

Comms routes and provider adapters are subject to server-side capability checks, owner authorization, idempotency, and human approval where required. A configured provider is not proof of an authenticated sender or delivered message. Live WhatsApp, SMS, voice, and email actions require verified provider callbacks, destination/owner verification, and explicit test authorization. Keep communication and attachment features disabled until their complete safety and provider checks are evidenced.

### Twilio account and communications readiness

Twilio is the planned provider for RyanAI WhatsApp, SMS, and inbound/outbound voice. The Render service contract declares the server-side variables `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, and `TWILIO_WHATSAPP_NUMBER`. Configure these only in the private API runtime environment; never use `VITE_*` names or commit real values.

Provider account status, sender verification, callback configuration, trial restrictions, and billing state must be checked directly in the provider console at the time of activation. This README does not assert that an account is verified, paid, upgraded, or currently able to send. Any paid change requires separate owner approval.


Before enabling live Comms, verify the Account SID and Auth Token privately, confirm the purchased/verified sender resources and WhatsApp sender approval as applicable, configure HTTPS inbound/status/voice callbacks, validate Twilio request signatures, and verify callback delivery. Then obtain explicit owner authorization for a test destination and test window. Do not send messages or place calls merely because credentials are present. Keep `COMMUNICATIONS_ENABLED=false` until all gates are evidenced. No account SID, auth token, phone number, or billing details belong in README, source control, logs, screenshots, or chat.

**Inbound SMS retry prerequisite:** RyanAI returns a non-2xx response while an idempotently claimed inbound SMS is still processing or cannot yet be resumed. Do not assume Twilio will retry that response by default. For the Twilio Webhooks Configuration API, the active Setting attached by the matching Webhook Rule must explicitly enable `connection.retryPolicy.retryOn: ["HTTP_5XX"]` with a nonzero `retryCount`; if using legacy URL connection overrides, the retry policy must explicitly include `5xx` (for example, `rp=5xx`). The Webhooks Configuration API documents no retries when `retryPolicy` is omitted, and legacy connection overrides default to connection/time-out retries rather than HTTP 5xx retries. Verify the active Rule/Setting privately before claiming provider retry/replay is operational. This is a release-readiness check only; do not alter Twilio settings, credentials, or live callbacks without separate owner authorization.

### Audiobook Studio

Audiobook services use separately scoped database configuration. Do not assume the main application database and audiobook database are interchangeable. Keep pooled application traffic separate from direct/unpooled migration connections where the provider requires it. Audiobook schema work must be validated on its designated staging branch before any production request.

### PhoneLink

PhoneLink provides a scoped mobile/device bridge. Pairing, device authorization, native integration, and physical-device verification are separate milestones. A visible UI or registered device record is not proof that a physical device is connected and working.

## Agent authority and execution lifecycle

A typical governed task follows this lifecycle:

1. An authenticated owner submits a scoped objective and acceptance criteria.
2. The API validates the request, checks owner access, and rejects credential material.
3. Gen-X evaluates the requested capability, risk, and approval requirements.
4. Jarvis coordinates only the approved task and delegates to eligible workers.
5. Workers execute through least-privilege adapters with timeouts and idempotency.
6. Events, handoffs, results, and errors are persisted with provenance.
7. The application reports an honest state: queued, running, waiting_for_approval, blocked, succeeded, failed, or cancelled.
8. A human reviews privileged outcomes and approves any separately gated action.

A task request does not authorize production deployment, production database migration, secret changes, paid upgrades, or outbound communications. An agent must not approve its own privileged action.

## Models and inference

The codebase contains provider adapters and model configuration for OpenAI-compatible endpoints, NVIDIA, Qwen/Together, and other optional providers. Model names and defaults are configuration, not proof of API-key validity, provider availability, spend authorization, or benchmark qualification.

- Keep provider keys server-side; never expose them through Vite variables or browser bundles.
- Use explicit model allowlists and server-side routing policy.
- Record provider, model identifier, configuration provenance, latency, errors, and cost where supported.
- Do not let a model select its own permissions or bypass Gen-X.
- Model comparisons require a separate offline benchmark harness, held-out data, provenance, scorer, cost accounting, and adversarial policy tests.
- The documented benchmark operational-readiness phase is mock-only. A harness pass is not a model-gate pass and does not authorize provider calls or production activation.

See [benchmark operational readiness](docs/architecture/BENCHMARK-OPERATIONAL-READINESS.md).

## Memory and data architecture

RyanAI uses PostgreSQL as authoritative application persistence, with pgvector available for vector search. Redis supports cache/queue use cases. Supabase owns Auth-linked profiles, conversations, messages, memory entries, Storage buckets, and their RLS/grant policies. Prisma owns application schema such as agent runs and application operations. Audiobook persistence is separately scoped.

Important ownership rules:

- supabase/migrations/ owns Supabase platform objects, Auth-linked data, Storage policies, and Supabase-specific Comms objects.
- prisma/migrations/ owns application objects represented by the Prisma schema.
- Some Supabase-owned tables are mapped in Prisma for application access; that mapping does not transfer migration ownership.
- Supabase and Prisma migration histories are separate and must be replayed in the documented order.
- Never use db push, local reset, or an unreviewed migration as a production repair.
- Use synthetic or sanitized data in staging. Never copy production secrets, personal data, or real user audio into test environments.

See [database migration ownership and local setup](supabase/README.md).

## Security and governance

The engineering contract is defined in [AGENTS.md](AGENTS.md), with vulnerability handling in [SECURITY.md](SECURITY.md).

- Human review and required CI/security checks are mandatory before merge.
- No automatic merge or bypass of required checks.
- No production deployment without separate explicit approval.
- No production database migration without separate explicit approval and staging evidence.
- No secret creation, modification, rotation, or exposure without explicit authorization.
- No paid resource upgrades or production infrastructure changes without explicit authorization.
- Use least-privilege, short-lived identities where supported.
- Secrets belong in protected environment settings or a secret manager, never source control.
- Production data and developer home directories must not be mounted into agent sandboxes.
- Unknown, stale, skipped, queued, cancelled, or unverifiable evidence is not a pass.
- Preserve TLS certificate verification. Do not disable certificate validation to work around connectivity problems.

## Technology stack and requirements

The repository includes the following technologies; actual use depends on the service/module being run.

| Layer | Technology |
| --- | --- |
| Web UI | React, TypeScript, Vite |
| API / services | Node.js, TypeScript |
| Styling / UI | Tailwind CSS and component utilities |
| Data | PostgreSQL, Prisma, Supabase, pgvector |
| Cache / queue infrastructure | Redis |
| Agent / model integrations | Provider adapters, LangGraph examples and MCP |
| Python research | Python 3 and Quant Engine |
| Containers | Docker and Docker Compose |
| Deployment configuration | Railway, Render, and Vercel |
| Mobile / desktop | Android PhoneLink and Tauri-related workspace |

For the main application:

- Node.js 24.x as declared in package.json.
- npm 10 or newer; package manager declaration is npm 10.9.2.
- Git.
- PostgreSQL with pgvector for database-backed development.
- Redis for features that require cache/queue services.
- Supabase CLI for local Supabase Auth/Storage and migration workflows.
- Docker Engine and Docker Compose v2 for container-based development.
- Python 3 for optional Python tooling and Quant Engine tests.

Optional modules may require additional provider accounts, native build tools, Android tooling, Rust/Tauri dependencies, or service-specific credentials.

**Runtime compatibility note:** package.json declares Node.js 24.x and the checked-in API Dockerfiles use `node:24-alpine`. Keep the package engine and container base aligned, and verify the exact image digest and runtime version in release evidence.

## Windows CMD local development: project root, MCP secrets, and port 8765

When running RyanAI locally from **Windows Command Prompt (`cmd.exe`)**, set the project root in the current CMD session before starting the development stack. This prevents runtime components from resolving the repository root incorrectly.

### Fix: Set `RYANAI_PROJECT_ROOT` in CMD

Set `RYANAI_PROJECT_ROOT` for the current CMD session:

~~~dos
set "RYANAI_PROJECT_ROOT=%CD%"
npm run dev
~~~

To persist `RYANAI_PROJECT_ROOT` in `.env` for tooling that loads the root environment file in future sessions:

~~~dos
node -e "const fs = require('fs'); const p = '.env'; const k = 'RYANAI_PROJECT_ROOT'; const v = process.cwd().replace(/\\/g, '/'); let t = fs.readFileSync(p, 'utf8'); const re = new RegExp('^' + k + '=.*$', 'm'); t = re.test(t) ? t.replace(re, `${k}=${v}`) : t.trimEnd() + `\r\n${k}=${v}\r\n`; fs.writeFileSync(p, t, 'utf8'); console.log('Set ' + k + '=' + v);"
~~~

The value is derived from the current repository directory and normalised to forward slashes for environment-file portability.

> **npm warning clarification:** `npm warn allow-scripts ...` is console warning output from npm, not an npm subcommand. Do not run `npm warn ...`; that produces `Unknown command: "warn"`.

### Fix: Generate 32+ character MCP secrets in `.env` and the CMD session

The MCP HTTP server requires both `RYANAI_MCP_DELEGATION_SECRET` and `RYANAI_MCP_SERVICE_TOKEN` to be present and at least 32 characters long. Generate cryptographically random 32-byte values (64 hexadecimal characters) and update the local `.env` without printing the secret values:

~~~dos
node -e "const fs = require('fs'), crypto = require('crypto'); const p = '.env'; let t = fs.readFileSync(p, 'utf8'); const keys = ['RYANAI_MCP_DELEGATION_SECRET', 'RYANAI_MCP_SERVICE_TOKEN']; for (const k of keys) { const v = crypto.randomBytes(32).toString('hex'); const re = new RegExp('^' + k + '=.*$', 'm'); t = re.test(t) ? t.replace(re, `${k}=${v}`) : t.trimEnd() + `\r\n${k}=${v}\r\n`; } fs.writeFileSync(p, t, 'utf8'); console.log('Updated keys:', keys.map(k => `${k}=*** (64 hex chars)`).join(', '));"
~~~

Because `npm --prefix mcp-server run start:http` starts a child process, the child does not necessarily inherit values stored only in the root `.env`. Load the root `.env` into the current CMD session before `npm run dev`, or use the repository's environment validation command if applicable:

~~~dos
for /f "usebackq eol=# tokens=1,* delims==" %a in (".env") do if not "%a"=="" set "%a=%b"
npm run dev
~~~

**Security:** do not paste, commit, or publish the generated values. The CMD `for /f` import above places values into the process environment; avoid commands that echo the environment. If a secret was previously printed to a terminal, CI log, shell history, or other shared output, rotate it before treating the local environment as clean.

### Fix: Free MCP HTTP port 8765
To inspect the exact port-binding configuration in `mcp-server/http.js`, run this single Node command from the repository root in CMD. It prints only matching source lines with line numbers:

~~~dos
node -e "const fs = require('fs'); const p = 'C:\\Users\\General\\Downloads\\RYANAI-Automous-Reasioning-Plat-main-main\\RYANAI-Automous-Reasioning-Plat-main\\mcp-server\\http.js'; const lines = fs.readFileSync(p, 'utf8').split(/\\r?\\n/); lines.forEach((line, idx) => { if (/(listen|port|host|8765|127\\.0\\.0\\.1|process\.env)/i.test(line)) console.log(`${idx + 1}: ${line}`); });"
~~~

To display the complete file instead of filtering it:

~~~dos
type "C:\\Users\\General\\Downloads\\RYANAI-Automous-Reasioning-Plat-main-main\\RYANAI-Automous-Reasioning-Plat-main\\mcp-server\\http.js"
~~~

The current implementation reads its bind host from `process.env.MCP_HOST` (defaulting to `0.0.0.0` in production and `127.0.0.1` otherwise) and its port from `Number(process.env.PORT || process.env.MCP_PORT || 8765)`. Therefore, `MCP_PORT` is a supported local override when `PORT` is not already set in the process environment.

**Example observed diagnostic:** if `netstat` reports PID `16296` listening on `127.0.0.1:8765`, inspect that exact PID before stopping it:

~~~dos
tasklist /FI "PID eq 16296"
~~~

If the process is confirmed to be a stale RyanAI MCP/Node process, stop only that PID:

~~~dos
taskkill /PID 16296 /F
~~~

Then restart:

~~~dos
npm run dev
~~~

If you want to leave PID `16296` untouched, run the MCP service on port `8766` instead:

~~~dos
set "MCP_PORT=8766"
npm run dev
~~~

Use the port override only if the development launcher passes `MCP_PORT` through to the MCP HTTP child process and does not set `PORT` to a higher-precedence value. If `PORT` is already set, clear or correct it in the same CMD session before relying on `MCP_PORT` (for example, `set "PORT="`). Confirm the actual listening port with `netstat -ano | findstr :8766`.


After the MCP secret checks pass, `mcp-server/http.js` may fail with `EADDRINUSE` on `127.0.0.1:8765`. This means another process is already listening on that port, commonly a leftover Node/MCP process.

Check the owning process:

~~~dos
netstat -ano | findstr :8765
~~~

Take the PID from the `LISTENING` line for `127.0.0.1:8765` or `0.0.0.0:8765`, inspect it before stopping anything:

~~~dos
tasklist /FI "PID eq <PID>"
~~~

If inspection confirms it is the leftover MCP/Node process, stop that PID:

~~~dos
taskkill /PID <PID> /F
~~~

Then start the development stack again with the project root and MCP secrets already loaded:

~~~dos
set "RYANAI_PROJECT_ROOT=%CD%"
npm run dev
~~~

Do **not** kill a PID merely because it owns port 8765; verify that it is an expected stale MCP/Node process first.

## Local development

### 1. Get the source

~~~bash
git clone https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main.git
cd RYANAI-Automous-Reasioning-Plat-main
~~~

Use the canonical repository and branch approved for your work. The checked-in Render Blueprint currently names `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main` on `main`; verify the live Render service's connected repository and deployed commit before any release.

### 2. Install dependencies

~~~bash
npm ci --include=dev --legacy-peer-deps
npm --prefix mcp-server ci --include=dev
npm --prefix workflows-ryanai ci --include=dev
~~~

The root install:all script performs these three installs.

### 3. Configure local environment

On Linux, macOS, or WSL:

~~~bash
cp .env.example .env
~~~

On Windows Command Prompt (CMD):

~~~cmd
copy .env.example .env
~~~

Edit `.env` locally. The template is a starting point, not a complete secret generator. Docker Compose additionally requires local values for `DB_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET`, and `MCPJUNGLE_DB_PASSWORD`. Set unique development-only values for all four. `MCPJUNGLE_DB_PASSWORD` is required by both the `mcpjungle-db` PostgreSQL password and the `mcpjungle` service `DATABASE_URL`; leaving it missing or empty causes Compose interpolation to fail before containers start. Do not paste credentials into issues, pull requests, chat, screenshots, or source files.

### 3A. Generate local development secrets (Windows PowerShell)

After creating `.env` from `.env.example`, generate fresh local-only secrets before starting Docker Compose. This avoids reusing example values and keeps secret material out of the repository documentation itself.

~~~powershell
function New-SecretHex([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  -join ($buf | ForEach-Object { $_.ToString("x2") })
}

$dbPass   = New-SecretHex 24
$jwtSec   = New-SecretHex 32
$redisSec = New-SecretHex 24
$mcpTok   = New-SecretHex 24

$envText = Get-Content .\\.env -Raw
$updates = @{
  "DB_PASSWORD"                = $dbPass
  "JWT_SECRET"                 = $jwtSec
  "REDIS_PASSWORD"             = $redisSec
  "MCP_PROXY_DELEGATION_TOKEN" = $mcpTok
}

foreach ($key in $updates.Keys) {
  $val = $updates[$key]
  if ($envText -match "(?m)^\$\{key\}=") {
    $envText = [regex]::Replace($envText, "(?m)^\$\{key\}=.*$", "\$\{key\}=\$val")
  } else {
    $envText = $envText.TrimEnd() + "`r`n\$\{key\}=\$val`r`n"
  }
}

Set-Content -Path .\\.env -Value $envText -NoNewline

# Verify only the variable names; never print secret values.
Select-String -Path .\\.env -Pattern '^(DB_PASSWORD|JWT_SECRET|REDIS_PASSWORD|MCP_PROXY_DELEGATION_TOKEN)=' | ForEach-Object { $_.Line.Split('=')[0] + '=***' }
~~~

The generated values are written only to the local `.env` file. The command does not print the secret values. Use this for local development only; do not use these generated values as production credentials, and never commit `.env`.

### 3B. Generate `MCPJUNGLE_DB_PASSWORD` (Windows CMD)

If `docker compose config --quiet` fails with an interpolation error stating that `MCPJUNGLE_DB_PASSWORD` is missing or empty, generate a fresh local-only value and write it to `.env` without printing the secret:

~~~cmd
node -e "const fs = require('fs'), crypto = require('crypto'); const path = '.env'; let text = fs.readFileSync(path, 'utf8'); const k = 'MCPJUNGLE_DB_PASSWORD'; const v = crypto.randomBytes(24).toString('hex'); const re = new RegExp('^' + k + '=.*$', 'm'); text = re.test(text) ? text.replace(re, `${k}=${v}`) : text.trimEnd() + `\r\n${k}=${v}\r\n`; fs.writeFileSync(path, text, 'utf8'); console.log('Updated key:', k + '=***');"
~~~

The command generates 24 random bytes (48 hexadecimal characters), updates an existing `MCPJUNGLE_DB_PASSWORD` entry or appends one, and prints only `MCPJUNGLE_DB_PASSWORD=***`. Do not paste the generated value into documentation, Git, issues, pull requests, chat, logs, or screenshots.

### 3C. Validate Compose configuration and start the local stack

After all required local `.env` values are populated:

~~~cmd
docker compose config --quiet && docker compose up -d --wait && docker compose ps -a
~~~

If `docker compose config --quiet` still reports another unset variable, inspect `.env.example` and `docker-compose.yml` for remaining `${VAR:?...}` or `${VAR}` placeholders required by the active Compose profiles. Do not expose `.env` contents or secret-bearing rendered configuration when reporting the error.


After the local environment file is populated:

~~~powershell
docker compose config --quiet
docker compose up -d --wait
docker compose ps -a
~~~

`docker compose config --quiet` validates the resolved Compose configuration without starting services. `docker compose up -d --wait` starts the configured local services and waits for their health conditions. `docker compose ps -a` records the resulting container state.

If Compose reports missing variables or services are unhealthy, inspect the rendered configuration and service logs before changing credentials or container definitions. Do not paste `.env` contents or secret-bearing Compose output into issues, pull requests, chat, or screenshots.

### Dependency installation verification

The canonical repository dependency installation has been verified with all three lockfile-driven installs completing successfully with **0 vulnerabilities**:

- Root: `npm ci --include=dev --legacy-peer-deps` — **1,384 packages added**
- `mcp-server`: `npm --prefix mcp-server ci --include=dev` — **95 packages added**
- `workflows-ryanai`: `npm --prefix workflows-ryanai ci --include=dev` — **21 packages added**
- Root `package-lock.json`: present (**815,861 bytes**)

These results confirm dependency installation only; they do not certify that builds, tests, runtime health, or deployments pass.

#### `workflows-ryanai` esbuild install-script notice

The `workflows-ryanai` install may report an npm warning such as:

~~~text
npm warn allow-scripts 1 package has install scripts not yet covered by allowScripts
~~~

For the observed `esbuild@0.28.2` notice, if building or running `workflows-ryanai` fails because the `esbuild` binary is unavailable, explicitly approve the package install script:

~~~cmd
npm --prefix workflows-ryanai approve-scripts esbuild
~~~

Only approve the package script when it is required for the intended local build/run operation. Do not treat the warning itself as an installation failure.

#### Inspect exact npm scripts before builds or tests

Before running builds or tests, inspect the scripts actually declared by the root package and both nested package scopes:

~~~cmd
node -e "console.log(JSON.stringify({root: require('./package.json').scripts, mcp: require('./mcp-server/package.json').scripts, wf: require('./workflows-ryanai/package.json').scripts}, null, 2))"
~~~

Use the resulting script names rather than assuming a script exists. Run this from the repository root so the relative package paths resolve correctly.
### Fix Commands (CMD)

Step into the newly cloned repo first (or target its subfolders explicitly) and use `npm install` (or `pnpm install` if the repo uses `pnpm-lock.yaml`):

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
dir
~~~

### Generate local development secrets from Windows CMD

After creating the local `.env` with:

~~~cmd
copy .env.example .env
~~~

run the following **single `node -e` command directly in Windows Command Prompt (`cmd.exe`)**. It generates cryptographically random hex values and updates only the local `.env` file. Secret values are never printed:

~~~cmd
node -e "const fs = require('fs'), crypto = require('crypto'); const path = '.env'; let text = fs.readFileSync(path, 'utf8'); const updates = { DB_PASSWORD: crypto.randomBytes(24).toString('hex'), JWT_SECRET: crypto.randomBytes(32).toString('hex'), REDIS_PASSWORD: crypto.randomBytes(24).toString('hex'), MCP_PROXY_DELEGATION_TOKEN: crypto.randomBytes(24).toString('hex') }; for (const [k, v] of Object.entries(updates)) { const re = new RegExp('^' + k + '=.*$', 'm'); text = re.test(text) ? text.replace(re, `${k}=${v}`) : text.trimEnd() + `\r\n${k}=${v}\r\n`; } fs.writeFileSync(path, text, 'utf8'); console.log('Updated keys:', Object.keys(updates).map(k => `${k}=***`).join(', '));"
~~~

Expected output is a key-name-only confirmation such as:

~~~text
Updated keys: DB_PASSWORD=***, JWT_SECRET=***, REDIS_PASSWORD=***, MCP_PROXY_DELEGATION_TOKEN=***
~~~

Do **not** paste the generated values into README, Git, issues, pull requests, logs, or chat. Keep `.env` local and untracked. If `.env` already contains real credentials, this command replaces the four listed values.

> **Windows shell note:** this section is for **`cmd.exe`**. PowerShell syntax such as `function`, `$var`, `foreach`, `Set-Content`, and `Select-String`, and Unix commands such as `cp` or `#`, are not valid `cmd.exe` syntax. If you prefer PowerShell, switch shells first by typing `powershell` at the `cmd.exe` prompt and then use PowerShell-specific commands.

If `mcp-server` and `workflows-ryanai` exist inside that cloned directory and have no `package-lock.json`, install with `npm install --include=dev` (or check for `pnpm-lock.yaml` / `package.json` first):

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
if exist mcp-server\package.json if not exist mcp-server\package-lock.json npm install --prefix mcp-server --include=dev
if exist workflows-ryanai\package.json if not exist workflows-ryanai\package-lock.json npm install --prefix workflows-ryanai --include=dev
~~~

When a `package-lock.json` is present, prefer the repository's lockfile-driven install instead:

~~~cmd
npm --prefix mcp-server ci --include=dev
npm --prefix workflows-ryanai ci --include=dev
~~~

If the repository uses pnpm, use the corresponding pnpm install command instead of npm. Do not install dependencies in a directory that is not part of the cloned checkout.

### 4. Start development services

~~~bash
npm run dev
~~~

The root development command starts the API, web client, and MCP HTTP service concurrently. For narrower work:

~~~bash
npm run dev:api
npm run dev:web
npm run dev:mcp
~~~

### Run `api` and `web` while `dev:mcp` holds port `3001`

Keep the MCP development server running in its own terminal:

~~~bash
npm run dev:mcp
~~~

Open a **second `cmd.exe` window** in the repository directory and run the API and web development servers together:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main
npx concurrently --kill-others --names api,web "npm:dev:api" "npm:dev:web"
~~~

This starts both package scripts concurrently and stops the other process if either one exits. Keep MCP in the first terminal so the second terminal does not attempt to start another process on port `3001`. If your checkout is in a different folder, adjust the `cd /d` path.

The API development entrypoint is src/server/launcher.ts. The Vite client is served by the web development script. The MCP server has its own package and scripts under mcp-server/.

### Windows PowerShell + WSL 2 Docker preflight

For Windows development, the following PowerShell and WSL checks establish the repository, local environment file, Docker CLI, WSL distribution, and Docker Compose prerequisites before starting the RyanAI stack. Run PowerShell commands in **Windows PowerShell** and WSL commands in the **Ubuntu/WSL terminal** as indicated.

#### Windows PowerShell

~~~powershell
# 1. Equivalent of: test -f docker-compose.yml
Test-Path -Path .\\docker-compose.yml -PathType Leaf

# 2. Equivalent of: test -f .env || cp .env.example .env
if (-not (Test-Path -Path .\\.env -PathType Leaf)) { Copy-Item .\\.env.example .\\.env }

# 3. Equivalent of: chmod 600 .env (restrict .env permissions to your Windows user only)
icacls .\\.env /inheritance:r /grant:r "$($env:USERNAME):(R,W)"

# Verify .env exists and check Docker CLI availability
Test-Path -Path .\\.env -PathType Leaf
Get-Command docker -ErrorAction SilentlyContinue

# If Docker is installed but not yet on PATH for this PowerShell session
$env:Path += ";C:\\Program Files\\Docker\\Docker\\resources\\bin"
docker version

# Inspect/install WSL. If Ubuntu is already installed, do not reinstall it.
wsl --list --online
wsl --install -d Ubuntu
wsl --list --verbose

# Validate the Compose file and inspect current containers
# Run these from the repository root after Docker Desktop/Docker Engine is available.
docker compose config --quiet
docker compose ps -a

# Start the local Compose stack and wait for its configured health checks
docker compose up -d --wait

# If PATH was changed only for this session, keep Docker available explicitly:
$env:Path = "C:\\Program Files\\Docker\\Docker\\resources\\bin;" + $env:Path
~~~

#### WSL validation from PowerShell

Use the actual distribution name reported by `wsl --list --verbose`. The example below uses `Ubuntu-26.04`; if your installed distribution has a different name, substitute that name rather than installing another distribution unnecessarily.

~~~powershell
wsl -d Ubuntu-26.04 --cd /mnt/c/Users/General/RYANAI-Automous-Reasioning-Plat-main -- bash -lc "ls -la .env && docker compose version"
~~~

If Docker is provided by Docker Desktop with WSL integration, the Docker CLI should be available inside the integrated WSL distribution. If Docker is installed directly inside Ubuntu, start that Linux Docker daemon according to the WSL Docker instructions below. Do not run competing Docker daemons for the same development environment.

The Windows `.env` permission command above is the Windows equivalent of `chmod 600`; it removes inherited ACLs and grants the current Windows user read/write access. Never commit `.env` or expose its contents. `docker compose config --quiet` validates Compose configuration without starting services; `docker compose ps -a` reports current container state; `docker compose up -d --wait` starts the stack and waits for configured health conditions.

### 5. Build

~~~bash
npm run build:web
npm run build:server
~~~

The root build script builds the web client. The server build is separate and copies required server assets. Database client generation is wired into prebuild hooks; schema and generated-client consistency must still be checked.

### 6. Start the production-style API locally

After a successful server build and environment setup:

~~~bash
npm start
~~~

The package start command launches dist/server/server/launcher.js. Confirm the actual configured port and health route for the selected environment.

### 7. Windows CMD: API startup, Prisma generation, and local port diagnosis

Use the **cloned repository root**, not its parent download folder. In this example the repository root is:

`C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main`

A common Windows failure is starting commands from the outer `RYANAI-Automous-Reasioning-Plat-main-main` directory. Confirm the prompt is inside the folder that contains the root `package.json`, `src\`, and `mcp-server\` before running scripts.

#### A. Generate both Prisma clients before starting the API

If `npm run dev:api` exits while importing `src/server/audiobookPrisma.ts` because `src/generated/audiobook-prisma/index.js` is missing, generate the main and audiobook Prisma clients from the repository root:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
set "RYANAI_PROJECT_ROOT=%CD%"
npm run db:generate
~~~

The root `db:generate` script runs Prisma generation for the main client and then `npm run db:audiobook:generate`. Wait for the command to finish successfully before starting the API. Do not hand-create files under `src/generated\`; they are generated artifacts.

#### B. Start the API alone and capture its real startup result

Open a **second** Command Prompt window. Run the API by itself so startup errors and the process exit are visible without the web/MCP processes obscuring the output:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
set "RYANAI_PROJECT_ROOT=%CD%"
npm run dev:api
~~~

Keep this window open. A successful command should remain running and bind the API listener; an immediate return to the prompt means startup failed or the process exited. Read the first underlying error in this window rather than treating a web proxy error as the root cause.

#### C. Inspect the API listener and check ports 3001/3000

In another CMD window, inspect the listener configuration and check whether either candidate port is already occupied:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
netstat -ano | findstr ":3001 :3000"
node -e "const fs = require('fs'); const p = 'src/server/launcher.ts'; const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/); lines.forEach((line, i) => { if (/(listen|port|3000|3001|process\.env)/i.test(line)) console.log((i + 1) + ': ' + line); });"
~~~

The source inspection prints only matching lines and their line numbers. Confirm the actual host/port from the current `src/server/launcher.ts` and runtime output; do not assume the API is listening merely because the web server started. If `netstat` shows a listener, identify its PID with `tasklist /FI "PID eq <PID>"` before stopping anything. Do not terminate an unfamiliar process.

#### D. Start the web, API, and MCP processes together

After Prisma generation succeeds and the standalone API startup has been verified, return to the repository root and run the root development command:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
set "RYANAI_PROJECT_ROOT=%CD%"
set "MCP_PORT=8766"
npm run dev
~~~

Set `MCP_PORT` in the same CMD session that launches `npm run dev`. If you launch the API/web/MCP processes in separate windows, set the required project-root and port variables in each relevant window. The MCP endpoint in this local setup is `http://127.0.0.1:8766/mcp`; the web UI is `http://localhost:1420/`.

#### E. Interpret web proxy ECONNREFUSED correctly

If the web UI and MCP endpoint are reachable but web requests to `/api` report `ECONNREFUSED 127.0.0.1:3001`, the web development proxy cannot reach an API listener at that address. This is an API startup/bind problem until proven otherwise—not evidence that the web or MCP server itself failed. Check, in order:

1. The API window's startup output and whether `npm run dev:api` is still running.
2. Whether `npm run db:generate` completed and the generated audiobook Prisma client exists.
3. Whether the API source/runtime is configured to listen on `127.0.0.1:3001` (or the configured host/port).
4. Whether another process already owns the configured API port.

A running web server does not imply that its `/api` proxy target is healthy. Resolve the API listener failure before diagnosing application routes.

#### F. Docker Desktop port 8765 is separate from the MCP port override

If `netstat` identifies `com.docker.backend.exe` as the process owning port `8765`, that is a Docker Desktop port allocation. It does not mean the MCP server on `8766` is unavailable. Do not kill Docker's backend process to free the port. If Docker/Compose later needs to reclaim or refresh its port mapping, restart Docker Desktop deliberately after saving active work, then re-check the port. Keep MCP on the explicitly selected `8766` for this development session.

### 8. Neon CLI setup and environment wiring (Windows CMD)

This procedure links the **actual cloned RyanAI repository** to the Neon organization and project verified in the user's latest CLI session, declares the requested Neon services, and wires standard PostgreSQL connection URLs into RyanAI. Keep project linking and infrastructure deployment separate: initializing a local configuration is not the same as applying it to a Neon environment.

#### A. Enter the cloned repository root and install the Neon CLI

Run each command as a separate line in an interactive `cmd.exe` window (not PowerShell). The outer download folder is **not** the RyanAI repository root:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
cd
git rev-parse --show-toplevel
npm i -g neon@latest
neon --version
~~~

The `cd` output and `git rev-parse` result must identify the cloned `RYANAI-Automous-Reasioning-Plat-main` directory before running npm, Prisma, or Neon project commands. The outer parent directory previously contained a malformed/non-root `package.json`; running npm there caused `EJSONPARSE`. Its `.env` is also not the repository's `.env`.

If the global install is unavailable, use `npx neon@latest` for each command below, for example `npx neon@latest projects list`. The current Neon CLI package is `neon`; `neonctl` is the compatibility name.

#### B. Authenticate and verify the correct Neon organization, project, and branch

The latest successful account lookup supplied these IDs:

- Organization: `org-gentle-river-21563803` (Ganyane).
- Project: `polished-mountain-92127706` (AWS region `aws-us-east-2`).

The earlier pair `org-twilight-band-48129768` / `misty-boat-98998037` returned `Project not found` and is not the project to use for this setup. Do not reuse it.

Confirm that the current CLI login can still see the verified organization and project before initializing:

~~~cmd
neon login
neon orgs list
neon projects list --org-id org-gentle-river-21563803
neon branches list --project-id polished-mountain-92127706
~~~

Use the branch name shown by the branch listing. The following initialization command uses `production` only if that exact branch exists and is the intended target. If the project listing does not show this organization/project pair, stop and resolve the CLI account or access mismatch; do not substitute another project ID.

#### C. Initialize the project from the repository root

After confirming the IDs and intended branch, run:

~~~cmd
neon init -y --no-agent-setup --org-id org-gentle-river-21563803 --project-id polished-mountain-92127706 --branch production --services postgres,auth,ai-gateway,object-storage,functions,realtime
~~~

If the verified branch is not named `production`, replace that final branch value with the exact branch name returned by `neon branches list`. Run `neon init --help` if the installed CLI reports an unsupported option or service; do not guess alternative service names.

A failed initialization or running the command from the outer parent directory can leave no usable config in the real repository. If the directory is already linked but `neon.ts` is absent, run this from the **repository root**:

~~~cmd
neon config init --from-branch
~~~

After initialization, confirm that the expected config exists in the current directory:

~~~cmd
dir neon.ts
dir .neon
~~~

Review generated `neon.ts` and `.neon` locally. Do not commit API keys, connection strings, or generated secret material. If `neon.ts` is still absent, stop; do not run `neon deploy`.

#### D. Preview before applying Neon infrastructure configuration

First inspect the proposed changes:

~~~cmd
neon config plan
~~~

Confirm the plan names organization `org-gentle-river-21563803`, project `polished-mountain-92127706`, and the intended branch. Review service additions/removals and settings. Only apply the plan when the target is correct and the infrastructure change is explicitly approved:

~~~cmd
neon deploy
~~~

`neon deploy` applies the local `neon.ts` configuration and may create or modify managed services. A successful CLI installation, login, project link, or config generation does not require or imply an infrastructure deployment. Do not apply an unreviewed plan or use a production branch for a setup experiment.

#### E. Safely inspect accidental files in the outer parent directory

A previous `neon config init` was run while CMD was still in `...\\RYANAI-Automous-Reasioning-Plat-main-main`, so it created a stub `package.json`, `neon.ts`, `hello.ts`, and `.neon` there instead of in the cloned repository.

Inspect the parent directory before cleanup:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main
dir /a
~~~

Only remove an item if you have verified that it is the accidental file created by the failed command and that it contains no work you need. For example, inspect each candidate with `type ..\package.json` only if you are back in the cloned repository, or use `dir` to confirm the exact parent path. Do **not** blindly delete the parent `package.json`, `package-lock.json`, or `node_modules`; they may belong to another project. In particular, recursively deleting `..\node_modules` is not a safe default. Once inspection is complete, return to the actual repository root before continuing:

~~~cmd
cd /d C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main
git rev-parse --show-toplevel
~~~

#### F. Load the local environment into the current CMD session

RyanAI's application code uses these standard PostgreSQL URL variables:

- `DATABASE_URL` — primary RyanAI Prisma datasource and persistent agent approval/runtime database.
- `AUDIOBOOK_DATABASE_URL` — separately scoped audiobook Prisma datasource.
- `AUDIOBOOK_DATABASE_URL_UNPOOLED` — audiobook Prisma direct/unpooled URL.

The audiobook URLs must target the intended audiobook database; do not point them at the main application database merely to satisfy startup. Neon CLI environment pulls may write `.env` or `.env.local`; check which file was updated without displaying its contents.

From the repository root, load `.env` first and `.env.local` second so local overrides win:

~~~cmd
if exist ".env" for /f "usebackq eol=# tokens=1,* delims==" %a in (".env") do @if not "%a"=="" set "%a=%b"
if exist ".env.local" for /f "usebackq eol=# tokens=1,* delims==" %a in (".env.local") do @if not "%a"=="" set "%a=%b"
if defined DATABASE_URL (echo DATABASE_URL is set) else (echo DATABASE_URL is NOT set)
if defined AUDIOBOOK_DATABASE_URL (echo AUDIOBOOK_DATABASE_URL is set) else (echo AUDIOBOOK_DATABASE_URL is NOT set)
if defined AUDIOBOOK_DATABASE_URL_UNPOOLED (echo AUDIOBOOK_DATABASE_URL_UNPOOLED is set) else (echo AUDIOBOOK_DATABASE_URL_UNPOOLED is NOT set)
~~~

These `for /f` lines are for direct entry at the CMD prompt. In a `.bat` or `.cmd` file, change each loop variable from `%a` to `%%a`. This simple loader is intended for ordinary single-line `KEY=VALUE` dotenv entries; it is not a complete parser for multiline or complex quoted dotenv values. Never use `echo %DATABASE_URL%`, `set` without a variable name, `type .env`, or screenshots/logs that expose connection strings. Do not paste environment values into Git, pull requests, chat, or issue reports.

#### G. Generate both Prisma clients, build, and start RyanAI

After confirming the required environment variables are set, run from the repository root:

~~~cmd
npm run db:generate
npm run build
~~~

The root `db:generate` script runs `prisma generate` for the main schema and `npm run db:audiobook:generate` for `prisma/audiobook/schema.prisma`. Resolve missing URL, schema, or generation errors before starting the API.

Start the local stack with the project root and MCP port set in the same CMD session:

~~~cmd
set "RYANAI_PROJECT_ROOT=%CD%"
set "MCP_PORT=8766"
npm run dev
~~~

Verify the API, web UI, and MCP endpoints independently. A successful Neon configuration deploy, Prisma client generation, or frontend startup is not by itself proof that RyanAI's API can connect to both databases or that the application is ready. Check API startup output, database health/readiness, and the web `/api` proxy before treating the local stack as healthy.

**Neon API key hygiene:** the API key ID shown in the setup output is an identifier, not the secret key value. Do not put either the ID or secret in README, source control, or support logs. After the CLI/MCP setup is verified, review the key's scope and last-use record in Neon; revoke temporary or over-privileged keys and create a least-privilege replacement if ongoing access is required. Do not assume a key has been revoked until the Neon console confirms it.

## NPM commands and scripts

**Checked against the root `package.json` on 25 November 2026.** Run root commands from the repository root. The `mcp-server/` and `workflows-ryanai/` directories are separate package scopes.

### Frontend agent and web verification commands

Run these commands from the repository root, in this order, when reviewing or validating frontend patches:

~~~bash
npm run frontend:agent:dry-run
npm run frontend:agent
npm run typecheck
npm run build:web
~~~

| Command | Actual script behavior | What to check |
| --- | --- | --- |
| `npm run frontend:agent:dry-run` | Runs `scripts/frontend-platform-agent.mjs --fix --dry-run`. | Preview the proposed frontend fixes without applying the fix pass. Review the reported findings and proposed changes. |
| `npm run frontend:agent` | Runs `scripts/frontend-platform-agent.mjs --audit`. | Run the frontend platform audit and review its findings. This is an audit, not the fix mode. |
| `npm run typecheck` | Runs `tsc -p tsconfig.app.json --noEmit`. | Check the application TypeScript project without emitting build output. |
| `npm run build:web` | Runs `npm run build:client`, which executes `tsc -p tsconfig.app.json && vite build`. | Build the web client for production. The build script performs its own TypeScript compilation before Vite. |

The dry-run command is deliberately listed before the audit and build so proposed changes can be reviewed first. It does not apply the fix pass; `frontend:agent` runs audit mode and should not be described as an automatic patch command. If fixes are explicitly intended, use the separately declared `npm run frontend:agent:fix` only after reviewing the dry-run output and confirming the intended scope. Re-run the audit, type-check, and web build after any applied changes.

These frontend commands validate local source and build behavior. A successful local build does not prove hosted sign-in, API/database readiness, provider deployment, or production health.

### Verified root command sequence

Use this sequence after installing dependencies and configuring the local environment. Run it from the repository root.

**1. Inspect the scripts currently declared by the root package:**

~~~bash
node -e "console.log(require('./package.json').scripts)"
~~~

This prints the actual script names and commands from `package.json`; use it whenever documentation and the checked-out branch appear to disagree.

**2. Generate the Prisma client:**

~~~bash
npx prisma generate
~~~

This generates the client from the root Prisma schema. It does not apply database migrations or change database data.

**3. Type-check the application and build the web application:**

~~~bash
npm run typecheck && npm run build
~~~

The second command runs only if type-checking succeeds. The root `build` script runs the application TypeScript build and Vite production build.

**4. Build the API server and verify its startup contract:**

~~~bash
npm run build:server && npm run startup:verify
~~~

The startup verification runs only if the server build succeeds. The server build compiles `tsconfig.server.json` and copies the required server assets. Startup verification is a check; it is not a deployment or proof of live-provider health.

**5. Run the repository validation gate:**

~~~bash
npm run validate
~~~

This is the broad root validation script. It includes governance, workflow, type-check, lint, tests, repository and migration audits, deployment/stack validation, application/server builds, and Comms orchestration checks. It may take substantially longer than the focused commands above. A failed or blocked prerequisite must be reported accurately; do not treat skipped checks as passing.

**6. Start the local Docker infrastructure stack when Docker is running and the repository-root environment is configured:**

~~~bash
npm run infra:up
~~~

The root `infra:up` script runs `docker compose up -d`, starting the default Docker Compose services in detached mode. Check service state and health separately with `docker compose ps` and the documented health/readiness checks. This command starts local infrastructure; it does not run production deployment or authorize production migrations.

**7. Start the local development application when ready to work interactively:**

~~~bash
npm run dev
~~~

The root development script starts the API, web client, and MCP HTTP service concurrently. Keep this command in its own terminal. The MCP service uses port `3001`; do not start a second process on that port. For the split-terminal setup, follow the port guidance in [Local development](#local-development).

These commands are local development and verification steps only. They do not authorize production migrations, secret changes, infrastructure changes, or deployment.

### Common NPM commands

| Command | Purpose |
| --- | --- |
| `npm install` or `npm i` | Installs dependencies from `package.json`; may update `package-lock.json`. |
| `npm ci` | Clean, reproducible install from `package-lock.json`; fails if the lockfile and manifest disagree. |
| `npm install <pkg>` | Adds a runtime dependency and updates the manifest and lockfile. |
| `npm install -D <pkg>` | Adds a development dependency (`--save-dev`). |
| `npm uninstall <pkg>` | Removes a dependency and updates the manifest and lockfile. |
| `npm run` | Lists the scripts available in the current package. |
| `npm run <script>` | Runs a named script such as `dev`, `dev:api`, `dev:web`, `dev:mcp`, `build`, `lint`, or `test`. |
| `npm start` | Runs the declared `prestart` hook and then the root `start` script. |
| `npm test` | Runs the root package test script. |
| `npm outdated` | Lists installed dependencies with newer versions available. |
| `npm audit` | Checks the dependency tree for known npm security advisories. |
| `npm audit fix` | Applies compatible audit fixes where possible; review the manifest/lockfile diff and rerun tests. |
| `npm cache verify` | Verifies the local npm cache. |
| `npm config list` | Displays the active npm configuration. |

### Root development, build, and validation scripts

~~~bash
npm run infra:up
npm run dev
npm run dev:api
npm run dev:web
npm run dev:mcp

npm run build
npm run build:web
npm run build:server
npm run startup:verify
npm run db:validate && npm run build:server

npm start
npm run preview

npm run deploy:validate
npm run stack:validate
npm run test:migration:audit
npm run test:readiness-audits
npm run test:model-governance
npm run test:database-config
npm run test:agent-governance
npm run test:legacy-server-entrypoints
npm run test:server-assets
npm run test:quant-engine
npm run mcp:check
npm run mcp:health
npm run validate
~~~

**Important command corrections:** `npm run preview` is the repository's Vite preview command; `npm preview` is not the declared root command. The current root package does **not** declare `npm start:prod`; use `npm start` for the declared production-style local API start. Always run `npm run` when you need the authoritative list of scripts.

### Database and migration inspection

~~~bash
npm run db:generate
npm run db:migration:audit
npm run db:status
npm run db:audiobook:status
npm run test:migration:audit
~~~

Do not use database-changing commands against production. Local migration and reset commands must target a disposable local database or an explicitly approved staging target.

### Nested package installs

For a reproducible root install plus the two nested packages:

~~~bash
npm ci --include=dev --legacy-peer-deps
npm --prefix mcp-server ci --include=dev
npm --prefix workflows-ryanai ci --include=dev
~~~

The equivalent convenience script is `npm run install:all`.

## Environment configuration

Use `.env.example` as the canonical local variable template. `env.frontend.example` is a legacy frontend-focused template; keep it aligned when frontend-only setup instructions are needed. It includes these groups:

| Group | Representative variables | Handling |
| --- | --- | --- |
| Browser-safe frontend | VITE_API_BASE_URL, VITE_APP_ENV, VITE_SUPABASE_URL, public/publishable Supabase key | VITE_ values are bundled into browser assets; never put secrets here |
| API runtime | HOST, PORT, NODE_ENV, CORS_ORIGINS | Set per environment |
| Database | DATABASE_URL, DB_PASSWORD | Server-side only; use the correct pooled/direct endpoint for the operation |
| Redis | REDIS_URL, REDIS_PASSWORD | Server-side only |
| Model providers | OPENAI_API_KEY, NVIDIA_API_KEY, QWEN_API_KEY and endpoint/model settings | Optional; enable only after provider and spend authorization |
| Twilio communications | TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, TWILIO_WHATSAPP_NUMBER | Private API runtime only; trial status, callbacks, sender verification and owner authorization required |
| Jarvis bridge | JARVIS_SYNC_ENABLED, JARVIS_ALLOW_PRODUCTION_SYNC, ingress controls | Disabled by default; separate tokens and policy checks required |
| MCP | MCP_AUTH_TOKEN, MCP_ALLOWED_HOSTS | Use a high-entropy token (at least 32 characters in production) and strict host allowlists |

Other modules may use additional variables. Search the relevant service code and deployment manifest before configuring them. Do not assume the example file is a complete inventory of every environment variable.

Never commit `.env`, `.env.*` local overrides, database URLs, private keys, access tokens, or provider credentials. `.env.example` is the tracked placeholder template; keep its values blank or non-secret. Keep TLS verification enabled.

## Database setup and migrations

### Local Supabase

The repository includes supabase/config.toml for local development. With the Supabase CLI installed:

~~~bash
supabase start
supabase db reset --local
~~~

That command applies the Supabase-owned migration history to the local Supabase database. It does not apply Prisma application migrations.

### Prisma application schema

For a complete fresh local Supabase database, run the Supabase migration chain and then let Prisma apply any migrations newer than the committed U2EB runtime bootstrap snapshot:

~~~bash
supabase start
supabase db reset --local
eval "$(supabase status --env)"
DATABASE_URL="$DB_URL" npx prisma migrate deploy --schema=prisma/schema.prisma
~~~

The one-time Supabase migration `20261122000000_prisma_runtime_schema_bootstrap.sql` seeds the Prisma baseline marker and matching historical checksums. Do **not** run `prisma migrate resolve` after this reset; the marker is already recorded and a second resolve fails with P3008. The full sequence and CI checks are documented in [supabase/README.md](supabase/README.md).

Other useful scripts:

~~~bash
npm run db:generate
npm run db:migration:audit
npm run db:audiobook:status
~~~

The db:migrate, db:setup, db:push, and audiobook migration commands can change database state. Run only against a disposable local or explicitly approved staging target. Do not point local setup commands at production.

### Production boundary

Production migrations are a separate controlled operation. They require an exact reviewed commit, successful required CI/security evidence, a verified target environment, a backup/rollback plan, staging validation, and separate explicit approval. A successful local migration test does not authorize a production migration.


## MongoDB Atlas connectivity and model key separation

MongoDB Atlas is an intended third persistence integration. The current repository snapshot does not by itself prove that an application-level MongoDB client is wired or that an Atlas connection succeeds. Treat `mongosh` connectivity as a separate network and credential check; do not report the RyanAI application database integration as healthy solely because the shell is installed.

### Diagnose Atlas connection timeouts on Windows

A timeout such as `MongoServerSelectionError: connect ETIMEDOUT <address>:27017` means the client did not establish a TCP connection to an Atlas node. Successful SRV/DNS lookup only confirms that the cluster hostname resolved; it does not prove that the current public IP is allowed or that outbound TCP port `27017` is reachable.

1. Get the current public IPv4 address in an interactive Windows `cmd.exe` window:

   ```cmd
   curl -4 -s https://api.ipify.org
   echo.
   ```

   Use the returned address only to update the intended Atlas project's access list. Public IP addresses can change; re-check after switching networks, VPNs, or internet providers.

2. In MongoDB Atlas, select the project that owns the target cluster, then open **Security → Network Access** (the navigation label may vary). Add the current public IPv4 address as a single-IP entry (`x.x.x.x/32`) and wait for the access-list change to become active before retrying. Confirm that you selected the correct Atlas project and cluster. Do not copy a personal/current public IP into this public README; obtain it at the time of testing and add it only to the intended Atlas project's access list.

3. Check whether the current network blocks outbound TCP port `27017`. From CMD, run this PowerShell network test against a node hostname returned by the cluster's current SRV lookup (not the SRV URI itself):

   ```cmd
   nslookup -type=SRV _mongodb._tcp.cluster0.4n9xidf.mongodb.net
   powershell -NoProfile -Command "Test-NetConnection 159.41.94.46 -Port 27017"
   ```

   The IP above is an example node address observed during one diagnostic attempt, not a permanent cluster endpoint. Atlas replica-set nodes and resolved addresses can rotate; repeat the SRV lookup and test a hostname from its current answer rather than pinning an IP in scripts, firewall rules, or application configuration. A `TcpTestSucceeded : True` result confirms TCP reachability to that tested node at that moment; it does not prove Atlas authentication or application integration. `False` indicates the TCP handshake did not complete and may reflect local firewall/VPN policy, campus/corporate or ISP egress filtering, routing, or an Atlas access-list issue. Re-check the current public IPv4 and confirm the exact `/32` entry is active in the correct Atlas project. If it is active and TCP still times out, compare using a trusted mobile hotspot if permitted; if that works, ask the original network administrator whether outbound TCP `27017` is blocked.

4. Retry with the real Atlas database username. Let `mongosh` prompt for the password; do not put the password directly in the command line:

   ```cmd
   C:\mongosh\mongosh.exe "mongodb+srv://cluster0.4n9xidf.mongodb.net/" --apiVersion 1 --username YOUR_ATLAS_DATABASE_USERNAME --password
   ```

   Replace `YOUR_ATLAS_DATABASE_USERNAME` with the database user name. The `--password` option without a value prompts interactively. Do not append the password as an argument, paste it into a command, or place it in shell history. Use the Atlas-provided driver connection string if the cluster hostname or authentication options differ. A shell login proves only that this client can connect; it does not verify RyanAI's application configuration.

**Never use `0.0.0.0/0` for this troubleshooting workflow, even temporarily.** It permits connections from every IPv4 address and materially broadens exposure. Use only the current public IP as a `/32`, then remove stale entries when they are no longer needed. If the ISP/network address changes, re-run the public-IP check and update the single-IP entry rather than opening access to the world.

**Observed diagnostic state (27 November 2026):** `mongosh` v2.14.3 was installed and SRV/DNS resolution succeeded, but the TCP connection timed out with `ETIMEDOUT` on port `27017`. The node address changed between attempts (from `159.41.88.8` to `159.41.94.46`), which is consistent with not treating an individual resolved node IP as a stable endpoint. A changed node IP alone does not prove the cause of the timeout. The current public IP was reported by ipify during that test; it is intentionally not recorded here because public IPs are transient and should not be published in a repository. Until a fresh TCP test and successful authenticated connection are evidenced, Atlas shell connectivity remains **unverified/blocked**, and this does not establish RyanAI application-level MongoDB integration.

### Atlas credential handling

Never place Atlas database passwords, connection strings, API keys, or private credentials in README files, shell history, command arguments, screenshots, terminal transcripts, Git commits, or support messages. Use a password manager or approved secret store and rotate credentials that have been exposed. Do not echo environment variables or print the contents of `.env`.

### Separate development and production model-provider keys

Use distinct server-side secret names for development and production model-provider credentials:

| Secret name | Intended use | Boundary |
| --- | --- | --- |
| `ryanai_dev_model_key` | Local development, experiments, tests, and staging | Separate development/staging quota and access; never use as a production fallback |
| `ryanai_prod_model_key` | Approved live production workloads | Production-only access; enable only through the approved deployment and secret-management process |

These are **secret names**, not key values. Store the actual credentials in the appropriate secret manager and inject them only into the server-side runtime. Never expose them through `VITE_*` variables, browser bundles, logs, or source control. Keep development and production credentials, quotas, and permissions separate; do not silently fall back from one environment to the other.

Before creating a provider key or project, verify the target **Project**, **Geography**, and **Cloud Provider** in the provider console. The supplied setup notes identify these as fixed-at-creation choices; confirm the provider's current rules before committing to them. Record the non-secret key name, owning project, environment, scope, and rotation owner—not the secret value.


## Testing and validation

Run the narrowest relevant checks first, then the repository validation suite where practical.

~~~bash
npm run typecheck
npm run lint
npm test
npm run test:platform
npm run test:integration
npm run test:e2e
npm run mcp:check
npm run mcp:health
npm run test:quant-engine
npm run validate
~~~

Some scripts depend on local services, generated clients, optional toolchains, or environment variables. Inspect script definitions and prerequisites before running them.

The root validate script is a broad gate covering governance contracts, workflow checks, type checks, lint, unit tests, repository inventory, migration audits, deployment/stack validation, builds, and communications orchestration tests. It may take substantially longer than a focused test.

Report results accurately:

- **Passed:** command completed successfully and produced evidence.
- **Failed:** command ran and failed.
- **Blocked:** a required dependency, credential, provider, or permission prevented execution.
- **Skipped:** the check did not run.
- **Queued:** execution has not completed.
- **Unknown:** evidence is missing, stale, or inconclusive.

A skipped, queued, or configured check is never a pass.

## WSL 2 Ubuntu and Docker Engine

These instructions are for a local Windows machine using Ubuntu under WSL 2. Run the Docker installation commands inside the Ubuntu terminal. Run the `.wslconfig` and `wsl` commands from Windows PowerShell or Command Prompt.

### Install Docker Engine in Ubuntu

Use either Docker Desktop's WSL integration **or** an Engine installed inside Ubuntu. Avoid running two competing Docker daemons for the same development environment.

For an Ubuntu distribution supported by Docker's official repository:

~~~bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

sudo tee /etc/apt/sources.list.d/docker.sources > /dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo service docker start

sudo docker run hello-world
docker compose version
~~~

If the Docker daemon does not start with `service`, check whether systemd is enabled in the WSL distribution and use `sudo systemctl start docker` where supported.

Official references: [Docker Engine installation on Ubuntu](https://docs.docker.com/engine/install/ubuntu/) and [Docker Compose plugin installation](https://docs.docker.com/compose/install/linux/).

You can continue to use `sudo docker ...` commands. Adding a user to the `docker` group is optional; membership grants effectively root-level control over the Docker host:

~~~bash
sudo usermod -aG docker "$USER"
newgrp docker
~~~

### Optional WSL 2 resource configuration

In Windows PowerShell, open the global WSL configuration file:

~~~powershell
notepad "$env:USERPROFILE\.wslconfig"
~~~

Example values (adjust memory and processor counts to the Windows machine's available resources):

~~~ini
[wsl2]
memory=8GB
processors=6
swap=4GB
localhostForwarding=true
gpuSupport=true
loadDefaultKernelModules=true

[general]
instanceIdleTimeout=60000

[experimental]
autoMemoryReclaim=gradual
sparseVhd=true
~~~

Save the file, then apply the configuration from Windows PowerShell or Command Prompt:

~~~powershell
wsl --shutdown
wsl --list --running
~~~

`.wslconfig` is stored in the Windows user profile and applies to WSL 2 distributions globally. WSL configuration keys and experimental options can change; consult [Microsoft's WSL configuration reference](https://learn.microsoft.com/en-us/windows/wsl/wsl-config) before changing advanced settings.

### Start Docker and use the Windows-mounted checkout

The following sequence uses the repository path on the Windows `C:` drive as mounted inside WSL at `/mnt/c`. Run it from the Ubuntu/WSL terminal:

~~~bash
sudo service docker start
sudo usermod -aG docker "$USER"

# Refresh group membership using ONE of these options:
newgrp docker
# Or start a fresh login shell instead:
su - "$USER"

cd /mnt/c/Users/General/Downloads/RYANAI-Automous-Reasion-Plat-main-main
docker compose ps -a
docker compose up --build --detach --wait
docker compose ps
~~~

The `usermod` command is a one-time setup for the current Linux user. Use **one** group-refresh method: `newgrp docker` starts a shell with the updated group, while `su - "$USER"` starts a fresh login shell and may prompt for the account password. You can also close and reopen the WSL session. Do not run both refresh commands in sequence; either one is sufficient. Membership in the `docker` group grants effectively root-level control over the Docker daemon, so use it only for a trusted local development account.

Before starting the stack for the first time, ensure the repository-root `.env` file exists and contains unique local development values for the required Compose variables. Do not reuse production credentials. The final `docker compose ps` shows container state; it does not by itself prove API readiness or end-to-end functionality. Use the health checks below for additional local evidence.

### Prepare and start RyanAI from WSL

From the Ubuntu shell, change to the repository root. The following example assumes the repository has already been cloned:

~~~bash
cd ~/RYANAI-Automous-Reasioning-Plat-main
pwd
test -f docker-compose.yml
test -f .env || cp .env.example .env
chmod 600 .env
~~~

Edit `.env` locally before starting the stack. Replace the sample local values for `DB_PASSWORD`, `REDIS_PASSWORD`, and `JWT_SECRET` with unique development-only values. Generate random values with `openssl rand -hex 32`; do not reuse production credentials or paste secrets into Git, chat, logs, or screenshots.

Start the local database and cache, apply the local Compose migration profile, then start the default application stack:

~~~bash
sudo service docker start
sudo docker compose config --quiet
sudo docker compose up -d --build postgres redis
sudo docker compose --profile migrations run --rm --entrypoint node migrate \
  node_modules/prisma/build/index.js migrate resolve --applied 20261014000000_supabase_platform_baseline --schema=prisma/schema.prisma
sudo docker compose --profile migrations run --rm migrate
sudo docker compose exec postgres psql -U ryanai -d ryanai_db -c "\dt"
sudo docker compose up -d --build --wait
sudo docker compose ps
~~~

The default Compose stack includes PostgreSQL/pgvector, Redis, API, MCP HTTP server, and web. The migration and worker services are opt-in profiles:

~~~bash
# Start the Studio worker only after the local migration step completed.
sudo docker compose --profile workers up -d studio-worker

# Optional MCPJungle gateway; set unique local MCP_PROXY_DELEGATION_TOKEN
# and MCPJUNGLE_DB_PASSWORD values in .env before enabling this profile.
sudo docker compose --profile mcp-gateway up -d --build
~~~

### Local container health and logs

~~~bash
sudo docker compose ps
curl -sS -o /dev/null -w "API /livez -> %{http_code}\n" http://127.0.0.1:3000/livez
curl -sS -o /dev/null -w "API /readyz -> %{http_code}\n" http://127.0.0.1:3000/readyz
curl -sS -o /dev/null -w "MCP /health -> %{http_code}\n" http://127.0.0.1:8765/health
curl -sS -o /dev/null -w "Web /health -> %{http_code}\n" http://127.0.0.1:9090/health

sudo docker compose logs --tail=50 api
sudo docker compose logs --tail=50 mcp-server
sudo docker compose --profile workers logs --tail=50 studio-worker
~~~

An HTTP status code is only endpoint evidence; it does not by itself prove that every provider, workspace, or end-to-end workflow is operational.

### Redis host-port conflict

The Compose Redis service listens on port `6379` inside the Docker network and normally publishes `127.0.0.1:6379` on the WSL host. Inspect a conflict before changing services:

~~~bash
sudo ss -tulpn | grep ':6379' || true
~~~

Do not indiscriminately terminate every `redis-server` process or stop a Redis service that may belong to another application. To remap only the host port, create `docker-compose.override.yml` in the repository root (Docker Compose v2.24 or later supports the `!reset` merge tag):

~~~yaml
services:
  redis:
    ports: !reset
      - "127.0.0.1:16379:6379"
~~~

Validate the merged configuration and recreate Redis:

~~~bash
sudo docker compose config --quiet
sudo docker compose up -d redis
~~~

Containers on the RyanAI network still connect to `redis:6379`. Host tools should connect to `127.0.0.1:16379`.


### Compose Redis collision recovery and startup verification

If `docker compose up -d` reports that the fixed container name `ryanai-redis` is already in use, inspect the existing container's Compose project labels, network, and volume mounts before changing it. A healthy Redis container may belong to another RyanAI checkout and may hold persistent local data. Do not remove the container or prune volumes just to clear the name conflict.

If the existing Redis belongs to another checkout, preserve it and remove the fixed `container_name: ryanai-redis` declaration from the current checkout's `redis` service so Compose can assign a project-scoped name. Keep the service key `redis`, its network, health check, password, and data-volume configuration intact. Validate the merged configuration, start Redis for this Compose project, and inspect its state and logs:

~~~bash
docker compose config --quiet && docker compose up -d redis && docker compose ps -a && docker compose logs --tail 50 redis
~~~

After the Redis service is running and healthy, start the default stack and verify PostgreSQL readiness and Redis connectivity:

~~~bash
docker compose up -d && docker compose ps -a && docker compose exec postgres pg_isready -U ryanai -d ryanai_db && docker compose exec redis redis-cli -a redis_local_dev_password ping
~~~

Expected checks are PostgreSQL reporting that it is accepting connections and Redis returning `PONG`. The Redis password shown above is the repository's local-development example; use the password configured in the local Compose environment if it differs. Avoid sharing terminal output that contains real credentials. If either service is not running or healthy, inspect `docker compose logs --tail 50 postgres` or `docker compose logs --tail 50 redis` before proceeding. These commands start and inspect local containers only; they do not run migrations or deploy to a hosted environment.

### Additional WSL diagnostics and optional services

Create the repository-root `.env` from the tracked template and replace local-development placeholders before starting containers. Never put production credentials in this file or commit it.

~~~bash
test -f .env || cp .env.example .env
chmod 600 .env

# Example: generate local-only random values when the template requires them.
openssl rand -hex 32
~~~

Start Docker and verify the core stack:

~~~bash
sudo service docker start
sudo docker compose config --quiet
sudo docker compose up --build --detach --wait
sudo docker compose ps
~~~

Start the MCP HTTP server directly for development:

~~~bash
npm run dev:mcp
~~~

Start the optional Studio worker and inspect its logs:

~~~bash
sudo docker compose --profile workers up -d studio-worker
sudo docker compose ps
sudo docker compose --profile workers logs --tail=40 studio-worker
~~~

If the worker repeatedly exits, inspect container state and host/VM pressure before changing configuration:

~~~bash
sudo docker ps -a --filter "name=ryanai-studio-worker"
free -h
uptime
sudo docker compose --profile workers logs --tail=60 studio-worker
~~~

For a one-shot rebuild/recreate:

~~~bash
sudo docker compose --profile workers up -d --force-recreate studio-worker
sudo docker compose --profile workers logs --tail=30 studio-worker
~~~

Optional MCPJungle gateway:

~~~bash
# Set unique local MCP_PROXY_DELEGATION_TOKEN and MCPJUNGLE_DB_PASSWORD
# values in .env before enabling this profile.
sudo docker compose --profile mcp-gateway up -d --build
sudo docker compose ps
sudo docker compose logs --tail=40 mcp-proxy mcpjungle-db mcpjungle
~~~

Inspect the MCP service contract without exposing secret values:

~~~bash
grep -E '^MCP_PROXY_DELEGATION_TOKEN=|^MCPJUNGLE_DB_PASSWORD=' .env || true
sudo docker compose logs --tail=60 mcp-server
~~~

If the repository contains a root `database.yml` and the local services require it, verify the file before adding it as a read-only bind mount:

~~~bash
ls -la database.yml 2>/dev/null || find . -maxdepth 3 -type f \( -name 'database.yml' -o -name '*database*.yaml' \)
~~~

Only when that file is actually required by the checked-in Compose services, use an override such as:

~~~yaml
services:
  api:
    volumes:
      - ./database.yml:/app/database.yml:ro
  studio-worker:
    volumes:
      - ./database.yml:/app/database.yml:ro
  migrate:
    volumes:
      - ./database.yml:/app/database.yml:ro
~~~

For migration-history diagnostics, inspect the committed migration files before resolving anything:

~~~bash
ls -1 prisma/migrations
cat scripts/docker-init/01-supabase-auth-compat.sql
head -n 40 prisma/migrations/20261014000000_supabase_platform_baseline/migration.sql
~~~

A `prisma migrate resolve --applied ...` operation changes migration history and is appropriate only for the documented disposable local baseline case. Do not use it to conceal drift or against staging/production.

### Stop the local stack safely

~~~bash
sudo docker compose down
~~~

This stops and removes the Compose containers and network but retains named data volumes. **Do not add `-v` unless you intentionally want to permanently delete the local PostgreSQL, Redis, and MCPJungle data volumes.** Never use volume-removal commands against data you need to keep.

The Compose migration profile targets the isolated local Compose PostgreSQL service, whose bootstrap creates only Auth compatibility objects. On a fresh local Compose database, record the Prisma baseline marker once before running the migration image:

~~~bash
docker compose --profile migrations run --rm --entrypoint node migrate node_modules/prisma/build/index.js migrate resolve --applied 20261014000000_supabase_platform_baseline --schema=prisma/schema.prisma
docker compose --profile migrations run --rm migrate
~~~

This baseline-resolution step is for the fresh disposable Compose database only. The Supabase CLI combined path is different: its one-time runtime bootstrap already seeds the marker, so do not resolve it again after `supabase db reset`. Never point either local workflow at a hosted or production database.

## Containers and deployment configuration

### Docker Build

Build from the repository root so Docker can access the root-level application, Prisma, MCP, and workflow files.

~~~bash
# Build the default image from ./Dockerfile.
docker build .

# Build and tag a local image.
docker build -t ryanai-api:local .

# Build a selected target from the root Dockerfile.
docker build -f Dockerfile --target api -t ryanai-api:local .
docker build -f Dockerfile --target web -t ryanai-web:local .
docker build -f Dockerfile --target migrate -t ryanai-migrate:local .
docker build -f Dockerfile --target studio-worker -t ryanai-studio-worker:local .

# Build the standalone API and MCP images.
docker build -f Dockerfile.api -t ryanai-api:local .
docker build -f mcp-server/Dockerfile -t ryanai-mcp:local .

# Generic production Dockerfile example.
docker build -f docker/Dockerfile.prod -t myapp:prod .

# Build and push to a registry (requires registry authentication and push permission).
docker buildx build -t ghcr.io/org/myapp:1.0.0 --push .
~~~

A successful image build does not prove that a container is healthy or that a deployment occurred.

### Docker Compose

The default Compose stack provides local PostgreSQL/pgvector, Redis, API, MCP HTTP server, and web. The migration, Studio worker, and MCPJungle services are enabled through profiles.

~~~bash
# Validate the merged Compose configuration.
docker compose config --quiet

# Start the core local stack.
docker compose up -d --build

# Run the one-shot local Prisma migration service.
docker compose --profile migrations run --rm migrate

# List tables in the local Compose PostgreSQL database after migrations.
docker compose exec postgres psql -U ryanai -d ryanai_db -c "\dt"

# Start the Studio worker after migrations complete.
docker compose --profile workers up -d studio-worker

# Start the MCPJungle gateway and private Caddy proxy.
docker compose --profile mcp-gateway up -d --build

# Inspect containers.
docker compose ps -a
~~~

For a fresh local Compose database, use the repository's documented baseline-resolution step before the migration runner:

~~~bash
docker compose --profile migrations run --rm --entrypoint node migrate \
  node_modules/prisma/build/index.js migrate resolve --applied 20261014000000_supabase_platform_baseline --schema=prisma/schema.prisma
docker compose --profile migrations run --rm migrate
~~~

This baseline resolution is for the disposable local Compose database only. Do not point it at Supabase, staging, or production.

### Local container health and logs

~~~bash
docker compose ps
curl -sS -o /dev/null -w "API /livez -> %{http_code}\n" http://127.0.0.1:3000/livez
curl -sS -o /dev/null -w "API /readyz -> %{http_code}\n" http://127.0.0.1:3000/readyz
curl -sS -o /dev/null -w "MCP /health -> %{http_code}\n" http://127.0.0.1:8765/health
curl -sS -o /dev/null -w "Web /health -> %{http_code}\n" http://127.0.0.1:9090/health

docker compose logs --tail=50 api
docker compose logs --tail=50 mcp-server
docker compose --profile workers logs --tail=50 studio-worker
~~~

An HTTP status code is endpoint evidence only; it does not by itself prove every provider, workspace, or end-to-end workflow is operational.

### Redis host-port conflict

Inspect port 6379 before changing services:

~~~bash
ss -tulpn | grep ':6379' || true
~~~

If another local process owns the host port, remap only the Compose host port with an override file:

~~~yaml
services:
  redis:
    ports: !reset
      - "127.0.0.1:16379:6379"
~~~

Then validate and recreate Redis:

~~~bash
docker compose config --quiet
docker compose up -d redis
~~~

Containers continue to use `redis:6379` internally; host tools use `127.0.0.1:16379`.

### Stop local containers safely

~~~bash
docker compose down
~~~

Do **not** use `docker compose down -v` unless the local database/cache volumes are intentionally disposable and you want to delete them.

### Railway, Render and Vercel


- render.yaml describes Render web/API resources and environment groups. It is a proposal/configuration file; applying a Blueprint sync is a separate infrastructure action.
- railway.json configures a Docker build using Dockerfile.api, a /health health check, and restart policy.
- Dockerfile defines API, web, and one-shot migration build targets.
- Dockerfile.api defines a standalone API image.
- docker-compose.yml defines the local multi-service stack.

Before any deployment, verify the live service repository, branch, commit SHA, build/start commands, environment references, health-check result, and deployment workflow. Production release uses the single `Deploy Platforms via CI` workflow with `PUSH_DEPLOY`; it gates all three targets on exact-head CI/security evidence. A local Docker build or image build alone is not evidence of a release.

No deployment, Blueprint sync, production migration, secret change, paid upgrade, or infrastructure mutation is authorized by these README instructions.

## Operational readiness and troubleshooting

### API / database errors

1. Inspect the API's actual health endpoint and service logs.
2. Verify the configured database host, port, TLS mode, and pooler/direct connection type without printing credentials.
3. Check PostgreSQL connectivity independently from Redis.
4. Confirm required Supabase and Prisma migrations exist in the correct environment.
5. Inspect LangGraph/checkpointer initialization separately from base PostgreSQL connectivity.
6. Preserve certificate verification; use the repository's CA configuration rather than disabling TLS checks.
7. Record the exact commit, workflow run, failing step, and provider response.

A Redis PONG does not prove PostgreSQL or LangGraph readiness. An HTTP process responding does not prove that every route or database-backed feature is healthy.

### CI and release

Inspect checks on the exact commit under review. Distinguish passed, failed, queued, skipped, cancelled, missing, and provider-blocked results. Do not merge automatically or treat a successful build as a substitute for security scans, review, or runtime verification.

### Model/provider failures

Verify the server-side endpoint, model identifier, key presence (never its value), provider status, allowlist, timeout, and cost controls. Do not switch models or enable a paid provider as an implicit workaround.

### Communications and devices

A registered integration or paired-device record is not proof of live delivery or device connectivity. Verify the provider callback, owner/destination, device identity, and explicit test authorization before live tests.

## Implementation record — 18–21 November 2026

This section records merged work in the repository history. A merged code change is not, by itself, evidence of a successful deployment, completed database operation, provider connection, or end-to-end production verification.

### Identity, Admin Console, and workspace access

- **PR #183–#185:** added protected user-directory contract coverage and a distinct owner-only authorization guard. Owner-level operations require the verified owner identity; ordinary administrator status is not sufficient.
- **PR #188 and #193:** introduced owner-confirmed account lifecycle requests and transactional replay protection for role changes, suspension, and session revocation. Owner elevation is prohibited.
- **PR #203, #205–#206, #208–#209, #220–#221, and #231:** added SHA-256 canonical event hashing and hash-linked lifecycle audit verification; serialized confirmation; rejected replay and tampered/incomplete audit history; repaired audit payload typing, migration bootstrap, and related regression tests.
- **PR #251:** replaced inert Admin Console tiles with navigation to existing workspaces and read-only runtime diagnostics. Failed refreshes preserve last-known snapshots but mark them stale/unavailable instead of presenting misleading empty or zero values.
- **PR #253:** disables approval controls when the latest approval-queue refresh fails, preventing decisions against stale queue data.
- **PR #250:** restores navigation visibility for registered non-privileged workspaces while preserving administrator-only Admin Console access and owner-only Comms access.

### Gen-X policy, event intake, and agent processing

- **PR #190–#191, #198–#199, and #204:** restored and normalized Gen-X protections for credentials, sensitive targets, and command-control/injection attempts.
- **PR #207:** exposes Gen-X policy regression tests as a distinct CI step.
- **PR #186–#197:** added signed provider-neutral event ingestion, a durable event inbox, and a supervised worker with a server-owned handler registry, bounded polling, graceful shutdown, error backoff, and lease-aware processing.
- **PR #200, #216, #218, and #228:** repaired event-worker control flow and agent/API regression failures while retaining security assertions.

### Database ownership, schema validation, and migration workflow

- **PR #210–#212, #217, #222–#223, and #226:** bootstrapped the Jarvis audit ledger in the Supabase migration chain and strengthened read-only schema audits for event-attempt columns, PostgreSQL types, checks, indexes, foreign keys, and referential actions.
- **PR #213, #224–#225, and #230:** made local Supabase service ports collision-safe and used dynamically allocated ports for the primary and Prisma shadow databases in CI.
- **PR #214–#215, #219, #221, and #232:** repaired cross-schema Supabase Auth/Prisma drift, CI SQL delimiters, and Supabase CLI v3 command compatibility.
- **PR #227:** aligned the LangGraph PostgreSQL pool with the validated Supabase Session Pooler resolver and retained strict TLS/CA parameters.
- **PR #229:** distinguishes PostgreSQL connectivity failures from missing application-schema readiness; it does not run migrations automatically.
- **PR #254:** fails closed when the project-qualified Supabase pooler username does not match the project identity derived from the configured Supabase URL.
- **PR #258:** adds an idempotent profile backfill from existing Auth users and pins the immutable Jarvis audit function search path. Shared-room policies were not restored where their exact prior expressions were unavailable.
- **PR #268–#272:** adds a hard-pinned, one-shot Render staging-only migration runner, target validation, transaction/advisory-lock and rollback safeguards, a manual dispatch requiring explicit confirmation, and pull-request validation that does not mutate a database.
- **PR #275:** requires PostgreSQL TLS with trusted certificate verification for the staging migration runner. Disabling certificate verification is not an accepted workaround.

### Hosting, MCP, CORS, and isolation

- **PR #234–#243:** declares a dedicated U2EB Render MCP service, aligns API/MCP host and health wiring, fixes duplicate Blueprint YAML keys, and corrects the four-resource U2EB deployment contract.
- **PR #245–#248:** adds explicit verified frontend CORS origins and regression coverage for authenticated preflight requests. Wildcard/reflected-origin access is not introduced.
- **PR #236:** blocks Railway staging deployment when the inspected staging environment shares a service and PostgreSQL volume with production. A separate isolated staging target must be provisioned and verified before the workflow can proceed.
- **PR #256:** records the U2EB API/web/MCP/Redis service topology and separates API-only, MCP-only, and browser-safe environment ownership.
- **PR #257:** cleans the manual provider-verification workflow without performing provider calls or consuming inference credits.
- **PR #279:** aligns readiness contracts with a read-only CI audit, a separate manual repair workflow, staging-only Render deployment, and explicit production release/migration inputs.

### Communications and attachment security

- **PR #233:** preserves Twilio webhook signature and owner-sender checks while suppressing automatic inbound WhatsApp replies unless the separate test-authorization gate is exactly enabled.
- **PR #249:** keeps the owner-scoped Comms workspace, status, and history available when outbound communications are disabled; the send endpoint remains explicitly gated.
- **PR #250:** preserves owner-only access and server-side destination verification, action approval, idempotency, webhook-signature, and malware-scanning enforcement.
- **PR #255:** derives owner status from verified Supabase Auth app metadata, with the configured owner-email fallback; client-editable user metadata is not trusted.
- **PR #273:** gates the attachment UI using the authenticated Comms status while retaining server-side private-storage, scanner, and clean-file enforcement.
- **PR #276:** repairs launcher test mocks and preserves file selection when attachment storage/scanner configuration is absent. The API upload and dispatch checks remain authoritative.
- **PR #281:** makes Comms loading, failed-history, retry, empty-history, and server-disabled states explicit. The UI disables outbound dispatch when the server says communications are disabled.
- **PR #282:** aligns Comms test fixtures with the server status contract's required enabled boolean; it is a test-fixture update, not a new runtime feature.

### LangGraph and NVIDIA Aerial

- **PR #260:** adds the RyanAI-side NVIDIA Aerial client, authenticated health/status/inference routes, a dependency-free development bridge, smoke test, and dedicated CI contract job.
- **PR #261–#262:** adds the versioned LangGraph checkpoint schema and development Aerial simulator behavior, then ensures an explicitly configured external Aerial runtime takes precedence over the simulator.
- **PR #263 and #265–#267:** adds an owner-guarded LangGraph package initialization endpoint and a phone-accessible owner control. Follow-up repairs distinguish checkpoint table presence from package migration-ledger completion and retain accurate schema status if ledger verification fails.
- **PR #269–#270:** restores the benchmark-isolation CI contract and explicitly tests accepted network-isolation DNS outcomes.

### 19 November validation repairs

- **PR #274:** removes an unused JWT-secret export from the disposable local Supabase CI step; no credential was created or changed.
- **PR #277–#278:** repairs TypeScript/workflow command compatibility, Comms orchestration test import paths, and adds a read-only repository-inventory contract test.
- **PR #280:** merges the validation-alignment follow-up.
- **PR #281–#282:** completes the latest Comms server-state UI contract and its corresponding test-fixture alignment.
- **PR #283:** converts the Render staging-migration test to Vitest so the repository test runner discovers it, and adds the PostgreSQL pool event-listener mock required by the checkpointer import in launcher tests.

Use the [repository pull-request history](https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main/pulls?q=is%3Apr+is%3Amerged+created%3A2026-11-18..2026-11-19) to inspect exact diffs, reviews, checks, and timestamps. This summary does not replace exact-head evidence.

### 20–21 November 2026 — resilience, recovery, durable events, and realtime

The latest mainline work materially extends the operational control plane and realtime architecture. These changes are implementation work, not proof of production deployment or end-to-end operational readiness.

- **PR #517:** adds the Admin backup/recovery control plane, including owner-gated backup execution, read-only backup inventory and retention preview, isolated recovery-target validation, audit coverage, and an owner-only self-patch panel. Backup execution remains explicitly owner-gated.
- **PR #520:** isolates Comms replay cursors per channel so one channel cannot advance another channel's replay position.
- **PR #521–#525:** repairs and consolidates the Admin resilience/maintenance lifecycle, including owner-authorized audited maintenance requests, lifecycle state, route registration, and resilience-panel behavior.
- **PR #524 and #526:** add the durable audience-scoped event store required for persist-before-publish and channel/audience-aware replay.
- **PR #527:** bridges authenticated WebSocket replay to durable events, including replay ordering, bigint cursor precision, live-event buffering during replay, failure release, bounded backlog, and regression coverage.
- **PR #528:** repairs the Admin Resilience TypeScript build by explicitly typing Prisma JSON resilience details and backup-manifest parsing.
- **Current engineering direction:** backup inventory parsing/failure handling and recovery-target comparison receive focused service-level regression coverage before the next review request. Targeted tests and API typecheck must be evaluated against the exact resulting commit.

These changes advance RyanAI's resilience, recovery, realtime, and administrative-control capabilities, but they do not by themselves establish that backups have been executed, a recovery has been performed, PostgreSQL has been restored, live WebSocket clients are healthy, or production services are ready.

## Current readiness notes — 21 November 2026

The current mainline contains substantial additional resilience, recovery, maintenance, and realtime implementation compared with the 19 November baseline. The following limitations remain important when interpreting repository state:

- **Current main SHA:** `eb7171b88ba47513b20c6a84577c61db62add6c1` (`fix(admin): restore Admin Resilience TypeScript build (#528)`). This is the exact head used for this README update.
- **CI evidence:** the GitHub combined-status endpoint currently returns no status entries for this exact head. Therefore the README does **not** claim that CI/security checks are green. Re-check the exact commit's workflow runs and individual job conclusions before merge or release. Unknown, queued, skipped, cancelled, missing, or provider-blocked evidence is not a pass.
- **Frontend/backend stabilization:** the immediate engineering priority remains stabilizing the existing frontend and backend builds before jumping to unrelated product work. A successful source merge or isolated build is not proof of end-to-end runtime readiness.
- **Database readiness:** PostgreSQL connectivity, migration ownership/order, LangGraph checkpoint readiness, and application database health must be verified independently. Redis connectivity alone does not establish database or checkpointer readiness.
- **Resilience and recovery:** the Admin control plane now contains owner-gated backup/recovery capabilities and read-only inventory/recovery validation. These features must not be described as a completed disaster-recovery exercise until an authorized backup, isolated restore/validation, integrity verification, and evidence receipt have actually completed.
- **Self-patching and maintenance:** self-patch proposals and maintenance lifecycle controls are owner-authorized and audited. They do not grant an agent autonomous authority to modify production infrastructure, secrets, databases, or deployments.
- **Realtime:** durable audience-scoped events and authenticated replay are implemented in mainline. Production readiness still requires runtime verification of persistence, replay ordering, reconnect behavior, channel isolation, failure handling, and operational observability.
- **Communications:** Comms can remain available with outbound dispatch disabled. Provider credentials, callback verification, owner/destination verification, explicit test authorization, approval, and delivery callbacks remain separate gates.
- **Deployment:** Railway, Render, and Vercel are all required production deployment targets. The `PUSH_DEPLOY` workflow is manual and exact-main/CI/security gated. This does not authorize a production database migration, secret change, paid upgrade, or unrelated infrastructure mutation.
- **Governance:** focused repair PRs may proceed only as scoped branches with required CI/security evidence and human review. Do not enable automatic merge or bypass required checks.

The following limitations are important when interpreting repository state:

- **Mainline CI:** the current main snapshot is `ff0e33b8792c6d851d039c1e01b224a3e4fd8903` (PR #283). At the last inspection of that exact PR head (`9853036f75b04990b4000b1e31b63b806c711b82`), CodeQL, TruffleHog, SBOM, Security Scan, Container Security, AI Inspector, and the disposable Prisma/pgvector upgrade test reported success; CI build/test, Agent API regression, Docker image build, and Codacy were still in progress; Docker validation, Database Schema Validation, Human PR Approval Gate, and the guarded staging migration workflow reported failure. These are distinct outcomes; the migration dispatch failure is not evidence that a migration ran successfully. Re-check the live exact-head results before reporting current status. Queued, skipped, cancelled, missing, or provider-blocked is not passed.
- **Render build capacity:** PR #282 recorded Render builds blocked by exhausted workspace build-pipeline minutes. Source merges are not evidence of a deployment. Do not purchase an upgrade without separate authorization.
- **MCP runtime:** the U2EB service is declared in the Blueprint, but PR #234 recorded that the required delegation signing secret and service token were absent or too short in the inspected live service. Verify the existing secret references privately, then test MCP health, authenticated tool discovery, and API delegation. Never put credential values in documentation.
- **Communications:** the Comms workspace and owner-scoped history can remain available with outbound dispatch disabled. Provider credentials, webhook callbacks, signature validation, verified owner destination, explicit test authorization, approval, and delivery callbacks remain separate gates.
- **Attachments:** file selection in the UI is not upload readiness. The API requires private storage and malware-scanner configuration; clean-file checks control download/dispatch paths.
- **LangGraph:** checkpoint table existence is not package initialization. Verify the package migration ledger (version 5 or later in the current setup contract) and readiness separately. The owner-only setup route requires deliberate owner invocation; it does not run on API startup.
- **Render staging migrations:** the runner is manual, staging-only, target-pinned, TLS-verified, and requires explicit confirmation. Pull-request validation does not apply the migration. Production remains a separate approval path.
- **Railway staging:** the workflow must reject the inspected shared production service/storage target until a separate isolated staging project is established and verified.
- **NVIDIA Aerial:** the development bridge validates RyanAI's API contract only. It does not prove NVIDIA GPU, NIC, CUDA, real-time kernel, or production Aerial runtime readiness.
- **Hybrid OS:** Ubuntu Core, Kali Security, Raspberry Pi Edge, network segmentation, and recovery are documented architecture/validation targets; do not describe the OS rollout or hardware procurement as deployed.
- **Agent workforce:** the 12-module roster is an ownership/capability registry, not proof of twelve always-on agents. Availability, queue connectivity, assignment, and completed work require separate runtime evidence.
- **Studio:** the current execution adapter remains Jarvis-backed and reports that it is not an independent Studio runtime.

## Complete supporting-document index

This index links the repository's main engineering, architecture, security, product, and operations documents. Supporting files remain the authoritative detail; update them in their own focused change when their implementation contract changes.

### Governance and repository policy

- [Agent and contributor engineering contract](AGENTS.md)
- [Security reporting and deployment policy](SECURITY.md)
- [Agent governance policy](governance/agent-governance-policy.json)
- [Model governance policy](governance/model-governance.yaml)
- [License](LICENSE)

### Architecture and operating model

- [Architecture and governance reference](docs/ARCHITECTURE.md)
- [Canonical topology and deployment contract](docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md)
- [Mission-centric operating architecture](docs/architecture/mission-centric-operating-architecture.md)
- [API control-plane contract](docs/architecture/API_CONTROL_PLANE_CONTRACT.md)
- [Agent governance engine](docs/architecture/AGENT_GOVERNANCE_ENGINE.md)
- [12-module agent workforce](docs/architecture/RYANAI-12-MODULE-AGENT-WORKFORCE.md)
- [Jarvis internal control plane](docs/architecture/internal-jarvis-control-plane.md)
- [Jarvis governance and staged access](docs/architecture/jarvis-governance-and-staged-access.md)
- [MCP delegated runtime](docs/architecture/MCP_DELEGATED_RUNTIME.md)
- [Specialist adapter contract](docs/architecture/SPECIALIST-ADAPTER-CONTRACT.md)
- [Governed provider gateway contract](docs/architecture/GOVERNED_PROVIDER_GATEWAY_CONTRACT.md)
- [RIIP model registry](docs/architecture/RIIP-MODEL-REGISTRY.md)
- [RIIP universal model governance](docs/architecture/RIIP-UNIVERSAL-MODEL-GOVERNANCE.md)
- [Specialist model fit and adoption](docs/architecture/SPECIALIST_MODEL_FIT_AND_ADOPTION.md)
- [Benchmark operational readiness](docs/architecture/BENCHMARK-OPERATIONAL-READINESS.md)
- [Benchmark executable checks](docs/architecture/BENCHMARK-GATE-EXECUTABLE-CHECKS.md)
- [Offline benchmark harness proposal](docs/architecture/OFFLINE-BENCHMARK-HARNESS-IMPLEMENTATION-PROPOSAL.md)
- [Benchmark statistical inference contract](docs/architecture/BENCHMARK-STATISTICAL-INFERENCE.md)
- [Model-independent multimodal security](docs/architecture/MODEL_INDEPENDENT_MULTIMODAL_SECURITY.md)
- [Ghostunnel mTLS foundation](docs/architecture/GHOSTUNNEL-MTLS-FOUNDATION.md)
- [OpenTelemetry agent observability design](docs/architecture/RYANAI-OPENTELEMETRY-AGENT-OBSERVABILITY-DESIGN.md)
- [Studio worker readiness architecture](docs/architecture/STUDIO_WORKER_READINESS.md)
- [Topology integration backlog](docs/architecture/TOPOLOGY_INTEGRATION_BACKLOG.md)
- [RyanAI UI implementation](docs/architecture/RYANAI-UI-IMPLEMENTATION.md)
- [AIOA implementation](docs/architecture/RYANAI_AIOA_IMPLEMENTATION.md)
- [Ubuntu Core Phase 1 audit](docs/architecture/ubuntu-core-phase1-audit.md)

### Security, identity, and privacy

- [Hybrid OS security architecture](docs/security/hybrid-os-security.md)
- [Gen-X security hardening](docs/GENX_HARDCORE_SECURITY.md)
- [Security Centre data contract](docs/SECURITY_CENTRE_DATA_CONTRACT.md)
- [Security cleanup runbook](docs/SECURITY_CLEANUP.md)
- [Static security audit](docs/PR-1345-static-security-audit.md)
- [Private attachment storage](docs/SECURE_ATTACHMENT_STORAGE.md)
- [Attachment malware scanning](docs/ATTACHMENT_MALWARE_SCANNING.md)
- [Attachment message-path guard](docs/ATTACHMENT_MESSAGE_PATH_GUARD.md)
- [Attachment quarantine retention](docs/ATTACHMENT_QUARANTINE_RETENTION.md)
- [Attachment orphan cleanup](docs/ATTACHMENT_ORPHAN_CLEANUP.md)
- [Supabase Auth completion](docs/auth/supabase-auth-completion.md)
- [Supabase OAuth server integration](docs/SUPABASE_OAUTH_SERVER.md)
- [Supabase login investigation](docs/authentication/2026-11-07-supabase-login-investigation.md)

### Agents, Jarvis, events, and integrations

- [Jarvis integration](docs/JARVIS_INTEGRATION.md)
- [AI Inspector audit agent](docs/AI_INSPECTOR_AUDIT_AGENT.md)
- [Agent evaluation and incremental migration](docs/agent-evaluation-and-incremental-migration.md)
- [Durable queue execution planner](docs/durable-queue-execution-planner.md)
- [Targeted execution reliability](docs/targeted-execution-reliability.md)
- [AI engineering tools registry](docs/ai-engineering-tools-registry.md)
- [GenAI code engineering adapter](docs/GENAICODE_ENGINEERING_ADAPTER.md)
- [Plugin integrations centre](docs/PLUGIN_INTEGRATIONS_CENTRE.md)
- [Cloudflare MCP integration](docs/CLOUDFLARE_MCP_INTEGRATION.md)
- [Microsoft Agent Framework evaluation](docs/engineering/MICROSOFT_AGENT_FRAMEWORK_EVALUATION.md)
- [Agent run runtime recovery](docs/operations/agent-runs-runtime-recovery.md)
- [Agent run runtime schema review](docs/operations/agent-runs-runtime-schema-review.md)

### Communications, voice, and messaging

- [Communications Gateway](docs/communications-gateway.md)
- [Owner communications production setup](docs/owner-communications-production-setup.md)
- [Twil8B evaluation](docs/TWIL8B_EVALUATION.md)
- [React Native Agent Console](docs/REACT_NATIVE_AGENT_CONSOLE.md)
- [RyanAI audio intelligence architecture](docs/ryanai-audio-intelligence-architecture.md)

### Workspace and product documentation

- [Studio README and lifecycle](docs/studio/README.md)
- [Studio product blueprint](docs/studio/PRODUCT_BLUEPRINT.md)
- [Studio native core](docs/studio/NATIVE_CORE.md)
- [Studio worker service](docs/studio/WORKER_SERVICE.md)
- [Studio independent worker runtime](docs/studio/INDEPENDENT_WORKER_RUNTIME.md)
- [Studio inference performance evidence](docs/studio/INFERENCE_PERFORMANCE_EVIDENCE.md)
- [PhoneLink documentation](docs/phonelink/README.md)
- [Audiobook render worker](docs/AUDIOBOOK_RENDER_WORKER.md)
- [Quant market data contract](docs/QUANT_MARKET_DATA.md)
- [Quant trading research and FX architecture](docs/architecture/RYANAI_QUANT_TRADING_RESEARCH_AND_FX.md)
- [NVIDIA Aerial AI-RAN integration](docs/aerial-ai-ran.md)
- [South African government procurement agent](docs/ZA_GOVERNMENT_PROCUREMENT_AGENT.md)
- [Research documentation index](docs/research/README.md)
- [LLM foundations learning and evaluation](docs/research/LLM-FOUNDATIONS-LEARNING-AND-EVALUATION.md)

### Hybrid OS, hardware, and recovery

- [Hybrid OS v1 architecture](docs/hybrid-os-v1.md)
- [Ubuntu Core Phase 1 repository audit](docs/architecture/ubuntu-core-phase1-audit.md)
- [Raspberry Pi edge platform](docs/hardware/ryanai-edge.md)
- [Recovery and integrity layer](docs/recovery/ryanai-recovery.md)
- [Hybrid OS implementation validation matrix](docs/implementation/hybrid-os-v1-validation.md)

### Database, hosting, and operations

- [Supabase migration ownership and local setup](supabase/README.md)
- [Database migration ownership and reproducibility](docs/operations/DATABASE_MIGRATION_OWNERSHIP_AND_REPRODUCIBILITY.md)
- [Database migration reconciliation](docs/operations/DATABASE_MIGRATION_RECONCILIATION_2026-11-08.md)
- [Supabase U2EB migration runbook](docs/operations/supabase-u2eb-migration-runbook.md)
- [Supabase PostgreSQL TLS trust](docs/operations/supabase-postgres-tls.md)
- [Production migrations runbook](docs/operations/production-migrations.md)
- [Shared Render/Railway environment variables](docs/operations/SHARED_ENV_VARIABLES_RENDER_RAILWAY.md)
- [Render environment alignment](docs/operations/render-environment-alignment.md)
- [Render and governance reconciliation plan](docs/operations/render-and-governance-reconciliation-plan.md)
- [Render primary / Railway backup deployment plan](docs/operations/render-primary-railway-backup-deployment-plan.md)
- [Main protection and Render recovery](docs/operations/main-protection-and-render-recovery.md)
- [Staging Render runtime verification](docs/ops/render-staging-runtime-verification.md)
- [Database branching and CI](docs/database-branching-cicd.md)
- [Database runbook DB-001](docs/RUNBOOK-DB-001.md)
- [Deployment and quota runbook](docs/DEPLOYMENT_AND_QUOTA_RUNBOOK.md)
- [Governed production release](docs/governed-production-release.md)
- [Startup backups](docs/startup-backups.md)
- [PagerDuty maintenance windows](docs/pagerduty-maintenance-windows.md)

### Engineering evidence, designs, and release history

- [Engineering evidence workbench](docs/engineering-evidence-workbench.md)
- [Engineering intelligence observability baseline](docs/engineering/ENGINEERING_INTELLIGENCE_OBSERVABILITY_BASELINE_2026-11-08.md)
- [OpenTelemetry instrumentation lifecycle audit](docs/engineering/OPENTELEMETRY_INSTRUMENTATION_LIFECYCLE_AUDIT_2026-11-08.md)
- [Copilot review provenance and telemetry contracts](docs/engineering/COPILOT_REVIEW_PROVENANCE_AND_TELEMETRY_CONTRACTS_2026-11-08.md)
- [Engineering design assurance](docs/engineering/EGM_DESIGN_ASSURANCE.md)
- [Worker workforce benchmark v1.5](docs/engineering/WORKER-WORKFORCE-BENCHMARK-V1.5.md)
- [Verified telemetry snapshot integration](docs/engineering/VERIFIED_TELEMETRY_SNAPSHOT_INTEGRATION_2026-11-08.md)
- [Repository inventory snapshot](docs/engineering/repository-inventory-2026-11-05.json)
- [Release readiness — 30 October](docs/RELEASE_READINESS_2026-10-30.md)
- [Release readiness after PR 460](docs/RELEASE_READINESS_POST_460_2026-10-30.md)
- [Deep audit findings and release gates](docs/DEEP_AUDIT_FINDINGS_AND_RELEASE_GATES.md)
- [Beta vision and release gates](docs/BETA_VISION_AND_RELEASE_GATES.md)
- [Darkside completion and operational milestones](docs/DARKSIDE_COMPLETION_AND_OPERATIONAL_MILESTONES.md)
- [Root configuration and deployment audit](docs/ROOT_CONFIG_DEPLOYMENT_AUDIT.md)
- [Issue 435 acceptance evidence](docs/ISSUE_435_ACCEPTANCE_EVIDENCE.md)
- [Issue 435 staging execution runbook](docs/ISSUE_435_STAGING_EXECUTION_RUNBOOK.md)
- [Database schema reconciliation design](docs/designs/DATABASE_SCHEMA_RECONCILIATION_DRAFT.md)
- [Designs index](docs/designs/README.md)
- [CI reliability design draft](docs/designs/ci-reliability/design_draft.md)
- [Community survey design draft](docs/designs/community-survey/design_draft.md)
- [Database schema reconciliation design draft](docs/designs/database-schema-reconciliation/design_draft.md)
- [GitHub governance design draft](docs/designs/github-governance/design_draft.md)
- [Database/CI/security branch-protection verification](docs/verification/2026-11-04-database-ci-security-branch-protection.md)
- [Copilot VS Code session handoff](docs/COPILOT_VSCODE_SESSION_HANDOFF.md)

Workflow definitions and automated checks are maintained in [GitHub Actions workflows](.github/workflows/). Security/quality workflow definitions include CI, CodeQL, dependency review, container security, secret scanning, SBOM, API security, Codacy, benchmark isolation, database migration validation, and separately gated staging/production release workflows. Their presence does not prove a check passed on the current commit; inspect the exact workflow run and job result.

## Repository map

| Path | Responsibility |
| --- | --- |
| src/ | Main application, UI, API routes, agents, services, and integrations |
| src/server/ | API server, route handlers, orchestration, and runtime services |
| src/agent/ | Agent coordination, tasks, and reasoning components |
| src/components/, src/pages/ | React interface and workspaces |
| prisma/ | Application Prisma schema and migrations |
| supabase/ | Local Supabase configuration and Supabase-owned migrations |
| mcp-server/ | MCP service and its independent package |
| workflows-ryanai/ | Workflow service package |
| quant-engine/ | Dependency-free Python research engine |
| android/phonelink/, apps/mobile/ | Mobile and PhoneLink components |
| src-tauri/ | Desktop application/native shell |
| docs/ | Architecture, operations, design, and product documentation |
| .github/workflows/ | CI, security, validation, and controlled deployment workflows |
| Dockerfile*, docker-compose.yml | Container build and local orchestration |
| render.yaml, railway.json | Hosting configuration contracts |

## Contribution workflow

1. Confirm the intended repository, base branch, and exact starting commit.
2. Read AGENTS.md and the relevant module documentation.
3. Create a focused feature or repair branch; do not work directly on main.
4. Reproduce the issue and define acceptance criteria before changing behavior.
5. Add or update regression tests for meaningful behavior.
6. Keep changes scoped. Separate application code, migrations, secrets, infrastructure, and deployment work.
7. Run relevant tests and security checks; preserve exact command output and commit SHA.
8. Open a pull request with scope, evidence, risks, and rollback notes.
9. Require human review and all required checks. Do not enable auto-merge.
10. Merge or deploy only through the separately authorized governance process.

## Security reporting

Do not publish exploitable vulnerabilities, credentials, customer data, or destructive proof-of-concept payloads in public issues. Use GitHub private vulnerability reporting for this repository where available. See [SECURITY.md](SECURITY.md) for the full policy.

## License

See [LICENSE](LICENSE). Check the license terms before redistributing or incorporating this project into another product.

## AI Inspector and specialist workforce

The AI Inspector is a dedicated module agent (`ai-inspector-module-agent`) with repository inspection and PA-ready reporting task types. Its bounded work is read-only: inspect source and CI evidence, produce structured findings, and return the report as durable task output. It cannot approve, merge, deploy, migrate, change secrets, or send external communications.

The specialist worker runtime registers profile-specific handlers for coordination, repository and AI Inspector audits, CI diagnostics, security, infrastructure, data/queue, provider configuration, communications, frontend accessibility, and release readiness. A registered handler is not proof that a worker process is running; live status still requires fresh persisted heartbeats and task execution evidence. See [architecture.md](architecture.md) and [patches.md](patches.md).

CI diagnostics use one shared registration function for `ci-failure`, `test-failure`, and `build-failure` across both supported Studio worker entrypoints. The handler requires persisted task ownership and explicit workflow/log read capabilities; missing GitHub evidence is reported as provider-blocked rather than a fabricated pass.


## Backend specialist handler integrity

The specialist handler module is a typed runtime boundary, not merely a roster. AI Inspector audit output is retained for PA even when the audit exits with its documented high-severity finding code; the report is evidence for triage, not a claim that the inspected system passed. Unexpected execution errors, empty reports, oversized reports, missing Gen-X authorization, or lost task leases fail closed. Repository inventory handlers remain owned by the existing worker bootstrap to prevent duplicate task-handler registration.

## AI Inspector ownership and PA reporting

The AI Inspector is a dedicated module agent (`ai-inspector-module-agent`) with the task types `ai-inspector.audit` and `ai-inspector.report`. Its read-only report combines the repository audit script with bounded cross-module source inspection across agent orchestration, server integrations, provider adapters, data/queue contracts, infrastructure descriptors, CI workflows, and release documentation. Findings include severity, rule identifier, and evidence-file references and are returned to PA as durable AgentRun evidence with a digest. Static findings are indicators for human review, not proof of live service health. The Inspector cannot approve, merge, deploy, migrate, change secrets, or send external communications.

Worker processes now fail readiness when any task type declared for their profile lacks a registered handler. This is separate from live readiness: an active worker still needs a fresh authenticated heartbeat and durable task evidence.

## Worker inventory build boundary

The repository-auditor worker registers its read-only inventory handlers from the typed specialist registry. The server TypeScript build must not import the standalone `.mjs` inventory entrypoint as a source dependency; the typed handler performs bounded inventory collection directly and reports that discovered commands were not executed.


## Authenticated provider health

The plugin integration layer now distinguishes OAuth authorization from live provider health. The owner-scoped `GET /api/plugins/:provider/health` route performs a bounded, read-only authenticated probe for Google Calendar, Gmail, or Microsoft 365 Calendar using the server-side stored credential. Health evidence is persisted in `connectionMetadata.health`; tokens are never returned or logged. `healthy` is required in addition to an active owner connection and registered adapter before execution can become ready. This route does not schedule polling or deploy infrastructure.


## Redis reliability boundary

Redis/Valkey is treated as ephemeral cache/coordination infrastructure, never the authoritative durable record. The API uses a bounded initial connection deadline, explicit command timeout, bounded exponential reconnect delay, limited per-request retries, and readiness checks that require the Redis client to reach the `ready` state. `/health` remains liveness-only; `/readyz` performs a live Redis probe. Redis recovery after startup is reported as unavailable until a real readiness/PING check succeeds.


## Backend module boundaries

The backend now treats `src/server/plugins/` as a modular subsystem with an explicit public API at `src/server/plugins/index.ts`. Server consumers outside that subsystem must import plugin capabilities through the public API rather than reaching into implementation files. The boundary is enforced by `scripts/backend-module-boundaries.mjs` and covered by `scripts/backend-module-boundaries.test.ts`. This preserves the plugin execution, MCP, provider-health and authorization contracts while allowing internal plugin implementation to evolve without route-level coupling.


## Backend security boundary

Authenticated actor identity is now carried as a trusted `actorType` derived from Supabase app metadata (`human`, `agent`, or `service`). Provider health and provider-read Gen-X decisions no longer hard-code every authenticated request as human. Explicit agent/service identities therefore cannot inherit the human owner authorization exception. Existing sessions without an explicit actor type remain human-compatible; no credentials, secrets, migrations, or deployment settings were changed.


## Observability boundary — 2026-11-25

The API creates one privacy-safe OpenTelemetry HTTP boundary span per request through the canonical `src/telemetry/httpBoundary.ts` hooks. The duplicate standalone server telemetry registration has been removed; the existing bounded runtime request metrics remain active. Telemetry records only bounded HTTP method, registered route, status code and duration. Raw URLs/query strings, headers, bodies, authentication data and response content are excluded. The existing single NodeSDK lifecycle and durable queue trace-context propagation remain authoritative; this repair adds no second telemetry stack or exporter.


## Mainline build-contract repair — 2026-11-25

The follow-up CI repair removes a duplicate AI Inspector result property, evaluates provider-read Gen-X policy using the authenticated request actor type (human, agent, or service) for both calendar and Gmail reads, and exposes the canonical MCP registry version consistently in each tool contract. The MCP Dockerfile contract test now parses COPY directives using the intended newline/whitespace matcher. These changes restore compile-time and contract-test consistency; they do not enable provider calls, broaden permissions, or change deployment behavior.

## Observability runtime metrics — 2026-11-25

Admin diagnostics now expose a bounded in-process runtime metric snapshot for HTTP request outcomes and durations. Metrics are outcome-bucketed and duration aggregates are capped; raw URLs, headers, bodies, prompts, authentication data and provider payloads are not stored. This is a diagnostic primitive only and does not add an exporter or paid telemetry backend.\n\n## Runtime metrics cardinality guard — 2026-11-25

The in-process metrics registry caps distinct counter series and duration series independently at 100 each. Existing series continue to update after the cap; new series are dropped rather than allocating more memory. The admin snapshot reports the configured cap and aggregate dropped-series observation count. Metric keys remain truncated to 80 characters and duration observations remain capped at 300,000 ms.\n

### Canonical MCP governance completeness

Every canonical MCP tool must have an explicit entry in `governance/agent-governance-policy.json`. A registry entry is not an execution grant. The six reconciled tools for workspace file reads, sandbox scripts, system diagnostics, container logs, pipeline execution, and process health are explicitly `DENY` for delegated agents until each capability receives a separate least-privilege review and runtime evidence. Pipeline execution remains subject to explicit **Push Deploy**, exact-SHA CI/security, and human release approval.


### Main-branch review protection

The reviewed-main ruleset must require at least **one independent approving review** for every pull request targeting `main`, alongside exact-head CI/security status checks, resolved review threads, stale-review dismissal, and no bypass actors. The Single-owner release gate is an additional exact-head approval check; it is not a substitute for the ruleset's required review count. The workflow in `.github/workflows/enforce-main-protection.yml` only applies the live ruleset after its explicit `workflow_dispatch` confirmation and administrator credential are supplied. Editing that workflow does not change the live ruleset.


## Governed provider deployment

Production deployment is manual and requires the PUSH DEPLOY workflow-dispatch choice, the exact reviewed main commit SHA, and successful exact-SHA CI/security checks. Render (priority 1) and Railway (priority 2) are independent jobs after the shared release gate: a failure at either provider does not prevent the other provider from being attempted. Vercel is priority 3/minimum and always runs independently after the gate alongside Render and Railway. Each provider reports its own deployment and health outcome. A skipped Vercel job is not a pass. No deployment is started by an ordinary push or by CI completion alone.


### Release-gate duplicate-check and Vercel verification safeguards

The Push Deploy exact-SHA gate maps each Actions check run's run ID from its details URL to the workflow ID returned by GitHub's exact-SHA Actions-runs API, then groups by required context, GitHub App, and producer. Separate workflows publishing the same context remain independent; within each producer, only its newest attempt is authoritative. Unmapped Actions runs are kept separate by run ID (fail-closed); external providers are separated by their external ID or details URL. Missing required contexts remain blocked. Vercel health verification targets the newly returned deployment URL (preserving the configured health-path suffix), rather than a potentially stale production domain. These safeguards are source changes only and do not authorize or trigger a deployment.
### Deployment source-file exclusions

The deployment contexts explicitly exclude runtime environment files (`.env`, `.env.*`, and nested variants) from Railway and Vercel uploads while retaining credential-free example templates. This is a deployment-artifact safeguard; it does not remove previously committed environment files from Git history or remediate any already-exposed credentials.



### CI lint and MCP contract repair — 2026-11-25

The backend module-boundary scanner's regex escaping and path normalization were corrected, and the MCP delegation contract test now imports its canonical registry assertion and avoids an unused loop binding. This repairs two lint errors identified by exact-SHA CI; it does not certify the full test suite or authorize deployment.


## 2026-11-25 — exact-SHA CI contract repair

- Reconciled backend module-boundary imports with the plugin public API and preserved a stable MCP unknown-tool error contract.
- Updated Redis readiness tests to assert the reliability options actually used by `connectRedis`; the configured initial readiness deadline is now honored without an artificial 250 ms floor.
- Updated provider/auth test fixtures to include the trusted `human` actor classification introduced by the provider Gen-X network gate, and corrected the environment-contract test to use a supported error assertion pattern.
- These changes target the exact failures observed on main CI. They do not change provider deployment, production database migration, secrets, or production infrastructure.


## PA Agent sourced skills

PA now exposes a governed sourced-skill registry with provenance and bounded execution modes. Active capabilities include research/source verification, observability and synthetic verification, correction-to-guardrail proposals, Supabase database governance, edge security watch, and incident evidence/recovery. The OpenRouter implementation is being resumed in reviewable increments. The first security increment preserves verified actor identity through delegated MCP tokens; the Logic model override now uses the shared API-owned provider adapter and canonical registry after approved-AgentRun and live-lease checks. OpenRouter runtime activation remains disabled until catalogue, usage/cost, reliability, privacy, regional-data and staging gates pass. See [RyanAI agent skills](RyanAI.agent.skills.md) and [patches.md](patches.md).


## Owner access and dashboard workspace preferences

The Supabase-verified account `rmnganyane@gmail.com` is the canonical RyanAI owner. The API resolves that verified email to both `isOwner: true` and `role: admin`; the optional `RYANAI_OWNER_EMAIL` may designate an additional owner but cannot displace the canonical owner. Browser-editable user metadata is never an authorization source.

The fourteen Dashboard UI options control navigation and dashboard-shortcut visibility only. Settings remains available. Hiding a workspace does not revoke its server-side permission, and enabling a preference does not grant access. Admin Console and RyanAI Communications retain their separate verified administrator/owner authorization checks. Desktop and mobile navigation use the same visibility rules.

This change is delivered through a reviewable pull request. It does not authorize production deployment, database migrations, credential changes, or a bypass of required CI/security checks.


## Frontend workspace visibility contract

Account-level Dashboard UI preferences control whether registered workspaces appear in desktop navigation, mobile navigation, and Dashboard shortcuts. The Dashboard preference controls its navigation entry; **Settings remains available** as the recovery path. Hiding a workspace changes presentation only: it does not revoke route/API authorization, and enabling a workspace does not grant permissions. Admin Console and RyanAI Comms remain subject to server-verified role/owner checks. The frontend regression suite covers default visibility, hidden workspace behavior, direct-route authorization, and Settings availability.


## 26 November 2026 — provider readiness gate correction

- The Render U2EB API Blueprint now uses `/readyz` rather than `/health` as its deploy health-check path. `/health` and `/livez` establish process liveness only; `/readyz` is the application-readiness contract and includes required database, Redis, checkpointer, and queue-listener dependencies.
- This repository change does not update an existing Render workspace or service by itself. Verify the exact Render workspace, service IDs, linked repository, branch, root, Dockerfile, plan, region, and latest deployment before claiming the live service is aligned.
- Railway service source/build settings are provider-side configuration. The current live Railway service must be verified against this repository before it can be considered aligned. Never accept staged changes or deploy before exact-SHA CI/CD and security gates pass.
- Render, Railway, and Vercel remain independent provider jobs after the explicit Push Deploy gate. Provider failure is recorded separately and does not block attempts to the other providers.

- Fixed the browser TauriBridge health fallback import and added regression coverage.
- The disposable PostgreSQL agent queue/notification integration now explicitly runs in test mode; this avoids applying hosted-production Supabase project requirements to the loopback CI database.
- The memory uniqueness migration's duplicate-pair failure is an intentional negative fixture, not a production-data issue.
## Frontend environment and operational truth boundary

The Vite browser build validates all exposed `VITE_*` variable names before bundling. Provider credentials, database/Redis URLs, private keys, passwords, and server auth tokens must remain server-only; only the explicitly browser-safe Supabase anon/publishable key names are allowed. Hosted staging/production builds require an absolute HTTPS API URL and reject loopback endpoints. Set `VITE_APP_ENV=staging` or `VITE_APP_ENV=production` for non-Vercel hosted builds; Vercel production is detected automatically. The legacy `VITE_API_URL` alias remains accepted during migration. Local development may continue to use a loopback API URL.

The authenticated operational hooks in `src/hooks/useRyanOperations.ts` consume the existing `/api/agent/ops/tasks`, `/api/agent/ops/awareness`, `/api/agent/ops/pa/status`, task approval, and PA delegation routes. They display only backend-confirmed responses, preserve independently available telemetry when one observer is unavailable, and poll only while a task remains active. They do not infer an agent/worker inventory, MCP availability, or Comms delivery status from frontend constants.

Run the focused frontend checks with:

```bash
npm run lint
npm run typecheck
npx vitest run src/config/frontendEnv.test.ts src/lib/platformHealth.test.ts
npm run build:web
```

The existing CI workflow now runs the focused frontend contract tests, an explicit production web build, and a compiled-bundle audit on this pull request's exact head SHA. The standalone `RyanAI Frontend Verification Gate` is also added for subsequent pull requests after its workflow definition reaches the base branch. Neither workflow changes branch protection, authorizes merging, or triggers deployment. The existing explicit **PUSH DEPLOY** release gate remains authoritative.


### PA delegation dispatch integration

The shared PA/Darkside Copilot delegation panel now submits creation through `useRyanOperations().createPADelegation()`. The panel preserves its request fingerprint and caller-generated delegation UUID across failed attempts, passing that stable ID to the authenticated backend endpoint for duplicate-safe retries. A delegation is shown as accepted only when the API returns the persisted delegation ID, AgentRun task ID, and an approved or pending-approval state. Existing server-side Gen-X policy, approval, and deployment gates remain authoritative.


## Admin Console plugin capability catalogue

The Admin Console reads the server-owned plugin metadata from authenticated `GET /api/plugins/registry`. It displays declared capability IDs, risk labels, human-approval flags, data classifications, manifest version and adapter registration status. The endpoint is metadata-only: it does not expose credentials, connection state or adapter execution methods. The UI does not interpret a declaration or registered adapter as a user permission, connected provider, healthy provider or authorization to execute. Gen-X and the server-side execution boundary remain authoritative.
### Command Cockpit AgentRun telemetry

The Command Cockpit includes an AgentRun queue panel backed by `useRyanOperations`. It displays only API-confirmed queue counts and persisted task records, exposes manual refresh, and shows missing/unavailable telemetry as unreported rather than healthy. Active-run polling stops when all observed runs are terminal. This is read-only UI telemetry; approval, dispatch, worker leases, and execution remain server-authorized.

## Optional OpenRouter model overrides

OpenRouter is an optional server-side provider for the explicitly catalogued Logic synthesis aliases. Configure these values only in the API runtime; never expose provider credentials through browser `VITE_*` variables:

```dotenv
OPENROUTER_API_KEY=
OPENROUTER_API_ENDPOINT=https://openrouter.ai/api/v1
OPENROUTER_MODEL_ALLOWLIST=~openai/gpt-latest,~anthropic/claude-sonnet-latest
```

Leave the key empty to keep OpenRouter unavailable. The Logic worker uses the shared API-owned provider invocation adapter after approved-AgentRun and live-lease checks. Runtime activation remains disabled pending catalogue review, versioned pricing and ZAR attribution, streaming/tool capability policy, reliability/failover, privacy/data-region review, and staging evidence. Model announcements are discovery input only and do not automatically activate models.

### Admin Console AI Inspector evidence

The Admin Console includes a read-only AI Inspector report view sourced from the authenticated AgentRun list and its persisted evidence events. It displays the recorded report, source, evidence event, digest, and structured findings when the backend returns a valid `pa.capability.executed` receipt for `ai-inspector.inspect`. A completed report with exit code 1 is shown as completed with findings; exit code 0 is not presented as a clean-audit certification. Missing, malformed, and unavailable evidence remain distinct. The panel does not start audits, verify the hash chain, or authorize remediation.


## Application layer architecture

RyanAI's eight-layer application contract, dependency/authority rules, request lifecycle, and static audit tooling are documented in [docs/architecture/RYANAI_APPLICATION_LAYER_INTEGRITY.md](docs/architecture/RYANAI_APPLICATION_LAYER_INTEGRITY.md). Run `npm run audit:application-layers` for a read-only dependency-topology report and `npm run test:application-layers` for its focused tests. The report is static evidence, not runtime or production-readiness certification.


## Windows CMD recovery: repository root, local secrets, and API Docker build

Use the nested Git checkout as the working directory. In the reported Windows layout, the outer download folder is **not** the npm project root:

```cmd
cd /d "C:\Users\General\Downloads\RYANAI-Automous-Reasioning-Plat-main-main\RYANAI-Automous-Reasioning-Plat-main"
cd
dir package.json
git rev-parse --show-toplevel
```

The `dir package.json` command must show the root manifest before running npm commands. Do not run `npm run dev`, edit `.env`, or run the root install from the outer `...-main-main` directory. If npm reports it is trying to open `C:\Users\General\package.json`, first confirm the current directory and the npm prefix:

```cmd
cd
npm prefix
where npm
```

Set the project-root variable only after changing into the checkout:

```cmd
set "RYANAI_PROJECT_ROOT=%CD%"
```

Create a local environment file only if one does not already exist. Keep it out of Git and never print its contents:

```cmd
if not exist .env copy .env.example .env
git check-ignore .env
```

If `git check-ignore .env` does not confirm that the file is ignored, stop and correct the local ignore configuration before adding credentials. Generate or edit local secrets using the documented Node.js CMD commands from this repository root. Do not paste PowerShell functions, hashtables, `Set-Content`, or `Select-String` directly into CMD; open PowerShell first if using PowerShell syntax. Verify only variable names, never values.

### Root npm install and Windows EPERM

If `npm ci` fails with `EPERM: operation not permitted, unlink ... .node`, a native module is likely held open by a Node process, editor, antivirus scanner, or another process. Close RyanAI dev servers and tools that may have loaded the module, then inspect Node processes:

```cmd
tasklist /FI "IMAGENAME eq node.exe"
```

Identify the process before stopping it; do not terminate every Node process indiscriminately. Retry the root install from the repository root:

```cmd
npm ci --include=dev --legacy-peer-deps
npm --prefix mcp-server ci --include=dev
npm --prefix workflows-ryanai ci --include=dev
```

The transcript's MCP and workflows installs completed successfully (95 and 21 packages respectively, with zero reported vulnerabilities); the root install did not complete because Windows denied unlinking the Lightning CSS native module.

### API Docker build: verify the exact CA script in the build context

The reported Docker build reached the final API image verification and failed at:

```text
scripts/verify-node-ca.sh: line 19: syntax error: unexpected end of file (expecting "then")
```

The canonical `main` version inspected for this documentation contains a balanced POSIX-shell conditional and is 16 lines long. The Docker error therefore indicates that the file actually supplied in the local Docker build context differs from that inspected canonical version, or that the local file was modified/truncated. Do not infer that the current repository version has the same syntax error.

From the repository root, inspect local changes and the exact committed file before replacing anything:

```cmd
git status --short
git rev-parse HEAD
git diff -- scripts/verify-node-ca.sh Dockerfile
git show HEAD:scripts/verify-node-ca.sh
type scripts\verify-node-ca.sh
```

Compare the local file with the committed version. Preserve any intentional local edits; do not overwrite the file until the difference is understood. The expected script has this structure:

```sh
if [ -n "${NODE_EXTRA_CA_CERTS:-}" ]; then
  if [ ! -r "$NODE_EXTRA_CA_CERTS" ]; then
    echo "NODE_EXTRA_CA_CERTS is set, but its CA bundle is missing or unreadable; refusing to start." >&2
    exit 1
  fi

  if ! grep -q -- '-----BEGIN CERTIFICATE-----' "$NODE_EXTRA_CA_CERTS"; then
    echo "NODE_EXTRA_CA_CERTS must reference a PEM-encoded certificate bundle; refusing to start." >&2
    exit 1
  fi
fi

exec "$@"
```

The Dockerfile already runs `sh -n scripts/verify-node-ca.sh` as an API image build gate. Once the local source discrepancy is resolved, rebuild the API image and then rerun Compose:

```cmd
docker compose build --no-cache api
docker compose config --quiet
docker compose up -d --wait
docker compose ps -a
```

A successful `docker compose config --quiet` validates Compose configuration only; it does not prove that images build or containers become healthy. Do not report the stack as ready until the build, startup, and health checks all succeed.

### Current evidence from the supplied terminal transcript

- Root npm install: **blocked** by Windows `EPERM` while unlinking the Lightning CSS native module.
- MCP package install: **completed**, 95 packages; zero vulnerabilities reported.
- Workflows package install: **completed**, 21 packages; zero vulnerabilities reported.
- Local MCP delegation/service secret generation attempts: **failed** because `.env` was absent in the outer download directory.
- `MCPJUNGLE_DB_PASSWORD`: Node command reported updating the key in the nested repository's `.env`; its value was not printed.
- Docker API image: **failed** at `sh -n scripts/verify-node-ca.sh`; no successful Compose startup or health verification is shown.
- No production deployment, database migration, or hosted secret-store change is implied by these local commands.

### Exact-SHA CI evidence

RyanAI maintains separate evidence catalogues for PR staging and main/release gates. Isolated Render/Railway staging validates scripts/ci/required-staging-checks.json, while the main/release gate uses scripts/ci/required-release-checks.json. The staging catalogue intentionally excludes main-only checks such as Audit Render API configuration (read-only). The exact-SHA validator accepts an explicit catalogue and rejects missing, pending, failed, or differently-SHA latest attempts.

Docker PR image builds and API/web scans run for every pull request, including
documentation-only and workflow-only changes. This keeps the required image-scan
contexts available to the exact-SHA staging catalogue; PR validation never
publishes images.


## 2026-11-28 CI evidence correction

The CI execution-completeness workflow must compare required check runs with the exact pull-request head SHA (`github.event.pull_request.head.sha`), not the synthetic merge SHA exposed as `github.sha` for a `pull_request` event. Manual workflow dispatch continues to use its selected workflow SHA. A queued, missing, failed, cancelled, or skipped required context is not a pass. The correction is tracked in the focused CI repair branch; it is not evidence that CI is green and does not authorize deployment.


## 2026-11-28 — MCPJungle CI auth smoke correction

The isolated MCPJungle test must source its generated CI-only `.env` file before passing `MCP_AUTH_TOKEN` to the CLI. Compose loads `.env` automatically, but shell variable expansion does not. The workflow now exports the fixture values and asserts that the upstream bearer token is non-empty before server registration. This fixes the identified CI wiring defect; runtime authentication and ACL results remain pending.


### MCPJungle gateway authentication in CI

The disposable MCPJungle registry connects to RyanAI through the private Caddy proxy. Registration must use the short-lived `MCP_PROXY_DELEGATION_TOKEN` minted for the `platform_health` scope; `MCP_AUTH_TOKEN` belongs to the MCP server's own authentication boundary and is not the proxy credential. The proxy replaces the inbound Authorization header with the delegated JWT, which the MCP server validates for signature, issuer, audience, expiry, subject, role, actor type, and scope. The CI fixture must include the required `actorType` claim (`human`, `agent`, or `service`) as well as the existing short lifetime and read-only scope. The CI test keeps the two credentials separate and verifies the restricted/allowlisted MCPJungle client behavior.


## MCPJungle gateway verification

The optional Compose gateway defaults to MCPJungle 0.4.7. Its CI test verifies the delegated-auth proxy path independently before registration, then still requires Enterprise registration and allowlist/ACL smoke tests to pass. A successful proxy preflight alone is not considered a successful gateway integration.


## Database runtime update — 29 November 2026

- The approved Neon audiobook migration `20261105093000_initial_audiobook_store` has been applied to project `ancient-frost-85604914`, production `main`, after validation on a temporary branch. The four expected tables and the matching Prisma migration ledger entry/checksum were verified. No existing audiobook rows were modified.
- MongoDB Atlas production and staging clusters were inventoried through the administrative connector. PR #1152 was merged to `main` as `cd4701904b7bf1f0e26faa6b6f22ace0a4efa2c5`; it adds the optional Node driver lifecycle, bounded ping-only health/readiness, and graceful shutdown. TruffleHog passed on the merged SHA. At the audit checkpoint, 7 Actions check-runs had passed, 3 were skipped, and 20 remained queued/in progress; four Vercel commit statuses were failed due to deployment rate limiting. The updated API has not been deployed or runtime-verified. No collection/document writes, migrations, or dual writes are implemented.

### Agent security control plane

The agent worker validates each persisted objective against its approval-time SHA-256 plan hash before execution. Objective drift or a missing/malformed approval hash fails closed. Agent Memory Vault writes also pass through Gen-X and require a separately confirmed owner approval plus a live, owner-scoped AgentRun with an active lease. Agent-initiated deletion remains blocked. See `src/agent/securityControlPlane.ts`, `src/agent/operations.ts`, `src/agent/tools/memoryTools.ts`, and `src/server/memory/memoryService.ts`. No schema migration is introduced by these guards.

### PA Agent UI request lifecycle

The shared PA Agent and Darkside Copilot delegation panel cancels in-flight history reads on unmount and ignores stale responses from superseded refreshes. This is a frontend lifecycle safeguard; backend authorization and approval remain authoritative.


### httpSMS gateway health

RyanAI's optional httpSMS SMS provider now consumes authenticated Android gateway heartbeat events. The Comms health endpoint distinguishes `online`, `offline`, `stale`, and `unknown` gateway state, while SMS delivery remains governed by the existing dispatch/receipt path. This is provider-health evidence only; it does not claim SMS delivery and does not authorize deployment or external communication by itself.


### Provider-neutral SMS contract

The optional httpSMS adapter implements the shared SMS provider contract for outbound sends, authenticated webhook parsing, normalized delivery states, and provider/gateway health evidence. API reachability and Android gateway heartbeat state remain separate signals.


The SMS channel now selects a provider-neutral adapter: Twilio remains the default, while `RYANAI_SMS_PROVIDER=httpsms` selects httpSMS. Both adapters expose the same send, webhook, delivery-state, and health contract; provider-specific authentication remains inside each adapter.


Twilio inbound SMS parsing and Twilio SMS delivery-status normalization now pass through the shared `SmsProvider` boundary. The existing governed dispatch/receipt pipeline remains responsible for durable correlation, idempotency, and state advancement.


SMS webhook authentication is centralized through the selected `SmsProvider` adapter. Twilio validates its signature against the exact configured public callback URL and enforces the configured Account SID; httpSMS validates its signed, time-bounded Bearer JWT. The provider-specific route paths remain separate for provider compatibility, but share the same verification/parsing orchestration.


The shared SMS webhook boundary is implemented in `src/server/comms/smsWebhookBoundary.ts`; it dispatches verification and parsing to the selected provider adapter while preserving Twilio form payloads and httpSMS CloudEvents. Contract tests cover valid provider-native signatures and cross-provider credential rejection.


Inbound SMS reply finalization uses a conditional `processing` → `replying` claim so concurrent provider webhook deliveries have a single reply winner. Once a reply is persisted as `replied`, later Twilio webhook retries return an empty TwiML response instead of emitting another `<Message>`. An interrupted `replying` state is deliberately fenced for reconciliation; it is not automatically resent because the original provider outcome may be ambiguous.


Inbound Twilio SMS replies now reserve an outbound communication and `OutboundCommsDispatch` before provider submission. The provider acceptance ID is persisted against that dispatch and communication record, allowing the existing signed Twilio status callback to append delivery receipts. Ambiguous send outcomes are fenced as `uncertain` and are not automatically resent. Outbound Twilio SMS uses the dedicated `TWILIO_STATUS_WEBHOOK_URL`; the inbound webhook URL is never reused as a delivery callback.


Twilio inbound SMS recovery now inspects the existing `OutboundCommsDispatch` on webhook replay. Confirmed accepted/delivered/reconciled provider evidence repairs an interrupted inbound `replying` record without sending again. Uncertain or failed dispatches are marked for reconciliation; reserved, in-flight, or missing dispatches are acknowledged as unresolved and never trigger a second provider request. A signed `/api/webhooks/twilio/status` callback validates against `TWILIO_STATUS_WEBHOOK_URL`, appends idempotent delivery receipts, and advances dispatch state. If a callback arrives before provider SID persistence, the endpoint returns a retryable response.
### Memory Vault provenance receipts
Agent-originated Memory Vault upserts now run in one database transaction with their `memory.write` hash-chain receipt in `AgentRunEvidence`. The transaction locks and revalidates the owner-bound, approved AgentRun and its live lease before writing. The receipt records the source run, worker identity, memory key/category, authorization classification, and SHA-256 of the value; it deliberately excludes the plaintext value. If the evidence append fails, the memory upsert rolls back. This is an atomic provenance receipt for agent upserts, not a complete provenance ledger for every human/API memory mutation.


## OrcaCyber Zero 1.5 — defensive security evaluation candidate

The RIIP registry includes `specialist.orcacyber_zero_1_5` as an **evaluation-only** candidate for defensive code review, vulnerability triage, and secure-design review. Evaluation is restricted to offline, sanitized public or synthetic fixtures. The candidate has no authority, network access, or tool execution. Its vendor capability claims are unverified until independently measured.

This is governance metadata only: there is no OrcaRouter adapter, endpoint, API key, environment variable, runtime routing, or live provider call. Do not submit secrets, credentials, private customer data, or production source without separate approval. Promotion requires exact model revision, provider identity/licence/privacy review, held-out security results, false-positive and missed-finding analysis, latency/failure reporting, ZAR cost attribution, rollback evidence, and human approval. See [RIIP model registry](docs/architecture/RIIP-MODEL-REGISTRY.md) and [architecture addendum](architecture.md).
