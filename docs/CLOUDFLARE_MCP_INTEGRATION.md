# RyanAI Cloudflare MCP Integration and Edge Security

## Purpose

Connect Cloudflare's managed MCP capabilities to RyanAI through a governed integration path. Cloudflare must not become a second, unmanaged agent gateway. MCPJungle remains the single upstream registry/proxy for agents; Cloudflare supplies edge access control, tunnel connectivity, WAF/rate controls, and Cloudflare account operations through its managed MCP service.

## Cloudflare MCP endpoints

Use Streamable HTTP endpoints:

- Cloudflare API MCP: `https://mcp.cloudflare.com/mcp` (preferred for account operations; Code Mode minimizes tool-context overhead).
- Cloudflare documentation MCP: `https://docs.mcp.cloudflare.com/mcp` (read-only documentation discovery).
- Cloudflare Agents SDK docs: `https://agents.cloudflare.com/mcp` (read-only engineering reference).

Cloudflare recommends OAuth for direct MCP clients. Its API MCP can also accept a Cloudflare API token for automation. Create a dedicated token restricted to the required account and permissions; never use a Global API Key.

## Gateway compatibility constraint

MCPJungle separates **upstream server authentication** from **downstream client authentication**. RyanAI pins MCPJungle 0.4.7 in the disposable `ci-mcp-gateway` Compose profile. The current RyanAI integration registers a static upstream bearer through the private Caddy proxy and uses static bearer tokens for downstream clients. This configuration does not establish a verified Supabase user principal for each downstream session and does not pass a per-user identity assertion to the upstream MCP server.

Do not treat an upstream OAuth grant as downstream user identity: a gateway-scoped upstream credential cannot authorize arbitrary RyanAI users. The repository does not currently demonstrate a supported downstream OAuth/OIDC hand-off for the pinned integration. Any future OAuth capability must be tested against the exact pinned release and shown to bind each client session to a verified RyanAI/Supabase principal before it can be used for delegated authorization.

Therefore:

1. Keep the current MCPJungle/Caddy topology CI-only. Do not enable persistent local or hosted gateway use.
2. Do not assume Cloudflare OAuth, Cloudflare Access, a gateway client name, or a static MCPJungle bearer identifies a verified RyanAI user.
3. Do not put a shared Cloudflare API token or gateway-wide OAuth grant behind the broker as a substitute for per-principal authorization.
4. Keep Cloudflare API access out of the gateway until credential storage, client identity, per-principal delegation, revocation and authorization tests pass. Read-only Cloudflare documentation may be evaluated separately without exposing the gateway.
5. Cloudflare Access is only an edge policy; it does not replace RyanAI MCP authentication, API-issued delegation, Gen-X checks or per-client tool allow-lists.

## RyanAI-native MCP transport is the default path

RyanAI already ships a dedicated Streamable HTTP MCP service in
`mcp-server/http.js`. It accepts an API-issued delegated bearer directly,
validates the issuer/audience/signature/expiry/scope, applies host and origin
checks and per-subject rate limiting, then reauthorizes each tool invocation
through the RyanAI API and Gen-X. The API derives the principal from the
verified Supabase bearer when issuing the delegation; clients cannot choose
their own subject or role.

For integrations that can connect directly to a Streamable HTTP MCP endpoint,
use this native service and omit MCPJungle entirely. It avoids the vulnerable
gateway's initialization endpoint, static upstream-token proxy, and unresolved
per-client identity translation. Keep the operator tool allowlist enabled and
do not expose non-delegated Comms, write, shell, database or deployment
capabilities through the delegated HTTP transport.

An additional gateway is justified only when a concrete client-routing or
multi-server aggregation requirement cannot be met by the native endpoint.
Any future gateway must first pass the product security gate below and
demonstrate verified per-principal OAuth/OIDC propagation end-to-end. A
gateway's own client token or a Cloudflare Access edge decision is not a
substitute for RyanAI's delegated identity and per-tool Gen-X checks.

## Pinned gateway security advisory (2026-12-09)

The currently pinned MCPJungle image is **0.4.7**. GitHub Security Advisory
[GHSA-cmc5-fj2v-47vr](https://github.com/advisories/GHSA-cmc5-fj2v-47vr)
(CVE-2026-145359) reports an unauthenticated initialization vulnerability in
`POST /init` affecting MCPJungle versions 0.1.11 through 0.4.7. The reported
impact includes unauthorized enterprise initialization and potential
administrative access or disabling authentication. The advisory rates this
critical (CVSS 9.2). No fixed version is identified in the advisory sources
reviewed on 2026-12-09.

Consequences for RyanAI:

1. Do not use MCPJungle 0.4.7 for a persistent local, shared, hosted, Jarvis or
   Cloudflare gateway.
2. Keep the existing Compose service behind the explicitly opt-in
   `ci-mcp-gateway` profile, bound only to loopback, and restricted to
   disposable CI runs with generated credentials. Never publish its port or
   expose it through a tunnel, reverse proxy or public interface.
3. Do not interpret loopback binding or the CI-only profile as a vendor fix.
   They are containment controls, not remediation of `POST /init`.
4. Before any future activation, require a vendor-fixed release, verify the
   fix in the exact image digest/source revision, and add a regression test
   proving unauthenticated initialization is rejected. Re-run the complete
   gateway authentication, authorization and ACL test suite against that
   exact release.
5. Do not attempt to work around this issue by switching to development mode,
   disabling enterprise authentication, or relying only on the Caddy proxy.

The separate per-principal identity-broker requirement remains in force.
Passing the identity-broker tests does not waive this product-level security
gate.

## Domain and hostname

The owner selected `ryanai.dev`; the intended gateway hostname is `mcp.ryanai.dev`. A registrar availability result is not a registration or proof of ownership. The domain has not been purchased, transferred, or added to Cloudflare. Do not create DNS or Tunnel routes until the owner separately authorizes registration/Cloudflare account changes and confirms the domain is active in the Cloudflare zone.

## Proposed service topology

```text
RyanAI agents / Jarvis
        |
        | per-client MCPJungle token + tool-group allowlist
        v
Cloudflare Tunnel (outbound connector; no inbound origin port)
        |
Cloudflare Access policy + WAF / rate limits
        |
        v
MCPJungle Streamable HTTP gateway (/mcp)
        |
        +--> RyanAI MCP server (private Docker network)
        |
        +--> Cloudflare API MCP (dedicated scoped bearer token; gated)
        +--> Cloudflare Docs MCP (read-only)
        +--> approved future upstreams
```

**Status: blocked / future design.** Do not provision a Cloudflare Tunnel, Access application, public hostname, or MCPJungle origin for RyanAI at this stage. The static Caddy token bridge is CI-only and cannot refresh per-principal delegated identities. Cloudflare exposure remains disabled until the refresh-capable broker and end-to-end authorization checks are implemented. The `cloudflare-edge` profile remains inactive. It must not be started until a per-principal, refresh-capable delegated-token broker and end-to-end authorization tests are complete.

Require both Cloudflare Access and the MCPJungle client token. For non-interactive agents, issue a distinct Cloudflare Access service token per agent and keep its client ID/secret in that agent's secret store; the agent must also send its individual MCPJungle bearer token. For human operators, use an approved identity-provider Access policy. Do not enable Access Managed OAuth for this MCPJungle origin unless the origin is updated to validate the Access JWT as Cloudflare requires. Access edge enforcement is not a substitute for MCPJungle tool authorization.

## Cloudflare API token policy

Start with read-only access only. Restrict resources to the exact Cloudflare account and zone RyanAI needs. Do not grant DNS edit, Workers deploy, account member, zone settings write, firewall write, or billing permissions for initial discovery.

If later approved write operations are needed, create a separate token for a narrowly defined change set and use explicit human approval. Do not expand the read-only token. Never put Cloudflare credentials in frontend variables, source code, Docker build arguments, committed Compose files, logs, or agent prompts.

## Registration and activation sequence

**Blocked. No activation steps are authorized or currently supported.** Do not create a named Tunnel, DNS route, Access application, service token, public hostname, or MCPJungle registration for RyanAI. The cloudflared service depends on the CI-only MCPJungle profile and must remain stopped. Revisit this section only after a per-principal refresh-capable broker is implemented, tested against the API-issued delegation endpoint, and reviewed for identity, scope, expiry, revocation and Gen-X enforcement.
## Cloudflare edge engineering scope

- Tunnel: outbound-only connector from the private network; no public origin port.
- Access: explicit identity/service-token policies for approved MCP clients; short-lived/revocable credentials where supported.
- WAF and rate limiting: protect the public hostname against abusive traffic; set per-client and per-route limits.
- DNS/TLS: use a dedicated MCP hostname and managed TLS; enforce HTTPS.
- Observability: correlate Cloudflare request IDs with MCPJungle and RyanAI request IDs; redact Authorization headers and tool arguments containing secrets or personal data.
- Workers: use a Worker only when a specific edge transformation, auth integration, or routing requirement exists. Do not deploy a second MCP server merely to duplicate MCPJungle.
- Recovery: document tunnel restart, Access policy rollback, token revocation, database backup/restore, and gateway health checks.

## Acceptance criteria

- [ ] Cloudflare documentation MCP connects over Streamable HTTP and returns a real documentation result.
- [ ] Cloudflare API MCP authenticates with OAuth directly, or with a dedicated scoped API token through the reviewed gateway path.
- [ ] Read-only token cannot perform a write operation.
- [ ] MCPJungle upstream credential storage and backups have passed review before a token is stored there.
- [ ] Each agent has an individual gateway identity and explicitly assigned tool group.
- [ ] Anonymous and unauthorized requests are denied.
- [ ] Future gate: cloudflared remains stopped until the delegated-token broker and gateway security tests pass.
- [ ] Tunnel token is delivered through an environment-backed Compose secret file and is not present in the process command line.
- [ ] Future gate: public routing is reviewed only after broker-backed authentication is available.
- [ ] Operator Access policy and per-agent service-token policies are tested; unauthenticated requests are denied.
- [ ] MCPJungle bearer-token authentication remains required after Cloudflare Access succeeds.
- [ ] Access Managed OAuth is not enabled unless MCPJungle validates the Access JWT.
- [ ] WAF and rate-limit policies are tested without locking out the operator.
- [ ] Logs include correlation IDs and redact credentials.
- [ ] Revocation of one agent credential does not affect other clients.

## Current status

The repository contains only implementation scaffolding for a possible future Cloudflare connector. No domain, zone, Tunnel, DNS route, Access application, service token, or Cloudflare API credential has been provisioned. The connector is intentionally blocked behind the CI-only MCPJungle dependency. Do not enable either profile or create account-side resources until the delegated-token broker and security acceptance tests are complete.
