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
| Netlify Functions | Webhooks, short request/event handlers and scheduled triggers | Must preserve signature verification, auth, idempotency and durable claims |
| Netlify Functions | Webhooks, short request/event handlers and scheduled triggers | Preserve signature verification, auth, idempotency and durable claims |
| Netlify Background Functions | Bounded background tasks | 15-minute execution ceiling; longer tasks need Netlify Server background work and durable recovery |
| API role | Full application routes, WebSocket route, AgentRun worker, brain-health monitor, PA observer, optional event worker, attachment scanner/cleanup, scheduler and alerts | Requires a persistent Node process and shared durable dependencies |
| Comms role | Existing Comms plugins, Twilio status callback/webhook, Slack interactions and Comms authorization routes | Still initializes shared authentication and PostgreSQL/Redis dependencies; it is not a stateless webhook function |
| Studio worker | Separate `dist/server/server/engineering/studioWorker.js` process | Independently built by `Dockerfile.studio-worker`; uses durable shared storage/queue |
| MCP server | Separate HTTP MCP process | Calls the API through its delegated service boundary; not a substitute for the API |
| Database targets | Supabase/primary PostgreSQL, separate Neon audiobook database, optional MongoDB, Redis | Preserve each store's ownership and contract; no hosting move implies schema or data migration |

## Route and ingress observations

The API role registers the Comms plugins as part of its full route set. The Comms role registers those same Comms plugins in its reduced route set. This means both processes can expose overlapping Comms endpoints when both are running.

Before directing provider webhooks to a dedicated Comms service, the ingress configuration must select one authoritative endpoint for each provider callback path. Do not broadcast the same callback to both services. Preserve existing idempotency keys, callback correlation, owner approval checks and the rule that delivery receipts do not change AgentRun execution status.

The API also exposes:

- `/ws` through the Fastify WebSocket plugin, with one-time Redis-backed tickets and durable event replay.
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

The API role currently owns the AgentRun worker, brain-health monitor and PA observer. Scheduler and alerts are opt-in through explicit environment flags. Attachment scanning, orphan cleanup and the intelligence event worker are also conditional. The Studio worker is already a separate process. Any future extraction must preserve the durable queue's claim/lease/recovery behavior, idempotency, heartbeats, graceful shutdown and evidence ownership.

## Hosting decision

1. Keep Netlify responsible for the static Vite frontend.
2. Keep the Fastify API on a continuously running Node-compatible service until a specific supported runtime proves the complete route contract.
3. Keep Comms as a separately deployable long-running role where needed, with one authoritative ingress route per callback provider.
4. Keep Studio and other durable consumers as independent worker processes; do not attach their lifecycle to HTTP function invocations.
5. Do not create a new generic worker role merely to match hosting terminology. Define each worker's queue ownership, health contract, idempotency and recovery semantics first.

## Required validation before any hosting or routing change

- Inventory all registered routes and classify WebSocket, SSE, raw-body/signature, cookie/session, large-body, timeout and streaming behavior.
- Test authentication, CORS, rate limiting, request correlation, webhook signature verification and error mapping through the proposed edge.
- Prove exactly-one ingress for Twilio and other provider callbacks, including retries and duplicate delivery.
- Prove AgentRun and Studio work continues through API restarts and request termination.
- Verify worker leases, stale-claim recovery, idempotency and evidence links against disposable test infrastructure.
- Validate preview traffic against non-production resources and inspect exact-SHA CI/security results.
- Keep database migration and hosted data changes as separately authorized operations.

## Explicit non-goals

This assessment does not authorize Netlify Functions implementation, deployment, DNS or routing changes, hosted database access or writes, migrations, secret changes, provider workflow retries, external Comms sends, or replacement of any existing worker. Render, Railway and Vercel workflows remain untouched.
