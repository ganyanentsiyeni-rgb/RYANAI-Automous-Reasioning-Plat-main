# RyanAI Netlify runtime architecture

**Target:** Netlify is the sole application hosting platform for this project.
**Status:** staged conversion; this document does not claim that every Compose service has been migrated.

## Runtime mapping

| Existing Docker responsibility | Netlify target | Current state |
|---|---|---|
| Vite web | Netlify static publish directory (dist) | Existing deployment path; build ordering is being corrected |
| Fastify API | Netlify Server, Node.js 24 | First runtime adapter in this change |
| Comms HTTP/webhooks | Existing Fastify Comms routes inside the Netlify Server | Route code remains in the API; a separate process is not needed for the first slice |
| WebSocket /ws | Netlify Server HTTP upgrade support | Preserved by starting the existing Fastify listener |
| AgentRun worker | Durable Netlify-triggered work using existing database leases | Not yet converted; do not rely on an idle-scaled server as a 24/7 daemon |
| Scheduler and alerts | Netlify Scheduled Functions plus durable idempotency/lease checks | Not yet converted; keep opt-in and disabled until those contracts exist |
| Studio worker | Netlify Background Functions or server-triggered durable work | Not yet converted |
| MCP HTTP server and proxy | Netlify Server routes/functions after protocol and auth compatibility tests | Not yet converted |
| MCPJungle gateway and its database | Netlify-native route/runtime or remove only after dependency inventory | Not yet converted |
| PostgreSQL / audiobook PostgreSQL / MongoDB | Existing approved hosted data stores; local Compose databases remain disposable | No data migration or hosted schema write is included |
| Redis | Replace with a Netlify-compatible durable/ephemeral design | Blocking dependency; existing API still requires REDIS_URL |
| Cloudflared tunnel | Netlify routing and domain primitives where equivalent | Not a hosted container target |

## Fastify server contract

- Netlify entrypoint: netlify/server/index.mjs.
- Runtime: Node.js 24; Netlify supplies PORT.
- The entrypoint imports the compiled canonical server from dist/server/server/launcher.js and awaits its startup promise.
- Build order is deliberate: build:web first because Vite clears dist/; build:server runs second.
- Netlify static assets take precedence. Unknown frontend paths fall back to the built SPA entry, while API, health, WebSocket, and asset 404s remain server responses.
- The Fastify runtime keeps its existing authentication, authorization, CORS, rate-limit, webhook, database-readiness, and Comms route contracts.

## Important runtime limits and safety gates

Netlify Server currently scales to zero when idle and has a limited instance count during Early Access. A polling loop inside the API process is therefore not a 24/7 worker guarantee. Long-lived work must be triggered durably, use existing claim/lease/idempotency contracts, and recover after instance shutdown. Scheduler and alert loops must not be enabled on a horizontally scaled server until a distributed single-owner contract is proven.

The current API also requires Redis. Netlify Server does not provide a Redis container. This change does not fake Redis compatibility or silently switch the cache URL. Redis-backed tickets, rate limiting, and other consumers must be inventoried and moved to a supported Netlify primitive or an approved PostgreSQL-backed implementation before the full topology is Netlify-ready.

Existing Supabase, audiobook PostgreSQL, and MongoDB data are preserved. No database migration, schema write, credential change, or production traffic cutover is authorized by this code change. Each hosted migration requires separate explicit approval.

## Validation gates

1. Build the static frontend and compiled Fastify server in the correct order.
2. Run the Netlify server contract test and the existing API/server test suites.
3. Test API, SPA, WebSocket, webhook raw-body, auth/session, CORS, and readiness behavior through Netlify local development and Deploy Preview.
4. Replace Redis-dependent contracts and convert durable worker/scheduler topology before declaring the full stack ready.
5. Verify Netlify runtime environment variables and existing database connectivity without applying migrations.
6. Require exact-SHA CI/security checks before merge. No production deployment or traffic cutover is part of this change.
