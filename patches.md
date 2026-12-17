# RyanAI Patch Log — Netlify-only release boundary

## 2026-12-11 — Hosting removal and release-path consolidation

- Removed retired application-hosting workflow archives, manifests, ignore files, deployment scripts, runtime-sync jobs, and staging migration helpers.
- Removed the obsolete hosting SDK from the root dependency manifest and lockfile.
- Consolidated the application release path on Netlify with exact-current-main SHA validation, explicit PUSH DEPLOY authorization, immutable release evidence, and post-deployment health/readiness checks.
- Kept API and web Dockerfiles as provider-independent CI/local Compose build validation only.
- Removed retired hosting endpoints from environment examples, OAuth guidance, monitoring configuration, test fixtures, and operational documentation.
- Removed retired provider-specific deployment history from current architecture and release runbooks.
- Preserved database migration history and checksums; production migrations remain separate from application deployment and require their own explicit authorization.
- Added repository-wide validation to prevent retired hosting references from returning to tracked files.

## Release evidence boundary

A workflow dispatch is not a deployment. A queued run, successful build, or generated artifact is not proof of production readiness. Record the exact source SHA, Netlify deployment identity, runtime health, and readiness result before marking a release complete.

## Database and runtime boundary

Supabase, Neon, and MongoDB remain data services. Docker image builds are validation artifacts. No application startup migration is permitted, and production data changes remain separately gated.
