# RyanAI Studio Worker Runtime — Netlify

## Hosting boundary

Netlify is the sole application hosting and deployment target. Studio background work is implemented through the bounded Netlify Functions declared in `netlify.toml`; the runtime uses the same exact-SHA release and health/readiness gates as the API.

## Function contract

- `studio-task-background` executes request-scaled background work with bounded execution time.
- `studio-task-recovery` reconciles durable task leases and idempotency state.
- Worker functions must authenticate internal invocations with a dedicated secret and must not expose it to browser code.
- All work is durably recorded before acknowledgement. Retries must be idempotent.
- Database writes use the configured data-service connections and must respect the migration ledger.
- The worker must not create a second API server or bypass the shared authorization and audit model.

## Release and verification

The exact current main SHA must pass required CI/security checks and the explicit PUSH DEPLOY gate. After deployment, verify the Netlify deployment identity, API health/readiness, worker invocation, lease recovery, and audit receipts.

No production migration is run by a worker or during application startup. Any schema change is a separate, explicitly authorized migration operation.
