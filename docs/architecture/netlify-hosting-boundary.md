# Netlify hosting boundary: web frontend and API runtime

## Current repository contract

The current `netlify.toml` defines a static Vite deployment:

- Build command: `npm ci --legacy-peer-deps && npm run build:web`.
- Publish directory: `dist`.
- A single-page-app fallback rewrites unknown paths to `/index.html`.
- Runtime configuration expects API and Comms base URLs to be supplied in Netlify site settings; secret or environment values do not belong in this file.

This is a frontend hosting contract. It does not build or deploy the RyanAI Fastify API.

## Why the API is not yet a Netlify Function

The current API entrypoint is `src/server/launcher.ts`. It creates a Fastify server, registers the application route groups and middleware, connects PostgreSQL/Redis and optional MongoDB clients, and starts long-lived runtime services such as the AgentRun worker, scheduler, alerts, brain-health monitor, attachment processing and event workers. It binds a configured host and port through the normal server lifecycle.

The repository currently has no Netlify Functions adapter or function route tree that maps the existing Fastify route surface into request-scoped function invocations. A static SPA redirect is not an API proxy or server adapter.

## Safe target architecture

1. **Netlify web:** keep the current static Vite build as the web deployment target.
2. **RyanAI API:** retain a separately managed Node/Fastify runtime until a Netlify-compatible adapter has been designed and validated. The API base URL must be explicit and configured in Netlify site settings.
3. **Durable workers:** keep AgentRun, scheduling, queue consumers, attachment scanning and event processing in a continuously running worker/runtime role. Do not assume request-scoped serverless functions can replace a persistent worker.
4. **Shared contracts:** preserve the existing authentication, CORS, rate limits, Gen-X authorization, Comms idempotency, database ownership and evidence semantics across any future adapter.
5. **Function adapter evaluation:** before implementation, inventory routes that require WebSockets, streaming, callbacks, large request bodies, long-running work, background tasks, raw request signatures, cookies and shared Fastify decorations. Prove compatibility with targeted contract tests before routing production traffic.

## Acceptance gates before enabling API traffic through Netlify

- A documented route-compatibility matrix for the Fastify API.
- A Netlify Function adapter or supported API runtime design with no duplicate business logic.
- Tests for auth/session cookies, CORS, request IDs, webhook raw-body/signature verification, rate limiting, streaming and error mapping.
- Durable queue/worker execution remains independent of function invocation lifetime.
- Environment variables and secrets are configured out-of-band; no secret values are committed.
- Preview validation against non-production resources before any production routing change.
- Exact candidate SHA CI/security checks pass before merge or release.

## Explicit non-goals

- This document does not authorize deployment, DNS changes, production traffic routing, hosted database changes, migrations, provider secret changes or worker replacement.
- Do not trigger Render, Railway or Vercel workflows as part of this Netlify investigation.
- Do not claim the current Netlify configuration deploys the API.
