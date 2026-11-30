# RIIP model registry

The registry lives in `governance/model-governance.yaml`. It is intentionally conservative: current reasoning provider slots are marked configured-but-unverified; the merged Ollama adapter is marked runtime-unverified; specialist candidates remain evaluation-only or deferred.

## Registration rules

Every entry must have a stable ID, provider, role, task-family allowlist, explicit status, authority set to `none`, activation boundary, and mandatory evaluation. Never store credentials, private endpoints containing tokens, or user data in this registry.

## Status transitions

`evaluation_only` → `verified` is not an automatic code transition. A promotion proposal must attach the exact checkpoint/revision, licence review, held-out benchmark, security results, ZAR cost analysis, fallback test, rollback evidence, and human approval. A runtime health check alone cannot move a model to `verified`.

## Provider-neutral adapter expectations

An adapter should normalize provider/model identity, capability declarations, input/output schemas, limits, timeout/cancellation, usage metadata, refusal/error/unavailable states, correlation ID, and provenance. It must not expose policy-authority methods or privileged tools.

## Compatibility and replacement

Keep the orchestrator and PostgreSQL/pgvector persistence independent of provider implementation. A candidate embedding model uses a separate collection/index and cannot overwrite the current index before explicit approval and tested rollback. Local-only inference must not silently fall back to a cloud endpoint.

## Scope of this baseline

This registry and its validator establish policy and onboarding discipline. They do not yet add runtime model routing, provider credentials, model downloads, a model-serving deployment, or automatic promotion.


## OrcaCyber Zero 1.5 — proposal-only candidate

The `specialist.orcacyber_zero_1_5` registry entry is an evaluation-only candidate for defensive code review, vulnerability triage, and secure-design review. Its provider model identifier is `orca/orcacyber-zero-1.5` on the separately identified OrcaRouter service.

This is policy metadata only. It does **not** add an adapter, endpoint, API key, provider credential, model routing path, live invocation, or deployment. The vendor's security capability and benchmark statements remain unverified until independently tested.

Evaluation is offline and limited to sanitized public or synthetic fixtures. Do not submit secrets, credentials, private customer data, or production source without separate approval. Network access and model tool execution are prohibited. Model output is untrusted evidence and cannot authorize scans, exploitation, code changes, approvals, merges, or deployments.

Promotion requires an exact model revision, provider identity and licence review, privacy/data-region review, held-out security benchmark, false-positive and missed-finding analysis, latency/failure reporting, ZAR cost analysis, rollback evidence, and human approval. A registry entry does not create a provider connection or permission.
