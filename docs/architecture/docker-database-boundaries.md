# RyanAI Docker and Database Isolation Boundaries

## Application and data-service separation

Netlify is the sole application hosting and deployment target. Supabase, Neon and MongoDB are data services. Docker images are used for CI/local Compose validation only and are not alternate application hosts.

## Environment isolation

1. Production and staging databases must have distinct credentials and explicitly verified data ownership.
2. A persistent volume must never be shared across production and staging workloads.
3. Connection strings and credentials remain in protected runtime configuration; never bake them into images, build arguments, Compose files, or Git commits.
4. Database migrations are applied only through the separately gated migration workflow after exact-SHA checks and explicit authorization.
5. Application startup performs read-only schema readiness checks and never applies migrations.

## Operational warning

Any discovered cross-environment database or volume attachment is an isolation blocker. Do not detach, reassign, resize, or delete a resource until data ownership and a verified backup are confirmed. Resolve it through a separately approved data-service operation.
