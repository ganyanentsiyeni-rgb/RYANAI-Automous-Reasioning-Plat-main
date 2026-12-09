# Compose model and tool alignment

**Status:** Draft alignment note — findings, proposed defaults, and open decisions only  
**Source baseline:** `origin/main` at `31315e1` (2 December 2026)  
**Change boundary:** Documentation only. This note does not change runtime code, `docker-compose.yml`, or `.env.example`.

## Purpose

Align the reference Compose pattern with RyanAI's existing model, MCP, communications, and deployment boundaries without importing incompatible assumptions from the reference.

The reference pattern has three parts:

1. A local Qwen 3 model (`qwen3`, `ai/qwen3:4b-F16`) served by Docker Model Runner.
2. A tool gateway using `docker/mcp-gateway`, exposing `brave_web_search`, `get_article`, `get_summary`, `get_related_topics`, and `send-email`.
3. An agent that depends on the gateway and receives its tool access through that gateway.

The reference is an input for comparison, not an implementation specification. RyanAI's authorization, local-inference, and communications rules remain authoritative.

## Mapping to RyanAI

| Reference component | RyanAI equivalent at the source baseline | Gap or constraint |
| --- | --- | --- |
| `models: qwen3` using Docker Model Runner | Qwen is the secondary reasoning brain, served through the Ollama adapter or an OpenAI-compatible Qwen endpoint | No Docker Model Runner adapter is present. The Compose `models:` element is not currently used by the repository. |
| `mcp-gateway` using `docker/mcp-gateway` | `mcp-server` exposes the governed tool registry over HTTP on port 8765. The `ci-mcp-gateway` profile runs MCPJungle only for disposable CI authentication/ACL smoke tests; persistent runtime is disabled pending delegated-token refresh. | The reference's Brave search and article/summary tools are not present in the inspected MCP tool set. |
| Direct `send-email` tool | `send_email` is an approval-gated action queued through the communications workflow | Direct, ungated sending must not be introduced. |
| Agent depends on gateway | The Compose `api` service depends on the health of `mcp-server` | The service dependency is already represented; model endpoint wiring is different. |
| `--secrets=/app/env` | Compose `env_file` for local configuration; protected runtime settings in deployment environments | Retain the existing environment-file and deployment-secret model. Do not mount or expose a broad secrets file to a model or tool container. |

## Verified repository behavior

The following observations are recorded from the supplied source review at the baseline above. Recheck them against the target commit before implementation.

### Model endpoints and brain selection

- `src/config/models.ts` reads `MODEL_GATEWAY_URL` (default `http://localhost:8000/v1`) and `LOCAL_MODEL_URL` (default `http://localhost:8080/v1`). Compose passes both values to `api`.
- `src/agent/providerConfig.ts` selects the Ollama adapter only when `SECONDARY_REASONING_PROVIDER` or `QWEN_PROVIDER` is set to `ollama`. Its default endpoint is `http://127.0.0.1:11434/v1`.
- The provider configuration's `validateEndpoint` requires HTTPS for cloud endpoints and permits HTTP only for loopback or the exact Ollama runtime hosts (`ollama` and `host.docker.internal`) on port 11434 with the `/v1` endpoint path.
- `src/config/llm.ts` permits `RYANAI_INFERENCE_MODE=local` only with an Ollama URL on port 11434 and an approved host: `localhost`, `127.0.0.1`, `::1`, `ollama`, or `host.docker.internal`.
- The current `docker-compose.yml` has no `ollama` service.

These constraints mean that simply adding an `ollama` service and setting the brain endpoint to `http://ollama:11434/v1` would not be a valid configuration without a separately reviewed change to endpoint validation and its tests. This note does not propose bypassing that validation.

### Compose and MCP

- The Compose `mcp-server` service publishes port 8765 on loopback (`127.0.0.1:8765`).
- The `ci-mcp-gateway` profile runs MCPJungle only for disposable CI authentication/ACL smoke tests; persistent runtime is disabled pending delegated-token refresh.
- The inspected MCP tool names are `platform_health`, `repository_status`, `run_project_checks`, `tool_registry`, `comms_draft_prepare`, and `comms_policy_read`; the server identifies itself as `ryanai-mcp-manager`.
- The default `RYANAI_MCP_ENABLED_TOOLS` value in Compose names `ryanai_stack_manifest`, which was not found in the inspected MCP server tool-name search. This mismatch should be resolved through an explicit registry/configuration review before relying on that allowlist value.

### Communications and topology

- `src/agent/tools/gatedCommsTools.ts` exposes `send_email` as a queued action.
- `src/approvals/rules.ts` classifies `send_email` as approval-gated.
- `docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md` assigns Qwen the secondary reasoning role and Ollama the local inference adapter role. Local model selection must not fall back to a cloud provider.
- The canonical topology treats MCPJungle as an optional gateway adapter that remains on a private network unless separately approved.

## Proposed defaults — not implemented

These are documentation-level recommendations derived from the mapping and the constraints above. They are not authorization to change code or infrastructure.

1. **Keep Ollama as the local Qwen integration for now.** Do not add Docker Model Runner or Compose `models:` until an adapter, endpoint contract, lifecycle, and test coverage are explicitly selected and approved.
2. **Do not assume Compose service DNS is accepted by the Qwen provider adapter.** Any future container-to-container endpoint proposal must reconcile the HTTPS/loopback validation in `providerConfig.ts` with the local-mode allowlist in `llm.ts`. Do not weaken endpoint validation merely to make a sample Compose file work.
3. **Keep local-only inference fail-closed.** When `RYANAI_INFERENCE_MODE=local` is selected, unavailable local inference must remain unavailable; it must not silently route to a cloud provider.
4. **Use the existing `mcp-server` as RyanAI's governed tool surface.** Keep MCPJungle CI-only and disabled for persistent runtime until the delegated-token broker is implemented and tested. Do not replace the existing server or expose a second public gateway just to mirror the reference topology.
5. **Do not add the reference search/article tools by implication.** Brave search, article retrieval, summarization, and related-topic tools require separate product, provider, credential, data-handling, and tool-registry decisions.
6. **Preserve the approval gate for email.** `send_email` must remain a queued, policy-checked action requiring the existing approval path. A direct `send-email` MCP tool is out of scope.
7. **Retain the current secrets boundary.** Use Compose `env_file` for local development and protected settings in hosted environments. Do not pass a general-purpose environment file as a tool argument or make secrets available to model context.
8. **Keep service dependencies health-based.** The API should depend on the MCP service's health contract, not merely container start order. Any model service dependency should be added only after the chosen local inference lifecycle and health check are defined.
9. **Reconcile the MCP enabled-tools default.** Confirm whether `ryanai_stack_manifest` is intentionally supplied by a dynamically registered component or is stale configuration. Align the default allowlist with the actual server registry only after that ownership is established.

## Open decisions requiring owner approval

| Decision | Question to resolve | Evidence required before implementation |
| --- | --- | --- |
| Local model runtime | Continue with Ollama, adopt Docker Model Runner, or support both through an explicit adapter? | Supported runtime/version, model identifier and quantization, resource requirements, licence, lifecycle, and maintenance owner |
| Qwen endpoint topology | Should the API reach Ollama through host networking, a loopback-bound host endpoint, or a future service-name endpoint? | A documented network path that passes both endpoint validators; tests for accepted and rejected hosts; no cloud fallback |
| Model configuration ownership | Should `MODEL_GATEWAY_URL`, `LOCAL_MODEL_URL`, and the Qwen adapter endpoint remain separate settings? | Clear provider precedence, defaults, health semantics, and compatibility tests |
| MCP gateway role | Is MCPJungle required for this local workflow, or is the existing MCP server sufficient? | Threat model, authentication/authorization path, private-network boundary, and operational owner |
| Reference search tools | Should any of Brave search, article retrieval, summaries, or related topics be added? | Provider selection, credential handling, licence/terms review, data retention, tool schemas, allowlist, tests, and approval policy |
| Email tool exposure | How should agents request email delivery? | Retain the current queued approval workflow; verify that no new direct-send path bypasses it |
| MCP allowlist mismatch | Is `ryanai_stack_manifest` dynamically registered or stale? | Registry source, startup behavior, and a test proving the configured allowlist matches available tools |
| Secrets and configuration | Are additional local-only variables required for the selected runtime? | Minimal variable list, safe defaults, secret classification, ignore rules, and deployment secret ownership |

## Explicit non-goals

This alignment note does not:

- edit `docker-compose.yml`, `.env.example`, Dockerfiles, application source, workflows, or deployment configuration;
- add Docker Model Runner, Ollama, MCPJungle, or any other service;
- add or enable Brave search, article, summary, related-topic, or email tools;
- change endpoint validation, inference-mode behavior, provider fallback, MCP authorization, or tool allowlists;
- weaken approval requirements or permit direct email delivery;
- change secrets, credentials, production services, databases, or deployment state.

## Suggested implementation sequence after approval

1. Resolve the owner decisions above and record the selected local model runtime and network topology.
2. Write a small architecture decision record for the selected Qwen adapter and endpoint contract.
3. Reconcile the MCP registry and enabled-tools default; decide separately whether MCPJungle is needed.
4. Specify any new search/article tools independently, including data handling and provider credentials.
5. Keep email on the existing approval-gated path and add regression tests against direct-send bypasses.
6. Only then prepare a narrowly scoped implementation PR with Compose, environment-example, adapter, and test changes as required.
7. Validate local-only mode, health checks, MCP authentication/allowlists, and the no-cloud-fallback guarantee. Do not infer production readiness from a successful Compose config check.

---

**Approval boundary:** This document records a proposed direction, not an implementation approval. Runtime and infrastructure changes require a separate explicit decision and review.
