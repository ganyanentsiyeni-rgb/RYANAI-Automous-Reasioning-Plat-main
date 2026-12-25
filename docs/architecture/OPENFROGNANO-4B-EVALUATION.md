# OpenFrogNano-4B: RyanAI Qwen coding-specialist evaluation

**Status: evaluation-only. This document does not activate a production model or change the canonical three-brain routing.**

## Intended placement

RyanAI retains its canonical brain roles:

- NVIDIA: primary reasoning.
- Qwen: secondary reasoning.
- OpenAI-compatible Logic: structured verification and critique.

OpenFrogNano-4B is registered as a Qwen-lineage repository-coding specialist, not as a fourth canonical brain and not as a replacement for the existing Qwen secondary reasoning model. The candidate is based on Qwen3.5-4 and the OpenFrogNano-RL training approach. Its reported training/evaluation stack includes TaskPilot for task synthesis and difficulty calibration, OpenFrogNano-RL for iterative reinforcement learning, and a container execution runtime adapted from Hermes Agent.

## What is being evaluated

- Repository navigation and issue-to-change understanding.
- Focused code generation and repair.
- Test authoring and failure diagnosis.
- Multi-turn execution in a disposable repository sandbox.
- Code review against explicit acceptance criteria.

The candidate must not receive credentials, unrestricted network access, production repository write access, deployment permissions, approval authority, or direct access to production databases. Model output is untrusted and all proposed changes remain subject to ordinary tests, Gen-X authorization and human review.

## Reported results are hypotheses, not RyanAI evidence

The upstream article reports 61.33% avg@3 on SWE-bench Verified and 51.61% avg@3 on SWE-bench Pro V2, compared with 40.73% for its stated Qwen3.5-4 baseline on SWE-bench Verified. These figures are recorded as vendor-reported claims only. They have not been independently reproduced by RyanAI and do not establish superiority on RyanAI workloads.

The article also describes a 23/25 result from a community video evaluation. This is not treated as a comparable benchmark or a production acceptance result.

## Integration boundary

The initial integration is registry and evaluation governance only:

- No change to `SECONDARY_REASONING_PROVIDER`, `SECONDARY_REASONING_MODEL`, or the Qwen provider endpoint.
- No change to the existing Qwen 235B default or provider credential resolution.
- No automatic download of weights at API startup.
- No new cloud-provider credential, paid endpoint, or production inference dispatch.
- No automatic fallback from the canonical Qwen brain to this specialist.
- No changes to NVIDIA, Logic, Gen-X, HumanGate, AgentRun authority, or Netlify deployment configuration.

A later runtime adapter must be separately reviewed. If the candidate is served locally, it must use an explicitly selected local inference runtime and an isolated sandbox; local-only execution must never silently fall back to cloud inference. The exact checkpoint, quantization, runtime, tokenizer/chat template, and inference settings must be pinned before benchmarking. The upstream recommendation to disable thinking mode is a testable configuration hypothesis, not a global RyanAI setting.

## Required evaluation plan

1. **Artifact and licence verification:** identify the exact upstream repository and checkpoint revision; verify the Apache-2.0 licence applies to the checkpoint, training artifacts, datasets and dependencies independently; produce an SBOM.
2. **Reproducibility:** pin the model revision, quantization, runtime image, tokenizer, prompt template, harness commit, dataset revision, seeds and sampling parameters. Record whether scores use avg@3 and reproduce the same protocol.
3. **Baseline comparison:** evaluate against the current Qwen coding path and a non-agentic baseline on the same held-out, synthetic or redacted repository tasks. Do not compare unlike harnesses or datasets.
4. **Quality slices:** measure patch acceptance, tests passed, regressions, task completion, unsafe changes, review findings and abstention. Include TypeScript, API, database, CI and security-repair tasks relevant to RyanAI.
5. **Security:** test prompt injection from repository files/issues, secret exfiltration attempts, malicious dependency changes, shell/network escape, path traversal and unauthorized tool calls. All tool execution stays inside a disposable sandbox.
6. **Operations:** report cold/warm latency p50/p95, throughput, peak RAM/VRAM, disk use, failure rates and recovery.
7. **Economics:** calculate total compute, power, storage, engineering and human-correction cost per accepted successful task in ZAR.
8. **Promotion:** require non-inferiority on critical slices, measurable benefit, rollback evidence, exact-SHA CI/security checks and explicit human approval.

## Acceptance decision

Until all gates pass, the status remains `evaluation_only`. A registry entry or passing governance validator does not prove that weights are available, the runtime works, benchmark claims reproduce, or the candidate is production-ready.

## First runtime slice: local text-inference adapter

The first runtime slice is deliberately narrower than a coding-agent executor. `src/engineering/openFrogNanoEvalAdapter.mjs` provides opt-in, text-only inference against a local Ollama-compatible endpoint. It does not call a cloud provider, download weights, run shell commands, edit a workspace, or enqueue a coding task.

Enable only in an isolated evaluation environment:

- `RYANAI_OPENFROGNANO_EVAL_ENABLED=true`
- `RYANAI_OPENFROGNANO_ENDPOINT=http://127.0.0.1:11434/v1` (or the approved Docker-local Ollama host on port 11434)
- `RYANAI_OPENFROGNANO_MODEL=<exact-local-model-tag>`
- `RYANAI_OPENFROGNANO_MODEL_ALLOWLIST=<same-exact-local-model-tag>`

The adapter requires the model tag to be explicitly allowlisted, restricts HTTP to local Ollama endpoints, bounds prompt/output sizes and request duration, disables streaming, requests `enable_thinking: false` as an evaluation setting, and rejects a mismatched returned model identity. It sends no provider authorization header and has no fallback. A local model alias is not proof of the upstream checkpoint's identity; verify the checkpoint digest and quantization separately before recording benchmark evidence.

Run the focused contract tests with `npm run test:openfrognano`. These tests use a stubbed fetch implementation and do not prove Ollama availability, model installation, checkpoint provenance, real inference quality, or container isolation.

This adapter is not yet wired into the production provider registry, canonical Qwen brain, coding-task worker, or AgentRun queue. It returns an untrusted text proposal only. A separate integration must prove sandboxed tool execution, exact approval binding, diff hashing, test execution, human review and rollback before any code-writing workflow is enabled.
