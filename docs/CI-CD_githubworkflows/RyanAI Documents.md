# RyanAI Documents — CI/CD and Release Index

The canonical application hosting and deployment target is Netlify. Production release is manually dispatched through the exact-SHA governed workflow and requires explicit PUSH DEPLOY authorization.

## Current release controls

- [CI workflow](../../.github/workflows/ci.yml) — application, database, Docker and security validation.
- [Netlify release workflow](../../.github/workflows/deploy-platforms.yml) — exact-SHA validation, release manifest, Netlify build/deploy and health checks.
- [Netlify hosting contract](../../.github/workflows/netlify-hosting-contract.yml).
- [Production migration procedure](../../docs/operations/production-migrations.md) — separate, manually gated database operation.
- [Netlify deployment runbook](../DEPLOYMENT_AND_QUOTA_RUNBOOK.md).
- [Canonical architecture](../../architecture.md).

## Build and runtime boundary

Docker API/web images are provider-independent CI and local Compose validation artifacts. They are not separate application deployment destinations. Supabase, Neon and MongoDB remain data services.

A successful build, queued workflow, or release dispatch is not proof of a live deployment. Completion requires the exact deployed source SHA and passing runtime health/readiness checks.
