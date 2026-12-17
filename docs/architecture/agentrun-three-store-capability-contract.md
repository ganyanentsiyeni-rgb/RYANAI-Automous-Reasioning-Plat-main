# AgentRun three-store capability contract

Status: proposed design; no runtime database capability is enabled by this document.

## Purpose

Define the authorization boundary for AgentRun access to the three configured stores:

- Supabase PostgreSQL (`DATABASE_URL`): authoritative AgentRun queue, lease, owner identity, approval and evidence.
- Neon PostgreSQL (`AUDIOBOOK_DATABASE_URL`): audiobook domain data.
- MongoDB Atlas (`MONGODB_URI`): document collections.

The worker's existing `probeAgentRunDatabaseStores` call proves only that all three injected clients can perform a read-only connectivity round trip. It does not authorize or perform application-data CRUD.

## Non-negotiable execution invariants

Every operation must:

1. Receive an owner ID from the claimed, server-loaded AgentRun record. Never accept owner identity from model output or an untrusted tool argument.
2. Require an approved AgentRun and revalidate its active lease immediately before the operation and before recording its result.
3. Require an explicit, persisted capability in the PA delegation scope when the operation is delegated. The capability must be in the PA allowlist and have a concrete worker handler.
4. Use a fixed operation registry and fixed Prisma/Mongo query templates. No model-generated SQL, Prisma model names, collection names, Mongo filters, aggregation pipelines, operators, or raw query strings.
5. Bind every read and write to the authenticated owner in the database predicate. For child resources, prove the parent resource belongs to that owner in the same transaction or operation boundary.
6. Validate input shape, field allowlists, payload size, and state transitions. Never pass arbitrary JSON through to a database document.
7. Make writes idempotent where retries are possible. Use stable idempotency keys scoped to owner and operation; do not rely on AgentRun retry count as an idempotency key.
8. Apply driver/server-side connection and query timeouts, bounded concurrency, and pool reuse. A JavaScript `Promise.race` timeout alone does not cancel an in-flight database request.
9. Record an evidence event containing operation name, store, owner/run binding, outcome, latency, idempotency/replay result and policy decision. Do not log credentials, document bodies, audiobook content, or sensitive query values.
10. Fail closed on missing stores, missing owner, revoked approval, expired lease, unknown operation, schema mismatch, or authorization ambiguity. Never silently fall back to another database.

## Store contracts

### Supabase PostgreSQL — authoritative control plane

AgentRun, user ownership, approval/delegation, lease and evidence records remain in Supabase. The worker may use its existing server-side Prisma client for control-plane operations only. Do not expose a generic Supabase query capability to the reasoning model. Store access must not change AgentRun status based on Comms delivery receipts.

### Neon PostgreSQL — audiobook domain

The checked-in Prisma schema at `prisma/audiobook/schema.prisma` defines:

- `SupabaseIdentity`: opaque UUID identity anchor.
- `AudiobookProject`: `userId` owner, title, language, timestamps.
- `AudiobookChapter`: child of project; title, content, position and narration settings.
- `AudiobookRenderJob`: `userId`, `projectId`, status, idempotency key, request/progress/result and lease fields.

Candidate fixed operations (not enabled by this document):

- Read: list/get projects by `userId`; list/get chapters only through a project whose `userId` matches; get render jobs by `userId`.
- Write: create/update project with an explicit project-field allowlist; create/update chapter only after owner-checking its parent project; create a render job only with a server-generated or validated owner-scoped idempotency key and a fixed request schema.
- Never let a model set `userId`, job status, attempts, worker ID, lock/lease fields, completion timestamps, result, or error. Those are server/worker-managed fields.
- Do not delete projects, chapters, or render jobs through the initial capability set.

The `SupabaseIdentity` anchor must already exist for the authenticated owner; no implicit cross-store identity creation is permitted by an AgentRun operation.

### MongoDB Atlas — documents store

Existing index migration inventory identifies these collections and owner-index conventions:

| Database.collection | Existing owner field | Current evidence |
|---|---|---|
| `music.music_metadata_documents` | `ownerUserId` | owner + updatedAt index |
| `music.music_scan_manifests` | `ownerUserId` | owner + createdAt index |
| `comms.message_templates` | `owner_id` | owner + updated_at and owner + template_key indexes |
| `ryanai.attachments` | `owner_id` | owner + created_at index; status and storage_ref indexes |

These index definitions are not complete document schemas. Before enabling any Mongo operation, inspect the authoritative producers/consumers and define for each collection: required fields, BSON types, immutable owner field, unique/idempotency key, allowed projections, updateable fields, lifecycle/state machine, retention/TTL, and validator/migration policy.

Initial policy:

- No model-directed Mongo writes.
- No arbitrary filter, projection, sort, update document, aggregation pipeline, collection name or database name.
- Read operations remain disabled until the authoritative document shape and ownership checks are verified.
- The temporary `ryanai.agent_run_integration_fixtures` collection is test-only and is not a production data contract.
- Comms message templates and attachments are not automatically included in general AgentRun document access; they have separate workflow/authorization boundaries.

## Capability and handler registration

The existing `PA_DELEGATION_CAPABILITIES` registry and `assertPAExecutionHandlersAvailable` worker gate are the required registration path. Add narrow capabilities only after a concrete handler and negative tests exist. Suggested eventual capability names:

- `database.audiobook.read`
- `database.audiobook.write`
- `database.documents.read`
- `database.documents.write`

Do not add these names to the active allowlist until their handlers, delegation persistence, approval checks, lease checks, audit events and integration tests ship together. No wildcard `database.*` capability.

## Required tests before enabling capabilities

- Owner A cannot read or mutate Owner B's project, chapter, render job or document.
- Missing/invalid owner, unapproved/revoked delegation and expired/reassigned lease reject before database access.
- Unknown operation, unknown field, oversized payload, arbitrary query operators and collection-name injection reject.
- Duplicate idempotency key returns the original result without duplicate writes.
- Retry after a partial failure is safe and cleanup is owner-scoped.
- One store outage does not cause reads/writes to fall back to another store; affected operation fails closed.
- Driver/server-side timeout actually terminates or bounds the database operation; record latency.
- Comms receipt transitions remain independent from AgentRun execution status.
- Docker CI builds all local database images, starts all three services, applies only disposable local schema setup, and exercises the same operation handlers used by the worker.

## Rollout sequence

1. Complete Mongo schema/producer inventory; no writes while the contract is unknown.
2. Implement and unit-test the fixed Neon audiobook operation registry.
3. Implement Mongo read operations only for collections with verified schemas and owner predicates.
4. Add the capability names and worker handlers atomically with delegation/approval/lease checks.
5. Extend disposable three-store Docker integration to invoke the real worker operation registry, including cross-owner denial and idempotency tests.
6. Require all exact-candidate SHA CI/security checks and human review before merge.
7. Keep Netlify production deployment and production migrations separate; neither is authorized by this design.

## Current evidence boundary

Merged Docker CI coverage verifies local store startup/readiness, a parallel read-only worker connectivity probe, and separate disposable owner-bound CRUD fixtures. It does not yet prove that a reasoning task can invoke the proposed application-data operations through an approved AgentRun capability handler. No production CRUD, migration, or deployment is claimed.
