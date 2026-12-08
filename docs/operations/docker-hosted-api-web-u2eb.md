# RyanAI U2EB hosted API and web — Docker deployment

## Target topology

- API: existing Render web service `ryanai-api-u2eb`, built from `Dockerfile.api`.
- Web: additive Render Docker web service `ryanai-web-docker-u2eb` (Render may append a unique suffix), a source-built Docker service using `runtime: docker`, `dockerfilePath: ./Dockerfile.web`, and build context `.`.
- Static web service `ryanai-web-u2eb` remains available as a fallback until the Docker web service passes runtime verification and an explicit cutover decision is made.
- The existing API remains linked to the canonical repository and `main`. The new web service is source-backed and Render builds `Dockerfile.web` from the canonical repository. No GHCR pull credential is required for the primary path.
- Both services remain in Oregon and use the existing U2EB environment. No production service or hosted database is replaced.

## Docker image contracts

### API

`Dockerfile.api` is the API service's Dockerfile. It builds the server and starts the Fastify launcher on the Render-provided `PORT`. The service must retain the existing runtime environment, health check `/health`, strict Supabase TLS, and no automatic Prisma migrations.

### Web

`Dockerfile.web` is a dedicated, unambiguous Dockerfile for Render. It:
- Builds the Vite application with Node 24 and locked npm dependencies.
- Requires the hosted API URL and browser-safe Supabase project URL/key at build time.
- Serves the SPA through nginx as the non-root `nginx` user.
- Defaults to port `8080` (Render and Railway may override `PORT`) and exposes `/health`.
- Proxies `/api/` and `/ws` to the API using a configurable `API_SCHEME`, host and port.
- Verifies TLS certificates when the API upstream uses HTTPS.
- Does not contain server-side credentials.

The Docker entrypoint accepts only `http` or `https` for `API_SCHEME` and validates the upstream host and ports before rendering the nginx configuration.

## Build and release flow

1. Commit the Dockerfile, nginx, Compose, Blueprint and workflow changes to the canonical repository.
2. Pull request CI builds the API image and the dedicated web image from the exact candidate SHA.
3. Container security scans the API and web images. The deployment-contract validator checks that Render's Docker web Blueprint, local Compose web target, CORS origin, and nginx TLS proxy agree.
4. The owner reviews and merges only after the exact SHA's required checks pass.
5. The dedicated `.github/workflows/deploy-render-u2eb-docker.yml` workflow requires the explicit `PUSH DEPLOY` phrase, rechecks the exact current `main` SHA and all required checks, verifies the existing API uses `Dockerfile.api` and the new web service uses `Dockerfile.web`, triggers the Render source build, and verifies the deployed commit SHA plus `/health`. The Blueprint sets `autoDeployTrigger: off`; CI alone never deploys. Render passes service environment variables through as Docker build arguments.
6. Verify the web image digest and its OCI source-revision label match the approved SHA; verify the API `/health`, `/readyz`, web `/health`, frontend API connectivity, authentication and WebSocket behavior before considering cutover. The API `deploy_only` restart deliberately reuses its last successful Docker image; it does not build or advance the API source SHA.

Render Blueprint auto-deploy is disabled for the new web service. CI success alone does not deploy it; the governed release action remains the deployment trigger.

## Railway web service

The current Railway API service is still connected to the retired `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat` repository and its live build configuration is Railpack, not Docker. Do not treat that service as the canonical Docker API until it is rebound to `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main` and configured with `Dockerfile.api` plus `/readyz`. The Railway account currently reports its trial expired, so no source or service changes were made.

Railway must use a separate web service attached to the canonical repository and `main`, with the service's Dockerfile path set to `Dockerfile.web` (or its config file set to `railway.web.json`). Set `PORT=8080`, `VITE_APP_ENV=production`, `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` on the web service. Railway makes declared Dockerfile `ARG` values available at build time; the `ARG` declarations must remain in the `web-builder` stage. Do not repoint the existing API service at the web Dockerfile.

## Static-host separation

Netlify and Vercel continue to use `npm run build:web` and publish `dist`; they do not use `Dockerfile.web`. Keep their environment variables configured as build-time public Vite values.

## Environment and data boundaries

- `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` are browser build-time values. Only the browser-safe publishable/anon key is permitted.
- Render's Docker service receives `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` as service environment variables, which are passed as Docker build args by Render. Railway receives the same three values as service variables; the Dockerfile declares them as `ARG` in the web-builder stage. These values are browser-visible; no server-side credentials are passed to the web build.
- The existing API remains the Docker service built from `Dockerfile.api`. Its existing CORS allowlist continues to serve the static fallback. Add the exact Docker web hostname to `CORS_ORIGINS_EXTRA` only after Render provisions the new service and its hostname is confirmed; do not guess the generated suffix.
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

Render's existing API is a Git-backed Docker service built from `Dockerfile.api`. The primary web configuration is Git-backed and builds `Dockerfile.web` directly. Render's build-pipeline quota was exhausted at the last check, so the service can be provisioned but its Docker build cannot complete until quota is available; no paid upgrade or bypass is authorized. The existing API continues to use `Dockerfile.api` and is not recreated or switched to another source.
