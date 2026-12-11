# RyanAI Topology Integration Backlog

## Hosting boundary

Netlify is the sole application hosting and deployment target. API and web Dockerfiles remain provider-independent CI/local Compose validation artifacts. Supabase, Neon and MongoDB remain data services.

## Active integration work

1. Verify the Netlify Server API routes, authentication, CORS, readiness and health contracts on the exact deployed SHA.
2. Keep durable AgentRun and Comms receipt state in the database, not process memory.
3. Verify bounded Background/Scheduled Functions, idempotency, lease recovery and concurrency limits.
4. Validate MCP tool authentication and delegation through the existing API authorization boundary.
5. Keep production database migrations separate, manually authorized, and exact-SHA gated.
6. Verify desktop and Android build artifacts against the same canonical frontend/API contracts.

## Release evidence

A release requires the exact current main SHA, successful required CI/security checks, explicit PUSH DEPLOY authorization, immutable release evidence, and successful Netlify health/readiness verification. A build or dispatch receipt alone is not a deployment.
