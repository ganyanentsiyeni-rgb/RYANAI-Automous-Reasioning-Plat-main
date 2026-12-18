# MCP database health and synchronization contract

Status: **partial implementation; no hosted schema synchronization is implemented or proven.**

## Scope and ownership

This contract covers independent stores and must not collapse them into one database:

- **Supabase PostgreSQL** — primary RyanAI application database. The primary Prisma schema and committed Prisma migrations define application-owned structures. Supabase-owned Auth, Storage, RLS and platform objects retain their Supabase SQL ownership.
- **Neon PostgreSQL** — separate audiobook database. `prisma/audiobook/schema.prisma` and its migration directory are authoritative. It must never fall back to the primary `DATABASE_URL`.
- **MongoDB Atlas** — required documents store for runtime readiness, resolved through the `documents` entry in `database.yml`. Startup readiness now performs a read-only ping plus metadata inspection of the four repository-declared collections and seven declared indexes. Missing collections/indexes fail readiness; health checks never create collections or indexes. This is deliberately partial structural coverage: it does not establish document validators, required BSON fields, data migrations or application CRUD coverage. The separate `scripts/mongodb-index-migrations.mjs` remains an explicit, dry-run-by-default index-only operation with environment/host allowlists, a migration ledger and read-back; it refuses missing collections.
- **Dockerfile.database** — disposable local PostgreSQL compatibility target used by CI. It is not a hosted database, replication target, or replacement for Supabase, Neon, or Atlas.

Runtime secrets remain environment variables; they must never be written to this contract or emitted in health responses.

## Current implementation (verified in repository source)

### Authenticated API probe

`src/server/routes/mcpDelegation.ts` implements `GET /api/internal/mcp/database-health`.

The route:
- requires the MCP service token;
- requires a short-lived delegated bearer identity with the `database_health` scope;
- re-evaluates the Gen-X read policy at execution time;
- resolves stores from `database.yml` for the active deployment environment;
- checks required-table presence independently for the primary and audiobook PostgreSQL clients;
- performs a bounded, read-only MongoDB ping plus metadata inspection of the declared collections/indexes, then closes its short-lived client;
- sets `cache-control: no-store`;
- does not return connection strings or raw database exceptions.

This is an **active-environment connectivity probe plus partial declared-structure check**, not full Mongo document-schema parity or a multi-environment synchronizer.

### Existing offline and CI structural evidence

- `scripts/audit-prisma-structural-contract.mjs` defines a read-only PostgreSQL catalog audit for a bounded set of core tables, their declared columns/defaults, indexes, primary/foreign keys, Auth bridge triggers/function and grants. Its test suite exercises missing and structurally incorrect fixtures and migration-source contracts.
- `scripts/audit-prisma-migration-readiness.mjs` checks the Prisma migration ledger and selected schema requirements. It is a separate audit; it must only be pointed at an explicitly approved isolated target when run against a live database.
- `scripts/audit-prisma-structural-contract.node-test.mjs` and the migration audit tests provide offline contract coverage.
- `.github/workflows/database.yml` provisions disposable PostgreSQL databases, validates Prisma schemas, runs migration/structural tests, builds and smoke-tests the PostgreSQL target from `Dockerfile.database`, and exercises the audiobook schema/migrations against disposable PostgreSQL.

These tools and CI jobs do **not** prove that live U2EB, staging, and production are synchronized.

## Current gaps

| Store / surface | Existing evidence | Missing capability |
|---|---|---|
| Supabase | Runtime required-table presence; offline structural contract for a limited core-table set; migration audit and disposable CI | A comprehensive live comparison covering all repository-owned columns, defaults, indexes, constraints, policies, grants, triggers and migration state |
| Neon audiobook | Dedicated Prisma client; required-table presence; disposable schema/migration validation in CI | A bounded live comparison of the full audiobook schema and migration ledger |
| MongoDB Atlas | Required bounded read-only ping plus declared collection/index metadata check at API startup; explicit seven-index migration with dry-run default, host/environment allowlists, ledger and read-back tests | Full document validator/field contracts, data migration/upsert coverage and comprehensive read-only structural comparison |
| Dockerfile.database | Disposable PostgreSQL build and smoke test in database CI | A durable CI evidence artifact linked to the exact commit and surfaced separately from runtime health |
| Environments | Each API instance resolves one configured environment | Independent U2EB, staging and production evidence; no cross-environment credential sharing or implicit fan-out |

## One-way environment promotion policy

The approved environment direction is **one-way promotion**, never bidirectional exchange. The three engines remain independent systems of record; there is no cross-engine transaction or conflict-resolution protocol.

### 1. Schema and migration promotion: staging to production

- Staging is the integration gate; production receives only immutable migrations already present on the exact candidate commit.
- Promotion requires the exact 40-character commit SHA, successful required CI and security checks for that SHA, a reviewed migration inventory, and a protected production-environment approval.
- Apply each engine's own migration system independently: Supabase SQL migrations for Supabase-owned/application SQL, Prisma audiobook migrations for Neon, and versioned MongoDB collection migrations only after the collection contract exists.
- No automatic schema promotion is enabled by this policy document. Each production write path must be implemented and tested separately.
- No `prisma db push`, startup DDL, mutable migration rewriting, or cross-engine schema copying.

### 2. Operational data: production to staging only

- Production is the sole source of truth for user identities, user-generated content, AgentRun/runtime state, Comms receipts, PhoneLink devices, transactions and other operational records.
- If staging requires realistic operational data, use a separate, explicitly authorized, one-way production-to-staging export/import with allowlisted fields, sanitization, stable identifiers, audit metadata and bounded retention.
- Exclude secrets, authentication tokens, provider credentials, device push tokens, payment credentials, private communications and other sensitive fields. Prefer synthetic fixtures where production-like values are unnecessary.
- Never send staging operational records back to production. No reverse replication, bidirectional outbox, or shared mutable tables.

### 3. Curated/reference data: explicit ownership only

- A catalog or audiobook reference dataset may be authored in staging and promoted to production only after its tables/collections, fields, owner, validation rules and promotion mechanism are explicitly allowlisted.
- Until that inventory is reviewed and approved, no staging-authored table or collection is authorized for production promotion.
- Production-owned user and transactional tables are never writable by staging promotion. Ownership is per object and per direction, not inferred from database engine.

### 4. Hard isolation and prerequisites

- `ryanai_test` is excluded at connection-string validation, environment-secret mapping, workflow target selection, replication filters and CI fixtures. No workflow may resolve it as staging or production.
- The Supabase project reference `omqavyppdoniehseokvx` is documented as the U2EB/staging-classified mapping. This is not proof that a dedicated protected GitHub `database-staging` environment, staging-only migration credentials, or automated Supabase migration job exists. Verify those separately before adding a staging migration job.
- Supabase production remains separately governed by `migrate-production.yml`; its allowlist and approval gates must remain intact.
- MongoDB is **required** in `database.yml` for runtime readiness. The MCP health probe now performs a bounded read-only ping plus metadata inspection of the four collection names and seven index names declared by the migration inventory. This does not prove that those collections have authoritative application producers/consumers or valid document schemas. A repository-wide search of the canonical main tree found these collection names only in the index migration inventory, its tests and architecture documentation—not in application CRUD paths. Treat them as unverified migration intent, not a complete production collection contract. The separate `scripts/mongodb-index-migrations.mjs` script can only apply its seven-index inventory with explicit `--apply`, an explicit U2EB/staging/production environment, and a matching `MONGODB_ALLOWED_HOSTS` allowlist; it refuses missing collections and verifies index/ledger read-back. This narrow index operation is not a general collection or data migration, does not create collections, and does not prove ownership or validator parity. Do not execute it against a hosted environment until the exact target, collection inventory and approval are reviewed.
- Neon audiobook staging/production migrations remain independent and exact-SHA gated. They do not imply that Supabase or MongoDB has been synchronized.
- A successful migration in one engine never certifies another engine. Report status separately per environment and engine.

## Target read-only drift contract

The next implementation should produce one independent result for each configured store and environment:

- `MATCH` — all declared, supported structural expectations were inspected and matched.
- `DRIFT` — one or more inspected structures differ from the authoritative contract.
- `UNAVAILABLE` — the store is configured but could not be inspected within bounded limits.
- `NOT_CONFIGURED` — the store is optional and has no configured connection. A required store in this state is a readiness failure, not a successful health result.

Do not report `MATCH` when only connectivity or table presence was checked. A partial probe must identify its coverage and return a partial/not-checked state rather than imply full parity.

Each result should include the environment, store identifier, contract version, repository commit SHA, check timestamp, coverage, and sanitized findings. Never include hostnames, database names, connection strings, credentials, customer rows, or raw exception messages.

### PostgreSQL comparison

1. Derive expected application-owned objects from the primary and audiobook Prisma schemas and their respective migration histories.
2. Keep Supabase platform-owned objects under the Supabase SQL contract; do not treat Prisma introspection alone as their authority.
3. Expand the existing structural audit incrementally, retaining explicit ownership boundaries and offline fixture tests.
4. Query only PostgreSQL catalogs and migration metadata in a read-only transaction, with statement and connection timeouts.
5. Distinguish missing objects from structurally incorrect objects. Do not emit automatic repair SQL.

### MongoDB comparison

1. First inventory actual collection names and access paths in application code.
2. For each confirmed collection, define a versioned contract for validator and index expectations.
3. Inspect collection metadata, validators and indexes using read-only metadata operations.
4. Do not create collections, alter validators, build/drop indexes, or read application documents during health checks.
5. If collection ownership is not established, report `NOT_CHECKED`; do not invent collections.

### CI evidence and continuous monitoring

- Run structural fixture tests and disposable Docker compatibility checks on each relevant commit.
- Publish an immutable, sanitized artifact tied to the exact commit SHA.
- Run separately authorized, read-only environment probes for U2EB, staging and production. A result from one environment must never stand in for another.
- Schedule recurring checks only after a supported credential and execution model is reviewed. A failed or missing scheduled run must not be interpreted as a match.
- Alert on `DRIFT`, `UNAVAILABLE`, stale evidence, and missing environment coverage.

## Safety and release boundaries

This contract does not authorize migrations, `prisma db push`, schema repair, data copying, collection creation, validator changes, index changes, or any hosted database write. Each such operation requires separate explicit authorization for the exact environment and operation.

Do not trigger deployment providers as part of this work. Continue using commit → required exact-SHA CI/security checks → owner-controlled approval. Keep Docker build validation separate from provider deployment.

## Acceptance criteria

The synchronization programme is not complete until:

1. PostgreSQL and MongoDB contracts are based on verified ownership and application usage.
2. Read-only live comparison tests cover match, drift, unavailable and not-configured outcomes.
3. Supabase, Neon and MongoDB results are independently reported for U2EB, staging and production.
4. Dockerfile.database CI evidence is linked to the exact commit and is not confused with hosted-store health.
5. No secret, customer data, or raw connection detail appears in artifacts or logs.
6. Required exact-head CI/security checks pass and the repository owner approves the change.

Until those conditions are met, describe the system as **authenticated per-environment health probing plus partial offline structural audits**—not 24/7 database synchronization.
