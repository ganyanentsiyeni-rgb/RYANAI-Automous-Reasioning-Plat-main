# RyanAI CI/CD and GitHub Workflows

This directory contains supporting documentation snapshots. The canonical workflow definitions remain under .github/workflows/.

## Deployment policy

Netlify is the sole application hosting and deployment provider. Production deployment is manual, requires the exact current main SHA and the explicit PUSH DEPLOY confirmation, and is blocked until required CI/security checks pass.

## Core validation

- CI workflow: ../../.github/workflows/ci.yml — application, database, Docker, security and integration validation.
- Netlify release workflow: ../../.github/workflows/deploy-platforms.yml — exact-SHA release manifest, Netlify build/deploy and health verification.
- Netlify hosting contract: ../../.github/workflows/netlify-hosting-contract.yml.
- Docker build workflow: ../../.github/workflows/docker.yml — provider-independent API, web and database image validation; publishing is disabled.
- Netlify configuration: ../../netlify.toml.
- API Dockerfile: ../../Dockerfile.api and web Dockerfile: ../../Dockerfile.web — CI/local validation only.

## Governance and safety

- Docker image validation does not deploy an application.
- The three database systems remain data services, not hosting fallbacks.
- No production migration, database write, secret mutation, paid upgrade, or gate bypass is authorized by documentation alone.
- A release is successful only after the exact gated source SHA is deployed and health/readiness checks pass.
