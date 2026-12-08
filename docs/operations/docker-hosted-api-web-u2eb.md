# RyanAI U2EB hosted API and web — Docker deployment

## Target topology

- API: existing Render web service `ryanai-api-u2eb`, built from `Dockerfile.api`.
- Web: additive Render Docker web service `ryanai-web-docker-u2eb` (Render may append a unique suffix), an image-backed Docker service pulling the immutable GHCR web image.
- Static web service `ryanai-web-u2eb` remains available as a fallback until the Docker web service passes runtime verification and an explicit cutover decision is made.
- The existing API remains linked to the canonical repository and `main`. The new web service is image-backed and receives an immutable GHCR image built from the exact SHA that passed the required CI/security gate.
- Both services remain in Oregon and use the existing U2EB environment. No production service or hosted database is replaced.

## Docker image contracts

### API

`Dockerfile.api` is the API service's Dockerfile. It builds the server and starts the Fastify launcher on the Render-provided `PORT`. The service must retain the existing runtime environment, health check `/health`, strict Supabase TLS, and no automatic Prisma migrations.

### Web

`Dockerfile.web` is a dedicated, unambiguous Dockerfile for Render. It:
- Builds the Vite application with Node 24 and locked npm dependencies.
- Requires the hosted API URL and browser-safe Supabase project URL/key at build time.
- Serves the SPA through nginx as the non-root `nginx` user.
- Uses Render's `PORT` and exposes `/health`.
- Proxies `/api/` and `/ws` to the API using a configurable `API_SCHEME`, host and port.
- Verifies TLS certificates when the API upstream uses HTTPS.
- Does not contain server-side credentials.

The Docker entrypoint accepts only `http` or `https` for `API_SCHEME` and validates the upstream host and ports before rendering the nginx configuration.

## Build and release flow

1. Commit the Dockerfile, nginx, Compose, Blueprint and workflow changes to the canonical repository.
2. Pull request CI builds the API image and the dedicated web image from the exact candidate SHA.
3. Container security scans the API and web images. The deployment-contract validator checks that Render's Docker web Blueprint, local Compose web target, CORS origin, and nginx TLS proxy agree.
4. The owner reviews and merges only after the exact SHA's required checks pass.
5. The dedicated `.github/workflows/deploy-render-u2eb-docker.yml` workflow has two explicit phases. `PREPARE IMAGE` rechecks the exact current `main` SHA, ensures the Render GHCR pull credential exists, and publishes the Docker web image with immutable SHA and U2EB tags. After the image-backed Blueprint is approved and provisioned, `PUSH DEPLOY` rechecks the same exact-SHA gate, disables API autodeploy, redeploys the existing API Docker image with `deploy_only`, then deploys the web image by immutable digest and verifies both runtimes. The API uses `Dockerfile.api`; the new web service uses `Dockerfile.web`. Both are Docker runtime services, not static-site deployments.
6. Verify the web image digest and its OCI source-revision label match the approved SHA; verify the API `/health`, `/readyz`, web `/health`, frontend API connectivity, authentication and WebSocket behavior before considering cutover. The API `deploy_only` restart deliberately reuses its last successful Docker image; it does not build or advance the API source SHA.

Render Blueprint auto-deploy is disabled for the new web service. CI success alone does not deploy it; the governed release action remains the deployment trigger.

## Environment and data boundaries

- `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` are browser build-time values. Only the browser-safe publishable/anon key is permitted.
- The web image build receives `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` from GitHub repository variables; these are browser-safe values. The Render service only references the existing API hostname for its nginx upstream; it does not copy or expose API server-side credentials.
- The existing API remains the Docker service built from `Dockerfile.api`. Its `CORS_ORIGINS` value now includes both the static fallback and planned Docker web origin; the value was saved with deployment disabled. The workflow uses Render's `deploy_only` mode to restart the existing API image and apply the environment change without consuming Render build minutes.
- API runtime variables and database/cache connections remain on the existing U2EB service. No database URLs, hosted data stores, or migration commands are changed by the web image.
- `docker-compose.yml` remains the local development stack. It now builds the web service from `Dockerfile.web` and keeps its API upstream on the local HTTP service name. Its local PostgreSQL volumes are not used by hosted Render services.
- No production migration, hosted database write, paid upgrade, gate bypass, or deployment is performed by this change.

## Verification evidence required

- PR exact-SHA CI and security checks: all required contexts successful.
- Docker build: API and web images built successfully from the candidate SHA.
- Container scans: no blocking HIGH/CRITICAL findings under the configured Trivy policy.
- Render deploys: API and Docker web services report the approved commit SHA and a live status.
- Runtime: both health endpoints return success; web auth, API requests and WebSocket paths work.
- Fallback: the existing static site remains intact until the Docker web service is accepted.

## Important artifact distinction

Render's existing API is a Git-backed Docker service. Its last successful Docker image is redeployed with `deploy_only` to apply the updated CORS environment without consuming Render build minutes; this does not update the API source revision. The new web service is image-backed: GitHub Actions builds `Dockerfile.web` from the exact gated SHA, publishes it to private GHCR, and Render pulls the immutable digest. This avoids Render's exhausted build-pipeline quota. Do not describe the existing API restart as a new API image build or as deployment of the candidate SHA.
