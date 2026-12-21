# MongoDB application schema and ownership contract

Status: **draft design; no validators are applied to any database.** This document does not authorize hosted writes, migrations, deployments, or enabling MongoDB AgentRun capabilities.

## 1. Evidence boundary

The current repository establishes four collection names and their indexed fields, but does not yet prove their application CRUD producers and consumers.

| Namespace.collection | Indexed fields evidenced in source | Confidence |
|---|---|---|
| comms.message_templates | owner_id, updated_at, template_key | Index inventory only |
| music.music_metadata_documents | ownerUserId, updatedAt | Index inventory only |
| music.music_scan_manifests | ownerUserId, createdAt | Index inventory only |
| ryanai.attachments | owner_id, created_at, status, storage_ref | Index inventory only |

An index is not a document schema. The candidate envelopes below are a draft to guide source tracing and disposable tests. Fields not evidenced by source remain provisional.

## 2. Common ownership rules

- Owner identity comes only from verified server-side authentication or a server-loaded claimed AgentRun. Never accept it from model output or an untrusted request field.
- Every read, update and delete includes the owner predicate. Owner fields are immutable.
- Creation timestamps and primary identifiers are immutable; update timestamps are set by trusted server code.
- Use bounded strings, BSON Date timestamps, bounded nested objects, explicit lifecycle enums and owner-scoped idempotency keys after source verification.
- No credentials, bearer tokens, signed URLs, raw file bytes or provider secrets in MongoDB.
- No model-directed arbitrary filters, projections, updates, pipelines, collection names or raw commands.
- Do not enable a collection until all producers and consumers are mapped to a typed owner-bound repository.

## 3. Candidate collection contracts

### comms.message_templates
Observed owner and lookup keys: `owner_id`, `template_key`, `updated_at`.

Candidate required envelope: `owner_id:string`, `template_key:string`, `created_at:date`, `updated_at:date`, `template:object`. The actual template fields, channel enum, rendering rules and maximum size must come from the real renderer and API callers. Candidate indexes: unique `{owner_id:1, template_key:1}` and `{owner_id:1, updated_at:-1}`; check existing duplicates before asserting uniqueness.

### music.music_metadata_documents
Observed owner and lookup keys: `ownerUserId`, `updatedAt`.

Candidate required envelope: `ownerUserId:string`, `createdAt:date`, `updatedAt:date`, `metadata:object`. The actual metadata vocabulary, source identity, normalization and payload bounds must come from ingestion/enrichment/read code. Do not invent a unique source key. Candidate index: `{ownerUserId:1, updatedAt:-1}`.

### music.music_scan_manifests
Observed owner and lookup keys: `ownerUserId`, `createdAt`.

Candidate required envelope: `ownerUserId:string`, `createdAt:date`, `manifest:object`. The actual scanner state machine, source references, counts, failure representation, idempotency and retention must be traced before adding fields or enums. Avoid unbounded embedded result arrays. Candidate index: `{ownerUserId:1, createdAt:-1}`.

### ryanai.attachments
Observed indexed keys: `owner_id`, `created_at`, `status`, `storage_ref`.

Candidate envelope: `owner_id:string`, `created_at:date`, `status:string`, `storage_ref:string`. The status enum and storage-reference format are unverified. Critical boundary: current conversation attachments use private Supabase Storage paths scoped by owner/conversation/message, while Comms attachment metadata and malware scan lifecycle are backed by Supabase/PostgreSQL. This Mongo collection must not be treated as their source of truth. First determine whether it is active, legacy or redundant. If no live application path exists, remove it from required runtime inventory only through a separately reviewed change.

## 4. Candidate MongoDB JSON Schema validator bodies

These fragments are deliberately conservative and are **not executable migrations**. Do not install them until actual documents and all source-level producers/consumers confirm the field names and BSON types.

```javascript
// comms.message_templates
{
  bsonType: "object",
  required: ["owner_id", "template_key", "created_at", "updated_at", "template"],
  properties: {
    owner_id: { bsonType: "string", minLength: 1, maxLength: 128 },
    template_key: { bsonType: "string", minLength: 1, maxLength: 160 },
    created_at: { bsonType: "date" },
    updated_at: { bsonType: "date" },
    template: { bsonType: "object" }
  }
}

// music.music_metadata_documents
{
  bsonType: "object",
  required: ["ownerUserId", "createdAt", "updatedAt", "metadata"],
  properties: {
    ownerUserId: { bsonType: "string", minLength: 1, maxLength: 128 },
    createdAt: { bsonType: "date" },
    updatedAt: { bsonType: "date" },
    metadata: { bsonType: "object" }
  }
}

// music.music_scan_manifests
{
  bsonType: "object",
  required: ["ownerUserId", "createdAt", "manifest"],
  properties: {
    ownerUserId: { bsonType: "string", minLength: 1, maxLength: 128 },
    createdAt: { bsonType: "date" },
    manifest: { bsonType: "object" }
  }
}

// ryanai.attachments — only if source inventory proves this collection is active
{
  bsonType: "object",
  required: ["owner_id", "created_at", "status", "storage_ref"],
  properties: {
    owner_id: { bsonType: "string", minLength: 1, maxLength: 128 },
    created_at: { bsonType: "date" },
    status: { bsonType: "string", minLength: 1, maxLength: 64 },
    storage_ref: { bsonType: "string", minLength: 1, maxLength: 2048 }
  }
}
```

After compatibility review, final validators should use `additionalProperties:false` at the top level, explicit nested schemas and `validationLevel:"strict"`, `validationAction:"error"`. A staged warn/observe period may be used during rollout but must not become permanent enforcement. MongoDB JSON Schema cannot enforce cross-document ownership or immutable fields; application repositories and negative tests must enforce those rules.

## 5. Required source inventory

For each collection, record every insert/upsert/update/delete and every read/list/search with exact source file and function, caller identity source, owner binding, projections, mutable fields, retry/idempotency behavior, state transitions, retention, payload limits and index usage. Include redacted sample document shapes and compatibility findings. A test fixture or index definition is not proof of a live producer.

## 6. Runtime readiness

Report independently:
- `connected`: bounded authenticated ping succeeds;
- `structureReady`: false until at least one source-backed application collection contract is approved and its required structure is verified; the legacy index inventory is not a required-collection list;
- `validatorsReady`: validator definitions/options match the versioned contract;
- `applicationContractReady`: source inventory is complete and owner-bound CRUD plus negative tests pass;
- `schemaReady`: true only when all required checks pass for the active environment.

Health probes remain read-only and must not read customer documents, create collections, modify validators or build indexes. A collection without a verified live access path must not be made required merely because an index exists.

## 7. Repair sequence and acceptance

1. Trace actual producers/consumers for all four collections and inspect redacted document samples.
2. Resolve whether `ryanai.attachments` is active, legacy or redundant with Supabase.
3. Finalize versioned validators and TypeScript document types from verified source contracts.
4. Implement owner-bound repository functions and prohibit raw collection access outside them.
5. Add offline validator tests and disposable Mongo integration tests for valid inserts, missing/wrong owner, wrong BSON types, cross-owner reads/updates, owner mutation, duplicate idempotency, illegal state transitions and size limits.
6. Add a dry-run-only validator migration with explicit environment/host allowlists, compatibility preflight, exact read-back and migration ledger. Hosted apply requires separate explicit authorization.
7. Extend read-only runtime inspection to compare validator definitions and index key/options exactly.
8. Enable schema readiness only after exact-commit tests pass in the intended environment.
9. Only then evaluate MongoDB AgentRun capabilities. Supabase remains authoritative for AgentRun queue, approval, lease and evidence.

Acceptance requires source-backed schemas, verified producers/consumers, owner-isolation tests, validator read-back in disposable MongoDB, legacy compatibility evidence, and exact-SHA CI. No production database writes or deployment are part of this draft.
