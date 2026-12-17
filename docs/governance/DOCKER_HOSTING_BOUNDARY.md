# RyanAI Docker and Hosting Boundary

## Application hosting

Netlify is the sole application hosting and deployment target. The static frontend and API runtime are built and released through the governed exact-SHA workflow.

## Docker boundary

`Dockerfile.api` and `Dockerfile.web` are provider-independent CI and local Compose validation artifacts. They are not published as a separate application release and do not create an alternate hosting path.

## Data services

Supabase, Neon and MongoDB remain data services. They are not application hosts. Database migrations run through a separate exact-SHA workflow and never during application startup.

## Release requirements

- Exact current main SHA.
- Passing required CI, security, database, Docker, SBOM and provenance checks.
- Explicit PUSH DEPLOY authorization.
- Netlify deployment identity and passing health/readiness verification.
