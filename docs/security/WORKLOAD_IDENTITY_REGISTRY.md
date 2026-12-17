# RyanAI Workload Identity and Credential Lifecycle Registry

**Artifact:** ART-302  
**Owner:** RMN Ganyane (Pty) Ltd  
**Classification:** Internal security and operations documentation  
**Policy:** Names and metadata only. Never commit, paste, log, or embed secret values, private keys, tokens, connection strings, or credential-bearing URLs.

## 1. Purpose and evidence boundary

This registry defines intended workload identities, capability boundaries, credential ownership, rotation, revocation, and the evidence required to claim an identity is active. It is a control contract, not an inventory of provisioned cloud principals.

**Current evidence status:** Every workload identity and database role below is **UNVERIFIED** until its environment-specific principal, binding, permissions, and revocation path are evidenced. A row in this document does not prove that a service account, token, database role, OIDC trust, secret, or platform binding exists.

Do not create identities, change grants, rotate credentials, revoke access, or write to any database as part of this documentation artifact.

## 2. Workload identity inventory

| Workload ID | Component / boundary | Intended capabilities | Explicitly denied | Status |
|---|---|---|---|---|
| gateway-api | Fastify API gateway | Authenticate sessions; verify webhooks; evaluate authorization; dispatch approved jobs | Direct production DDL; reading provider key values; unapproved outbound communications | UNVERIFIED |
| orchestrator-core | LangGraph supervisor | Manage AgentRun state; invoke authorized workers | Direct external transmission; bypassing approval gates; schema administration | UNVERIFIED |
| inference-worker | Provider router | Invoke explicitly selected approved providers; emit sanitized probe evidence | GigaChat outside dev/eval; logic-brain fallback; secret disclosure | UNVERIFIED |
| comms-worker | External communications adapter | Execute explicitly approved sends; record idempotent delivery receipts | Unapproved broadcasts; changing AgentRun reasoning/execution state from delivery receipts | UNVERIFIED |
| audit-worker | Audit ledger | Append and verify hash-chained audit events | Updating or deleting prior audit events | UNVERIFIED |
| local-inference-daemon | Ollama runtime | Serve approved local models through loopback or authenticated tunnel | Unauthenticated public ingress; cloud-provider credential access | UNVERIFIED |
| hud-client | Web and desktop clients | User session operations; request approvals | Direct database access; server-side provider credentials | UNVERIFIED |
| ci-provenance-runner | GitHub Actions | Build, test, attest; read-only inspect approved targets | Production database writes; manual gate bypass; deployment outside authorized workflow | UNVERIFIED |

### Required identity metadata

For each deployed instance, record the following in the evidence ledger or approved platform inventory (not secret values):

- Workload ID, environment, service name, repository, and immutable source/deployment SHA.
- Principal or service-account identifier and issuer; redact account identifiers if the evidence is shared publicly.
- Authentication mechanism (for example, platform workload identity/OIDC, short-lived token, or managed secret reference).
- Exact resource scope and granted actions; include denied scopes where the platform supports them.
- Credential/identity owner, approver, creation and expiry timestamps, last rotation, and next rotation due date.
- Revocation mechanism, operator, timestamp, result, and post-revocation negative test.
- Evidence URL/reference, collection timestamp, and immutable evidence digest.

Do not record bearer tokens, private-key material, raw secret-manager exports, or full credential-bearing connection strings.

## 3. Environment and trust boundaries

| Environment | Intended trust boundary | Required evidence before ACTIVE |
|---|---|---|
| Local development | Developer-owned process and ignored local secret store | Local principal/configuration inspection; loopback/network binding check; no committed secrets |
| U2EB | RyanAI-2 non-production services and databases | Service-to-principal binding; environment-scoped secret references; least-privilege resource grants; revocation test |
| Staging | Netlify staging Functions and isolated staging data services only | Exact site/environment identity; scoped credentials; deployment SHA; successful positive and negative authorization tests |
| Production | Production workloads and production data only | Explicit owner authorization; production-scoped principal; least-privilege grants; audited rotation and revocation path; exact-SHA CI/deployment evidence |

No U2EB, staging, or production identity is marked active by this registry. Never reuse a staging credential in production or grant a workload access to an environment merely because it shares a service name.

## 4. Names-only credential registry

The names below are intended configuration references. Presence, ownership, scope, and validity must be verified in the relevant secret manager before use. Rotation intervals are policy targets, not evidence of current compliance.

| Configuration name | Intended consumer / owner | Rotation target | Scope and handling |
|---|---|---:|---|
| NVIDIA_API_KEY | inference-worker | 90 days | NVIDIA inference only; provider-specific secret reference |
| QWEN_API_KEY | inference-worker | 90 days | Qwen inference only; provider-specific secret reference |
| OPENAI_API_KEY | inference-worker | 90 days | OpenAI inference only; provider-specific secret reference |
| OLLAMA_AUTH_TOKEN | inference-worker / local-inference-daemon only when tunnel-authenticated | 90 days | Not required for loopback-only access unless configured by deployment |
| GIGACHAT_AUTH_KEY | dev/eval inference only | 30 days | Evaluation scope only; never authorize staging/production inference |
| DATABASE_URL | Individual database-consuming workload | 90 days | Prefer distinct per-workload, per-environment role credentials; do not share a superuser URL |
| REDIS_URL | gateway-api / orchestrator-core as required | 90 days | Environment-scoped Redis ACL/user and keyspace where supported |
| TWILIO_AUTH_TOKEN | comms-worker / webhook verifier | 90 days | Messaging account/subaccount scope; signature verification; no unrelated service access |
| RESEND_API_KEY | comms-worker | 90 days | Sending scope only; restrict domains/audiences where supported |
| GITHUB_APP_PRIVATE_KEY | narrowly scoped GitHub integration | 180 days | Prefer GitHub App installation permissions and short-lived installation tokens |
| JWT_SIGNING_SECRET | gateway-api | 90 days | Signing/verification boundary only; rotation must account for token expiry and key IDs |

Store values only in the applicable platform secret manager or an ignored local `.env` file. Never expose values in Git, build arguments, image layers, workflow logs, telemetry, issue comments, PRs, or chat. Production startup must fail closed when a selected provider lacks a validated secret reference.

## 5. Database role intent (not provisioned)

| Proposed role | Intended access | Explicitly excluded | Status |
|---|---|---|---|
| ryanai_app_rw | Application tables required by the specific service | Schema administration, role management, superuser | UNVERIFIED |
| ryanai_audit_append | Append and read audit records | Update/delete of prior audit events; schema administration | UNVERIFIED |
| ryanai_readonly_ci | Metadata and schema reads needed for CI inspection | DML, DDL, migration execution | UNVERIFIED |
| ryanai_migrator | CI migration identity, only for an explicitly approved migration workflow | Runtime service use; interactive/manual use; unattended production migration | UNVERIFIED |

These names are proposals until verified against actual grants in each database. Do not create roles, alter grants, run migrations, or write database rows under this artifact.

## 6. Rotation lifecycle

1. Identify the workload, environment, credential reference, owner, consumers, and rotation window.
2. Generate a replacement at the upstream provider or platform; keep the value inside the secret manager.
3. Add/update only the target environment's secret reference. Do not copy production credentials into CI or developer environments.
4. Validate the replacement with a bounded, sanitized, non-destructive health/authentication check.
5. Deploy through exact-SHA CI after the repository's required checks pass. Do not bypass gates or deploy manually.
6. Revoke the previous credential after the replacement is confirmed active, subject to a documented overlap window where the provider requires it.
7. Verify the old credential is rejected; record the result, timestamps, source/deployment SHA, and evidence digest.
8. Update the next rotation due date and notify the accountable owner.

If rotation fails, stop the affected operation and preserve the last known safe credential only for the minimum documented recovery window. Do not silently fall back to another provider or environment.

## 7. Revocation and offboarding

Revoke immediately when a workload is retired, compromised, transferred, or no longer needs the permission:

1. Disable the workload principal or revoke its token/session at the issuer.
2. Remove its secret-manager access and revoke/rotate credentials it could read.
3. Remove cloud, database, Redis, messaging, and repository grants associated with that principal.
4. Stop or redeploy the workload through the approved CI path if it may retain cached credentials.
5. Run a negative test proving the revoked principal cannot authenticate or perform its former action.
6. Review audit events for use after the revocation timestamp; preserve evidence without retaining secret material.
7. Record the operator, owner approval, affected resources, timestamps, result, and evidence digest.

For suspected compromise, prioritize containment and provider-side revocation; do not wait for a routine rotation window.

## 8. Evidence and activation criteria

A workload may be marked **ACTIVE** only when all of the following are available for the same environment and deployment revision:

- Verified principal identity and issuer.
- Verified service-to-principal binding.
- Actual granted permissions compared with this registry's capability boundary.
- Positive test for an allowed action and negative test for a denied action.
- Secret-manager ownership/reference evidence without the secret value.
- Rotation owner, next due date, and tested revocation procedure.
- Exact source SHA, deployment identity/revision, timestamp, and immutable evidence reference/digest.

Use these statuses consistently:

- **UNVERIFIED** — no sufficient environment-specific evidence.
- **PENDING** — evidence collection or remediation is in progress.
- **ACTIVE** — all activation criteria above have been verified.
- **REVOKED** — access has been disabled and a negative test recorded.
- **EXPIRED** — credential or identity validity window has elapsed.

A policy declaration, test fixture, environment-variable name, successful build, or deployment alone is not identity evidence.

## 9. Governance boundaries

- Sensitive outbound communications remain subject to verified human approval. Delivery receipts must not mutate AgentRun reasoning or execution status.
- Provider selection remains explicit and no-fallback; GigaChat remains evaluation-only until separately authorized and certified.
- The single-owner approval model remains unchanged; this registry does not add a second approver.
- CI is the only permitted commit-to-deployment path. No gate bypass, manual deployment, or unapproved production change.
- This document authorizes no credential rotation, identity provisioning, grant change, database write/migration, provider activation, or deployment.
