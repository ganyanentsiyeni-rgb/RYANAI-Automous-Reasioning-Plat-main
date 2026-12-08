# RyanAI U2EB hosted API and web — Docker image release

## Objective

Run the new U2EB API and web services as Docker containers built from the same exact, CI/security-approved RyanAI commit. GitHub Actions builds and scans the images, publishes them to GHCR, and Render pulls immutable image digests. Render does not build either new image, avoiding the exhausted Render build-pipeline quota.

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

### 1. PREPARE IMAGE

The manual workflow requires the exact current 40-character main SHA, all canonical CI/security and required commit-status checks passing on that SHA, and the PREPARE IMAGE selection.

It then:
1. Checks whether Render already has the private GHCR credential ryanai-ghcr-read.
2. If missing, creates it using the GitHub Actions secret GHCR_READ_TOKEN (a GitHub PAT with read:packages); the token is never printed or committed.
3. Builds Dockerfile.api and Dockerfile.web for linux/amd64.
4. Publishes the U2EB tag and immutable SHA tag for both images.

### 2. Provision and approve the Render Blueprint

After PREPARE IMAGE succeeds, plan render.docker-web.yaml against the canonical repository and U2EB environment. Review the exact two new image-backed services and their environment references. Applying the plan requires explicit approval. Existing services and databases must remain intact.

The Render workspace currently has no ryanai-ghcr-read registry credential; the initial Blueprint plan was rejected for that reason. The preparation workflow must create the credential before the plan is retried. Render's credential API may also require payment information to be configured; this is not a request to upgrade to a paid service plan.

### 3. PUSH DEPLOY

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
