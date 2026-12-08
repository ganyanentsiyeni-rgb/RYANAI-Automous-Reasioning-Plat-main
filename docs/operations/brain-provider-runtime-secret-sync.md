> **Archived operational note — 8 December 2026:** Provider runtime secret synchronization to Render/Railway is disabled. Do not run the archived sync workflow or write provider secrets. Netlify is the only active static-web deployment target; API and persistent workloads remain host-pending.

# Brain-provider runtime secret synchronization

**Status:** Draft corrective PR. No hosting values have been changed by this document or by authoring the workflow.

## Purpose

GitHub Actions is the source of truth for the approved brain-provider credentials and model configuration. The workflow `.github/workflows/provider-runtime-env-sync.yml.disabled` synchronizes the approved provider keys to the U2EB API service on Render and Railway, then requests a runtime refresh only when values differ.

This replaces the older manual-copy rule for the brain-provider keys listed below. The older manual rule continues to apply to databases, Redis, communications, owner/contact data, storage credentials, and all other runtime settings.

## Automatic discovery and timing

GitHub does not emit a workflow event when a repository secret or Actions variable is created or edited. The workflow therefore runs every 15 minutes and can also be started manually with the explicit `SYNC U2EB` confirmation.

The workflow serializes the secrets and variables available to that run, then selects only keys matching the allowlisted brain-provider naming patterns in `scripts/ci/sync-provider-runtime-env.mjs`. Adding or rotating a value under an already-approved provider key is picked up on the next scheduled run. Adding a new provider family requires a reviewed allowlist update first.

This is not an unrestricted export of all GitHub secrets. Deployment tokens are used only for their respective hosting APIs and are never included in the runtime payload.

## Allowed runtime values

- Provider credentials: `OPENAI_API_KEY`, `LOGIC_API_KEY`, `NVIDIA_API_KEY`, `QWEN_API_KEY`, `TOGETHER_API_KEY`, `DASHSCOPE_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_AUTH_TOKEN`, and the legacy Ollama alias `OLLAMA_API_KEY`.
- Provider endpoints and model selectors: the matching provider-prefixed `*_API_ENDPOINT`, `*_BASE_URL`, `*_URL`, `*_MODEL`, `*_DEFAULT_MODEL`, `*_REASONING_MODEL`, `*_MODEL_ALLOWLIST`, and `OLLAMA_MODE` keys.
- Brain routing selectors: `PRIMARY_REASONING_PROVIDER`, `SECONDARY_REASONING_PROVIDER`, `LOGIC_REASONING_PROVIDER`, and `RYANAI_INFERENCE_MODE`.

The sync does not include `GIGACHAT_AUTH_KEY`, `RYANAI_PROD_MODEL_KEY`, database URLs, Redis URLs, Supabase privileged credentials, Twilio credentials, or owner/contact data. GigaChat remains evaluation-only and is not propagated to U2EB or production.

## Required U2EB configuration

- GitHub Actions secrets: `RENDER_API_KEY` and `RAILWAY_TOKEN`.
- GitHub Actions variables: `RAILWAY_PROJECT_ID`, `RAILWAY_U2EB_ENVIRONMENT_ID`, `RAILWAY_U2EB_SERVICE_ID`, and `RAILWAY_U2EB_API_HEALTH_URL`.
- Render service identifier: `RENDER_U2EB_API_SERVICE_ID` (the currently documented U2EB service ID is the workflow fallback).
- Render health URL: `RENDER_U2EB_API_HEALTH_URL`.

Both health URLs must be HTTPS endpoints for the U2EB API service. Missing identifiers, credentials, or health URLs stop the workflow before host updates.

## Safety and deployment behavior

1. The job runs only from `main`, checks out the exact workflow SHA, and verifies that SHA is still current `main`.
2. The release gate uses `scripts/ci/required-release-check-producers.json` and `scripts/ci/required-release-status-contexts.json`. Each canonical repository CI/security check producer's latest attempt must succeed. Vercel, Render, and Railway deployment statuses are observational provider outcomes and are not required commit statuses; provider outages, build quotas, or hosting configuration errors cannot block Docker validation or the repository release gate. Optional skipped workflows are not treated as required failures.
3. Render variables are updated individually; the API is not asked to replace the service's complete variable collection.
4. Railway variables are upserted without `replace: true`; unrelated service variables are preserved.
5. A deploy is requested only when the provider reports a value difference. The deploy is pinned to the exact SHA that passed the workflow gate.
6. Render must reach `live` with the requested commit SHA; Railway must reach `SUCCESS`. Both HTTPS health endpoints must then return a successful response.
7. Render and Railway outcomes are recorded separately. If one succeeds and the other fails, the workflow reports a partial failure and exits non-zero; it never reports overall success.
8. Only key counts and sanitized per-provider outcomes may appear in logs. Values, API request bodies, deployment IDs, and provider response bodies are never logged.
9. A missing host API token or target identifier fails closed. No secret is written to the repository, Docker build arguments, image layers, or artifacts.
10. Deleting a GitHub secret does not automatically delete a hosted variable. Removal requires a separately reviewed change to avoid accidental loss.

The workflow includes a Node contract test at `scripts/ci/sync-provider-runtime-env.node-test.mjs`. The test is a static safety contract and does not replace live provider verification.

## Target boundary

This implementation targets the U2EB API service only. Production is excluded. Staging is not enabled until its exact Render and Railway API service/environment identifiers have been independently confirmed. The sync workflow does not run database migrations or write application database records.
