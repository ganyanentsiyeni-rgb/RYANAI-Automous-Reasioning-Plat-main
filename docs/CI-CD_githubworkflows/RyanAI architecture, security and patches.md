# RyanAI Architecture, Security and Release Notes

## Hosting and deployment

Netlify is the sole application hosting and deployment target. The governed release workflow requires the exact current main SHA, successful required CI/security checks, and explicit PUSH DEPLOY authorization. It builds and deploys the web application and API runtime, then verifies health and readiness.

No alternate application host or fallback is part of the RyanAI release architecture. The API and web Dockerfiles remain provider-independent CI/local Compose validation artifacts.

## Security and governance

- Human approval remains required for production release.
- Never merge or deploy a candidate with incomplete exact-SHA checks or unresolved review.
- Never run production migrations during application startup.
- Keep secrets in protected runtime configuration; never commit or print secret values.
- Database migrations are separately gated and require exact-SHA preflight and explicit operator authorization.
- Treat workflow dispatch, queued status, and build completion as distinct from verified production runtime.

## Operational boundaries

Supabase, Neon and MongoDB are data services, not application-hosting targets. Monitoring endpoints must be supplied through protected environment configuration and must not hard-code stale deployment URLs.
