# Internal Jarvis control plane

RyanAI hosts Jarvis internally. The internal API does not require `JARVIS_BASE_URL` or `JARVIS_API_TOKEN`; those remain solely for optional outbound interoperability.

## Initial API

- `GET /api/jarvis/internal/health`: authenticated readiness check for the internal service and PostgreSQL.
- `GET /api/jarvis/internal/agents`: administrator-only registry of roles, capabilities and permissions.
- `POST /api/jarvis/internal/tasks`: administrator-only durable task submission through the existing AgentRun queue.
- `GET /api/jarvis/internal/tasks`: administrator-only task history.
- `GET /api/jarvis/internal/policy/:agentId/:capability`: administrator-only policy decision.
- `GET /api/jarvis/internal/audit`: administrator-only audit history.

Internal Jarvis task creation, initial handoff creation and the `task.queued` audit event commit in one PostgreSQL transaction; queue notification is emitted only after commit. If notification fails, the durable task remains recoverable by the worker's polling sweep. Privileged capabilities (secret access, production changes and deployments) are denied by the registry, including when a caller merely asserts approval. A future privileged executor must independently verify an approval record and enforce a separate execution boundary.

## MCPJungle

The `ci-mcp-gateway` Compose profile is a disposable CI smoke-test fixture only. Its Caddy proxy pins a short-lived delegated JWT and cannot refresh a per-principal identity. Persistent Jarvis/MCPJungle activation, operator registration, client provisioning and public exposure remain disabled until a refresh-capable broker and its authorization tests are implemented.

## Operational boundary

This first vertical slice reuses RyanAI's persisted AgentRun worker queue. It establishes the internal authenticated API, registry policy and durable audit trail. It does not claim that repository sandboxing, patch application, test evidence, MCPJungle registration (operator action still pending), or end-to-end approval execution are complete. Those require separate adapters and acceptance tests before the control plane can be called operational.


### MCPJungle CI registration note (2026-11-28)

The Docker workflow's isolated Enterprise gateway smoke test now imports its generated `.env` into the shell before passing the upstream token to MCPJungle. A non-empty-token guard prevents an accidental empty bearer token and unintended OAuth client-registration attempt. The fixture is disposable and CI-only; this does not change live MCPJungle registration or credentials.
