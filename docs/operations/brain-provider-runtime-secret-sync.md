# Brain-provider runtime secret synchronization

**Status:** Draft implementation in PR review. No hosting values have been changed by this document or by authoring the workflow.

## Purpose

GitHub Actions is the source of truth for the approved brain-provider credentials and model configuration. The workflow `.github/workflows/provider-runtime-env-sync.yml` synchronizes the approved provider keys to the U2EB API service on Render and Railway, then requests a runtime refresh only when values differ.

This replaces the older manual-copy rule for the brain-provider keys listed below. The older manual rule continues to apply to databases, Redis, communications, owner/contact data, storage credentials, and all other runtime settings.

## Automatic discovery and timing

GitHub does not emit a workflow event when a repository secret or Actions variable is created or edited. The workflow therefore runs every 15 minutes and can also be started manually with the explicit `SYNC U2EB` confirmation.

The workflow serializes the secrets and variables available to that run, then selects only keys matching the allowlisted brain-provider naming patterns in `scripts/ci/sync-provider-runtime-env.mjs`. Adding or rotating a value under an already-approved provider key is picked up on the next scheduled run. Adding a new provider family requires a reviewed allowlist update first.

This is not an unrestricted export of all GitHub secrets. Deployment tokens are used only for their respective hosting APIs and are never included in the runtime payload.

## Allowed runtime values

- Provider credentials: `OPENAI_API_KEY`, `LOGIC_API_KEY`, `NVIDIA_API_KEY`, `QWEN_API_KEY`, `TOGETHER_API_KEY`, `DASHSCOPE_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_AUTH_TOKEN`, and the legacy Ollama alias `OLLAMA_API_KEY`.
- Provider endpoints and model selectors: the matching provider-prefixed `*_API_ENDPOINT`, `*_BASE_URL`, `*_URL`, `*_MODEL`, `*_DEFAULT_MODEL`, `*_MODEL_ALLOWLIST`, and `OLLAMA_MODE` keys.
- Brain routing selectors: `PRIMARY_REASONING_PROVIDER`, `SECONDARY_REASONING_PROVIDER`, `LOGIC_REASONING_PROVIDER`, and `RYANAI_INFERENCE_MODE`.

The sync does not include `GIGACHAT_AUTH_KEY`, `RYANAI_PROD_MODEL_KEY`, database URLs, Redis URLs, Supabase privileged credentials, Twilio credentials, or owner/contact data. GigaChat remains evaluation-only and is not propagated to U2EB or production.

## Safety and deployment behavior

1. The job runs only from `main`, verifies that its SHA is still the current `main` SHA, and fails closed unless all exact-SHA GitHub check runs and commit statuses are successful.
2. Render variables are updated individually; the API is not asked to replace the service's complete variable collection.
3. Railway variables are upserted without `replace: true`; unrelated service variables are preserved.
4. A deploy is requested only when the provider reports a value difference. The deploy is pinned to the exact SHA that passed the workflow gate.
5. Only variable names and change counts may appear in logs. Values, API request bodies, and provider response bodies are never logged.
6. A missing host API token or target identifier fails closed. No secret is written to the repository, Docker build arguments, image layers, or artifacts.
7. Deleting a GitHub secret does not automatically delete a hosted variable. Removal requires a separately reviewed change to avoid accidental loss of host-only settings.

## Target boundary

This first implementation targets the U2EB API service only. Production is excluded. Staging is not enabled until its exact Render and Railway API service/environment identifiers have been independently confirmed. The sync workflow does not run database migrations or write application database records.
