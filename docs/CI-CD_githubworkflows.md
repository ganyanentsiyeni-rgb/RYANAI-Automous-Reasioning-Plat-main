# RyanAI CI/CD and GitHub Actions

Netlify is the sole application hosting and deployment target. This document indexes the current release controls; canonical workflow definitions remain in .github/workflows/.

## Required validation

- .github/workflows/ci.yml — application, database, Docker, security and integration CI.
- .github/workflows/ci-cd.yml — reusable exact-SHA candidate validation.
- .github/workflows/deploy-platforms.yml — manually dispatched Netlify full-stack release.
- .github/workflows/netlify-hosting-contract.yml — Netlify configuration contract.
- .github/workflows/docker.yml — provider-independent API, web and database image validation; no image publishing.
- netlify.toml — Netlify build, Functions and routing configuration.
- Dockerfile.api and Dockerfile.web — local Compose and CI validation only.

## Release requirements

1. Candidate must be the exact current main SHA.
2. Required CI, security, database, Docker, SBOM and provenance checks must pass for that SHA.
3. Release requires the explicit PUSH DEPLOY confirmation.
4. The immutable release manifest must identify Netlify as the only application deployment target.
5. The Netlify build, deployment and health/readiness checks must succeed before release completion is recorded.

Docker build success is not proof of a live deployment. Production database migrations remain separately gated and must not run automatically at application startup.
