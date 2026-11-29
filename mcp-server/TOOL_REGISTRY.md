# RyanAI MCP tool registry

The MCP manager exposes a read-only `tool_registry` catalogue and keeps action tools disabled unless an operator explicitly enables them.

## Enablement

Set `RYANAI_MCP_ENABLED_TOOLS` to a comma-separated list of exact tool names:

```sh
RYANAI_MCP_ENABLED_TOOLS=platform_health,repository_status
```

The registry is fail-closed:

- An unset or empty variable exposes only `tool_registry`.
- Unknown names cause MCP server startup to fail instead of silently accepting a typo.
- A configured tool that is not available in the current runtime causes startup to fail.
- `tool_registry` is always available for read-only discovery and cannot be added to the action allowlist.
- Tool metadata reports ownership, risk, availability, enablement, and the enablement mechanism.

## Current boundary

The Streamable HTTP transport uses short-lived API-issued delegated identities, not a shared end-user bearer token. The API verifies the Supabase-authenticated user, issues only allowlisted scopes, and re-evaluates Gen-X authorization for each tool call. The service-to-API credential and HMAC signing secret are separate secrets held by the MCP service and API.

The delegated HTTP scope map currently includes the four read-only diagnostic/catalogue tools and the separate `reasoning_route` capability. Reasoning is an external provider request, not a read-only action: it requires an explicit `reasoning_request` scope and passes through the API provider gateway, Gen-X checks, provider configuration and model allowlist. The MCP process does not hold provider credentials.

The communications tools `comms_policy_read` and `comms_draft_prepare` are present in the canonical registry/runtime but are not mapped to delegated HTTP scopes. They are therefore not exposed by the delegated HTTP transport. Draft preparation never dispatches. Do not infer that registry presence or operator enablement grants delegated execution.

STDIO remains a separately managed trusted local-process boundary; protect it with OS permissions. Do not treat stdio access as proof of remote delegated HTTP authorization.

## Validation

Run `npm --prefix mcp-server run check`. The check includes unit tests for default-deny behavior, explicit allowlisting, unknown names, unavailable tools, and registry metadata.

## Communications contracts

The following tools are disabled by default and require explicit operator allowlisting:

```sh
RYANAI_MCP_ENABLED_TOOLS=comms_policy_read,comms_draft_prepare
MCP_AUTH_TOKEN=<at-least-32-character-random-secret>
```

- `comms_policy_read`: channel policy only; no private history, contacts or provider access.
- `comms_draft_prepare`: validated draft only; always reports `approvalRequired=true` and `dispatchPerformed=false`.
- Enabling either tool requires `MCP_AUTH_TOKEN` to contain at least 32 characters. Streamable HTTP checks the bearer token with constant-time comparison.
- The shared bearer token authenticates the MCP client/service, not a human end-user. These tools must not be used for delegated private-history access or provider dispatch.
- Stdio access is a trusted local-process boundary; protect it with OS permissions.


## Canonical tool contract metadata

Each registry entry now exposes a stable `toolId` (`ryanai.mcp.<tool-name>`), contract `version`, the runtime's actual `inputSchema`, an `outputContract` identifier, a bounded `timeoutMs`, and an `idempotency` classification alongside its existing owner, risk, capability, execution, approval, audit and hard-deny fields.

- `safe` means repeating the operation does not create an externally visible mutation.
- `best-effort` means the operation may perform local work and callers must not assume retry safety.
- `non-idempotent` means a repeated request may repeat provider/model work; callers must not retry blindly.

The registry reports the schema from the tool actually available in the current process. An unavailable tool is never made available by metadata. These fields describe the current MCP server contract; they do not grant scopes, bypass API-issued delegation, skip execution-time Gen-X authorization, or enable a tool. The operator allowlist and delegated scope intersection remain mandatory.

`outputContract: mcp-text-content` identifies the current MCP text-content response envelope; it is not a promise that every tool returns the same business payload.
