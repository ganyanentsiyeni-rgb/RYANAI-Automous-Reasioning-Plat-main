# Netlify full-stack application deployment

Netlify is the sole application hosting target for RyanAI. The deployment includes the static Vite frontend and the canonical Fastify API through Netlify Server. Comms routes share the API runtime and use same-origin paths. Background workers, MCP workloads, and Redis-dependent operations are being migrated in staged changes; this document does not claim those conversions are complete.

Production deployment is manual and exact-SHA gated. A successful CI run does not deploy anything. The operator must dispatch **Push Deploy** from main, provide the exact current 40-character main SHA, and select the exact confirmation phrase **PUSH DEPLOY**. The workflow re-runs reusable exact-SHA CI/CD validation, checks required CI/security producers, creates the immutable release manifest, then deploys only the Netlify application.
The production deployment is manual and exact-SHA gated. A successful CI run does not deploy anything. The operator must dispatch **Push Deploy** from main, provide the exact current 40-character main SHA, and select the exact confirmation phrase **PUSH DEPLOY**. The workflow re-runs reusable exact-SHA CI/CD validation, checks required CI/security producers, creates the immutable release manifest, then deploys the Netlify application.

## Netlify configuration

Set these GitHub Actions values in the repository's production environment:

- NETLIFY_SITE_ID: existing Netlify site ID.
- NETLIFY_HEALTH_URL: canonical HTTPS liveness endpoint on the Netlify site.
- NETLIFY_READINESS_URL: canonical HTTPS `/readyz` endpoint on the Netlify site.
- NETLIFY_CLI_VERSION: pinned Netlify CLI version 27.17.0 or later.
- VITE_SUPABASE_URL: public Supabase project URL.
- VITE_SUPABASE_PUBLISHABLE_KEY: public browser publishable key.

Set `NETLIFY_AUTH_TOKEN` and `NETLIFY_WORKER_TOKEN` as GitHub Actions production-environment secrets. Never place them in repository variables, source files, or the browser build.

The API and Comms browser endpoints are same-origin: /api and /api/comms. The deployment workflow sets these paths explicitly; the frontend defaults to them for hosted builds and rejects cross-origin hosted API endpoints.

## Required runtime database configuration

Configure these values in the Netlify production environment with the **Functions scope** (the scope used by Netlify Server and background/scheduled Functions); do not put credentials in GitHub variables, source files, or build-time browser variables:

- `DATABASE_URL` — primary Supabase PostgreSQL connection string (secret).
- `SUPABASE_URL` — the matching Supabase project URL.
- `SUPABASE_SESSION_POOLER_HOST` — exact Session Pooler hostname from that project's Connect panel.
- `AUDIOBOOK_DATABASE_URL` — separate pooled Neon PostgreSQL connection string (secret).
- `MONGODB_URI` — MongoDB Atlas connection string (secret).

`AUDIOBOOK_DATABASE_URL_UNPOOLED` is reserved for separately approved audiobook migration tooling; it is not used for normal runtime reads. The release workflow sets `RYANAI_REQUIRE_THREE_DATABASES=true` in Netlify Functions scope. Consequently, `/readyz` must report the primary Supabase, audiobook Neon, and MongoDB connections as configured and healthy before the deployment can be marked healthy. No schema migration or database write is performed by this readiness probe. Netlify does not require `REDIS_URL` for this runtime because queue coordination and rate-limit state use the PostgreSQL-backed runtime store.

## AgentRun execution limits

The durable AgentRun queue is stored in the primary Supabase PostgreSQL `public.agent_runs` table. Neon audiobook PostgreSQL and MongoDB are separate application stores; they are not duplicate AgentRun queues. Queue claiming uses PostgreSQL row locking and worker leases.

Netlify's background function is invoked on demand, and its scheduled recovery function runs once per minute. Netlify background functions have a maximum execution duration of 15 minutes; scheduled functions have a 30-second limit. These are bounded serverless invocations, **not a permanently resident 24/7 worker**. If a run exceeds the background execution ceiling, the invocation may be terminated; after its lease expires, recovery can retry it. A workload that repeatedly exceeds the execution ceiling can consume its retry budget and become failed. Long-running work therefore needs resumable checkpoints or a separately operated always-on worker before it can be described as guaranteed 24/7 execution.

The worker now persists a versioned, digest-bound checkpoint after the reasoning phase completes. A recovered attempt may reuse that result only when the complete AgentRun evidence hash chain is valid and the checkpoint still matches the exact AgentRun ID and owner, approved status, objective, approved plan/base-commit/proposed-diff bindings, PA execution scope, and the complete reasoning-context snapshot (memory, knowledge, capability context, and planned prompt). The worker rechecks lease ownership immediately before publishing or reusing the checkpoint, so a late provider response from a stale worker cannot create a reusable checkpoint. The checkpoint is stored as an `execution.checkpoint` event in the existing primary PostgreSQL AgentRun evidence chain; this change adds no schema migration and performs no writes outside normal AgentRun execution.

This is a **partial resumability improvement**, not a complete durable workflow engine. Work interrupted before the reasoning checkpoint is written must repeat earlier phases. Capability handling, memory/planning preparation, verification, and final persistence are not independently checkpointed; any capability with external side effects must retain its own idempotency and approval protections. For PA `deployment.execute`, the worker now records a durable `pa.capability.started` intent before dispatch and a `pa.capability.executed` receipt after GitHub accepts it. Recovery verifies the complete AgentRun evidence chain and reuses a complete receipt rather than dispatching again. A started intent without a completion receipt is treated as ambiguous and blocks automatic replay pending owner reconciliation. This is deliberately fail-closed: a crash between recording intent and dispatch can require manual reconciliation, but cannot silently cause a duplicate dispatch. A run that repeatedly exceeds the Netlify execution ceiling can still exhaust its retry budget. Do not describe this as guaranteed 24/7 execution until all required phases and side effects have safe, tested resume semantics.

Do not solve this by extending leases alone: lease heartbeats preserve ownership while a process is alive, but they cannot extend Netlify's platform execution ceiling.

The workflow checks out the exact SHA from the immutable release manifest, installs dependencies and the pinned Netlify CLI, then runs the Netlify build-and-deploy command. Netlify executes the committed build command, builds the Vite frontend first, compiles the Fastify API second, bundles the Netlify Server entrypoint, and deploys the static assets and server together. It then verifies the configured HTTPS health endpoint and appends Netlify release evidence.

## Runtime and data safety

- Netlify Server uses Node.js 24 and the platform-assigned PORT.
- The current server is capped at one instance until worker ownership is moved to durable Netlify-triggered workloads.
- Netlify Server can scale to zero when idle; it is not treated as an always-on polling daemon. Scheduler and alert polling remain disabled in this runtime until Scheduled Function adapters and durable idempotency/lease checks exist.
- Redis is not provided as a Netlify container. Redis-backed tickets, rate limiting, and coordination must be migrated to supported Netlify primitives or a reviewed PostgreSQL-backed contract before the full application is ready.
- Existing Supabase, audiobook PostgreSQL, and MongoDB data remain under their current ownership. No hosted migration, schema write, secret change, DNS change, or production traffic cutover is included.
- Deploy Preview and runtime readiness validation must pass before enabling API traffic.

## Safety and billing

- No deployment is triggered by pull requests or ordinary pushes from this document change.
- No token, site ID, domain, or public environment value is invented or committed.
- Netlify's Free plan remains the intended no-subscription target; no paid upgrade or auto-recharge is authorized.
