# RyanAI — Autonomous Reasoning Platform

RyanAI is a modular, human-governed AI platform for agent orchestration, specialist model routing, private knowledge and memory, communications, software workspaces, media workflows, and operational controls.

> **Authority model:** Humans retain approval authority. Gen-X enforces policy. Jarvis coordinates approved work. Agents and tools execute only scoped capabilities. Systems of record retain durable state. Evidence—not configuration or intention—proves outcomes.

This repository is the canonical source for RyanAI application code, architecture, tests, migrations, and deployment contracts. Documentation describes intended and implemented behavior separately; it does not certify that every provider, integration, worker, or release is live.

## Start here

- **New installation:** [Installation and operations guide](docs/INSTALLATION.md)
- **Architecture:** [Architecture overview](docs/ARCHITECTURE.md) and [canonical topology](docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md)
- **Netlify hosting:** [Netlify deployment runbook](docs/netlify-deployment.md) and [hosting boundary](docs/architecture/netlify-hosting-boundary.md)
- **Engineering rules:** [AGENTS.md](AGENTS.md)
- **Verification:** [test.md](test.md)
- **Security:** [SECURITY.md](SECURITY.md)
- **Document catalogue:** [RyanAI Documents.md](RyanAI%20Documents.md)

## Repository identity

Use only the canonical repository:

`ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`

```text
https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main
```

Do not use archived, suspended, or historical repository names as a clone, deployment, or CI source.

## Platform at a glance

| Area | Responsibility | Important boundary |
|---|---|---|
| Web and mobile | User experience and authenticated task submission | Clients do not hold privileged database or provider credentials |
| Fastify API | Authenticated ingress, application services, Comms routes, orchestration entry points | Server validates identity, ownership, authorization, and input |
| Gen-X | Policy and authorization boundary | Model output never grants permission |
| Jarvis | Coordination of approved work | No self-approval, self-granted access, or independent release authority |
| Agents and workers | Scoped execution of durable tasks | Claims, leases, idempotency, bounded retries, and recovery are required |
| Specialist models | Replaceable reasoning and task adapters | Models are untrusted dependencies, not principals |
| PostgreSQL / pgvector | Authoritative application records, approvals, task state, evidence, and memory | Migrations have explicit ownership and approval |
| Redis | Local/persistent-runtime cache and coordination where configured | Not the authoritative memory or durable task record |
| MCP | Governed tool access through a delegated boundary | Allowlisted tools, scoped credentials, validated arguments, audit; a refresh-capable delegated-token broker is required before persistent MCPJungle runtime |
| Netlify | Approved application hosting: static Vite web plus canonical Fastify API | Netlify runtime conversion is staged; not every resident workload is ported |

## Quick start

Use Node.js 24.x and npm 10 or newer (the repository package manager is pinned to npm 10.9.2). Install Git. For the complete local container stack, install Docker Desktop with Docker Compose v2.

```powershell
git clone https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main.git
Set-Location RYANAI-Automous-Reasioning-Plat-main
Copy-Item .env.example .env
npm ci --include=dev --legacy-peer-deps
npm run typecheck
npm run test:netlify-server
npm run build:web
npm run build:server
```

The environment template contains names and comments, not working credentials. Configure only the integrations you intend to run. Never commit `.env`, real credentials, database URLs, or server-only keys. The full setup—including Docker Compose, optional local stores, mobile, verification, and shutdown—is in [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Common development commands

| Command | Purpose |
|---|---|
| `npm run dev` | Starts API, Vite web client, and MCP HTTP service concurrently |
| `npm run dev:api` | Starts the API in development mode |
| `npm run dev:web` | Starts the Vite web client |
| `npm run dev:mcp` | Starts the MCP HTTP service |
| `npm run typecheck` | Type-checks the web/application TypeScript project |
| `npm run lint` | Runs ESLint |
| `npm test` | Runs the repository test command |
| `npm run test:netlify-server` | Runs Netlify Server and function runtime contract tests |
| `npm run build:web` | Builds the Vite web output |
| `npm run build:server` | Compiles the Fastify server and copies runtime assets |
| `npm run validate` | Runs the broad repository validation pipeline; may require additional local services/toolchains |

Run commands from the repository root unless a guide explicitly says otherwise.

## Hosting and release policy

**Netlify is the sole approved application deployment target.** The Netlify build publishes the Vite frontend and the canonical Fastify API through Netlify Server. Same-origin browser API paths are `/api` and `/api/comms`.

Docker validation is a separate engineering gate. `Dockerfile.web` and `Dockerfile.api` are built and validated for local/CI container compatibility; Docker image success is not a Netlify deployment and does not prove runtime health.

Production deployment is manual and exact-SHA gated through **Push Deploy - Netlify**. It requires the exact current `main` SHA and the explicit `PUSH DEPLOY` input, then reruns required CI/security validation before deployment. Ordinary pushes, PR merges, and green builds do not deploy production.

Render, Railway, and Vercel configuration and historical results are retained for traceability only. Do not trigger, repair, configure, or use those providers as deployment targets or fallbacks. No paid upgrade, gate bypass, startup migration, or production database mutation is authorized by this documentation.

## Data and migration safety

- `database.yml` documents runtime store requirements; `prisma/schema.prisma`, `prisma/audiobook/schema.prisma`, and `supabase/migrations/` / `prisma/migrations/` own their respective schema contracts.
- Supabase-managed objects and RyanAI Prisma-owned objects have separate migration ownership. See [supabase/README.md](supabase/README.md).
- Application startup must not execute schema migrations.
- Local Compose migration commands target the isolated local Compose databases only.
- Production migrations require their own explicit approval and protected workflow; a build, readiness probe, or successful CI migration test is not approval.
- Never use production credentials in local development or tests. Prefer synthetic fixtures and disposable databases.

## Runtime truth and release vocabulary

A configured integration is not necessarily authenticated. A queued or skipped job is not a pass. A successful build is not a deployment. A deployment is not runtime verification. A health endpoint is not complete product acceptance.

Report these states separately: **implemented**, **tested locally**, **CI-passed on exact SHA**, **reviewed**, **merged**, **deployed**, and **runtime-verified**. See [test.md](test.md) for the evidence definitions.

## Project structure

```text
apps/mobile/                 Expo / React Native client
docs/                        Architecture, installation, operations and product runbooks
netlify/                     Netlify Server and Function adapters
src/                         Web, API, agents, orchestration and shared application code
prisma/                      Primary and audiobook Prisma schemas/migrations
supabase/                    Supabase-owned migrations and local setup
mcp-server/                  Delegated MCP server
Dockerfile.api               API container build contract
Dockerfile.web               Web container build contract
docker-compose.yml           Local integration topology
netlify.toml                 Netlify build/runtime contract
database.yml                 Runtime database contract
```

## Contributing

1. Read [AGENTS.md](AGENTS.md) and the relevant architecture/runbook before editing.
2. Work on a focused branch and record the exact base SHA.
3. Reproduce defects and add regression coverage.
4. Run the narrowest relevant checks, then required CI/security checks on the exact PR head.
5. Request independent human review. Do not self-merge or bypass required gates.
6. Keep deployment and production migration as separate, explicitly authorized actions.
7. Report exact files, commit, tests, outcomes, risks, and remaining blockers.

RyanAI is not production-ready merely because this README, a build, or an artifact says so. Release readiness is determined by exact-candidate evidence and the approved operational gates.

A refresh-capable delegated-token broker is required before any persistent MCPJungle gateway is supported; the current static-token bridge is limited to disposable CI smoke tests.
