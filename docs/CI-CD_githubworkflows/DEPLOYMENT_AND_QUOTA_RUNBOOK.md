<!-- Consolidated copy from `docs/DEPLOYMENT_AND_QUOTA_RUNBOOK.md`; source remains authoritative. -->

# Render and Railway deployment runbook

## Deployment defaults

- **Render** is the default frontend and web/API delivery provider.
- **Railway** is the default Docker and persistent-workload provider.
- The sole canonical source repository is `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`.
- The former `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main` source is invalid for RyanAI and must never be used. The account is suspended; any provider still linked to it is blocked from deployment until its source is explicitly reconciled to the canonical repository.
- Vercel is the third required deployment provider (minimum priority); it is not optional or unsupported.

## Render

The repository Blueprint defines `ryanai-web` (static Vite frontend), `ryanai-api` (Docker API using `Dockerfile.api`), and `ryanai-redis` (private Oregon key-value service).

Before enabling any Render deployment:
1. Verify the service is connected to the official repository and intended branch.
2. Keep pull-request previews isolated from production services.
3. Verify the static build publishes `dist` and points `VITE_API_BASE_URL` at the approved HTTPS API origin.
4. Verify the API Dockerfile, `/health` route, database pooler hostname, Redis connectivity, and system CA trust.
5. Keep automatic deployment disabled until exact-head CI/security checks and staging smoke tests pass.
6. Do not apply a Blueprint diff that creates or modifies production resources without separate approval.

The Render pull-request workflow is staging-only. It requires an explicit `STAGE` confirmation, an open PR whose head is the exact commit, all required CI/security checks completed successfully, a separately named `ryanai-staging` service, and an explicit isolation confirmation. It never updates or deploys the production Render services.

## Railway

Railway is a required deployment provider and persistent-workload platform, with Render prioritized first and Railway second. Use only the canonical GitHub repository above. Use a dedicated, demonstrably isolated staging project/environment first; never repurpose an unrelated project or production environment as staging.

Before Railway can deploy:
1. Confirm the Railway account identity is `ganyane.ntsiyeni@gmail.com`.
2. Create or verify a dedicated staging project/environment linked to `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`; reject any source linked to the suspended former account.
3. Configure the API service to build from `Dockerfile.api` and use `/health`.
4. Keep staging data, variables, storage, and networking isolated from production.
5. Run exact-commit CI/security checks and staging health/smoke tests.
6. Do not configure a production deployment target in the PR staging workflow.

**Live source blocker recorded 2026-11-29:** the inspected Railway production `ryanai-api` service was linked to `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`, not the canonical repository. That source is disqualified. Do not build, redeploy, or promote from it. Railway provider access returned an insufficient-role error during follow-up inspection, so no live source relink or staging verification is claimed. The owner must reconcile the service source to the canonical repository and verify the exact commit before any authorized release.

The Railway pull-request workflow is staging-only. It requires an explicit `STAGE` confirmation, an open PR whose head is the exact commit, all named CI/security checks completed successfully, and a separate Railway staging project, service, and environment with an explicit isolation confirmation. It explicitly refuses to use the existing unrelated Railway project. Queued, skipped, cancelled, missing, or failed checks are not passes.

## Approval and safety

- Production deployment is a three-provider release: Render (priority 1), Railway (priority 2), Vercel (priority 3/minimum). Each provider is attempted independently only after every required CI/security check passes on the exact current-main SHA and the user explicitly authorizes `PUSH DEPLOY`.
- No production database migration without separate approval.
- No secret creation, modification, rotation, or disclosure in a repair PR.
- No paid plan changes.
- No auto-merge or bypass of human review.
- No provider may build from the suspended former repository or from an unverified source connection.
- Staging/preview deployment is allowed only when the target is demonstrably isolated and the exact commit is approved for that staging test.
- Verify the exact deployed SHA and runtime health independently after each approved deployment.
