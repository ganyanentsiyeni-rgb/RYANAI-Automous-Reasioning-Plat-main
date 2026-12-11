# RyanAI runtime-role and capability matrix

## Purpose

This document records the current runtime boundaries found in the repository and defines a safe hosting direction. It is an architecture assessment, not an authorization to deploy, change routing, alter worker ownership, or move production traffic.

## Current role model

The launcher resolves `RYANAI_SERVICE_ROLE` to exactly two values:

- `api` is the default role and owns the main Fastify API plus API-side background services.
- `comms` registers the dedicated Comms route set and does not start API-owned background services.
- Any other role value fails closed. There is no generic `worker` role in the launcher today.

The standalone Studio worker is a separate executable and Docker image, not a third `RYANAI_SERVICE_ROLE`.

| Runtime/process | Current responsibility | Important boundary |
|---|---|---|
| Netlify static web | Vite build published from `dist`; CDN serves static assets | No server-side secrets or database access in browser code |
| Netlify Server | Canonical Fastify API, Comms routes, HTTP/WebSocket ingress | Request-scaled runtime; not a 24/7 polling daemon |
| Netlify Background Functions | Authenticated AgentRun and profile-scoped Studio task invocations | Implemented as opt-in, one-task bounded invocations; minute recovery schedules use durable DB leases; runtime validation pending |
| Netlify Functions | Webhooks, short request/event handlers and scheduled triggers | Preserve signature verification, auth, idempotency and durable claims |
| Netlify Scheduled Functions | Minute AgentRun/Studio recovery sweeps | Implemented; disabled unless each worker feature flag is enabled; general scheduler/alert polling remains off |
| API role (Docker/persistent runtime) | Full application routes, WebSocket route, resident AgentRun worker, brain-health monitor, PA observer, optional event worker, attachment scanner/cleanup, scheduler and alerts | Compose API uses Redis and resident loops; these resident services are intentionally disabled in the request-scaled Netlify Server |
| Comms role | Existing Comms plugins, Twilio status callback/webhook, Slack interactions and Comms authorization routes | Still initializes shared authentication and PostgreSQL/Redis dependencies; it is not a stateless webhook function |
| Studio worker | Separate `dist/server/server/engineering/studioWorker.js` process in Compose; profile-scoped background invocation in Netlify | Docker image remains available; Netlify handler claims one task per invocation with durable lease fencing and recovery; live behavior still needs testing |
| MCP server | Separate HTTP MCP process | Calls the API through its delegated service boundary; not a substitute for the API |
| Database targets | Supabase/primary PostgreSQL, separate Neon audiobook database, optional MongoDB; Redis for Compose | Netlify runtime uses PostgreSQL-backed runtime-state/rate-limit stores for covered paths; no hosted schema/data migration implied |

## Route and ingress observations

The API role registers the Comms plugins as part of its full route set. The Comms role registers those same Comms plugins in its reduced route set. This means both processes can expose overlapping Comms endpoints when both are running.

Before directing provider webhooks to a dedicated Comms service, the ingress configuration must select one authoritative endpoint for each provider callback path. Do not broadcast the same callback to both services. Preserve existing idempotency keys, callback correlation, owner approval checks and the rule that delivery receipts do not change AgentRun execution status.

The API also exposes:

- `/ws` through the Fastify WebSocket plugin, with PostgreSQL-backed one-time tickets in Netlify mode and Redis-backed tickets in the Compose runtime; durable event replay remains subject to adapter validation.
- Server-sent event reasoning responses using a hijacked raw HTTP response and `text/event-stream`.
- Twilio webhook handlers that validate the provider signature against the configured URL and parsed request body.
- Long-running reasoning and durable AgentRun workflows.

These behaviors require explicit adapter/edge compatibility tests. A generic request-to-function wrapper is not enough evidence.

## PA Agent and worker truth

The current PA observer is a read-only runtime monitor. Its health callback probes the API, PostgreSQL, Redis, the AgentRun worker and optional integrations. The observer reports state and transitions; it does not execute the catalogued sourced PA skills.

The serialized PA status explicitly reports:

- `skillExecutionAvailable: false`
- each sourced skill as `executionAvailable: false` and `lastResult: not_executed`
- `eBPFPolicyEnforced: false`

These fields must remain visible as capability limits. Do not describe the observer as an autonomous repair executor, a kernel firewall, or proof that every PA skill is live.

In the Docker/persistent runtime, the API role owns the resident AgentRun worker, brain-health monitor and PA observer. Those resident loops are disabled on Netlify Server. Netlify has opt-in AgentRun and Studio Background Function handlers plus minute lease-recovery schedules; the Studio handler processes one profile-scoped task per invocation. Scheduler/alerts, attachment scanning, orphan cleanup and the intelligence event worker remain conditional or disabled. Preserve queue claims, fencing, idempotency, heartbeats, graceful shutdown and evidence ownership across both runtime modes.

## Hosting decision

1. Netlify is the sole approved application platform: static Vite assets use the CDN and the canonical Fastify API uses the Netlify Server adapter, subject to complete route/streaming validation.
2. Comms routes remain inside the canonical Fastify API for this deployment slice; preserve exactly one authoritative ingress route per provider callback.
3. AgentRun and Studio work use authenticated, bounded Background Function invocations with durable database claims/leases and scheduled recovery; do not rely on resident polling loops in the request-scaled Server.
4. PostgreSQL-backed Netlify runtime-state/rate-limit stores cover the identified Redis-dependent request paths; audit all remaining Redis references before claiming full parity.
5. Keep MCP/MCPJungle and any other long-running or stateful Compose services explicitly marked as unmigrated until a Netlify-compatible design and tests exist. Do not create a new generic worker role merely to match hosting terminology.

## Required validation before any hosting or routing change

- Inventory all registered routes and classify WebSocket, SSE, raw-body/signature, cookie/session, large-body, timeout and streaming behavior.
- Test authentication, CORS, rate limiting, request correlation, webhook signature verification and error mapping through the proposed edge.
- Prove exactly-one ingress for Twilio and other provider callbacks, including retries and duplicate delivery.
- Prove AgentRun and Studio work continues through API restarts and request termination.
- Verify worker leases, stale-claim recovery, idempotency and evidence links against disposable test infrastructure.
- Validate preview traffic against non-production resources and inspect exact-SHA CI/security results.
- Keep database migration and hosted data changes as separately authorized operations.

## Explicit non-goals

This assessment does not authorize production deployment, DNS or routing changes, hosted database access or writes, migrations, secret changes, deployment workflow retries, external Comms sends, or replacement of any existing worker. Application deployment remains restricted to the governed Netlify release path.
