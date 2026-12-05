# RyanAI Data Protection, Pre-Inference Redaction and Incident Response Runbook

**Artifact:** ART-402  
**Owner:** RMN Ganyane (Pty) Ltd  
**Compliance context:** POPIA and zero-trust operational governance  
**Recovery targets:** RPO 15 minutes; persistence/API RTO 60 minutes; stateless rollback target 15 minutes.

## 1. Pre-inference and observability privacy boundary

### Verified repository control

The production/staging Fastify logger in `src/server/logger.ts` is configured to:

- Redact authorization, cookie, set-cookie, API-key, Twilio-signature and Slack-signature headers.
- Redact the complete request body and common credential-bearing fields before Pino structured output.
- Serialize only the HTTP method and registered Fastify route template. It does not serialize raw URL/query values, route parameters or remote IP.
- Use a constant `[ROUTE_UNKNOWN]` label when route metadata is unavailable.

Regression tests in `src/server/logger.test.ts` assert these properties. This is a scoped request-logging control, not a general-purpose PII scrubber.

### Controls not yet proven

The logger does **not** establish that prompts, retrieved document chunks, tool arguments/results or model responses are sanitized before provider dispatch. Nor does it prove equivalent filtering for direct console output, Sentry, OpenTelemetry exporters, worker/MCP loggers, database audit payloads or third-party provider retention.

Before external dispatch to NVIDIA, Qwen or OpenAI, the actual outbound adapter must apply a tested allowlist/redaction boundary to prompts, tool output and retrieved document chunks. Remove provider credentials, bearer tokens, private keys, database connection strings, direct identifiers and unnecessary contact details. Fail closed if redaction or policy evaluation is unavailable. Verify the final payload at the adapter boundary using synthetic seeded secret/PII fixtures; do not use real personal data in tests.

Keep GigaChat isolated to explicitly approved development/evaluation runs with synthetic, non-PII payloads. Provider configuration and OPA policy restrictions are not a substitute for a payload-level test.

## 2. Severity and response targets

| Severity | Trigger examples | Initial containment target |
|---|---|---|
| SEV-1 | Confirmed credential exposure, unauthorized outbound communications, audit-chain integrity failure, confirmed personal-information breach or production data corruption | 15 minutes |
| SEV-2 | Primary provider outage, logic-brain substitution attempt, staging recovery failure | 30 minutes |
| SEV-3 | Secondary provider degradation, elevated latency, non-critical worker lease stall | 2 hours |

These are response targets, not guarantees of recovery time. The incident lead records detection time, severity, affected environment and the accountable owner. Escalate privacy/legal decisions to the responsible privacy/legal owner; do not let an automated agent make statutory notification decisions.

## 3. First-response sequence

1. Open a restricted incident record. Record UTC and SAST timestamps, reporter, severity, affected service/environment and a short non-sensitive summary.
2. Preserve relevant run IDs, commit/image digests, deployment references, correlation IDs and evidence hashes. Do not copy secrets, raw prompts, personal payloads or access tokens into tickets or chat.
3. Identify the affected data classes, systems, processors, regions and possible recipients. Record what is known, unknown and not yet verified.
4. Contain only within the operator's existing authority. Isolate an affected route or workload where authorized; preserve evidence before destructive remediation.
5. Escalate SEV-1 immediately to the owner and privacy/security contacts. The privacy/legal owner assesses POPIA notification obligations and applicable timing.
6. Record each decision, actor, timestamp, evidence reference and reason. Do not declare containment or closure solely because a health check is green.

## 4. Containment playbooks

### A. Suspected credential compromise

1. Revoke the exposed credential at its issuing provider using the authorized owner account.
2. Disable or isolate the affected workload/provider route to stop retries and unauthorized use.
3. Issue a replacement through the approved secret manager; never paste it into chat, GitHub comments or incident notes.
4. Record an owner-approved rotation event using a names-only secret reference, never the secret value.
5. Redeploy only through verified exact-SHA CI and the approved deployment workflow.
6. Review audit events, provider telemetry and communications receipts for the exposure window. Treat logs as potentially incomplete until all relevant sinks are reviewed.

### B. Suspected personal-information breach

1. Restrict access to the affected system and preserve necessary forensic evidence.
2. Preserve audit metadata without copying raw personal-information payloads into incident tickets.
3. Determine affected data categories, systems, processors, jurisdictions, recipients and data subjects; distinguish confirmed scope from estimates.
4. Escalate to the responsible privacy/legal owner to assess POPIA notification duties and notify the Information Regulator and affected data subjects as legally required.
5. Execute verified deletion or containment across primary stores, archives, object storage, search indexes, caches and processor-held copies where legally appropriate and authorized.
6. Document legal holds, retained copies, processor acknowledgements and any technical inability to erase.
7. Record decisions and evidence in a restricted incident record.

### C. Database corruption or migration regression

1. Place affected API writes into an approved maintenance/read-only mode where available.
2. Preserve the last known-good release manifest and verify its image digest before rollback.
3. Restore only into an isolated recovery target using the database provider's supported PITR process.
4. Run read-only schema and application integrity checks against the restored target.
5. Obtain explicit authorization before changing production connection targets, applying data repair or promoting restored data.
6. Run API, AgentRun lease, CommsReceipt idempotency and provider-policy regression tests before reopening ingress.

### D. Suspected unsafe provider disclosure

1. Stop further dispatch through the affected provider route using the approved operational control; do not switch to another provider automatically.
2. Preserve the source revision, provider/model identity, request correlation reference and sanitized failure category.
3. Determine whether the provider received the payload and review the applicable contract/retention terms.
4. Escalate any confirmed or suspected personal-information disclosure through playbook B.
5. Re-enable the route only after the payload boundary is fixed, tests pass on the exact candidate SHA, and the owner approves the change.

## 5. Post-incident evidence and closure

For every SEV-1/SEV-2 incident, create `docs/incidents/YYYY-MM-DD-<INCIDENT_ID>.md` within 48 hours where feasible. Include:

- UTC and SAST timeline, detection source and affected systems/environments.
- Data classes and processors involved; confirmed facts separated from assumptions.
- Verified commit and image digests, deployment/run references and evidence hashes.
- Containment decisions, owner approvals, credential reference identifiers (not values), and privacy/legal assessment.
- Root cause, corrective changes, exact-SHA test/CI evidence and follow-up owners.
- Any remaining exposure, legal hold, deletion exception or unverified control.

Do not include secrets, raw personal-information payloads, complete prompts/responses, bearer tokens, connection strings or signed URLs. Close only when the accountable owner records residual risk, evidence completeness and follow-up actions.

## 6. ART-402 acceptance evidence

ART-402 remains incomplete until all of the following are demonstrated:

1. Source-level integration tests prove the actual NVIDIA/Qwen/OpenAI outbound adapter receives only sanitized payloads for seeded secret/PII fixtures.
2. The same tests prove redaction/policy failure blocks dispatch and does not silently fall back to another provider.
3. Logging tests cover the active API logger and identify any worker, MCP, console, Sentry and OpenTelemetry sinks requiring separate controls.
4. GigaChat payload tests reject PII and staging/production routing.
5. Incident response tabletop evidence demonstrates escalation, evidence preservation and owner decisions without using production personal data.
6. Exact-SHA CI results and reviewer disposition are recorded.

The logger changes in this PR cover only Fastify request-log serialization and configured Pino redaction. They do not certify provider payload privacy, Sentry/OTel privacy, live runtime behavior or POPIA compliance.
