> **Policy update — 8 December 2026:** Netlify-only static web deployment is active in the governed RyanAI release path; optional AWS/Azure definitions are separate and not selected. Render/Railway/Vercel workflows are archived as `.yml.disabled` and retained for history only. The API and persistent-workload host remain pending.

# RyanAI CI/CD and GitHub Workflows — Consolidated Document Hub

**Canonical repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Purpose:** One browsable destination for RyanAI CI, GitHub Actions, CI/CD, Docker, release governance, system architecture, patch history, and artifact documentation.

This folder consolidates the key source documents as readable snapshots and links directly to every canonical GitHub Actions workflow. The original root/docs files and `.github/workflows/` remain authoritative; these copies are for convenient discovery and should be refreshed when their source changes.

## Start here

1. [CI/CD and all workflow inventory](CI-CD_githubworkflows.md) — all discovered workflow responsibilities, CI categories, Docker pipelines, provider paths and release evidence.
2. [Docker CI toolchain](../../Dockerfile.CI) — local Docker environment for repository validation.
3. [System architecture](SYSTEM_ARCHITECTURE.md) — architecture and governance baseline.
4. [RyanAI architecture, security and patch policy](RyanAI%20architecture,%20security%20and%20patches.md).
5. [RyanAI canonical documents index](RyanAI%20Documents.md).
6. [Master RyanAI artifact register](RYANAI_ARTIFACT_REGISTER.md).
7. [Complete patch history](patches.md) — consolidated copy of the root patch log.
8. [Hosted API and web Docker deployment](../operations/docker-hosted-api-web-u2eb.md) — Render Docker runtime topology, image build contracts, exact-SHA release and health verification.

## Consolidated RyanAI source documents

| Destination file | Original source |
|---|---|
| [patches.md](patches.md) | `/patches.md` |
| [RyanAI architecture, security and patches.md](RyanAI%20architecture,%20security%20and%20patches.md) | `/RyanAI architecture, security and patches.md` |
| [RyanAI Documents.md](RyanAI%20Documents.md) | `/RyanAI Documents.md` |
| [architecture.md](architecture.md) | `/architecture.md` |
| [ARCHITECTURE.md](ARCHITECTURE.md) | `/docs/ARCHITECTURE.md` |
| [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) | System architecture copy of `/docs/ARCHITECTURE.md` |
| [RYANAI_ARTIFACT_REGISTER.md](RYANAI_ARTIFACT_REGISTER.md) | `/docs/compliance/RYANAI_ARTIFACT_REGISTER.md` |
| [RYANAI-SELF-PATCH-CI-CD.md](RYANAI-SELF-PATCH-CI-CD.md) | `/docs/engineering/RYANAI-SELF-PATCH-CI-CD.md` |
| [database-branching-cicd.md](database-branching-cicd.md) | `/docs/database-branching-cicd.md` |
| [github-actions-configuration-wiring.md](github-actions-configuration-wiring.md) | `/docs/operations/github-actions-configuration-wiring.md` |
| [release-control-plane.md](release-control-plane.md) | `/docs/release-control-plane.md` |
| [governed-production-release.md](governed-production-release.md) | `/docs/governed-production-release.md` |
| [netlify-deployment.md](netlify-deployment.md) | `/docs/netlify-deployment.md` |
| [RYANAI_CANONICAL_TOPOLOGY.md](RYANAI_CANONICAL_TOPOLOGY.md) | `/docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md` |
| [RYANAI-12-MODULE-AGENT-WORKFORCE.md](RYANAI-12-MODULE-AGENT-WORKFORCE.md) | `/docs/architecture/RYANAI-12-MODULE-AGENT-WORKFORCE.md` |
| [WORKER_EXECUTION_CONTRACT.md](WORKER_EXECUTION_CONTRACT.md) | `/docs/architecture/WORKER_EXECUTION_CONTRACT.md` |
| [TOPOLOGY_INTEGRATION_BACKLOG.md](TOPOLOGY_INTEGRATION_BACKLOG.md) | `/docs/architecture/TOPOLOGY_INTEGRATION_BACKLOG.md` |
| [main-protection-and-render-recovery.md](main-protection-and-render-recovery.md) | `/docs/operations/main-protection-and-render-recovery.md` |
| [production-migrations.md](production-migrations.md) | `/docs/operations/production-migrations.md` |
| [render-primary-railway-backup-deployment-plan.md](render-primary-railway-backup-deployment-plan.md) | `/docs/operations/render-primary-railway-backup-deployment-plan.md` |
| [DEPLOYMENT_AND_QUOTA_RUNBOOK.md](DEPLOYMENT_AND_QUOTA_RUNBOOK.md) | `/docs/DEPLOYMENT_AND_QUOTA_RUNBOOK.md` |
| [engineering-evidence-workbench.md](engineering-evidence-workbench.md) | `/docs/engineering-evidence-workbench.md` |
| [render-environment-alignment.md](render-environment-alignment.md) | `/docs/operations/render-environment-alignment.md` |
| [SHARED_ENV_VARIABLES_RENDER_RAILWAY.md](SHARED_ENV_VARIABLES_RENDER_RAILWAY.md) | `/docs/operations/SHARED_ENV_VARIABLES_RENDER_RAILWAY.md` |
| [supabase-u2eb-migration-runbook.md](supabase-u2eb-migration-runbook.md) | `/docs/operations/supabase-u2eb-migration-runbook.md` |
| [render-staging-runtime-verification.md](render-staging-runtime-verification.md) | `/docs/ops/render-staging-runtime-verification.md` |
| [DATABASE_MIGRATION_OWNERSHIP_AND_REPRODUCIBILITY.md](DATABASE_MIGRATION_OWNERSHIP_AND_REPRODUCIBILITY.md) | `/docs/operations/DATABASE_MIGRATION_OWNERSHIP_AND_REPRODUCIBILITY.md` |
| [ISSUE_435_STAGING_EXECUTION_RUNBOOK.md](ISSUE_435_STAGING_EXECUTION_RUNBOOK.md) | `/docs/ISSUE_435_STAGING_EXECUTION_RUNBOOK.md` |
| [mission-centric-operating-architecture.md](mission-centric-operating-architecture.md) | `/docs/architecture/mission-centric-operating-architecture.md` |
| [agent-architecture-execution-contract.md](agent-architecture-execution-contract.md) | `/docs/agent-architecture-execution-contract.md` |
| [ROOT_CONFIG_DEPLOYMENT_AUDIT.md](ROOT_CONFIG_DEPLOYMENT_AUDIT.md) | `/docs/ROOT_CONFIG_DEPLOYMENT_AUDIT.md` |
| [docker-hosted-api-web-u2eb.md](../operations/docker-hosted-api-web-u2eb.md) | `/docs/operations/docker-hosted-api-web-u2eb.md` |

## All canonical GitHub Actions workflows

The following links point to the actual source workflow files in `.github/workflows/`. They are not stale copied YAML files.

- [`aerial-ai-ran.yml`](../../.github/workflows/aerial-ai-ran.yml)
- [`agent-regression.yml`](../../.github/workflows/agent-regression.yml)
- [`ai-inspector-audit.yml`](../../.github/workflows/ai-inspector-audit.yml)
- [`apisec-scan.yml`](../../.github/workflows/apisec-scan.yml)
- [`aws.yml`](../../.github/workflows/aws.yml)
- [`azure-kubernetes-service-kustomize.yml`](../../.github/workflows/azure-kubernetes-service-kustomize.yml)
- [`benchmark-contracts.yml`](../../.github/workflows/benchmark-contracts.yml)
- [`benchmark-gate-evidence.yml`](../../.github/workflows/benchmark-gate-evidence.yml)
- [`build.yml`](../../.github/workflows/build.yml)
- [`c-cpp.yml`](../../.github/workflows/c-cpp.yml)
- [`ci-cd.yml`](../../.github/workflows/ci-cd.yml)
- [`ci-execution-completeness.yml`](../../.github/workflows/ci-execution-completeness.yml)
- [`ci.yml`](../../.github/workflows/ci.yml)
- [`codacy.yml`](../../.github/workflows/codacy.yml)
- [`codeql.yml`](../../.github/workflows/codeql.yml)
- [`config.yml`](../../.github/workflows/config.yml)
- [`container-security.yml`](../../.github/workflows/container-security.yml)
- [`copilot-setup-steps.yml`](../../.github/workflows/copilot-setup-steps.yml)
- [`database.yml`](../../.github/workflows/database.yml)
- [`dependency-hardening-experiment.yml`](../../.github/workflows/dependency-hardening-experiment.yml)
- [`dependency-review.yml`](../../.github/workflows/dependency-review.yml)
- [`dependency-tar-compat-experiment.yml`](../../.github/workflows/dependency-tar-compat-experiment.yml)
- [`deploy-aws-ecs.yml`](../../.github/workflows/deploy-aws-ecs.yml)
- [`deploy-azure-aks.yml`](../../.github/workflows/deploy-azure-aks.yml)
- [`deploy-platforms.yml`](../../.github/workflows/deploy-platforms.yml)
- [`deploy-railway.yml.disabled`](../../.github/workflows/deploy-railway.yml.disabled)
- [`deploy-render.yml.disabled`](../../.github/workflows/deploy-render.yml.disabled)
- [`deploy-render-u2eb-docker.yml.disabled`](../../.github/workflows/deploy-render-u2eb-docker.yml.disabled)
- [`desktop-build.yml`](../../.github/workflows/desktop-build.yml)
- [`docker-build.yml`](../../.github/workflows/docker-build.yml)
- [`docker-publish.yml`](../../.github/workflows/docker-publish.yml)
- [`docker.yml`](../../.github/workflows/docker.yml)
- [`docs.yml`](../../.github/workflows/docs.yml)
- [`enforce-main-protection.yml`](../../.github/workflows/enforce-main-protection.yml)
- [`env-contract-check.yml`](../../.github/workflows/env-contract-check.yml)
- [`exceljs-removal-experiment.yml`](../../.github/workflows/exceljs-removal-experiment.yml)
- [`fortify.yml`](../../.github/workflows/fortify.yml)
- [`frontend-gate.yml`](../../.github/workflows/frontend-gate.yml)
- [`generator-generic-ossf-slsa3-publish.yml`](../../.github/workflows/generator-generic-ossf-slsa3-publish.yml)
- [`github-workflow-maintainer.yml`](../../.github/workflows/github-workflow-maintainer.yml)
- [`google.yml`](../../.github/workflows/google.yml)
- [`greetings.yml`](../../.github/workflows/greetings.yml)
- [`guarded-render-api-source-repair.yml.disabled`](../../.github/workflows/guarded-render-api-source-repair.yml.disabled)
- [`human-pr-approval.yml`](../../.github/workflows/human-pr-approval.yml)
- [`jarvis-staging-smoke.yml`](../../.github/workflows/jarvis-staging-smoke.yml)
- [`main.yml`](../../.github/workflows/main.yml)
- [`migrate-production.yml`](../../.github/workflows/migrate-production.yml)
- [`mobile-app.yml`](../../.github/workflows/mobile-app.yml)
- [`native-engine.yml`](../../.github/workflows/native-engine.yml)
- [`native-toolchain-isolation.yml`](../../.github/workflows/native-toolchain-isolation.yml)
- [`node24-native-toolchain-verification.yml`](../../.github/workflows/node24-native-toolchain-verification.yml)
- [`pagerduty-contract.yml`](../../.github/workflows/pagerduty-contract.yml)
- [`performance.yml`](../../.github/workflows/performance.yml)
- [`phonelink-android.yml`](../../.github/workflows/phonelink-android.yml)
- [`prisma-breaking-changes-check.yml`](../../.github/workflows/prisma-breaking-changes-check.yml)
- [`prisma-pgvector-upgrade.yml`](../../.github/workflows/prisma-pgvector-upgrade.yml)
- [`production-release.yml`](../../.github/workflows/production-release.yml)
- [`provider-verification.yml`](../../.github/workflows/provider-verification.yml)
- [`python-package-conda.yml`](../../.github/workflows/python-package-conda.yml)
- [`quant-paper-reconciliation-db.yml`](../../.github/workflows/quant-paper-reconciliation-db.yml)
- [`realtime-voice-live.yml`](../../.github/workflows/realtime-voice-live.yml)
- [`release.yml`](../../.github/workflows/release.yml)
- [`render-autodeploy-lockdown.yml.disabled`](../../.github/workflows/render-autodeploy-lockdown.yml.disabled)
- [`render-blueprint-validation.yml.disabled`](../../.github/workflows/render-blueprint-validation.yml.disabled)
- [`render-staging-db-migration.yml.disabled`](../../.github/workflows/render-staging-db-migration.yml.disabled)
- [`ryanai-30m-health-monitor.yml`](../../.github/workflows/ryanai-30m-health-monitor.yml)
- [`ryanai-self-patch-audit.yml`](../../.github/workflows/ryanai-self-patch-audit.yml)
- [`sbom.yml`](../../.github/workflows/sbom.yml)
- [`scoped-ws-security-remediation.yml`](../../.github/workflows/scoped-ws-security-remediation.yml)
- [`secret-scan.yml`](../../.github/workflows/secret-scan.yml)
- [`security.yml`](../../.github/workflows/security.yml)
- [`smoke-test.yml`](../../.github/workflows/smoke-test.yml)
- [`staging-migration-validation.yml`](../../.github/workflows/staging-migration-validation.yml)
- [`stale.yml`](../../.github/workflows/stale.yml)
- [`summary.yml`](../../.github/workflows/summary.yml)
- [`supabase-migrations.yml`](../../.github/workflows/supabase-migrations.yml)
- [`supply-chain-provenance.yml`](../../.github/workflows/supply-chain-provenance.yml)
- [`triage.yml`](../../.github/workflows/triage.yml)
- [`update-patch-log.yml`](../../.github/workflows/update-patch-log.yml)

## Important operating boundaries

- A Docker image build is not a deployment and does not prove live host connectivity.
- Build CI placeholders are isolated test values, never runtime host configuration.
- Local Docker Compose databases remain isolated from U2EB, staging and production hosted databases.
- Vite public API URL values must be injected at web build time unless a verified runtime-config mechanism is used.
- The exact candidate SHA must pass required CI/security checks before governed release.
- The published image digest must be the same artifact deployed by the provider.
- No production migration, database write, secret mutation, paid upgrade, gate bypass, or deployment is authorized by this documentation.
- Snapshot copies must be refreshed from their original source paths when those sources change.

## Inventory counts

- 79 indexed GitHub workflow YAML files linked above.
- 1 Docker CI toolchain Dockerfile at repository root.
- 1 workflow inventory document, also available as [CI-CD_githubworkflows.md](CI-CD_githubworkflows.md).
- 30+ consolidated system, architecture, patch, artifact, database, release, and deployment documents in this hub.
