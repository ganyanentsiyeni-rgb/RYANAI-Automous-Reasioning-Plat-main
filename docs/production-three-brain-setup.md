# RyanAI three-brain provider configuration and verification

**Policy snapshot: 8 December 2026.** This guide documents code-defined provider routing and safe verification. It does not claim that credentials are configured, providers are reachable, a model is live-verified, or any provider is production-certified.

## 1. Canonical brain roles

RyanAI has three canonical reasoning roles. Provider names are adapters behind those roles, not additional brains.

| Brain | Authoritative provider | Default endpoint / model | Explicit override |
| --- | --- | --- | --- |
| Primary | NVIDIA | `https://integrate.api.nvidia.com/v1` / `nvidia/nemotron-3-ultra-550b-a55b` | Ollama |
| Secondary | Qwen | `https://api.together.xyz/v1` / `Qwen/Qwen3-235B-A22B-Instruct-2507-tput` | Ollama |
| Logic | OpenAI-compatible Logic adapter | `https://api.openai.com/v1` / `gpt-4o-mini` | OpenAI, Grok/xAI, or Ollama |

There are **no automatic provider fallbacks**. A selected provider that is missing credentials, model configuration, or endpoint readiness must fail closed; it must not silently route the prompt to another cloud provider.

### Primary — NVIDIA / Nemotron

- Credential: `NVIDIA_API_KEY`.
- Endpoint override: `NVIDIA_API_ENDPOINT`.
- Model override: `NVIDIA_MODEL` or `PRIMARY_REASONING_MODEL`.
- Canonical role selector: `PRIMARY_REASONING_PROVIDER=nvidia` (the default).

### Secondary — Qwen

The credential is selected against the configured endpoint host:

| Endpoint family | Preferred credential | Compatibility fallback |
| --- | --- | --- |
| Together | `TOGETHER_API_KEY` | `QWEN_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` | `QWEN_API_KEY` |
| Alibaba Model Studio / DashScope | `DASHSCOPE_API_KEY` | `QWEN_API_KEY` |
| SiliconFlow | `SILICONFLOW_API_KEY` | `QWEN_API_KEY` |
| Custom OpenAI-compatible host | `QWEN_API_KEY` | None |

- Endpoint override: `QWEN_API_ENDPOINT`; `TOGETHER_API_ENDPOINT` is a compatibility alias.
- Model override: `QWEN_MODEL` or `SECONDARY_REASONING_MODEL`.
- Canonical role selector: `SECONDARY_REASONING_PROVIDER=qwen` (the default).
- The Qwen brain never borrows `OPENAI_API_KEY`. Use a credential issued for the selected endpoint and region.

### Logic — OpenAI-compatible adapter

- Default endpoint: `https://api.openai.com/v1`.
- Default model: `gpt-4o-mini`; this default is intentionally unchanged to avoid silently increasing inference cost.
- Credential precedence: `LOGIC_API_KEY` first, then `OPENAI_API_KEY` only when the Logic key is unset or empty.
- Endpoint overrides: `LOGIC_API_ENDPOINT`, then `OPENAI_BASE_URL`.
- Model overrides: `LOGIC_REASONING_MODEL`, `LM_STUDIO_MODEL`, or `OPENAI_MODEL`.
- To select GPT-6.3 Astra explicitly, set `LOGIC_REASONING_MODEL=gpt-6.3-astra` and keep `LOGIC_REASONING_PROVIDER=openai`. If `OPENAI_MODEL_ALLOWLIST` is explicitly populated, include `gpt-6.3-astra` in that allowlist. Astra routes through the native Responses API adapter; existing Logic authorization and server-side tool allowlists remain in force. Provider-hosted tools (web/file search, Code Interpreter, remote MCP, computer use and hosted shell) are not enabled by selecting this model.
- Canonical selector: `LOGIC_REASONING_PROVIDER=openai` (the default).

A non-empty but invalid `LOGIC_API_KEY` takes precedence over a valid `OPENAI_API_KEY`; correct the selected key rather than expecting an automatic fallback.

## 2. Ollama — explicit local/private adapter

Ollama is an adapter that can serve one of the three brain roles; it is not a fourth brain.

- Select it explicitly with the corresponding role selector, for example `PRIMARY_REASONING_PROVIDER=ollama`.
- Default local OpenAI-compatible endpoint: `http://127.0.0.1:11434/v1`.
- Docker Compose defaults to `http://host.docker.internal:11434/v1` so the API container can reach an Ollama process on the Docker host.
- Model: `OLLAMA_MODEL` or the selected role's model override. The model must be explicitly configured/allowlisted.
- Remote Ollama requires `OLLAMA_AUTH_TOKEN`; `OLLAMA_API_KEY` is accepted only as a compatibility alias.
- Loopback/local Ollama can run without a cloud credential. Remote endpoints require HTTPS and authentication; HTTP is restricted to approved local loopback or Docker-host gateway addresses.

The explicit Ollama selector never falls back to NVIDIA, Qwen, OpenAI, or another cloud provider when local inference is unavailable. Verify endpoint reachability, installed model identity and an exact inference challenge before treating it as healthy.

The dedicated `ollama-verification.yml` workflow is manual-only and tests an authenticated remote Ollama endpoint. Its hosted runner cannot verify a model installed only on a developer's loopback machine; local host connectivity must be verified in the intended Docker/runtime environment.

## 3. OrcaCyber Zero 1.5 — security-research evaluation only

OrcaCyber is a separately governed security-analysis specialist, **not a fourth reasoning brain** and not a replacement for NVIDIA primary, Qwen secondary or OpenAI Logic.

- Provider ID: `orca`; model ID: `orca/orcacyber-zero-1.5`.
- Endpoint is pinned to `https://api.orcarouter.ai/v1`; custom endpoints are rejected.
- Server-only credential: `ORCAROUTER_API_KEY`. Do not use the shared generic model key.
- Explicit allowlist: `ORCA_MODEL_ALLOWLIST=orca/orcacyber-zero-1.5`.
- Development-only approval: `ORCA_SECURITY_RESEARCH_APPROVED=true`, plus the explicit per-request `X-RyanAI-Security-Research-Mode: true` intent.
- Staging and production probes/requests are blocked. The default approval flag is false.
- Responses are capped at 4,096 output tokens. The model receives analysis prompts only; the current gateway does not pass scanner, shell, browser, exploit or arbitrary function tools to it. It is not yet wired to Strix or another autonomous pentest harness; that requires a separately reviewed harness adapter and explicit target-scope controls.
- Use only synthetic findings or code from repositories and systems you own or are authorized to assess. Keep active testing inside an isolated lab; no production target scanning or autonomous exploit execution is enabled.
- OrcaRouter lists Zero 1.5 as access-gated to its Security Research tier. RyanAI configuration does not grant that vendor entitlement. A live test remains blocked until the account has been approved and a server-side key is privately provisioned.

The provider's advertised benchmarks and 1M context are vendor claims; they are not RyanAI certification. The listed rate is USD $3/M input and $7.50/M output, so live evaluation must be deliberately budgeted. Do not enable paid usage by merely adding the model ID to source control. Until OrcaRouter's Zero Data Retention setting and applicable contractual terms are verified for the account, send only synthetic findings or non-sensitive source excerpts. The prompt scrubber is pattern-based, not a complete data-loss-prevention system. Use a provider API key with a low spending limit.

## 4. GigaChat — evaluation only

GigaChat is a separately registered evaluation provider, not a canonical brain role and not a production fallback.

- Adapter: `gigachat-oauth`.
- Authorization key: `GIGACHAT_AUTH_KEY`; the API exchanges it for a short-lived OAuth access token.
- Endpoint default: `https://api.giga.chat/v1`.
- Model allowlist: `GIGACHAT_MODEL_ALLOWLIST`; default evaluation model is `GigaChat`.
- Scope: `GIGACHAT_SCOPE`, default `GIGACHAT_API_PERS`.
- Evaluation activation: `GIGACHAT_EVAL_APPROVED=true` plus the explicit `X-RyanAI-Eval-Mode: true` request header.

GigaChat is blocked in staging and production, cannot be used for production traffic or PII, and must remain opt-in. The API gateway enforces the environment, approval-variable and explicit-header checks. The dedicated `gigachat-evaluation.yml` workflow is manual-only and uses a disposable evidence database.

Do not place GigaChat in a primary, secondary or Logic fallback chain. Do not weaken its evaluation restrictions to make a general health check pass.

## 4. Other registered providers

The API-owned registry also includes DeepSeek, Anthropic, OpenRouter and xAI. They are distinct provider adapters, not additional canonical brain roles. Each requires its own endpoint, credential and model allowlist. Anthropic uses its native Messages adapter; the others use the supported OpenAI-compatible adapter. OpenRouter model overrides are limited to the explicit catalog in `src/agent/modelSelection.ts`.

Provider registration or a green unit test does not certify a provider for production use.

## 5. Credential and data boundaries

- Provider credentials belong only in the approved server-side API runtime secret store or the isolated verification workflow's secret environment.
- Never place provider credentials in Git, Docker build arguments, `VITE_*` variables, browser bundles, artifact manifests, issue comments, logs or chat.
- The public frontend receives no model-provider credential and does not call provider endpoints directly.
- The API owns provider selection, credential resolution, model allowlists, invocation and normalized error handling.
- MCP is a protocol client. It carries delegated identity to the API-owned provider gateway; it must not receive provider keys or decide its own provider permissions.
- Gen-X authorization remains independent of model output. A model cannot approve its own action, expand a capability or bypass human approval.

## 6. Verification and certification

The repository has three separate manual verification paths:

1. `.github/workflows/provider-verification.yml` probes the configured primary, secondary and Logic brain using the same runtime endpoint/model/credential resolver. It validates an exact challenge and records sanitized health evidence in a disposable PostgreSQL service.
2. `.github/workflows/ollama-verification.yml` checks authenticated remote Ollama inventory, model availability and inference.
3. `.github/workflows/gigachat-evaluation.yml` performs the isolated GigaChat evaluation challenge under its evaluation-only policy.

These workflows are not automatic deployment steps. Live inference may be billable and requires the relevant provider secret and model entitlement. Dispatch them deliberately; do not infer a successful live probe from a queued workflow, configuration entry, unit test, or previous provider status.

The certification matrix `config/providers/provider-certification-matrix.yaml` currently marks NVIDIA, Qwen, Ollama, OpenAI, DeepSeek, Anthropic, OpenRouter and xAI as `PENDING_CERTIFICATION`; GigaChat is `EVALUATION_ONLY`. It states that no provider is production-certified by configuration alone.

Production activation requires all applicable evidence:
- Secret-manager reference validation without disclosing values.
- Authenticated live inference using the exact runtime endpoint, credential and model allowlist.
- Provider/model identity and sanitized usage evidence.
- Required data-retention / zero-data-retention contractual evidence.
- Exact-SHA CI and security checks.
- Runtime identity verification and a controlled failure/abstention test.

A provider status must distinguish `UNCONFIGURED`, `DEGRADED` and `HEALTHY`. Configuration presence alone is not health; health alone is not certification.

## 7. Hosting and release boundaries

- **Netlify** is the sole application hosting target. The Vite frontend uses static publishing, the Fastify API is being adapted to Netlify Server, and remaining workers/gateways must be converted to Netlify Functions, Background Functions, Scheduled Functions or durable server work.
- **Netlify** is the sole application hosting target. The Vite frontend uses static publishing, the Fastify API runs through Netlify Server, and remaining workers/gateways must be converted to Netlify Functions, Background Functions, Scheduled Functions or durable server work.
- Dockerfiles and the exact-SHA artifact bundle remain independently build- and security-validated for local and CI reproducibility. Building an image does not publish or deploy it.
- Existing managed database ownership and data are preserved. No migration, schema write, credential change or production traffic cutover is implied by the Netlify runtime conversion.
- Netlify Server's current scale-to-zero and Early Access limits mean polling loops are not treated as 24/7 services. Scheduled and durable work requires explicit event/lease/idempotency design.
- The release workflow is Netlify-only and manual. A production web deployment requires all required checks to pass on the exact current `main` SHA and the explicit `PUSH DEPLOY` phrase. No deployment is authorized by this document.
- No hosted U2EB, staging or production database migration, write, restore or data transfer is authorized here. Database schema delivery remains a separately reviewed commit → CI → deployment process with environment-specific approval.

## 8. Live E2E probe credentials

`TEST_ADMIN_ACCESS_TOKEN` is a short-lived Supabase admin user's access JWT for the test runner; it is not a provider credential and is not required by the provider adapter itself. Store it only as an encrypted GitHub Actions secret for the specific E2E workflow that needs it. Keep `TEST_USER_ACCESS_TOKEN` separate if user-authenticated E2E coverage is required.

The admin live probe calls `POST /api/agent/ops/brains/probe`, is rate-limited, and makes real provider calls. Use it only after the intended API runtime and all three provider credentials have been configured and the owner explicitly authorizes the live test. Never expose the token to the frontend or commit it.

## 9. Readiness acceptance

Do not describe the three-brain system as production-ready until all of the following are evidenced on the intended runtime and exact reviewed source SHA:

1. Primary, secondary and Logic each resolve to the intended provider, endpoint and model.
2. The selected credential is the credential for that endpoint; no cross-provider credential borrowing occurs.
3. Each brain passes an authenticated live challenge and records sanitized evidence.
4. Ollama, when selected, proves local/remote reachability and installed model identity; failure does not trigger cloud fallback.
5. GigaChat remains blocked outside explicitly approved development/evaluation traffic.
6. Provider/model allowlists, Gen-X authorization, timeouts, cancellation, abstention and error sanitization pass.
7. Durable AgentRun/worker evidence and recovery are verified separately from provider health.
8. Required exact-SHA CI/security checks complete successfully. Queued, skipped, cancelled, missing, stale or provider-blocked checks are not passes.

This guide does not authorize provider secret creation or rotation, live inference, production deployment, database migration, paid upgrades, or a change to Gen-X or GigaChat policy.
