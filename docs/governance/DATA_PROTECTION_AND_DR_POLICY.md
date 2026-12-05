# RyanAI Data Protection, Privacy and Disaster Recovery Policy

**Artifact:** ART-401  
**Owner:** RMN Ganyane (Pty) Ltd  
**Timezone:** Africa/Johannesburg  
**Classification:** Internal governance standard  
**Legal context:** Protection of Personal Information Act 4 of 2013 (POPIA), applicable regulations and contractual processor obligations

## 1. Purpose, accountability and evidence boundary

This policy defines data classification, minimum handling controls, retention targets, deletion expectations and recovery objectives for RyanAI. The company must determine and document its POPIA role (responsible party or operator) for each processing activity, the lawful basis/purpose, data-subject notice, recipients/processors, cross-border transfer basis and applicable retention obligation before enabling production processing.

The targets below are policy objectives, not proof of enforcement. They do not establish that a database TTL, object lifecycle rule, backup schedule, encryption configuration, provider contract, deletion job or restore capability is currently active. Where implementation evidence is absent, record **UNVERIFIED**, not PASS. Legal retention and statutory obligations take precedence over a generic target; obtain privacy/legal review before production enforcement.

## 2. Classification and handling

| Tier | Classification | Examples in RyanAI | Minimum handling | Policy retention target |
|---|---|---|---|---|
| 0 | Secrets and authentication material | Provider/API keys, JWT signing keys, webhook secrets, DB credentials, private keys, session/bearer tokens | Approved secret manager or ignored local secret store only; least privilege; encrypt in transit/at rest; never Git, prompts, logs, telemetry, client bundles or image layers | Rotate at least every 90 days or on compromise; retain no plaintext secret history in application data |
| 1 | Restricted personal information | Account email/identifier, phone number, verified destination, session/message content, memory content, communications payload, user-linked files | Purpose limitation, minimization, access control, encryption, redaction before external inference, access/deletion workflow, processor controls | 90 days active; archive up to 365 days only where lawful and justified; verified erasure requests targeted within 72 hours subject to lawful retention/holds |
| 2 | Confidential operational data | AgentRun/task inputs and outputs, project metadata, internal prompts, provider configuration, deployment metadata | Role-scoped access; redact secrets and personal information; avoid public issue/PR exposure; preserve integrity | 90 days active by default; longer only with documented operational/legal purpose |
| 3 | Compliance and security evidence | Approval decisions, security/audit events, identity lifecycle events, immutable release evidence | Append-only/tamper-evident where implemented; restricted access; avoid direct identifiers and raw payloads | 7 years as a policy target, subject to legal review, minimization and documented legal holds |
| 4 | Ephemeral telemetry and cache | Sanitized provider probe metadata, health metrics, transient Redis state, operational counters | No prompts, response bodies, secrets or unnecessary personal information; bounded access and expiry | Redis transient cache target 24 hours; observability metrics target 30 days; sanitized probe evidence only as long as needed for its defined operational purpose |

The retention periods are maximum policy targets, not instructions to retain every record for the full period. Apply shorter periods where the purpose ends sooner. Never extend retention merely because storage is inexpensive.

## 3. Data-domain inventory and lifecycle controls

| Data domain / representative model | Classification | Required controls and lifecycle |
|---|---|---|
| Users, profiles, sessions, session messages, conversations, chat messages | Tier 1 | Owner-scoped authorization; purpose notice; account export/deletion workflow; remove or anonymize on expiry where lawful |
| Memory vault and memory entries | Tier 1 | User-controlled purpose and access; support correction/deletion; do not send to external providers unless necessary and redacted |
| Agent runs, worker tasks, Studio projects/tasks/artifacts/events | Tier 1–2 depending on payload | Separate operational metadata from user payload; minimize retained inputs/outputs; owner-scoped reads; artifact storage lifecycle and deletion evidence |
| Comms verified destinations, verification challenges, send approvals, provider receipts | Tier 1 | Restrict destination access; short-lived challenges; retain approval/receipt metadata only as needed; receipts must not rewrite AgentRun execution state |
| Provider probe telemetry and system telemetry | Tier 2–4 depending on payload | Sanitized metadata only; no raw endpoints, credentials, prompts or responses; enforce bounded retention |
| Audit, security and release evidence | Tier 2–3 | Append-only where technically enforced; record hashes and references rather than payload copies; access logging; legal-hold handling |
| Uploaded files, generated artifacts, object storage and search/vector indexes | Tier 1–2 depending on content | Record owner, classification, storage key, checksum and lifecycle; delete derived copies and indexes when source is erased, subject to lawful holds |

This inventory is based on repository model names and intended use. It is not a verified inventory of live records, storage buckets, third-party processors or database contents. Confirm deployed stores and actual controls through read-only inspection before claiming coverage.

## 4. Collection, access and disclosure

1. Collect only data necessary for a specified RyanAI function; document purpose and lawful basis before production collection.
2. Apply server-side authorization and owner scoping at every read/write boundary. Client-supplied owner IDs are not authority.
3. Restrict administrative and worker access to the minimum capability required. Review access on role changes, service retirement and suspected compromise.
4. Before external inference, remove secrets, authentication material and unnecessary personal information. Fail closed if the required redaction/policy boundary is unavailable.
5. Production NVIDIA, Qwen and OpenAI endpoints require documented contractual zero-data-retention/no-training terms and processor review before production traffic is enabled. A configuration flag or vendor marketing statement is not contractual evidence.
6. GigaChat remains evaluation-only, disabled in staging/production, and may receive synthetic non-PII payloads only in an explicitly approved evaluation environment.
7. Do not put raw personal information, secrets, connection strings or unredacted payloads in application logs, telemetry, issue comments, PRs or incident reports.
8. Maintain a processor/subprocessor register with service, data categories, processing purpose, region, retention/deletion terms, transfer basis, security contact and contract/evidence reference. Verify each entry rather than assuming provider defaults.

## 5. Retention, deletion and legal holds

1. Each data domain must have an accountable owner, purpose, retention trigger, target expiry, storage locations and deletion verification method.
2. Expiry must cover primary databases, replicas where applicable, archives, object storage, search/vector indexes, caches, exports and processor-held copies, subject to technical limits and lawful retention.
3. A verified data-subject request must be routed to the privacy owner, identity-verified proportionately, scoped across systems and tracked to completion. The 72-hour target is an internal handling objective, not a statement of a statutory POPIA deadline.
4. Where immediate erasure is not lawful or technically possible, restrict processing, document the legal basis and expiry, and inform the requester as legally required.
5. Immutable security/audit records should contain minimal metadata and hashes, not direct identifiers or full message payloads. Where a lawful hold applies, isolate the held record and document owner, scope, reason and review date.
6. Deletion is complete only when primary and derived copies have been addressed and the evidence record identifies any retained exceptions. A successful API response alone is not proof of erasure.
7. Retention/deletion implementation changes require tests for expiry, owner isolation, legal holds, processor propagation and backup expiry, plus exact-SHA CI evidence.

## 6. Inference, memory and telemetry boundaries

- Apply the implemented and tested secret/personal-information redaction boundary to prompts, tool output and retrieved document chunks before external dispatch.
- Do not log raw prompts, model responses, credentials, authorization headers, connection strings or personal information in provider telemetry.
- Store provider identity, model, outcome, bounded latency, normalized error category and correlation reference only where operationally required.
- Keep provider probe persistence opt-in and disabled by default until explicitly authorized for the target environment.
- Deletion workflows must account for derived embeddings, indexes, caches and provider-side retention under applicable contracts.
- A redactor class name, policy document, mock test or configuration flag alone is not proof of a production-enforced boundary.

## 7. Recovery objectives and service priorities

| Service/data tier | Recovery objective | Required recovery evidence |
|---|---|---|
| PostgreSQL persistence and core application data | RPO 15 minutes; RTO 60 minutes | Provider backup/PITR configuration, backup age/retention, isolated restore, consistency checks and measured elapsed recovery |
| Core API gateway and required queue/checkpointer dependencies | RTO 60 minutes | Immutable deployable image/commit, dependency health checks, restore/reconnect test and API readiness validation |
| Stateless API rollback | Target 15 minutes | Previously verified immutable commit and image digests, deployment procedure and measured rollback rehearsal |
| Redis transient/cache state | Rebuild from durable source where possible; no durability claim without evidence | Persistence/eviction configuration, recovery behavior and queue/lease safety tests |
| Object storage and user artifacts | RPO/RTO must be established per provider and bucket | Versioning/backup configuration, object restore sample, checksum verification and deletion/retention behavior |
| Audit and release evidence | Preserve integrity and recoverability; no unverified RPO claim | Backup/export evidence, hash-chain verification after restore and access-control validation |

**Platform-wide objectives:** persistence RPO 15 minutes, core API/persistence RTO 60 minutes, stateless rollback target 15 minutes. These are targets, not demonstrated service guarantees. Do not advertise them as achieved until measured in a successful isolated rehearsal. Provider backup/PITR availability, plan limits, region and retention settings must be verified independently for each of U2EB, staging and production.

## 8. Disaster-recovery rehearsal and evidence

A valid rehearsal must be performed against an isolated recovery target and must not overwrite or redirect production data.

1. Record environment, source database/service, backup or PITR point, source timestamp, target identifier, operator and explicit rehearsal authorization.
2. Confirm target isolation, network restrictions and absence of production write paths.
3. Restore using the provider-supported procedure; record start/end times and any data-loss window.
4. Run read-only schema checks against the Prisma source of truth, referential/integrity checks and application-level smoke tests.
5. Verify AgentRun/worker lease recovery, CommsReceipt idempotency, audit-chain integrity and object-artifact checksums where applicable.
6. Record measured RPO/RTO, failures, corrective actions and a sanitized evidence digest.
7. Destroy or securely retain the isolated clone according to the approved test-data lifecycle; never silently promote it.
8. Repeat after material database, backup, provider, region or deployment architecture changes and at the approved rehearsal cadence.

A backup manifest, enabled-PITR flag, successful connection test or schema diff is not a restore test. If no isolated restore has been executed and measured, ART-502 remains INCOMPLETE.

## 9. Verification and change control

- Schema reconciliation is read-only. Missing credentials, unavailable metadata and unsupported migration systems must be reported as UNKNOWN/INCOMPLETE, never PASS.
- No production restore, migration, DDL, DML, retention purge or database role/grant change is authorized by this policy.
- Restore rehearsals run only against isolated staging/recovery clones with explicit authorization.
- Retention/deletion changes require approved implementation, regression tests and exact-SHA CI evidence.
- Database, object-storage, cache, provider and deployment claims must identify the exact environment and evidence timestamp.
- Do not bypass release gates or deploy manually; all releases follow exact-SHA CI and approved deployment workflows.

## 10. Evidence checklist

For each environment and data domain, maintain evidence for:

- Data inventory, classification, purpose, lawful basis and responsible owner.
- Processor/subprocessor and cross-border transfer assessment.
- Actual access controls, encryption configuration and secret-manager references (never secret values).
- Retention/TTL/lifecycle settings and measured deletion/expiry tests.
- Data-subject request handling and legal-hold exceptions.
- Backup/PITR configuration, last successful backup reference and retention window.
- Isolated restore test, measured RPO/RTO, integrity checks and immutable evidence digest.
- Exact source SHA, deployment revision, environment, timestamp, operator and result.

Until collected, mark each item **UNVERIFIED**. This policy does not claim that any current environment meets the stated retention or recovery objectives.
