# Studio worker liveness and readiness

RyanAI Studio has two runtime modes:

- **Local Docker validation:** the opt-in `Dockerfile.studio-worker` process runs the persistent worker loop and reports a live heartbeat.
- **Netlify hosting:** the API does not run a resident Studio worker. `studio-task-background` executes one profile-scoped task per Background Function invocation; `studio-task-recovery` runs once per minute, recovers expired leases, and dispatches up to four profiles with the oldest eligible queued work.

Both modes use the same PostgreSQL Studio task queue, lease tokens, approval digest, Gen-X authorization, registered task handlers, and lifecycle events. Netlify does not use the Docker worker container.

## Netlify worker invocation

The authenticated function accepts only a worker profile ID from the RyanAI worker roster. Each invocation:

1. Registers only that profile's supported task handlers.
2. Verifies that the profile has registered handlers.
3. Creates a unique `netlify-studio-<profile>-<uuid>` worker ID and writes an invocation heartbeat.
4. Claims one eligible task with the existing PostgreSQL lease and `FOR UPDATE SKIP LOCKED` contract.
5. Revalidates Gen-X policy and owner approval before invoking the handler.
6. Renews the task lease during long-running handler execution. A failed lease heartbeat aborts the handler signal; a lost lease cannot commit completion.
7. Records a stopped invocation heartbeat with the final execution state and unregisters the profile handlers.

The scheduled recovery function calls `recoverExpiredStudioLeases` before its read-only profile queue counts. It orders eligible profiles by oldest queued task and dispatches no more than four invocations per minute. Tasks with pending dependencies remain unclaimable; the queue claim is still the final authority.

Netlify Background Functions have a 15-minute execution limit. If a task cannot complete inside that window, it must be split into smaller resumable tasks; lease expiry and scheduled recovery provide retry, not permission to bypass task approvals or idempotency.

## Configuration and readiness

Set these in the Netlify site's runtime environment only; never commit real values:

- `RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED=true`
- `RYANAI_NETLIFY_WORKER_TOKEN`: the same dedicated high-entropy secret used by the AgentRun background function.
- Existing approved database, Supabase Storage, GitHub, and provider credentials required by the selected worker profile.

The API `/readyz` contract requires the Studio background worker configuration when running on Netlify. `GET /studio-worker/readyz` returns `200 configured` with state `background_configured` when the enable flag, token, and Netlify site URL are present. This is a configuration check only; it does not prove that a function has executed successfully. Invocation heartbeats are recorded separately for audit.

If the enable flag or token is absent, dispatch fails closed and the Studio task remains durable in PostgreSQL. Do not mark Studio execution ready or report a completed task in that state.

## Platform availability gate

Netlify Server is currently in Early Access and is scheduled for GA on January 7, 2027. It is available only on eligible credit-based plans or Enterprise with credits enabled. Background Functions are also limited to credit-based plans; legacy plans do not support them except Enterprise. The repository cannot verify the site's plan or Early Access entitlement. Do not deploy this topology until the Netlify account confirms both capabilities.

## Acceptance

1. Run Studio worker lease-heartbeat and profile handler unit tests.
2. Run the Netlify server/function contract test and Docker build validation.
3. Confirm `/health` remains independent of Studio worker readiness.
4. Confirm `/readyz` remains blocked until the AgentRun and Studio background worker configuration gates are satisfied.
5. In a Netlify deploy preview, manually invoke scheduled functions using the Netlify Functions UI; scheduled functions do not run automatically on previews.
6. In an explicitly authorized staging session, verify one approved task, one expired-lease recovery, and the stopped invocation heartbeat.

No hosted migration, database write from this repository change, Netlify account mutation, production deployment, or worker activation is performed here.
