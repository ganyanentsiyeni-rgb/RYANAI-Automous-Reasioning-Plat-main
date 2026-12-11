# Netlify AgentRun background worker contract

## Runtime boundary

The Netlify Server process serves the Fastify API and does not run resident AgentRun listeners, queue pollers, PA observer loops, schedulers, alert pollers, or attachment scanners. AgentRun work is executed by the separately invoked Netlify Background Function at `/.netlify/functions/agent-run-background`.

The PostgreSQL `public.agent_runs` row remains the queue of record. PostgreSQL LISTEN/NOTIFY is retained for local Docker/legacy runtime wake-ups, but is not treated as a Netlify worker because the Netlify Server has no permanent listener.

## Dispatch and recovery

1. An AgentRun is created and remains pending until the owner approves it.
2. After approval, the API sends an authenticated request to the Netlify Background Function.
3. The function claims only approved reasoning work using the existing atomic `FOR UPDATE SKIP LOCKED` lease query. A notification can nominate a run ID; the claim query still verifies approval, plan binding, cancellation, retry time, and lease expiry.
4. The existing processor runs with its lease heartbeat and persists completion, failure, retry, and evidence through the existing AgentRun contract.
5. A scheduled function runs once per minute, performs a read-only count of eligible or expired-lease rows, and dispatches up to four background invocations. This is the recovery path if an event dispatch is missed or a function terminates.
6. A worker invocation claims one run. If Netlify terminates an invocation at its execution limit, the heartbeat stops, the PostgreSQL lease expires, and a later recovery invocation may reclaim the run. The queue claim remains the duplicate-execution boundary.

Background Functions have a platform execution limit of 15 minutes. Work that cannot safely complete within that window must be split into smaller resumable AgentRun steps; do not increase leases indefinitely or bypass approval checks.

## Platform availability gate

Netlify Server is currently in Early Access and is scheduled for GA on January 7, 2027. It is available only on eligible credit-based plans or Enterprise with credits enabled. Background Functions are also limited to credit-based plans; legacy plans do not support them except Enterprise. The repository cannot verify the site's plan or Early Access entitlement. Do not deploy this topology until the Netlify account confirms both capabilities.

## Required Netlify environment

Set these in the Netlify site's runtime environment only; never commit real values:

- `RYANAI_NETLIFY_WORKERS_ENABLED=true`
- `RYANAI_NETLIFY_WORKER_TOKEN`: a dedicated high-entropy secret shared by the API Server and Netlify Functions.
- `DATABASE_URL`: the primary Supabase PostgreSQL runtime connection, using the approved Session Pooler contract.
- `AUDIOBOOK_DATABASE_URL`: the separate Neon PostgreSQL runtime connection. Do not substitute the primary `DATABASE_URL`; keep the unpooled URL migration-only.
- `MONGODB_URI`: the MongoDB Atlas documents-store connection URI.
- Existing Supabase pooler settings, provider credentials, and other approved RyanAI runtime configuration.

Netlify supplies `URL` for the deployed site. The code does not create, print, or persist the worker token.

If the enable flag, token, or site URL is absent, dispatch is fail-closed. The AgentRun row remains durable, but no worker execution is claimed. The API readiness response treats the resident listener as not required and keeps background-worker configuration as a required gate. That gate proves configuration only; it does not prove a deployed function has executed successfully.

## Scope and safety

- This adapter processes only the existing approved AgentRun queue; it does not auto-approve work.
- Existing PA delegation capability checks, human approval, execution-scope revalidation, evidence recording, and deployment authorization remain authoritative.
- It does not claim that Studio worker, MCP services, or every Docker Compose service has been rehosted.
- No hosted migration, database write, Netlify account change, or deployment is performed by this repository change.
- Scheduled Functions run automatically only for published deploys. Use the Netlify Functions UI's manual run action to test a scheduled function in a deploy preview.

## Local and CI behavior

Docker Compose and Redis remain available for local integration tests. Netlify uses PostgreSQL runtime state and request-triggered background execution; it does not connect to the Redis container. Docker images are not deployed to Netlify.
