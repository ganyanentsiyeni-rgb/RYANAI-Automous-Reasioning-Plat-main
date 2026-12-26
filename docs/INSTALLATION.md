# RyanAI installation and operations guide

**Audience:** developers and operators installing RyanAI from the canonical repository.  
**Repository:** `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`  
**Scope:** local development, isolated Docker Compose, mobile development, validation, and the approved Netlify release path.  
**Safety:** these steps do not authorize production deployment, production migrations, paid upgrades, or changes to hosted data.

## 1. Choose an installation mode

| Mode | Use it for | Requirements |
|---|---|---|
| Node.js development | Working on web/API/MCP code locally | Git, Node.js 24.x, npm 10+ |
| Docker Compose | Running the integrated local services with isolated local Postgres and Redis | Docker Desktop / Engine and Compose v2 |
| Three-store local Compose | Testing the full local primary + audiobook PostgreSQL + MongoDB contract | Docker Compose v2 and extra local credentials |
| Android/iOS client | Developing the Expo mobile shell | Node/npm; Android SDK for Android; macOS/Xcode for iOS |
| Netlify | Approved hosted web + Fastify API application | Configured Netlify site and protected GitHub release secrets; exact-SHA workflow |

Do not mix local and hosted connection strings. Do not point a local migration command at a hosted database.

## 2. Prerequisites

- Git.
- Node.js **24.x** and npm **10 or later**. The root `package.json` declares Node `24.x` and `npm@10.9.2`.
- Docker Desktop with Docker Compose v2 for containerized development.
- A code editor.
- Optional provider accounts/credentials only for the integrations you intend to exercise.

Check versions:

```powershell
node --version
npm --version
git --version
docker --version
docker compose version
```

The Docker commands are required only for the Compose installation mode.

## 3. Clone and install the root workspace

Use the canonical repository and run commands from the directory containing the root `package.json`:

```powershell
git clone https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main.git
Set-Location RYANAI-Automous-Reasioning-Plat-main
node --version
npm --version
Copy-Item .env.example .env
npm ci --include=dev --legacy-peer-deps
```

If you already have a checkout, confirm its identity before making changes:

```powershell
git remote -v
git status --short --branch
git rev-parse HEAD
```

The origin should point to the canonical repository above. Do not use historical or suspended repository names.

## 4. Configure local environment safely

Open `.env` locally and populate only the values required for the selected mode. `.env.example` is a variable-name template, not a complete credential bundle.

For Docker Compose, the current Compose file requires these local values for interpolation, including values referenced by optional/profiled services:

- `DB_PASSWORD` — local Compose PostgreSQL password.
- `AUDIOBOOK_DB_PASSWORD` — local audiobook PostgreSQL password.
- `MONGODB_ROOT_PASSWORD` — local MongoDB root password.
- `REDIS_PASSWORD` — local Redis password.
- `JWT_SECRET` — local application signing secret.
- `RYANAI_MCP_SERVICE_TOKEN` and `RYANAI_MCP_DELEGATION_SECRET` — independent API/MCP delegation secrets.
- `MCP_PROXY_DELEGATION_TOKEN` — local MCP proxy delegation token.
- `MCPJUNGLE_DB_PASSWORD` — local MCPJungle database password.

Generate independent high-entropy values locally; for example, run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` once per secret and paste each result only into the private `.env`. Do not reuse one value for multiple secrets. `MONGODB_ROOT_USERNAME` defaults to `ryanai` if omitted. The primary database URL is internally defaulted to the Compose `postgres` service unless `RYANAI_PRIMARY_DATABASE_URL` or `DATABASE_URL` overrides it.

Security rules:

- Keep `.env` and `.env.local` private. Verify ignore status with `git check-ignore .env`.
- Never put service-role keys, provider API keys, database passwords, or worker tokens in `VITE_*` or `EXPO_PUBLIC_*` variables.
- Browser-safe Supabase configuration uses the project URL and publishable/anon key only.
- Do not paste secrets into issues, PRs, logs, screenshots, or chat.
- Use the exact Supabase Session Pooler hostname and URI from the Supabase Connect panel; do not guess hostnames.
- From one Docker container to another, use the Compose service name (for example `postgres`, `redis`, or `api`), not `localhost`.
- Do not configure a hosted production database URL for local Compose migration services.

## 5. Node.js development mode

Install the MCP server's own dependencies if you intend to run MCP:

```powershell
npm --prefix mcp-server ci --include=dev
```

Start the API, web client, and MCP HTTP service together:

```powershell
npm run dev
```

Or use separate terminals:

```powershell
npm run dev:api
npm run dev:web
npm run dev:mcp
```

The root `dev` script starts all three processes. API/provider/database functionality depends on valid local environment configuration and reachable dependencies. A web page loading does not prove API authentication, database readiness, model-provider access, or MCP delegation.

## 6. Docker Compose installation (isolated local stores)

The default Compose topology uses a private local PostgreSQL volume and Redis. Audiobook PostgreSQL and MongoDB are optional in the default configuration. The Compose API uses the local Postgres service by default; do not override it with hosted credentials.

First validate Compose interpolation and structure:

```powershell
docker compose config --quiet
```

Build the local migration image, apply the committed Prisma migrations to the local Compose PostgreSQL service, and start the default stack:

```powershell
npm run docker:up
```

This script invokes the Compose `migrate` service against the Compose `postgres` container, then builds and starts the stack. It is a local development operation. Before running it, confirm `.env` does not point the migration target at a hosted database.

Inspect services and logs:

```powershell
npm run docker:ps
npm run docker:logs
```

The default Compose host ports are configurable in `.env`; current defaults include:

| Service | Local URL / port |
|---|---|
| Web (Nginx) | `http://127.0.0.1:9190` |
| API | `http://127.0.0.1:3100` |
| Comms | `http://127.0.0.1:3101` |
| MCP HTTP | `http://127.0.0.1:9765` |
| MCPJungle | `http://127.0.0.1:8180` |
| Local PostgreSQL | `127.0.0.1:5532` |
| Local Redis | `127.0.0.1:6479` |

Health checks are defined in `docker-compose.yml`. API container health uses `/readyz`; the web image health check uses `/health`. A running container is not necessarily ready. Use `docker compose ps`, inspect health status, and review logs before diagnosing the application.

Stop the stack without deleting its data volumes:

```powershell
npm run docker:down
```

Do not use `docker compose down -v` unless you deliberately intend to destroy local database and cache volumes.

## 7. Full three-store local topology

The default Compose stack starts the Supabase-compatible PostgreSQL store, the Neon-compatible audiobook PostgreSQL store, and MongoDB together. The API waits for all three stores to become healthy before its readiness probe can pass. Comms uses the same healthy stores when its profile is enabled.

Set unique local values in `.env`:

- `DB_PASSWORD`
- `AUDIOBOOK_DB_PASSWORD`
- `MONGODB_ROOT_PASSWORD`
- `MONGODB_ROOT_USERNAME` (defaults to `ryanai`)

Then run:

```powershell
npm run docker:up
```

The command applies both local PostgreSQL migration chains before starting the full topology and waiting for all health checks. Both migration jobs are restricted to the local `migrations` profile.

These are disposable local containers and local-only migrations. They do not migrate or write to hosted Supabase, Neon, or MongoDB. Use URL-safe random passwords for local MongoDB connection credentials.

### Firebase Auth and PhoneLink push runtime

Firebase is a managed external identity/push service, not a database container. Keep the server service account and push-token encryption key in the Netlify production Functions secret scope:

- `FIREBASE_SERVICE_ACCOUNT_JSON`
- `PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY`
- `PHONELINK_FCM_ENABLED=true` only after both credentials and Firebase delivery are verified.

The Android build uses a separate client configuration secret: `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON` (valid JSON) or `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON_BASE64`. It must identify package `co.ryanganyane.ryanai`. Never substitute the server service account for the Android client file, and never bake either credential into a Docker image or public Expo variable.
The command applies the primary local migration, starts the full topology, and waits for health checks. The audiobook migration runner is available only through the local `migrations` profile:

```powershell
docker compose --profile migrations run --build --rm migrate-audiobook
```

These are disposable local containers and local-only migrations. They do not migrate or write to hosted Supabase, Neon, or MongoDB. Use URL-safe random passwords for local MongoDB connection credentials.

## 8. Mobile app development

The Expo application lives in `apps/mobile`. Its public configuration template is `apps/mobile/.env.example`; create `apps/mobile/.env.local` and set:

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `EXPO_PUBLIC_RYANAI_API_URL` (HTTPS API origin reachable by the device)
- `EXPO_PUBLIC_RYANAI_WEB_URL` (trusted HTTPS origin for the shared RyanAI web application)

Never place a Supabase service-role key or provider/database secret in the mobile app.

From the repository root:

```powershell
Set-Location apps/mobile
npm install
npm run typecheck
npm run doctor
npm run start
```

For Android development, use `npm run android` with Android tooling installed. For iOS, use macOS and Xcode, then `npm run ios`.

The repository's CI APK artifact proves only that the configured build/package steps completed. It does not prove installation, sign-in, API connectivity, permissions, push notifications, or runtime behavior on a physical device. Perform emulator/device smoke tests before describing a mobile release as verified.

## 9. Verification commands

Run focused checks first:

```powershell
npm run typecheck
npm run lint
npm run test:netlify-server
npm run build:web
npm run build:server
```

The broad validation command is:

```powershell
npm run validate
```

It chains repository governance, contract, lint, test, database, Docker, and build checks. Some checks require Python, Docker, or disposable services. Record any unavailable prerequisite as blocked/not run; do not report it as passed.

Build the dedicated Docker images independently of Netlify:

```powershell
docker build -f Dockerfile.web --target web -t ryanai-web:local .
docker build -f Dockerfile.api --target api -t ryanai-api:local .
```

These commands validate image builds only. They do not publish images or deploy a hosting provider.

## 10. Database and migration ownership

RyanAI has separate schema owners:

- `supabase/migrations/`: Supabase Auth-linked objects, Storage, RLS/grants, and Supabase-specific data contracts.
- `prisma/migrations/`: RyanAI primary application schema.
- `prisma/audiobook/migrations/`: audiobook database schema.

Read [supabase/README.md](../supabase/README.md), [database.yml](../database.yml), and the database runbooks before changing schema.

Rules:

1. Never run `prisma migrate deploy`, `prisma db push`, `supabase db push`, or destructive reset commands against production as part of installation.
2. API startup must not apply DDL or migrations.
3. Use disposable local databases or approved staging branches for migration validation.
4. Production migrations are a separate, explicitly approved operation with their own exact-SHA checks and migration allowlist.
5. Do not use production data as local fixtures.

## 11. Netlify deployment (operator-only)

Netlify is the sole approved application hosting target. `netlify.toml` defines the Vite + Fastify build and runtime contract. The frontend uses same-origin `/api` and `/api/comms` paths.

The only production release entry point is the GitHub Actions workflow **Push Deploy - Netlify** on `main`. Its inputs are:

- `commit_sha`: exact current 40-character `main` SHA.
- `push_deploy`: must be explicitly selected as `PUSH DEPLOY`; default is `NO`.
- `release_request_id`: optional trace/reference ID.

The workflow reruns exact-SHA CI/CD validation and required security checks before it deploys the Netlify site. It also checks the protected production environment configuration, synchronizes the approved server-only runtime variables into Netlify Functions scope, builds/deploys the exact SHA, and verifies HTTPS liveness/readiness.

Do not dispatch the workflow unless the owner explicitly authorizes the release and all required exact-SHA checks and independent review requirements are satisfied. A PR merge, CI success, Docker image build, or generated APK does not authorize deployment.

Required configuration and detailed worker/runtime limitations are documented in [Netlify deployment](netlify-deployment.md). Netlify is the sole application deployment target; no alternate host or fallback is supported.

## 12. Troubleshooting checklist

When startup or a build fails:

1. Record the exact commit SHA, OS, Node/npm versions, and command.
2. Run `git status --short` and verify the canonical repository remote.
3. Check that the relevant environment variables exist without printing their values.
4. Run `docker compose config --quiet` before starting Compose.
5. Inspect `docker compose ps` and the specific service logs.
6. Check API `/livez` for process liveness and `/readyz` for dependency readiness.
7. Confirm the correct database URL is used by the process and that it targets the intended local/disposable database.
8. Do not fix migration drift by resetting or rewriting history; inspect the owning migration ledger and runbook.
9. Preserve the first failing error and full CI job log. Do not infer root cause from a later cascading failure.
10. Open a focused issue/PR with reproduction steps, expected/actual behavior, tests, risk, and rollback.

## 13. Clean shutdown and data preservation

- Use `npm run docker:down` to stop Compose services while preserving volumes.
- Keep `.env` and local mobile environment files private.
- Back up local data before deliberately removing volumes.
- Never upload local databases, credentials, user documents, or audio to a PR or issue.
