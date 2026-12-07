# RyanAI readiness patch report — 7 December 2026

Branch: `fix/readiness-verification-2026-12-07`
Base: `main` at `375f43b3ba7f48151a7fc8126cdf6101ef4d1431` (shallow clone, 7 Dec 2026)
Pull request: draft, opened against `main`, not merged (see the PR for the head SHA)

This report responds to the "RyanAI — Full System Status Report" dated 7 Dec 2026. The report itself states that its results are historical and that live diagnostics were pending. This change does not turn those historical results into current status.

## Scope

In scope, repository-level only:

1. A secret-safe startup check that compares the password embedded in `REDIS_URL` with `REDIS_PASSWORD`. It is a warning only and does not change the Redis connection.
2. A configurable provider-probe deadline (`PROVIDER_HEALTH_TIMEOUT_MS`) for slow local model cold starts, such as the Qwen secondary brain on Ollama. The default stays 20 s.

Out of scope, and not changed:

- Secrets, environment values, provider keys and deployment settings.
- Production or staging deploys, migrations, `main`, auto-merge, reviewer bypass.
- Live Docker, Redis, Postgres, API, provider or frontend checks. These need a runtime environment.

## Findings against the report

| Report item | What the repository shows | Status after this change |
| --- | --- | --- |
| Authentication "not configured" | `src/lib/supabase.ts` creates the browser client only when Vite build-time variables are present. `src/pages/AuthPage.tsx` shows the "not configured" message when that client is null. This fails closed by design. | **Configuration, not code.** Operator action: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (or the legacy anon key) in the frontend build environment, then rebuild. Not changed here. |
| Redis `REDIS_URL` / `REDIS_PASSWORD` mismatch | `connectRedis` uses only `REDIS_URL` and already omits credentials from its error messages. Nothing compared it with `REDIS_PASSWORD`. | **Warning added.** `src/server/redisCredentialConsistency.ts` returns one of five statuses and never returns or logs a credential. Startup prints the status. |
| Secondary (Qwen) provider timeout | `src/agent/providerHealth.ts` used a fixed 20 s deadline for every probe, including the Ollama `/api/tags` check. | **Deadline configurable.** `src/agent/providerHealthTimeout.ts` reads `PROVIDER_HEALTH_TIMEOUT_MS`, which defaults to 20 s and is clamped to 1 s–120 s. A longer deadline does not mark a provider healthy. A live successful inference is still required. |
| MCP "port 8766 not listening" | The canonical MCP port is 8765 in `docker-compose.yml`, `Dockerfile.mcp_server`, `mcp-server/http.js` and CI. The README and `scripts/dev-local.mjs` say to run the host MCP on 8766 when the Compose container already holds 8765. | **Expected in that setup, not a defect.** Verify that the port you are checking matches how you started MCP. |
| Frontend API target 3000 vs 3001 | `vite.config.ts` proxies to `http://127.0.0.1:3001` by default, which matches the local runbook. | **No change.** Confirm the frontend points to the API port you actually run. |
| Agent worker, `/readyz`, end-to-end reasoning, deployed health | Only observable at runtime. | **Not verified.** No code change. |

## Tests and checks: what was and was not run

Run in this sandbox:

- **Red state (observed):** importing the two new modules before they existed failed with `ERR_MODULE_NOT_FOUND`.
- **Test cases, run through a minimal `vitest` shim:** the new test files were copied to a scratch directory, with only their import extensions rewritten. Result: **13 of 13 passed**.
- **Mutation check (observed):** when the scratch copies were deliberately broken, **2 tests failed**. The copies were then restored and passed again.
- **Strict type check, standalone modules:** `tsc --strict` on `redisCredentialConsistency.ts` and `providerHealthTimeout.ts` exited with code **0**. This used `--lib es2022,dom` and no `@types/node`.
- **Syntax scan, edited files:** `providerHealth.ts` and `launcher.ts` produced **no syntax-class (TS1xxx) errors**. The remaining diagnostics were environmental: missing `@types/node` and missing installed packages.

Not run:

- **The repository's Vitest suite.** `node_modules` is absent in this sandbox and package installs are blocked. The real Vitest files, `src/server/redisCredentialConsistency.test.ts` and `src/agent/providerHealthTimeout.test.ts`, have **not** been executed by Vitest.
- **Full type check (`tsc --noEmit`) and lint for the whole project.**
- **Any runtime check:** Docker, Redis, Postgres, the API, providers, MCP, auth, frontend.

Commands for a reviewer with dependencies installed:

```
npm ci
npx vitest run src/server/redisCredentialConsistency.test.ts src/agent/providerHealthTimeout.test.ts src/agent/providerHealth.test.ts src/server/connectRedis.test.ts
npx tsc --noEmit
```

## Risks and rollback

- **Redis warning:** log-only, so it has no effect on connection behavior. Its only risk is a misleading message, which the tests cover for each status.
- **Probe deadline:** the default is unchanged. Only setting `PROVIDER_HEALTH_TIMEOUT_MS` changes behavior. Rollback is reverting this commit, or unsetting the variable.
- No migrations, no schema change, no secret handling, no new network calls.

## Decisions needed from you

1. Confirm that `REDIS_PASSWORD` is meant to equal the password in `REDIS_URL` in every environment. The warning assumes it is.
2. Choose a value for `PROVIDER_HEALTH_TIMEOUT_MS` for the local Ollama/Qwen setup, or confirm the default is kept.
3. Provision the frontend Supabase build variables for the environment that shows the "not configured" page.

## Next action

Install dependencies, run the commands above, and then run the runtime sequence in the report: confirm the repository state, the Docker stack, the Redis authentication from inside the API, authentication with a protected request, a real inference for each brain, MCP and the agent worker, and one end-to-end reasoning request. Record the outcome of each step with its timestamp.
