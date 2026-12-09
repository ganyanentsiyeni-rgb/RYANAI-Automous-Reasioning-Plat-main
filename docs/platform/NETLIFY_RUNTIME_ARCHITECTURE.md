# RyanAI Netlify runtime architecture

**Target:** Netlify is the sole application hosting platform for this project.
**Status:** staged conversion; this document does not claim that every Compose service has been migrated.

## Runtime mapping

| Existing Docker responsibility | Netlify target | Current state |
|---|---|---|
| Vite web | Netlify static publish directory (`dist`) | Build order is configured; exact-SHA CI and runtime validation remain required |
| Fastify API | Netlify Server, Node.js 24 | Adapter exists and starts the canonical Fastify launcher; full route/streaming compatibility remains unverified |
| Comms HTTP/webhooks | Existing Fastify Comms routes inside the Netlify Server | Route code remains in the API; a separate process is not needed for the first slice |
| WebSocket /ws | Netlify Server HTTP upgrade support | Preserved by starting the existing Fastify listener |
| AgentRun worker | Authenticated Netlify Background Function plus minute recovery scheduler | Implemented behind `RYANAI_NETLIFY_WORKERS_ENABLED`; exact-SHA CI, non-production runtime tests and bounded-execution verification remain pending |
| Scheduler and alerts | Netlify Scheduled Functions | AgentRun and Studio lease-recovery schedules exist; general scheduler/alert polling remains disabled on the request-scaled Server |
| Studio worker | Authenticated, profile-scoped Netlify Background Function plus minute lease-recovery scheduler | Implemented behind `RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED`; recovery response fix is in PR #1794 and runtime execution remains unverified |
| MCP HTTP server and proxy | Netlify Server routes/functions after protocol and auth compatibility tests | Not yet converted |
| MCPJungle gateway and its database | Netlify-native route/runtime or remove only after dependency inventory | Not yet converted |
| PostgreSQL / audiobook PostgreSQL / MongoDB | Existing approved hosted data stores; local Compose databases remain disposable | No data migration or hosted schema write is included |
| Redis | Local Compose Redis; PostgreSQL-backed Netlify runtime-state and rate-limit stores | Netlify launcher deliberately skips Redis and uses PostgreSQL stores for the covered paths; remaining Redis consumers and full behavior parity still require audit |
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

The Docker Compose API continues to use its Redis service. In Netlify mode, the launcher deliberately marks Redis unavailable and uses PostgreSQL-backed runtime-state and rate-limit stores for the covered ticket/rate-limit paths. This is a targeted compatibility layer, not proof that every Redis consumer has been migrated. Remaining Redis references, optional integrations and runtime behavior must be inventoried and tested before declaring parity.

Existing Supabase, audiobook PostgreSQL, and MongoDB data are preserved. No database migration, schema write, credential change, or production traffic cutover is authorized by this code change. Each hosted migration requires separate explicit approval.

## Validation gates

1. Build the static frontend and compiled Fastify server in the correct order.
2. Run the Netlify server contract test and the existing API/server test suites.
3. Test API, SPA, WebSocket, webhook raw-body, auth/session, CORS, and readiness behavior through Netlify local development and Deploy Preview.
4. Audit remaining Redis consumers; validate the PostgreSQL-backed Netlify state/rate-limit path and both opt-in background worker flows before declaring parity.
5. Verify Netlify runtime environment variables and existing database connectivity without applying migrations.
6. Require exact-SHA CI/security checks before merge. No production deployment or traffic cutover is part of this change.
