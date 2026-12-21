# AgentRun three-store capability contract

Status: proposed design; no runtime MongoDB application-data capability is enabled by this document.

## Purpose

Define the authorization boundary for AgentRun access to the three configured stores:

- Supabase PostgreSQL (`DATABASE_URL`): authoritative AgentRun queue, lease, owner identity, approval and evidence.
- Neon PostgreSQL (`AUDIOBOOK_DATABASE_URL`): audiobook domain data.
- MongoDB Atlas (`MONGODB_URI`): document collections.

The worker's `probeAgentRunDatabaseStores` call proves only that all three injected clients can perform a read-only connectivity round trip. It does not authorize or perform application-data CRUD.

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

The current repository evidence is a historical index inventory in `src/server/mongoRuntime.ts` and `scripts/mongodb-index-migrations.mjs`, not application document schemas. Runtime no longer treats those entries as required collections or indexes.

| Database.collection | Indexed owner convention | Verified producer/consumer contract |
|---|---|---|
| `music.music_metadata_documents` | `ownerUserId` | Not located in current source inventory |
| `music.music_scan_manifests` | `ownerUserId` | Not located in current source inventory |
| `comms.message_templates` | `owner_id` | Not located in current source inventory |
| `ryanai.attachments` | `owner_id` | No live Mongo producer/consumer located; current RyanAI attachment workflow is PostgreSQL + Supabase Storage (see below) |

The owner names and timestamp fields above are inferred only from index keys. They are not proof that producers persist those fields, that consumers enforce owner predicates, or that any complete BSON shape exists. No production validator or application-schema migration is approved by this inventory. Before specifying production validators, inspect and link the authoritative producer and every consumer for each collection.

Source-tracing update for music and Comms templates: the active RyanAI Music UI in `src/components/dashboard/MusicPlayer.tsx` stores uploaded audio blobs and playlist records in browser IndexedDB (`ryanai-music-library-v1`) and stores only the last-selected playlist convenience value in browser localStorage. Music preferences are saved through authenticated Supabase user metadata in `src/pages/ProfileSettings.tsx` / `src/App.tsx`. This is device-local browser persistence plus account preference metadata, not MongoDB `music.music_metadata_documents` or `music.music_scan_manifests`; no Mongo producer/consumer for those collections was found. The Comms agent tools in `src/agent/tools/commsTools.ts` expose channel policy, owner-scoped recent communication context and draft preparation; they do not read or write a Mongo template collection. The provider-facing Comms route in `src/server/comms/index.ts` persists communication records through Prisma and accepts provider `contentSid` / `contentVariables` fields, but that is not evidence of a Mongo `comms.message_templates` data path. The indexed Mongo collections therefore remain unverified/possibly legacy. Do not redirect local music-library data or provider templates into Mongo without a separate product/data migration design and explicit approval.

Source-tracing update for attachments: `src/server/comms/attachments.ts` persists attachment metadata through Prisma `communicationAttachment` records, stores file bytes in the private Supabase Storage bucket `ryanai-comms-attachments`, and scopes metadata lookups by `ownerUserId` plus the message/conversation owner. `src/server/attachments/scanner.ts` uses Supabase RPCs and the `ryanai_attachment_scans` table for scan claims/results, then reads/removes objects through Supabase Storage. `src/server/attachments/orphanCleanup.ts` also claims cleanup work through Supabase RPCs and removes Supabase Storage objects. These are concrete active attachment paths, but they are not producers or consumers of MongoDB `ryanai.attachments`. Repository search for `ryanai.attachments`, `storage_ref`, and Mongo collection access found only the Mongo index/readiness inventory and index migration, not an application CRUD path. Therefore the candidate Mongo attachment envelope in `docs/architecture/mongodb-application-schema-and-ownership-contract.md` is strictly provisional; it must not be used to validate or migrate the Supabase-backed attachment system. Treat the Mongo collection as unverified/possibly legacy until a separate live consumer is demonstrated.

For each collection, the evidence package must define required fields and BSON types, immutable owner identity, parent/run relationship, unique idempotency key, allowed projections, updateable fields, lifecycle/state machine, retention/TTL, and validator/migration policy. Each item must be backed by source paths and positive/negative tests; unknown fields remain unsupported.

Current enforcement:

- `inspectMongoRuntime` performs a bounded read-only ping only. It does not enumerate collections or indexes while no application collection has a verified producer/consumer contract.
- `MongoRuntimeInspection.schemaReady` and `structureReady` remain false until a source-backed collection contract is approved. The legacy index inventory is informational only and is not required runtime structure.
- The launcher separates MongoDB infrastructure connectivity from application-schema readiness. The three-store readiness gate and AgentRun worker require the configured Mongo client to pass its bounded connectivity probe; they do not require an application CRUD schema for that probe.
- The worker's MongoDB use is limited to the bounded, read-only startup round trip in `probeAgentRunDatabaseStores`. It does not read or write application collections.
- `MongoRuntimeInspection.schemaReady` remains false until authoritative producers/consumers, ownership rules and BSON validators are verified. This flag continues to block Mongo application CRUD capabilities; transport connectivity never promotes it.
- No model-directed Mongo writes; no arbitrary filter, projection, sort, update document, aggregation pipeline, collection name or database name.
- Read/write operations against application collections remain disabled until the authoritative document shape and ownership checks are verified.
- The temporary `ryanai.agent_run_integration_fixtures` collection is test-only and is not a production data contract.
- The active Comms attachment workflow is PostgreSQL/Supabase-backed and is not the Mongo `ryanai.attachments` collection. Do not redirect it or migrate its records into Mongo as part of AgentRun enablement.
- `comms.message_templates`, `music.music_metadata_documents`, and `music.music_scan_manifests` still have no authoritative application producer/consumer identified in the current source search; their index declarations alone do not establish that they are active collections.

The CI fixture added as `scripts/mongodb-agent-contract-fixture.mjs` creates a uniquely named disposable database on the local GitHub Actions MongoDB service. It tests strict BSON validation, required owner fields, owner-scoped reads, cross-owner denial and owner-scoped idempotency uniqueness, then drops the entire fixture database. It does not create or mutate any of the four application collections and does not promote the application schema to ready. Its fixture schema is a test harness contract, not a proposed production document schema.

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
- The isolated Mongo fixture passes against the disposable CI service; it must never point at a hosted or non-loopback MongoDB URI.
- Docker CI builds all local database images, starts all three services, applies only disposable local schema setup, and exercises the same operation handlers used by the worker before any Mongo capability is enabled.

## Rollout sequence

1. Inventory authoritative Mongo producers and consumers; do not infer application schemas from indexes.
2. Define and review a production BSON validator and migration only after that source inventory is complete.
3. Implement and unit-test the fixed Neon audiobook operation registry.
4. Implement Mongo operations only for collections with verified schemas and owner predicates.
5. Add capability names and worker handlers atomically with delegation/approval/lease checks.
6. Extend disposable three-store integration to invoke the real worker operation registry, including cross-owner denial and idempotency tests.
7. Require all exact-candidate SHA CI/security checks and human review before merge.
8. Keep Netlify production deployment and production migrations separate; neither is authorized by this design.

## Current evidence boundary

The three-store integration verifies connectivity and a disposable fixture CRUD round trip; it does not prove that a reasoning task can invoke proposed application-data operations through an approved AgentRun capability handler. The new isolated Mongo test verifies only its own disposable validator/owner-bound fixture and the source-level fail-closed readiness guard. Production collection schemas, validators, CRUD handlers and producer/consumer ownership behavior remain unverified. No production CRUD, migration, or deployment is claimed.
