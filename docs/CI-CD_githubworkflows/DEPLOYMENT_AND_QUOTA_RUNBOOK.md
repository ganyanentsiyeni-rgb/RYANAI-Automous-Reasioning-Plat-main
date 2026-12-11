# RyanAI Netlify Deployment and Quota Runbook

## Hosting policy

Netlify is the sole application hosting and deployment provider. No alternate application host or fallback is authorized. Dockerfiles remain provider-independent build-validation artifacts.

## Before release

- Confirm the candidate is the exact current 40-character main SHA.
- Confirm all required CI, security, database, Docker, SBOM and provenance checks succeeded on that SHA.
- Confirm Netlify site identity, authentication token, health URL and readiness URL are configured in protected GitHub settings.
- Confirm server-side database, cache, model-provider and communications settings are supplied through protected runtime configuration.
- Never expose secrets in logs, build arguments, browser bundles, or repository files.

## Release

The governed workflow is `.github/workflows/deploy-platforms.yml`. It requires the explicit PUSH DEPLOY confirmation, validates the exact SHA, records an immutable release manifest, builds the web application and API runtime, deploys to Netlify, and verifies health and readiness.

A dispatch receipt or successful build alone is not a completed deployment. The release is complete only after the exact SHA is deployed and all configured health/readiness checks pass.

## Docker boundary

`Dockerfile.api` and `Dockerfile.web` are used for local Compose and CI image validation. They are not separate hosting destinations and are not published as release images by this workflow.

## Database boundary

Supabase, Neon and MongoDB remain data services. No application startup migration is permitted. Any production database migration requires its own exact-SHA review, preflight and explicit authorization.
