> **Historical provider plan — 8 December 2026:** The Render U2EB Docker deployment path is archived and must not be executed. Keep `Dockerfile.api`, `Dockerfile.web`, `Dockerfile.database`, `Dockerfile.mcp` and the Studio Worker build contracts in CI-only validation; the Netlify static web path is the only active deployment target, while API/persistent runtime host selection is pending.

# RyanAI U2EB hosted API and web — Docker image release

## Objective

Run the new U2EB API and web services as Docker containers built from the same exact, CI/security-approved RyanAI commit. GitHub Actions builds and scans the images, publishes them to GHCR, and Render pulls immutable image digests. Render does not build either new image, avoiding the exhausted Render build-pipeline quota.
- API: existing Render web service `ryanai-api-u2eb`, built from `Dockerfile.api`.
- Web: additive Render Docker web service `ryanai-web-docker-u2eb` (Render may append a unique suffix), a source-built Docker service using `runtime: docker`, `dockerfilePath: ./Dockerfile.web`, and build context `.`.
- Static web service `ryanai-web-u2eb` remains available as a fallback until the Docker web service passes runtime verification and an explicit cutover decision is made.
- The existing API remains linked to the canonical repository and `main`. The new web service is source-backed and Render builds `Dockerfile.web` from the canonical repository. No GHCR pull credential is required for the primary path.
- Both services remain in Oregon and use the existing U2EB environment. No production service or hosted database is replaced.

The existing Git-backed API and static web services remain untouched fallbacks until the image-backed canaries pass verification. The existing Comms service remains separate.

## Runtime topology

- New API: image-backed Render web service, GHCR api:u2eb-latest, built from Dockerfile.api.
- New web: image-backed Render web service, GHCR web:u2eb-latest, built from Dockerfile.web.
- Existing API fallback: ryanai-api-u2eb, still the source of inherited database, Supabase, Redis, MCP and CORS environment variables.
- Existing static web fallback: ryanai-web-u2eb.
- Existing Comms service: unchanged; the new API canary has COMMUNICATIONS_ENABLED=false so it does not duplicate Comms processing.
- Local Compose: remains a local development stack and never points its Postgres volume at U2EB, staging or production.

## Why the API is a canary

The live existing API currently returns HTTP 200 from /health, but its runtime observer reports agentWorker=false: PostgreSQL reports that relation agent_runs does not exist. The connected Supabase project inspected read-only has public.agent_runs, but the Render API's actual DATABASE_URL host/database cannot be read through the Render connector, so its binding to that project is not proven. The connected Neon project inspected is an audiobook project and is not configured as the API's audiobook database.

The new API image includes the repository's database-target startup guard. Its Blueprint inherits DATABASE_URL, SUPABASE_URL, SUPABASE_SESSION_POOLER_HOST, Redis and required service secrets from the existing U2EB API without copying secret values into Git. If the binding is wrong or required schema is absent, the new service must fail readiness; the web deployment is blocked. No startup migration or DDL is run.

The API canary keeps Comms, scheduler, alerts and attachment scanning disabled. It runs one API instance and must prove a successful durable AgentRun queue claim before the web image is released.

## Two-phase release
1. Commit the Dockerfile, nginx, Compose, Blueprint and workflow changes to the canonical repository.
2. Pull request CI builds the API image and the dedicated web image from the exact candidate SHA.
3. Container security scans the API and web images. The deployment-contract validator checks that Render's Docker web Blueprint, local Compose web target, CORS origin, and nginx TLS proxy agree.
4. The owner reviews and merges only after the exact SHA's required checks pass.
5. The dedicated `.github/workflows/deploy-render-u2eb-docker.yml.disabled` workflow requires the explicit `PUSH DEPLOY` phrase, rechecks the exact current `main` SHA and all required checks, verifies the existing API uses `Dockerfile.api` and the new web service uses `Dockerfile.web`, triggers the Render source build, and verifies the deployed commit SHA plus `/health`. The Blueprint sets `autoDeployTrigger: off`; CI alone never deploys. Render passes service environment variables through as Docker build arguments.
6. Verify the web image digest and its OCI source-revision label match the approved SHA; verify the API `/health`, `/readyz`, web `/health`, frontend API connectivity, authentication and WebSocket behavior before considering cutover. The API `deploy_only` restart deliberately reuses its last successful Docker image; it does not build or advance the API source SHA.

### 1. PREPARE IMAGE

The manual workflow requires the exact current 40-character main SHA, all canonical CI/security and required commit-status checks passing on that SHA, and the PREPARE IMAGE selection.

It then:
1. Checks whether Render already has the private GHCR credential ryanai-ghcr-read.
2. If missing, creates it using the GitHub Actions secret GHCR_READ_TOKEN (a GitHub PAT with read:packages); the token is never printed or committed.
3. Builds Dockerfile.api and Dockerfile.web for linux/amd64.
4. Publishes the U2EB tag and immutable SHA tag for both images.
The current Railway API service is still connected to the retired `RyanAI-Automated/RYANAI-Automous-Reasioning-Plat` repository and its live build configuration is Railpack, not Docker. Do not treat that service as the canonical Docker API until it is rebound to `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main` and configured with `Dockerfile.api` plus `/readyz`. The Railway account currently reports its trial expired, so no source or service changes were made.

Railway must use a separate web service attached to the canonical repository and `main`, with the service's Dockerfile path set to `Dockerfile.web` (or its config file set to `railway.web.json`). Set `PORT=8080`, `VITE_APP_ENV=production`, `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` on the web service. Railway makes declared Dockerfile `ARG` values available at build time; the `ARG` declarations must remain in the `web-builder` stage. Do not repoint the existing API service at the web Dockerfile.

### 2. Provision and approve the Render Blueprint

After PREPARE IMAGE succeeds, plan render.docker-web.yaml against the canonical repository and U2EB environment. Review the exact two new image-backed services and their environment references. Applying the plan requires explicit approval. Existing services and databases must remain intact.

The Render workspace currently has no ryanai-ghcr-read registry credential; the initial Blueprint plan was rejected for that reason. The preparation workflow must create the credential before the plan is retried. Render's credential API may also require payment information to be configured; this is not a request to upgrade to a paid service plan.

### 3. PUSH DEPLOY
- `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` are browser build-time values. Only the browser-safe publishable/anon key is permitted.
- Render's Docker service receives `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` as service environment variables, which are passed as Docker build args by Render. Railway receives the same three values as service variables; the Dockerfile declares them as `ARG` in the web-builder stage. These values are browser-visible; no server-side credentials are passed to the web build.
- The existing API remains the Docker service built from `Dockerfile.api`. Its existing CORS allowlist continues to serve the static fallback. Add the exact Docker web hostname to `CORS_ORIGINS_EXTRA` only after Render provisions the new service and its hostname is confirmed; do not guess the generated suffix.
- API runtime variables and database/cache connections remain on the existing U2EB service. No database URLs, hosted data stores, or migration commands are changed by the web image.
- `docker-compose.yml` remains the local development stack. It now builds the web service from `Dockerfile.web` and keeps its API upstream on the local HTTP service name. Its local PostgreSQL volumes are not used by hosted Render services.
- No production migration, hosted database write, paid upgrade, gate bypass, or deployment is performed by this change.

After the Blueprint is applied, select PUSH DEPLOY and provide the same current main SHA. The workflow repeats the exact-SHA gate, then:
1. Deploys the API image by immutable digest.
2. Waits for Render to report the exact digest live.
3. Requires /health and /readyz to pass.
4. Parses /readyz and requires database, Redis, checkpointer, AgentRun contract, PA runtime, queue listener, running worker state, queueClaimState=ready, and a non-null successful claim timestamp.
5. Only after API readiness passes, rebuilds the web image with the new API service URL, deploys its immutable digest, and verifies web /health and /.

If the database binding is wrong or agent_runs is missing, the API readiness step fails and the web deploy is not attempted.

## CORS and upstream

The existing U2EB API's CORS_ORIGINS was additively updated (deployment disabled) to include the existing static fallback and planned Docker web origin. The new API inherits that allowlist. After Render creates the image-backed web service, verify its generated hostname; if it differs from the planned tf9o hostname, update the allowlist before PUSH DEPLOY.

The web Blueprint's nginx upstream references the new API's RENDER_EXTERNAL_HOSTNAME over HTTPS on port 443. The browser API base URL is compiled into the web image using the new API service URL after the API canary is live.

## Quota and credentials

Render's build-pipeline minutes are exhausted. The image-backed path avoids Render builds; it does not bypass GitHub CI/security gates. No paid plan upgrade is requested.

The Render registry credential is confirmed absent. If GHCR_READ_TOKEN is not already present in repository Actions secrets, add it at GitHub repository Settings → Secrets and variables → Actions. Do not paste the token into chat. The workflow fails closed if the credential cannot be created.

## Safety boundaries

- No database migration, DDL, seed, or data write is part of this release.
- The new API service inherits existing database configuration but validates it; it does not silently substitute another database.
- Existing API, static web, Comms service, Redis and hosted databases remain intact.
- No traffic cutover or deletion of fallback services occurs in this phase.
- No Render build quota bypass, paid upgrade, or release-gate bypass is used.
- The required Vercel commit-status contexts remain part of the exact-SHA release gate; current rate-limit failures must clear before merge or deployment.

Release acceptance is based on /readyz proving a successful durable AgentRun queue claim, not /health alone.
Render's existing API is a Git-backed Docker service built from `Dockerfile.api`. The primary web configuration is Git-backed and builds `Dockerfile.web` directly. Render's build-pipeline quota was exhausted at the last check, so the service can be provisioned but its Docker build cannot complete until quota is available; no paid upgrade or bypass is authorized. The existing API continues to use `Dockerfile.api` and is not recreated or switched to another source.
