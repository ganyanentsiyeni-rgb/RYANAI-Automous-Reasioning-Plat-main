# MCP database health and synchronization contract

Status: implementation contract; not evidence of live database synchronization.

## Objective

Expose one authenticated, read-only RyanAI MCP capability that reports the health and schema-contract state of all configured data stores independently, in the active deployment environment. The contract covers:

1. Supabase PostgreSQL — the core platform database.
2. Neon PostgreSQL — the separate audiobook database, using only `AUDIOBOOK_DATABASE_URL`.
3. MongoDB Atlas — the documents store resolved through `database.yml`.
4. `Dockerfile.database` — a disposable local PostgreSQL/pgvector compatibility target used by CI, never a hosted database and never a replacement for any hosted store.

The result must distinguish an unconfigured optional store from a failed configured store. A successful result for one store must not mask another store's failure.

## Current repository evidence

- `src/server/audiobookPrisma.ts` creates a dedicated audiobook Prisma client and explicitly forbids fallback to the platform `DATABASE_URL`.
- `src/server/mongoRuntime.ts` resolves the documents URI through the database configuration contract and exposes a bounded, read-only MongoDB ping.
- `src/server/routes/mcpDelegation.ts` currently delegates `platform_health`, but has no database-health scope.
- `src/server/security/mcpDelegation.ts` maps the existing delegated scopes to canonical MCP tools and capabilities; a new scope must be added consistently there and in the canonical registry.
- `src/mcp/canonical-tool-registry.json` currently has `platform_health`, but no dedicated database-health tool.
- The MCP service is a protocol client. Database credentials and drivers remain in the API; MCP must call an authenticated API contract rather than connect directly to databases.
- `Dockerfile.database` is a local disposable compatibility target. Its CI build or tests do not prove that hosted databases are reachable or schema-synchronized.

## API contract and current implementation

The branch now adds `GET /api/internal/mcp/database-health` behind both:
## API contract to implement

Add `GET /api/internal/mcp/database-health` (or an equivalent POST if the implementation's authentication middleware requires it) behind both:

- the existing MCP service-token authentication; and
- a short-lived delegated user identity with a dedicated `database_health` scope, checked again at execution time through Gen-X policy.

The response must be non-cacheable and contain no connection strings, credentials, hostnames, database names, raw exception messages, or customer data.

Suggested response shape:

```json
{
  "status": "healthy | degraded",
  "environment": "development | staging | production",
  "contractVersion": "1",
  "checkedAt": "ISO-8601 timestamp",
  "stores": {
    "supabase": { "configured": true, "reachable": true, "schema": "pass | fail | not_checked" },
    "neonAudiobook": { "configured": true, "reachable": true, "schema": "pass | fail | not_checked" },
    "mongoAtlas": { "configured": true, "reachable": true, "schema": "pass | fail | not_checked" },
    "dockerDatabase": { "applicable": false, "ciContract": "not_run | pass | fail" }
  }
}
```

The current implementation reports schema as `not_checked` for all three stores. The exact schema validation mechanism must still be integrated with existing migration/structural-contract tooling. Do not claim schema parity from a connectivity probe alone. A store can be reachable while its schema check fails or has not run.
The exact schema validation mechanism must be selected against the existing migration/structural-contract tooling. Do not claim schema parity from a connectivity probe alone. A store can be reachable while its schema check fails or has not run.

## Required probe behavior

### Supabase

- Probe the API's configured core PostgreSQL client with a bounded, read-only query (for example, `SELECT 1`).
- Do not expose the URL or query result beyond a boolean/status.

### Neon audiobook

- Use only the dedicated audiobook Prisma client created from `AUDIOBOOK_DATABASE_URL`.
- If that URL is absent, report `configured: false`; do not silently use Supabase's `DATABASE_URL`.
- Bound the operation and report a failed/unavailable result without taking down unrelated core API health.

### MongoDB Atlas

- Reuse the existing `pingMongoRuntime` bounded admin ping.
- Do not create collections, write documents, run repairs, or mutate indexes as part of health reporting.

### Dockerfile.database

- Validate/build/test it only in CI using disposable local data.
- Never copy hosted data into it.
- Never treat its health as a substitute for any hosted store.
- Report CI evidence separately from runtime store probes.

## MCP registration and authorization

The branch adds a canonical read-only tool named `database_health` with capability `database.health.read`, bounded HTTP-read execution, audit required, no secret access, and no database mutation. Its delegated scope is added consistently to:
Add a canonical read-only tool named `database_health` with capability `database.health.read`, bounded HTTP-read execution, a short timeout, audit required, no secret access, and no database mutation. Add its delegated scope consistently to:

- `MCP_READ_ONLY_SCOPES` and `MCP_DELEGATED_SCOPES`;
- canonical scope-to-tool and scope-to-capability maps;
- the API route's scope-to-Gen-X tool-name map;
- the canonical MCP tool registry;
- the MCP runtime tool implementation and explicit operator enablement list;
- delegation and runtime tests.

The MCP runtime now calls the API with its service token and delegated bearer token. It does not receive database URLs or add database drivers to the MCP package.
The MCP runtime must call the API with its service token and delegated bearer token. It must not receive database URLs or add database drivers to the MCP package.

## CI and release gates

Before merge or deployment, CI must prove:

- each provider probe is isolated: one provider failing does not overwrite another provider's result;
- Neon never falls back to the core Supabase URL;
- MongoDB probe is read-only and bounded;
- all API and MCP calls require service authentication plus delegated scope and execution-time policy authorization;
- no secrets, URLs, or raw database errors appear in responses or logs;
- canonical registry, delegation maps, runtime tool allowlist, and tests remain consistent;
- `Dockerfile.database` builds and its disposable integration checks pass;
- schema validation is reported separately from reachability.

Deployment must remain commit → required CI → approved deployment. Verify U2EB, staging, and production independently against their own configured stores. A green U2EB result is not evidence for staging or production.

## Explicitly out of scope

This health contract does not run migrations, `prisma db push`, schema repairs, data copies, writes, deletes, index changes, or production database mutations. Those operations require separate, explicit authorization for the specific environment and operation. It also does not merge the PR or deploy any environment.

## Current implementation status

Implemented on this branch: authenticated read-only API route; independent Supabase/primary PostgreSQL, Neon audiobook, and MongoDB Atlas connectivity probes; dedicated delegated scope and Gen-X execution-time check; canonical registry entry; MCP runtime tool; and a delegation-scope unit test.

Not yet proven: API TypeScript compilation, full MCP test suite, provider-isolation integration tests, schema parity, Dockerfile.database CI evidence, or live U2EB/staging/production checks. The database probe uses bounded response waits; provider-side cancellation and end-to-end timeout behavior still require test coverage. MongoDB is optional and reports unavailable only when configured but unreachable. Dockerfile.database CI status remains external to this API response.

## Acceptance evidence

The work is complete only when implementation tests, required CI for the exact PR head SHA, and independent U2EB/staging/production evidence are linked. Until then, the status is **runtime connectivity probe implemented on branch; schema synchronization and hosted-environment verification remain incomplete**.
## Acceptance evidence

The work is complete only when the implementation, tests, required CI run for the exact PR head SHA, and independent U2EB/staging/production evidence are linked. Until then, the status is **contract documented; runtime synchronization not yet implemented or verified**.
