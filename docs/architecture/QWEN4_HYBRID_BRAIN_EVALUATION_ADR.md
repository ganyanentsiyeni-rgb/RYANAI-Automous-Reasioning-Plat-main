# ADR: Qwen4 hybrid reasoning evaluation for RyanAI

Date: 2026-12-05
Status: Proposed; evaluation only
Repository: ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main
Base commit: a2c8a9d45654661573997266a9f653e2b456ed4e

## Decision requested

Evaluate Alibaba Qwen4-35B-A3B as a candidate for both the primary reasoning role and the secondary verification role in RyanAI's existing three-brain architecture. Use a hybrid deployment design: controlled local Ollama inference where suitable, with explicitly configured cloud inference as a separately selected operating mode. Keep the deterministic Logic brain and the authorization/execution control plane independent of model output.

This ADR authorizes documentation and CI-backed evaluation planning only. It does not authorize model downloads, credential changes, hosted runtime changes, database migrations, production deployment, merging, or weakening governance.

## Repository evidence (main at the recorded base)

1. `src/agent/providerConfig.ts`
   - Defines canonical reasoning roles `nvidia`, `qwen`, and `logic`.
   - Defines `openai-compatible` and `ollama` inference adapters.
   - Maps primary to NVIDIA, secondary to Qwen, and Logic to deterministic-role configuration.
   - Supports explicit Ollama selection for the primary and secondary roles; Ollama selection does not silently fall back to a cloud provider.
   - Resolves the Ollama model from shared `OLLAMA_MODEL`, then the role-specific model override.
   - Allows HTTP loopback and the Docker host gateway under a constrained endpoint validator.

2. `src/agent/providerConfig.test.ts`
   - Covers canonical brain-role mapping.
   - Covers explicit Ollama selection and no-cloud-fallback behavior.
   - Existing tests use small example Ollama model identifiers; Qwen4-specific model selection, role isolation and runtime compatibility still require dedicated tests.

3. `src/agent/providerRegistry.ts` and `src/agent/providerRegistry.test.ts`
   - Already define Ollama as a provider entry and include an Ollama model allowlist.
   - Registry and runtime selection must be reconciled so the selected Qwen4 identifier is accepted consistently by configuration, health checks, probes and invocation.

4. `docker-compose.yml`
   - Passes the three role selectors and Ollama endpoint/model variables to the API container.
   - The current shared Ollama model default is `qwen2.5:1.5b`; it is not a Qwen4 deployment.
   - Compose variable wiring does not prove the daemon is installed, reachable, selected, or serving inference.

5. `src/config/llm.ts`, `src/config/llm.test.ts`, and `docs/architecture/COMPOSE_MODEL_AND_TOOL_ALIGNMENT.md`
   - Explicit local inference mode requires an Ollama endpoint and model and is documented as fail-closed.
   - The existing provider endpoint validator and local-mode endpoint allowlist have different accepted-host rules. Any hybrid/container network design must reconcile these rules through reviewed code and tests, not by bypassing validation.
   - The current Compose topology does not define an Ollama service.

6. `docs/audits/pr-audit-1251-1260-2026-12-05.md`
   - Records that PR #1254 wired Ollama variables into Compose but did not establish a running Ollama service or successful inference.
   - Records historical mixed workflow outcomes. These historical runs are not current-head CI evidence.

## Target architecture

- Primary reasoning: benchmark Qwen4-35B-A3B against the current primary provider. Promotion requires a measurable quality/reliability benefit and acceptable latency/resource use.
- Secondary verification: benchmark Qwen4 as a candidate verifier, but do not treat the same model and same prompt as independent corroboration. Compare against a genuinely distinct verifier configuration/model and include adversarial disagreement tests.
- Logic: retain deterministic validation, permissions, policy decisions and structured-output checks. A language model cannot grant itself authority or approve its own actions.
- Hybrid inference: local Ollama is an explicit route with a known network boundary. Cloud inference is a separately configured route; no implicit fallback from failed local inference.
- Execution: agents, tools, credentials, approvals, Comms and deployment permissions remain controlled by existing RyanAI services, not by Qwen.

## Implementation sequence

### Phase 0 — baseline and contract audit
- Pin the exact main SHA for every evaluation.
- Trace provider configuration, registry, model allowlists, provider health/probes, invocation adapter, local inference mode, Docker Compose and environment validation.
- Identify whether primary and secondary can have independent model IDs, endpoint settings, health state and concurrency limits.
- Record the existing CI checks and test commands from workflow definitions.

### Phase 1 — provider contract and tests
- Add Qwen4 as an explicit, configurable model identifier; do not silently change the default production model.
- Prefer role-specific model configuration and explicit provider selection. Preserve backward compatibility for existing Qwen and Ollama settings.
- Ensure registry allowlists, health checks, provider probes and runtime invocation agree on the same model/endpoint.
- Add tests for primary and secondary selection independently, invalid model IDs, missing model, endpoint rejection, local unavailability, and no-cloud-fallback behavior.
- Verify that provider identity is derived from the configured endpoint/adapter rather than inferred from a model name.

### Phase 2 — hybrid topology
- Document and test one supported API-to-Ollama network path for each target environment (developer host, Docker Compose, and hosted staging if technically supported).
- Resolve the endpoint-validation mismatch without allowing arbitrary plaintext HTTP or untrusted hostnames.
- Keep Ollama private; do not publish its inference port publicly.
- Define daemon health/readiness, model-presence checks, resource limits, request timeouts, concurrency limits and graceful failure.
- Keep model weights and caches out of the application image and source repository.

### Phase 3 — evaluation harness
- Build a fixed, versioned benchmark set covering planning, code repair, tool selection, structured output, factuality, refusal boundaries, prompt injection, and verifier disagreement.
- Run identical tasks against current primary, Qwen4 primary candidate, current secondary verifier and Qwen4 verifier candidate.
- Capture exact model tag/digest, quantization, runtime version, prompt/evaluation dataset version, source SHA, latency, throughput, peak RAM/VRAM, token counts, error rate and task scores.
- Include short-context and long-context profiles; do not assume the advertised maximum context is a sensible default.
- Require repeatable results and compare quality against operational cost and resource requirements.

### Phase 4 — security and operational validation
- Verify default-deny network egress for agent execution and least-privilege filesystem/tool access.
- Confirm model context cannot access provider secrets.
- Test prompt injection, malicious tool requests, data exfiltration attempts and untrusted model output handling.
- Verify human approval remains mandatory for consequential external actions.
- Confirm audit events identify model/provider/version and correlate to the task and exact source SHA without logging secrets or unnecessary sensitive prompts.

### Phase 5 — staged promotion
- Keep Qwen4 opt-in behind explicit configuration.
- Promote one role at a time only after benchmark acceptance, security review and exact-SHA CI pass.
- Maintain rollback to the previous provider configuration.
- No production rollout until a separate owner authorization explicitly requests the exact candidate SHA and deployment target.

## CI-only governance and release gates

- Work on an isolated branch and open a draft PR.
- Run repository CI on the exact PR head SHA; do not accept results from a different SHA, branch, or historical PR.
- Required checks must all complete successfully; queued, skipped, cancelled, missing or stale checks are not passes.
- Require independent human review under repository policy.
- Do not merge, push directly to main, trigger production deployment, change branch protection, apply database migrations, rotate credentials, or upgrade paid services as part of this work.
- If CI is red or incomplete, fix the candidate on its branch and rerun checks against the new exact SHA.
- A green CI run proves the tested code path only; it does not prove local model availability, target hardware capacity, provider credentials, network isolation, or production readiness.

## Acceptance criteria

1. Existing primary/secondary/Logic behavior remains backward compatible when Qwen4 is not selected.
2. Qwen4 can be selected explicitly for primary and secondary independently.
3. Local Ollama failure remains fail-closed and cannot silently route to cloud.
4. Provider registry, health checks, probes and runtime invocation agree on the configured model and endpoint.
5. Deterministic Logic and all authorization/approval boundaries remain independent of model output.
6. Benchmark results compare both candidate roles against existing baselines using a versioned dataset and reproducible configuration.
7. Security tests show no model-controlled permission escalation, secret access or unrestricted tool/network execution.
8. Exact candidate SHA has all required CI/security checks green and independent review before any merge request is considered.
9. No deployment or production database change occurs without a separate exact-SHA human authorization.

## Non-goals

- Installing Ollama on the user's phone or assuming a local PC is available.
- Downloading the Qwen4 weights during CI.
- Making Qwen4 the default production model before evaluation.
- Using the same model's self-review as independent verification.
- Giving models direct authority over credentials, approvals, GitHub merges, deployments, databases or communications.
- Changing cloud credentials, provider subscriptions, hosted services or production infrastructure.

## Source references

- `src/agent/providerConfig.ts`
- `src/agent/providerConfig.test.ts`
- `src/agent/providerRegistry.ts`
- `src/agent/providerRegistry.test.ts`
- `docker-compose.yml`
- `src/config/llm.ts`
- `src/config/llm.test.ts`
- `docs/architecture/COMPOSE_MODEL_AND_TOOL_ALIGNMENT.md`
- `docs/audits/pr-audit-1251-1260-2026-12-05.md`

