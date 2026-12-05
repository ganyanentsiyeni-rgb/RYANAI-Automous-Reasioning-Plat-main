# RyanAI Workload Identity and Credential Lifecycle Registry

**Artifact:** ART-302  
**Owner:** RMN Ganyane (Pty) Ltd  
**Secret policy:** Names-only references; no plaintext secret values in Git, prompts, logs or container layers.

## 1. Workload identity inventory

This is the intended capability contract, not proof that runtime identities, tokens, database roles or deployment bindings are provisioned.

| Workload ID | Component | Intended capabilities | Explicitly denied |
|---|---|---|---|
| gateway-api | Fastify API gateway | Authenticate sessions, verify webhooks, evaluate authorization, dispatch approved jobs | Direct production DDL; reading provider key values; unapproved outbound communications |
| orchestrator-core | LangGraph supervisor | Manage AgentRun state and invoke authorized workers | Direct external transmission; bypassing approval gates |
| inference-worker | Provider router | Invoke approved providers; emit sanitized probe evidence | GigaChat outside dev/eval; logic-brain fallback |
| comms-worker | External communications | Execute approved sends; record idempotent receipts | Unapproved broadcasts; mutation of AgentRun reasoning state |
| audit-worker | Audit ledger | Append and verify hash-chained audit events | Updating or deleting prior audit events |
| local-inference-daemon | Ollama runtime | Serve approved local models through loopback or authenticated tunnel | Unauthenticated public ingress |
| hud-client | Web and desktop clients | User session operations and approval requests | Direct database access; server-side provider credentials |
| ci-provenance-runner | GitHub Actions | Build, test, attest and read-only inspect approved targets | Production database writes; manual gate bypass |

## 2. Names-only credential registry

| Variable | Intended owner | Rotation target |
|---|---|---|
| NVIDIA_API_KEY | inference-worker | 90 days |
| QWEN_API_KEY | inference-worker | 90 days |
| OPENAI_API_KEY | inference-worker | 90 days |
| OLLAMA_AUTH_TOKEN | inference-worker / local-inference-daemon when tunnel-authenticated | 90 days |
| GIGACHAT_AUTH_KEY | dev/eval inference only | 30 days |
| DATABASE_URL | gateway-api / orchestrator-core / audit-worker as least privilege requires | 90 days |
| REDIS_URL | gateway-api / orchestrator-core | 90 days |
| TWILIO_AUTH_TOKEN | comms-worker / webhook verifier | 90 days |
| RESEND_API_KEY | comms-worker | 90 days |
| GITHUB_APP_PRIVATE_KEY | narrowly scoped GitHub integration | 180 days |
| JWT_SIGNING_SECRET | gateway-api | 90 days |

Store values only in the applicable platform secret manager or local ignored .env file. Production startup must fail closed when a selected provider lacks a validated secret reference. Never paste secret values into issues, PRs or chat.

## 3. Database role intent

| Role | Intended access |
|---|---|
| ryanai_app_rw | Application tables only; no schema administration |
| ryanai_audit_append | Append/read audit records; no update/delete |
| ryanai_readonly_ci | Metadata and schema reads only |
| ryanai_migrator | CI migration identity only, disabled for runtime services and subject to explicit migration approval |

These role names are policy proposals until verified against actual database grants. Do not create roles or alter grants as part of documentation delivery.

## 4. Rotation procedure

1. Generate a replacement credential in the upstream provider or database console.
2. Add it to the secret manager without exposing its value in Git or chat.
3. Record owner approval and affected workload/environment.
4. Deploy only through exact-SHA CI after required checks pass.
5. Revoke the old credential and run a bounded, sanitized verification probe.
6. Record the result, timestamp and deployment SHA without recording credential material.
