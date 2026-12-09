# RyanAI Docker Hosting Boundary

**Status:** Permanent repository governance rule  
**Scope:** Docker images, Compose topology, Docker build/validation workflows, and the database contract consumed by those images.

## Rule

The RyanAI Docker mission is provider-independent. Render, Railway, and Vercel are excluded from the Docker architecture and execution path.

These providers must not be:
- Docker image base/runtime dependencies or image-selection assumptions.
- Compose services, networks, volumes, environment-variable sources, or health-check targets.
- Required build inputs, workflow jobs, deployment targets, or release gates in the Docker workflow.
- Database endpoints or schema authorities selected by Docker configuration.
- Reasons to trigger, retry, repair, deploy, or change Docker build/runtime behavior.

Docker validation is limited to repository-owned image targets, Compose configuration, container health/readiness, and the declared database contracts. Hosted database endpoints are configured independently through runtime secrets and remain subject to the separate database governance policy.

Historical audit records and archived provider documentation may retain historical references. They do not authorize provider activity and must never be imported into Docker build/runtime execution.

## Enforcement

Every active Docker build and image-publish workflow runs scripts/docker-provider-isolation.node-test.mjs before its build or publish step. The test rejects excluded-provider references in the active Dockerfiles, Compose topology, database.yml, and all Docker build/publish workflows; it also verifies every Compose build service points to an existing Dockerfile target.

A change that violates this boundary must fail Docker CI. Do not bypass or weaken this test to restore a provider integration.
