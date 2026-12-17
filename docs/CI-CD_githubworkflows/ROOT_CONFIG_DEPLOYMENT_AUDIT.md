# Root Configuration and Deployment Audit

**Repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`
**Hosting contract:** Netlify only

This document records the current repository-level hosting boundary. It does not certify a live deployment.

## Application hosting
- Netlify is the sole application hosting and production deployment target.
- `netlify.toml` defines the web build, publish directory, and Functions directory.
- The protected manual release workflow is `Push Deploy - Netlify`.
- Production deployment requires the exact current `main` SHA, the explicit `PUSH DEPLOY` input, and passing required CI/security checks for that SHA.
- Netlify deployment success must be followed by a live health check against the configured health URL.

## Docker boundary
- `Dockerfile.api` and `Dockerfile.web` are local and CI build-validation artifacts.
- Docker image builds must not publish to an external registry or deploy a hosted service.
- Docker/Compose validation is independent of the Netlify deployment and health result.

## Data and runtime
- `database.yml` is the runtime database contract.
- Prisma and Supabase migration histories remain authoritative and must not be rewritten after application.
- Application startup must not execute database migrations.
- Netlify runtime compatibility must be demonstrated for each API route, background function, and scheduled function; configuration alone is not runtime proof.

## Release evidence
- Do not infer a live deployment from a merged PR, green build, configured site, or queued workflow.
- Report build, deployment, health, database, and worker readiness independently.
- Do not bypass CI, security, independent review, or production migration approvals.

## Outstanding verification
- Confirm the external GitHub status publisher has been disconnected from the repository.
- Confirm all required CI/security checks pass on the exact candidate SHA.
- Confirm Netlify deployment identity and live runtime health before declaring production readiness.
