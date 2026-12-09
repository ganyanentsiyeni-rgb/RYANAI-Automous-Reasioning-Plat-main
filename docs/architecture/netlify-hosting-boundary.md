# Netlify hosting boundary

**Status:** Netlify-only runtime conversion is in progress.

The earlier frontend-only hosting assessment is superseded by the current staged implementation described in [NETLIFY_RUNTIME_ARCHITECTURE.md](../platform/NETLIFY_RUNTIME_ARCHITECTURE.md).

The current implementation adds:
- Netlify static Vite publishing.
- A Netlify Server entrypoint that starts the canonical compiled Fastify API on Netlify's assigned PORT.
- Same-origin API and WebSocket routing through that server.
- SPA fallback handling that does not turn API, health, WebSocket, or missing-asset responses into HTML.
- Build ordering that preserves both the Vite output and compiled server output.

This is an incremental runtime adapter, not completion of the entire former Compose topology. Redis-backed operations, MCP standalone workloads, Studio worker processing, scheduled jobs, and durable always-on work still require Netlify-compatible implementations and tests.

Existing Supabase, audiobook PostgreSQL, and MongoDB data remain under their existing ownership. No hosted database migration, schema write, secret change, DNS change, production deployment, or traffic cutover is included. Each hosted migration and production cutover requires separate explicit approval.

Exact-candidate CI and security checks must pass before merge. Netlify Deploy Preview validation is required before enabling API traffic.
