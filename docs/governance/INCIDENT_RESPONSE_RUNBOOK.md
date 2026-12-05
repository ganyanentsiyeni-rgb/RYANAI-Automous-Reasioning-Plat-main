# RyanAI Data Protection, Pre-Inference Redaction and Incident Response Runbook

**Artifact:** ART-402  
**Owner:** RMN Ganyane (Pty) Ltd  
**Compliance context:** POPIA and zero-trust operational governance  
**Recovery targets:** RPO 15 minutes; persistence/API RTO 60 minutes; stateless rollback target 15 minutes.

## 1. Pre-inference boundary

Before external dispatch to NVIDIA, Qwen or OpenAI:

1. Apply the platform's production redaction implementation to prompts, tool output and retrieved document chunks.
2. Remove provider credentials, bearer tokens, private keys, database connection strings, personal identifiers and unnecessary contact details.
3. Ensure structured logs contain correlation IDs, bounded latency, provider identity and normalized failure categories only.
4. Keep GigaChat isolated to explicitly approved dev/eval runs with synthetic, non-PII payloads.
5. Fail closed if redaction or policy evaluation is unavailable.

The SecretAndPIIRedactor name in design material is not proof of an implemented control. Production activation requires source-level integration tests proving the actual outbound adapter receives only sanitized payloads.

## 2. Severity and response targets

| Severity | Trigger examples | Initial containment target |
|---|---|---|
| SEV-1 | Confirmed credential exposure, unauthorized outbound communications, audit-chain integrity failure, confirmed personal-information breach or production data corruption | 15 minutes |
| SEV-2 | Primary provider outage, logic-brain substitution attempt, staging recovery failure | 30 minutes |
| SEV-3 | Secondary provider degradation, elevated latency, non-critical worker lease stall | 2 hours |

These are response targets, not guarantees of recovery time.

## 3. Containment playbooks

### A. Suspected credential compromise

1. Revoke the exposed credential at its issuing provider.
2. Disable or isolate the affected workload/provider route to stop retries and unauthorized use.
3. Issue a replacement through the secret manager.
4. Record an owner-approved rotation event without storing the secret.
5. Redeploy only through verified exact-SHA CI.
6. Review audit events, provider telemetry and communications receipts for the exposure window.

### B. Suspected personal-information breach

1. Restrict access to the affected system and preserve necessary forensic evidence.
2. Preserve audit metadata without copying raw personal-information payloads into incident tickets.
3. Determine affected data categories, systems, processors and data subjects.
4. Escalate to the responsible privacy/legal owner to assess POPIA notification duties and notify the Information Regulator and affected data subjects as legally required.
5. Execute verified deletion or containment across primary stores, archives, object storage, search indexes and caches where legally appropriate.
6. Record decisions and evidence in a restricted incident record.

### C. Database corruption or migration regression

1. Place affected API writes into an approved maintenance/read-only mode where available.
2. Preserve the last known-good release manifest and verify its image digest before rollback.
3. Restore only into an isolated recovery target using the database provider's supported PITR process.
4. Run read-only schema and application integrity checks against the restored target.
5. Obtain explicit authorization before changing production connection targets or promoting restored data.
6. Run API, AgentRun lease, CommsReceipt idempotency and provider-policy regression tests before reopening ingress.

## 4. Post-incident evidence

For every SEV-1/SEV-2 incident, create docs/incidents/YYYY-MM-DD-<INCIDENT_ID>.md within 48 hours where feasible. Include UTC and SAST timeline, affected systems, verified commit and image digests, containment decisions, evidence hashes, root cause, corrective tests and owner sign-off. Do not include secrets or raw personal-information payloads.
