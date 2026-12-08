# RyanAI U2EB hosted API and web — Docker deployment

## Target topology

- API: existing Render web service `ryanai-api-u2eb`, built from `Dockerfile.api`.
- Web: additive Render Docker web service `ryanai-web-docker-u2eb-tf9o` (`https://ryanai-web-docker-u2eb-tf9o.onrender.com`), built from `Dockerfile.web`.
- Static web service `ryanai-web-u2eb` remains available as a fallback until the Docker web service passes runtime verification and an explicit cutover decision is made.
- Both Docker services use the canonical repository and `main`; the release workflow must deploy the exact SHA that passed the required CI/security gate.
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
5. The dedicated `.github/workflows/deploy-render-u2eb-docker.yml` workflow requires the explicit `PUSH DEPLOY` selection, rechecks the exact current `main` SHA and all required checks, disables API autodeploy through the Render service API, then deploys and verifies the API before the Docker web service. The API uses `Dockerfile.api`; the new web service uses `Dockerfile.web`. Both are Docker runtime services, not static-site deployments.
6. Verify the deployed commit SHA, Render deployment status, API `/health`, web `/health`, frontend API connectivity, authentication and WebSocket behavior before considering cutover.

Render Blueprint auto-deploy is disabled for the new web service. CI success alone does not deploy it; the governed release action remains the deployment trigger.

## Environment and data boundaries

- `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` are browser build-time values. Only the browser-safe publishable/anon key is permitted.
- The new web Blueprint reuses the existing U2EB web service's Supabase URL and publishable key through Render service references; it does not copy or expose the API's server-side credentials.
- The API keeps its existing `CORS_ORIGINS` allowlist and adds the new Docker web origin through `CORS_ORIGINS_EXTRA`. That additive variable has been saved on the existing U2EB API service with deployment disabled; it takes effect on the next governed API deploy.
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

Render's current API and the proposed Docker web service are Git-backed Docker services. Render builds each service from the exact gated source commit and its configured Dockerfile. The GHCR image publication workflow is a separate optional registry artifact path; a source-backed Render deployment must not be described as deploying the GHCR digest.
