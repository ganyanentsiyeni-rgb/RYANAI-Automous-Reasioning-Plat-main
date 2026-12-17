# RyanAI delegated MCP runtime topology

**Status:** delegated API/HTTP implementation is present in the repository; production deployment and end-to-end runtime certification remain unverified.

## Trust boundaries

1. **Identity provider — Supabase Auth.** The API verifies the user's access token with Supabase Auth. Client-supplied subject, role, owner flag and approval claims are not trusted.
2. **Control plane — RyanAI API.** The API issues a short-lived HMAC-SHA256 delegated identity only after the MCP service credential, verified Supabase user, requested allowlisted scopes and Gen-X policy checks pass.
3. **Protocol plane — MCP HTTP service.** The HTTP transport accepts only an API-issued bearer delegation. It verifies issuer, audience, signature, expiry, lifetime and scope, then intersects the token scopes with the operator-configured MCP allowlist.
4. **Execution authorization — API per tool call.** Before a delegated tool executes, MCP calls `POST /api/internal/mcp/authorize` with the delegated bearer token and its server-held `x-ryanai-service-token`. The API validates the token and scope again and evaluates Gen-X for the requested capability. Denial, timeout, invalid identity or unavailable API fails closed.
5. **Data plane — Supabase PostgreSQL/pgvector.** Application data and durable agent state remain behind the API's shared Prisma client. MCP diagnostics do not receive database credentials or direct SQL access.

## Delegated scope

The HTTP delegation contract currently supports these scopes:

- `tool_registry`, `repository_status`, `platform_health`, `ryanai_stack_manifest` — read-only diagnostics/catalogue access.
- `reasoning_request` — a separate external-model request capability. It is not read-only: the API applies Gen-X authorization at issuance and again at provider invocation, then enforces provider configuration, model allowlists, request bounds and provider timeout. Provider credentials remain API-side.

The token lifetime defaults to 60 seconds and cannot exceed 120 seconds. No shell, filesystem write, repository write, database, memory, communications dispatch, trading, deployment or infrastructure mutation scope is granted by this HTTP delegation contract. Communications draft tools are not mapped to delegated HTTP scopes and therefore are not exposed through this delegated transport.

The read-only scopes remain distinct from `reasoning_request`. Any future mutating or outbound scope requires a separately reviewed authorization contract, replay protection and an approval reference.

## HTTP transport protections

- MCP POST bodies are capped at 1 MiB by the SDK `maxRequestBodySize` option. This applies to both declared-length and streamed/chunked bodies; the local Content-Length check is an early rejection only.
- Authenticated MCP POST requests are limited to 120 per verified delegated subject per 60-second window. The limiter keys on the signed token subject, never on client-supplied forwarded-IP headers.
- The in-process limiter has a bounded 10,000-subject table and is local to each MCP process. It is a per-instance guard, not a deployment-wide quota; a shared edge/API limiter is still required if a global multi-replica ceiling is needed.
- `GET /health` remains outside the delegated MCP request limit for platform health probes. It exposes only service liveness, not tool execution.

## Runtime configuration contract

Names only; this change does not create or modify credentials.

- `RYANAI_MCP_DELEGATION_SECRET`: shared HMAC verification/signing secret; at least 32 characters.
- `RYANAI_MCP_SERVICE_TOKEN`: separate MCP-to-API service credential; at least 32 characters.
- `RYANAI_API_BASE_URL`: API origin; HTTPS is required for remote deployments.
- `MCP_HOST`: loopback for development; production defaults to `0.0.0.0`.
- `PORT` or `MCP_PORT`: runtime-provided `PORT` takes precedence.
- `MCP_ALLOWED_HOSTS`: explicit comma-separated MCP service hostnames.
- `MCP_ALLOWED_ORIGINS`: exact browser origins; empty by default.
- `RYANAI_MCP_ENABLED_TOOLS`: operator allowlist, intersected with the delegated user's scope.

Production HTTP startup fails when the API origin, service credential or delegation secret is missing. A deployed host must be explicitly allowlisted. No provider setting, environment variable or deployment is changed by this PR.

## Static Caddy/MCPJungle gateway limitation

The current Compose Caddy bridge injects one fixed `MCP_PROXY_DELEGATION_TOKEN` into every upstream request. Delegated assertions have a hard maximum lifetime of 120 seconds. This is suitable only for the disposable CI smoke test, which mints a narrowly scoped test assertion immediately before probing/registering the gateway. It is not a supported persistent local or hosted gateway design: a random string is not a valid assertion, and a valid assertion expires. Do not leave a long-running MCPJungle instance dependent on this static token.

Before enabling a persistent gateway, implement a refresh-capable broker that obtains a new API-signed assertion from a verified principal, preserves the separate MCP service credential, constrains the requested scope, and fails closed when refresh or Gen-X authorization fails. Do not extend assertion TTLs or weaken signature, identity, scope, or per-call authorization checks to make the static proxy appear persistent.

## Refresh-broker integration boundary

RyanAI already has the API-side primitives needed for a brokered exchange:

- `POST /api/internal/mcp/delegation` requires the separate MCP service credential and a verified Supabase user bearer. The API derives the subject, role and actor type from the authenticated principal; it does not accept a caller-supplied subject.
- The API evaluates Gen-X for every requested allowlisted scope before issuing an assertion. Assertions are audience-bound to `ryanai-mcp`, have a unique `jti`, and are capped at 120 seconds.
- `POST /api/internal/mcp/authorize` verifies the assertion, checks that the requested scope is present, and re-evaluates Gen-X at tool execution time.

The missing piece is not token renewal in isolation; it is a trusted downstream identity hand-off. The current MCPJungle configuration authenticates downstream clients with static client bearer tokens and registers one static upstream bearer token. It does not establish that a downstream client token represents a verified Supabase user, nor does the static Caddy proxy receive a trustworthy per-request user assertion. A broker must not infer a user from an MCPJungle client name, accept an unsigned identity header, or exchange one shared gateway credential for arbitrary user identities.

Before implementation, select and test a downstream OAuth/OIDC mechanism that binds each MCP client session to a verified RyanAI/Supabase principal. The broker must validate that identity, derive scopes from the approved client/principal policy, call the API delegation endpoint using the authenticated user bearer plus the separate MCP service credential, and inject only the resulting short-lived assertion into that request's upstream MCP call. Preserve per-call Gen-X authorization, expiry, revocation/session invalidation, request correlation and fail-closed behavior. If the pinned MCPJungle release cannot propagate a verifiable downstream identity to an upstream adapter, build or select a supported identity-aware gateway adapter rather than weakening the API contract.

## STDIO boundary

STDIO is a local process transport, not a remotely exposed HTTP endpoint. It remains a separately managed local-operator boundary. Do not expose the process to untrusted local clients or treat its presence as proof that the delegated HTTP topology is deployed.

## Database invariants

- Supabase PostgreSQL remains authoritative for durable application and task state.
- API routes and Studio workers use the same Prisma client and the same Session Pooler URL resolution.
- Production Supabase connections require verified TLS; no TLS verification bypass is permitted.
- This PR adds no database migration, table, policy, index or production database mutation.
- RLS, grants and policy coverage must be reviewed per table before direct client access is enabled; RLS enabled without a policy is deny-by-default, not proof that application access works.

## Verification required before release

- API TypeScript build and MCP syntax/test suite at the exact PR head.
- Regression tests for per-principal HTTP rate-limit windows, bounded limiter state and body-limit configuration; SDK transport enforces the 1 MiB cap for chunked bodies.
- API route tests for service authentication, delegated identity, scope mismatch, expiry and per-call Gen-X denial.
- MCP tests for invalid signatures, expiry, scope filtering, API denial and API timeout.
- Exact-head CodeQL, secret scanning, dependency/container scans and SBOM.
- A non-production integration test using an explicitly authorized test identity and read-only diagnostic scope.
- Human review and separate deployment approval.

Queued, skipped, missing or provider-blocked checks are not passing evidence.

## Canonical registry alignment — 25 November 2026

The API-issued MCP delegation scopes are checked against the canonical registry in `src/mcp/canonical-tool-registry.json` at module load. Each delegated scope must resolve to a canonical tool with the expected capability identifier and required audit metadata. This prevents the API delegation contract from silently drifting away from the MCP tool catalogue. A new or renamed delegated capability must update the canonical registry and its regression tests before it can execute.
