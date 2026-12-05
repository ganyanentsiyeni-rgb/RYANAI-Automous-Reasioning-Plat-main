# RyanAI Data Protection, Privacy and Disaster Recovery Policy

**Owner:** RMN Ganyane (Pty) Ltd  
**Timezone:** Africa/Johannesburg  
**Classification:** Internal governance standard

## 1. Classification and retention decisions

| Tier | Classification | Examples | Required handling | Target retention |
|---|---|---|---|---|
| 0 | Secrets | API keys, signing keys, webhook secrets, DB credentials | Secret manager only; never Git, prompts, logs or client bundles; encryption in transit and at rest | Rotate at least every 90 days and immediately after suspected compromise |
| 1 | Restricted / personal information | User identifiers, phone numbers, communications payloads | Access-controlled stores; minimize and redact before external inference | 90 days active, then archive up to 365 days where lawful; verified erasure requests within 72 hours subject to lawful retention |
| 2 | Compliance audit | Append-only audit events and approval evidence | Tamper-evident append-only ledger; SHA-256 chaining; restricted access | 7 years, subject to legal review and data minimization |
| 3 | Ephemeral telemetry | Sanitized probe metadata and transient cache | No request/response bodies or secrets; bounded access | Redis 24 hours; observability metrics 30 days |

These are owner-approved policy targets, not proof that existing storage, encryption, TTLs, backup jobs or deletion workflows enforce them. Verify POPIA legal basis, retention compatibility and processor terms before production enforcement.

## 2. Inference and memory boundaries

1. Apply the implemented and tested secret/personal-information redaction boundary before external provider dispatch.
2. Production NVIDIA, Qwen and OpenAI endpoints require documented zero-data-retention and no-training terms before production traffic is enabled. A configuration flag is not contractual proof.
3. GigaChat is evaluation-only, disabled in staging/production, and may receive synthetic non-PII data only in an explicitly approved evaluation environment.
4. Never log raw prompts, model responses, credentials, authorization headers, connection strings or personal information in provider telemetry.
5. Deletion workflows must cover primary databases, archives, object storage, search/vector stores and caches; immutable audit records must not retain directly identifying payloads.

## 3. Recovery objectives

- **RPO:** 15 minutes for the persistence layer.
- **RTO:** 60 minutes for core API gateway and persistence restoration.
- **Stateless rollback target:** 15 minutes using previously verified immutable commit/image digests.

These objectives become operational commitments only after backup configuration, restore drills, measured recovery times and service-specific runbooks demonstrate them. A backup manifest or enabled-PITR flag alone is not a restore test.

## 4. Verification and change control

- Schema reconciliation is read-only. Missing credentials, unavailable metadata and unsupported migration systems must be reported as UNKNOWN/INCOMPLETE, never PASS.
- Restore rehearsals run against isolated staging clones. No production restore, migration, DDL or DML is authorized by this policy.
- Retention/deletion changes require approved implementation, regression tests and exact-SHA CI evidence.
