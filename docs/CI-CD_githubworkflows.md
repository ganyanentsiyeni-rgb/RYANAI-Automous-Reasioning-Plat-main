> **Owner policy update — 8 December 2026:** Netlify is the only active deployment target (static web). The API and persistent-workload host remain unselected. Render, Railway and Vercel deployment errors are historical provider outcomes, not Docker/application CI failures. Their deployment, repair, migration, auto-deploy and runtime-secret-sync workflows are archived with a `.disabled` suffix and are not executable GitHub Actions workflows. External provider status contexts are not required release contexts. Legacy provider instructions below are retained for audit history only; do not use them as execution runbooks.

# RyanAI Docker CI, CI/CD and GitHub Workflows Inventory

**Repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Inventory date:** 2026-12-08  
**Scope:** GitHub Actions workflow definitions, CI checks, CI/CD/release pipelines, Docker build/scan/publish paths, database validation/migration paths, and hosting-provider deployment paths.

> This is an inventory of workflow definitions and their intended responsibilities. A workflow existing in the repository does not prove that it ran, passed, deployed, or reached a healthy runtime. Verify the exact commit SHA, workflow run, job result, artifact/image digest, provider deployment, and live health separately.

## 1. Executive findings

1. The indexed workflow inventory contains **79 workflow files** under `.github/workflows/`.
2. The repository has distinct application CI, database validation, Docker image build, container security, image publication, release gating, and provider deployment workflows. They are not interchangeable.
3. `.github/workflows/docker-build.yml` and `.github/workflows/docker.yml` include build/validation paths. The Docker build workflow deliberately uses reserved `.invalid` endpoints for CI builds. Those builds validate packaging/build contracts, **not live host connectivity**.
4. `.github/workflows/docker-publish.yml` is a separately gated manual image-publish path. `.github/workflows/ci-cd.yml` also has a build/publish job and is reusable by the governed deployment workflow. Publishing an image is not the same as deploying it or proving it is running.
5. `.github/workflows/deploy-platforms.yml` is the explicit Netlify-only Push Deploy orchestrator. It requires a full candidate SHA and the explicit `PUSH DEPLOY` selection, then runs exact-SHA CI/security gates and provider jobs. It is not an automatic deployment merely because CI passed.
6. The local `docker-compose.yml` contract is for local containers and local database/cache services. It must remain isolated from hosted production databases. Hosted API/web URLs must be configured explicitly in a hosted deployment/build contract; do not replace local database URLs with production URLs.
7. Vite frontend values such as `VITE_API_BASE_URL` are compiled into the web bundle at build time. Passing the API URL only when starting a static web container will not rewrite an already-built bundle unless a runtime-config mechanism is implemented.
8. Docker CI must be run on the same candidate SHA as the release candidate, and its outputs must be tied to an immutable image digest. A green Docker build using placeholder endpoints is not evidence that the new API and web deployment is configured correctly.

## 2. Docker CI toolchain

### `Dockerfile.CI`

A dedicated local CI toolchain image is provided alongside the production/runtime Dockerfiles. It contains Node 24, npm, Python 3, PostgreSQL client tools, Git, jq, OpenSSL, Docker CLI, and Docker Compose plugin. It installs the root locked dependencies and standalone MCP/workflow-worker dependencies.

Build it from the repository root:

```bash
docker build --file Dockerfile.CI --tag ryanai-ci:local .
```

Run the default application validation:

```bash
docker run --rm ryanai-ci:local
```

Run a focused repository check:

```bash
docker run --rm ryanai-ci:local npm run workflow:validate
```

To let the container use the host Docker daemon for Compose config/build operations, mount the host Docker socket (Linux example):

```bash
docker run --rm \
  -v /var/run/docker.sock:/var/run/docker.sock \
  ryanai-ci:local docker compose --file docker-compose.yml config --quiet
```

On Windows, use Docker Desktop's supported socket/pipe integration; do not assume the Linux socket path exists inside a Windows container.

**Boundary:** `Dockerfile.CI` is a local CI toolchain, not a self-hosted GitHub Actions runner. GitHub Actions still owns workflow triggers, hosted runners, secrets, check contexts, approvals, artifacts, attestations, and deployment orchestration. It does not automatically run every GitHub workflow inside this image.

## 3. Exact-SHA topology artifact bundle (ART-801)

`Dockerfile.ryanai_artifact` is the canonical export build for the complete container-topology artifact set. It builds API/server and Studio worker outputs, the static web output, and validates the standalone MCP package, then packages:

- API/Comms/Studio worker build outputs and runtime source assets.
- Vite static web build output using reserved `.invalid` API/Comms/Supabase endpoints; it must be rebuilt with authorized production environment values before any Netlify deployment.
- MCP server sources, package manifests and lockfile.
- All committed primary Prisma, Audiobook Prisma and Supabase SQL migration files.
- Dockerfiles, Compose, Netlify static-site configuration and the canonical stack manifest.
- Architecture/topology documentation, artifact register, provider matrix, supply-chain workflows, workload identity registry, zero-trust policy, privacy and incident runbooks.

The Docker CI matrix also builds each canonical Dockerfile target without publishing it, including the standalone Studio Worker and explicit migration-runner image. The obsolete duplicate `Dockerfile.mcp_server` image path is retired. The export emits `ryanai-artifact-manifest.json` and `SHA256SUMS`. The manifest binds every packaged file to the exact checked-out source SHA and records migration counts.

The `artifact-bundle` job in `.github/workflows/docker-build.yml` uses Buildx local export and uploads the verified directory as a 14-day GitHub Actions artifact. It has read-only repository permissions, uses reserved `.invalid` frontend endpoints, does not publish an image, and does not invoke any hosting provider.

**Migration boundary:** all migration files are packaged and inventoried with policy `package-only-no-apply`. No SQL is executed, no hosted migration ledger is modified, no hosted data is copied, and no database is mutated. The root `Dockerfile` `migrate` target remains a separate explicitly invoked migration runner; it is not part of the artifact export.

## 3. CI and CI/CD pipeline map

### A. Application validation pipeline

`push / pull_request / workflow_dispatch` → `ci.yml` → validation, standalone subprojects, disposable integration services, PostgreSQL compatibility, Supabase/Prisma checks, provider-neutral Docker/Netlify validation → exact-SHA checks.

The main CI workflow includes:
- Typecheck, lint, test, build, application validation.
- Docker Compose configuration validation with ephemeral credentials.
- Runtime/toolchain preflight and standalone MCP/workflow worker checks.
- Integration and end-to-end checks using disposable local services.
- Database and migration contract checks.
- Frontend build contract and bundle checks using a reserved CI API URL.
- Workflow syntax/contract validation and deployment-readiness audits.
- Read-only Render API source/config audit job.

### B. Database validation pipeline

`database.yml` and related workflows validate schema/migration contracts and disposable databases. The relevant workflows include:
- `database.yml`
- `supabase-migrations.yml`
- `staging-migration-validation.yml`
- `render-staging-db-migration.yml.disabled`
- `prisma-breaking-changes-check.yml`
- `prisma-pgvector-upgrade.yml`
- `migrate-production.yml` (manual, production migration workflow)
- `quant-paper-reconciliation-db.yml`

These workflows have different scopes. Disposable migration replay is not a production migration. Production/shared database changes remain separately gated and must not be triggered by a generic Docker build or local Compose startup. Preserve hosted database data and the repository database contract.

### C. Docker image pipeline

`Dockerfile(s)` → `docker-build.yml` / `docker.yml` / `container-security.yml` → image scan → optional/manual publish → immutable digest evidence → release manifest → provider deployment.

Important distinctions:
- Build-only CI uses reserved placeholder endpoints; it is not a live-host smoke test.
- Container security builds images for scanning and enforces HIGH/CRITICAL vulnerability policy.
- `docker-publish.yml` is a separate manual API image publishing workflow.
- `docker.yml` has build/scan and a separately gated publishing job.
- `ci-cd.yml` is a reusable/manual container build and publish workflow.
- SBOM/provenance workflows produce supply-chain evidence. A repository SBOM is not automatically an attestation for a published container image digest.
- The release path must bind the exact candidate SHA to the built image digest, then deploy that same digest. Rebuilding independently on each provider weakens artifact identity.

### D. Governed multi-provider release pipeline

`workflow_dispatch` on `main` with exact `commit_sha` and explicit `PUSH DEPLOY` → reusable `ci-cd.yml` validation/build path → exact-SHA CI/security/status gate → immutable release manifest/artifact gate → provider jobs.

Provider jobs represented in the repository include:
- Render
- Railway
- Netlify
- Optional AWS ECS
- Optional Azure AKS
- Optional Google Kubernetes Engine

The explicit deployment workflows `deploy-render-u2eb-docker.yml.disabled`, `deploy-platforms.yml`, `deploy-render.yml.disabled`, `deploy-railway.yml.disabled`, `deploy-aws-ecs.yml`, and `deploy-azure-aks.yml` are separate provider-specific entry points. The U2EB Docker workflow requires the exact current main SHA and all canonical checks. `PREPARE IMAGE` builds and publishes both API and web Docker images to private GHCR and ensures the Render pull credential exists; after the image-backed Blueprint is provisioned, `PUSH DEPLOY` deploys the new API by immutable digest, requires `/readyz` to confirm a successful durable AgentRun queue claim, then rebuilds the web image with the new API URL and deploys its immutable digest. The existing Git-backed API and static web remain fallbacks. It must not bypass the governed release path for production. Optional provider workflows are not proof that those providers are configured or currently deployed.

### E. Web/API host configuration

- API: the new U2EB image-backed API canary is built from `Dockerfile.api` and pulled from GHCR by immutable digest; the existing Git-backed `ryanai-api-u2eb` remains a fallback.
- Web: the new U2EB nginx web runtime is built from `Dockerfile.web` and pulled from GHCR by immutable digest; the existing `ryanai-web-u2eb` static site remains a fallback.
- Docker Compose: local developer stack; local Postgres/Redis/Mongo services and local named volumes remain local.
- Railway: fallback only after its service source is bound to the canonical repository and its deployment is verified.
- Netlify: represented in the governed provider workflow and repository configuration; verify the site/build settings and deploy evidence before calling it active.
- Never bake API keys, database credentials, Supabase service-role keys, or private provider tokens into Docker build args or image layers. Only public browser-safe values belong in frontend build args.

## 4. Complete GitHub workflow inventory (78 files)

The list below is the repository's indexed `.github/workflows/` inventory at the date above. The group labels describe primary purpose; some workflows span multiple categories.

### Core application CI, build, and verification
- `ci.yml` — main application CI: validation, typecheck/lint/test/build, integration, database contracts, frontend contracts, and provider-neutral Docker/Netlify checks.
- `ci-execution-completeness.yml` — checks that required CI contexts actually execute on the exact candidate SHA.
- `ci-cd.yml` — reusable/manual container build and publish pipeline.
- `main.yml` — manual CI/CD pipeline wrapper.
- `build.yml` — manual build workflow.
- `config.yml` — configuration validation.
- `docs.yml` — API specification/documentation validation.
- `frontend-gate.yml` — frontend verification gate.
- `agent-regression.yml` — Agent API regression checks.
- `aerial-ai-ran.yml` — Aerial AI-RAN contract checks.
- `ai-inspector-audit.yml` — AI Inspector and audit workflow.
- `benchmark-contracts.yml` — offline benchmark contract tests.
- `benchmark-gate-evidence.yml` — benchmark gate evidence contracts.
- `pagerduty-contract.yml` — PagerDuty maintenance-manager contract tests.
- `smoke-test.yml` — manually dispatched production/preview smoke tests.
- `node24-native-toolchain-verification.yml` — Node 24 native toolchain verification.
- `native-toolchain-isolation.yml` — native toolchain isolation verification.
- `native-engine.yml` — Rust/C++ native engine CI.
- `c-cpp.yml` — native C/C++ smoke test.
- `python-package-conda.yml` — Python core syntax checks.
- `mobile-app.yml` — mobile app validation.
- `phonelink-android.yml` — PhoneLink Android companion build.
- `desktop-build.yml` — Tauri desktop installer build.
- `performance.yml` — manually dispatched API performance benchmark.
- `realtime-voice-live.yml` — opt-in live voice smoke test.
- `provider-verification.yml` — isolated, manual provider verification.
- `jarvis-staging-smoke.yml` — manually dispatched Jarvis staging bridge smoke test.
- `env-contract-check.yml` — names-only environment contract validation.

### Database, schema, migration, and data integrity
- `database.yml` — database schema and migration validation.
- `supabase-migrations.yml` — disposable Supabase migration replay and authorization checks.
- `staging-migration-validation.yml` — staging Prisma fresh-install migration validation.
- `render-staging-db-migration.yml.disabled` — guarded Render staging database migration.
- `migrate-production.yml` — manually dispatched production database migration workflow.
- `prisma-breaking-changes-check.yml` — Prisma schema breaking-change guard.
- `prisma-pgvector-upgrade.yml` — disposable Prisma/pgvector upgrade test.
- `quant-paper-reconciliation-db.yml` — quant paper reconciliation database fixtures.

### Docker, container security, SBOM, and supply chain
- `docker-build.yml` — Docker Compose validation and Docker image build validation.
- `docker.yml` — Docker image build, image scans, and separately gated publishing.
- `docker-publish.yml` — manual API image publishing workflow.
- `container-security.yml` — Trivy container image vulnerability scan and SARIF reporting.
- `sbom.yml` — SPDX and CycloneDX SBOM generation.
- `supply-chain-provenance.yml` — SBOM, dependency audit, exact-SHA evidence, and provenance attestation.
- `generator-generic-ossf-slsa3-publish.yml` — SLSA generic provenance generator.
- `release.yml` — release management.
- `dependency-review.yml` — pull-request dependency review.
- `dependency-hardening-experiment.yml` — isolated dependency-hardening compatibility experiment.
- `dependency-tar-compat-experiment.yml` — isolated dependency tar compatibility experiment.
- `exceljs-removal-experiment.yml` — ExcelJS removal compatibility experiment.
- `scoped-ws-security-remediation.yml` — scoped ws security remediation workflow.

### Security, code scanning, and governance
- `security.yml` — filesystem/container and dependency security scans.
- `codeql.yml` — JavaScript/TypeScript and Python CodeQL analysis.
- `secret-scan.yml` — TruffleHog secret scan.
- `codacy.yml` — Codacy security scan.
- `fortify.yml` — manually dispatched Fortify AST scan.
- `apisec-scan.yml` — APIsec scan.
- `human-pr-approval.yml` — single-owner release gate.
- `enforce-main-protection.yml` — manually dispatched main branch protection enforcement.
- `github-workflow-maintainer.yml` — scheduled/manual GitHub workflow maintenance.
- `ryanai-self-patch-audit.yml` — scheduled/manual read-only RyanAI self-patch CI/CD audit.

### Hosting, deployment, and release orchestration
- `deploy-platforms.yml` — governed Netlify-only Push Deploy orchestrator, including exact-SHA gates and release manifest flow.
- `deploy-render.yml.disabled` — manually dispatched Render staging API deployment.
- `deploy-render-u2eb-docker.yml.disabled` — exact-SHA, explicit `PUSH DEPLOY` workflow for the U2EB Docker API and web services.
- `deploy-railway.yml.disabled` — manually dispatched Railway staging API deployment.
- `deploy-aws-ecs.yml` — manually dispatched AWS ECS staging deployment.
- `deploy-azure-aks.yml` — manually dispatched Azure AKS staging deployment.
- `aws.yml` — optional AWS ECS deployment.
- `azure-kubernetes-service-kustomize.yml` — optional Azure Kubernetes Service deployment.
- `google.yml` — Google Kubernetes Engine build/deploy workflow.
- `production-release.yml` — governed production release workflow.
- `render-blueprint-validation.yml.disabled` — Render Blueprint static/schema validation.
- `guarded-render-api-source-repair.yml.disabled` — guarded, manual Render API source repair workflow.

### Repository automation and issue/project maintenance
- `stale.yml` — scheduled/manual stale issue and PR cleaner.
- `triage.yml` — issue/PR triage and auto-labeler.
- `summary.yml` — issue summary automation.
- `update-patch-log.yml` — update patch log after merged PR.
- `greetings.yml` — GitHub greeting automation.
- `copilot-setup-steps.yml` — Copilot environment setup steps.
- `ryanai-30m-health-monitor.yml` — scheduled/manual 30-minute health monitor.

**Inventory note:** the 78 filenames above are the indexed workflow set discovered for this snapshot. Re-run a repository tree inventory in CI to detect newly added or renamed workflows; this document is a snapshot and must be updated when workflow files change.

## 5. Deployment truth table and evidence required

| Stage | What success proves | What it does not prove |
|---|---|---|
| YAML/workflow validation | Workflow files parse and satisfy repository contracts | Jobs ran or passed |
| Application CI | The selected code/test/build checks passed on a SHA | Hosted services are configured |
| Docker image build | The Docker target can be built with supplied build args | Real API/database connectivity or healthy deployment |
| Container security scan | Scanned image passed configured vulnerability policy | Correct runtime configuration |
| Image publish | An image was pushed to a registry | Provider deployed that digest |
| Release gate | Exact-SHA and approval conditions passed | Provider health after rollout |
| Provider deploy | Provider reports deployment action completed | API/web endpoints are healthy and using correct dependencies |
| Runtime smoke/health | The tested endpoint responded at that time | Long-term reliability or data/schema parity |

For a real API/web release, retain all of:
1. Full candidate Git SHA.
2. Successful required CI/security check contexts on that exact SHA.
3. Docker build logs and immutable API/web image digests (where image deployment is used).
4. The public, non-secret host configuration used for the build/deploy.
5. Provider deployment ID and deployed SHA/image digest.
6. API liveness/readiness evidence and web smoke-test evidence.
7. Database target identity (host/project reference only; never credentials) and schema-contract evidence for the intended environment.
8. Rollback target and previous known-good deployment reference.

## 6. Required Docker-to-host release alignment

For U2EB, the governed prebuilt Docker image path is:

```text
Canonical main candidate SHA
        |
        v
Exact-SHA CI + security gate + explicit PUSH DEPLOY
        |
        v
GitHub Actions builds Dockerfile.api and Dockerfile.web from that same SHA and publishes both GHCR images
        |
        v
Deploy API digest; require /readyz AgentRun claim; then deploy web digest and verify /health + /
```

GHCR publication is required for both U2EB image-backed API and web services. Render pulls immutable digests and does not build either image. The new API inherits DATABASE_URL, Supabase, Redis, MCP and CORS settings from the existing API service, keeps Comms/scheduler/alerts disabled, and must pass /readyz with a successful durable AgentRun queue claim before web deploy. Existing Git-backed API and static web remain fallbacks. The startup database guard fails closed if the database binding or required schema is wrong; no migrations are run.

The broader multi-provider target architecture is:

```text
Canonical main candidate SHA
        |
        v
GitHub application CI + database CI + security CI
        |
        v
Dockerfile.api + Dockerfile.web build from the same SHA
        |
        v
Container vulnerability scan + SBOM + provenance
        |
        v
GHCR immutable API + web image publication (required for U2EB image-backed runtimes)
        |
        v
Exact-SHA release gate + explicit PUSH DEPLOY authorization
        |
        v
Existing Render API Docker image `deploy_only` restart + image-backed web digest deployment
        |
        +---- Railway fallback only after canonical repo binding
        |
        +---- Netlify web provider path when site configuration is verified
        |
        v
Health/readiness + web smoke tests + deployed SHA/digest evidence
```

The U2EB API and web services are image-backed: GitHub Actions builds both Dockerfiles from the exact SHA and Render pulls immutable digests. This avoids Render's exhausted build-pipeline quota. The API canary inherits the existing API's database and service environment, but the startup guard validates the database target; the workflow requires /readyz to confirm a successful AgentRun queue claim before deploying web. Comms, scheduler and alerts remain disabled on the canary; the existing API, static web and separate Comms service remain fallbacks. No migrations or data writes are part of this release.

### Docker runtime modes

- **Local mode:** `docker-compose.yml` uses local database/cache services and local volumes. Keep it isolated and safe for developer work.
- **Hosted API mode:** configure the API container with the explicitly approved hosted service endpoints and environment-specific secrets at runtime. Never put secrets into Docker build args or image layers.
- **Hosted web mode:** pass the verified public API base URL and public Supabase settings at web build time, or implement a tested runtime-config mechanism. Do not use `.invalid`, localhost, or a stale API URL in a release bundle.
- **CI mode:** use deterministic placeholders and disposable databases only where the workflow explicitly intends offline/isolated validation. CI placeholders must never be promoted as production configuration.

## 7. Known operational gaps to close

- Confirm the new API and web deployment candidate SHA, provider deployment IDs, and whether the deployment consumed Docker images or provider-native source builds.
- Make the hosted API base URL a single, validated release input shared by the web build, Docker image build, and deployment smoke tests.
- Ensure the web build is rebuilt with the verified API URL; a runtime environment variable alone does not change an already-built Vite bundle.
- Make Docker image build and scan required exact-SHA release producers, not optional checks that can be absent while release proceeds.
- Bind the published API/web image digests into the immutable release manifest and deploy those exact digests.
- Verify Render's current API and web service source, branch, build command/Dockerfile, health check, environment target, and deployment SHA.
- Rebind Railway only after confirming the canonical repository source; preserve its attached volumes and existing data.
- Verify Netlify site identity, build settings, public API URL, and deployed commit before treating it as an active web target.
- Verify U2EB, staging, and production database schema contracts through controlled CI/deployment workflows. Do not substitute the local `Dockerfile.database` image for hosted databases or execute migrations at container startup.
- Add an automated workflow inventory check so the documentation cannot silently fall behind `.github/workflows/`.

## 8. Safety and governance invariants

- No production deploy from a retired/incorrect repository.
- No deploy based solely on a green image build.
- No release unless the exact candidate SHA satisfies required CI/security checks and the explicit release authorization.
- No paid-plan upgrade, CI gate bypass, or branch protection weakening as a workaround.
- No database migration or write as a side effect of Docker startup, CI image build, or a documentation inventory.
- Never expose secrets in logs, image layers, build args, artifacts, or this inventory.
- Keep local Compose databases separate from U2EB, staging, and production hosted databases.


## 9. Render auto-deploy lockdown workflow

`.github/workflows/render-autodeploy-lockdown.yml.disabled` is a manual, settings-only control-plane workflow. It requires the exact current `main` SHA and an explicit `DISABLE AUTO DEPLOY` selection, then sets `autoDeployTrigger: off` on the nine inventoried RyanAI Render services and reads each service back to verify the setting. It does not call the Render deploy endpoint, build images, deploy services, change environment variables, or modify databases. Run it only after the PR is merged and its exact-SHA CI/security checks have passed. The explicit GitHub Actions release workflows remain responsible for deployments.
