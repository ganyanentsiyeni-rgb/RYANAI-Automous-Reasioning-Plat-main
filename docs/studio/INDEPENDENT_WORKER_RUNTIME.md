# RyanAI Independent Worker Runtime

The worker runtime is implemented as bounded Netlify Background/Scheduled Functions and shares the governed application release boundary.

## Execution contract

- The worker uses durable task records and idempotent retries.
- Each task is claimed with a bounded lease; lease expiry allows recovery without duplicate side effects.
- Cancellation is persisted and observed before final artifact publication.
- Internal invocation authentication is server-only and never exposed to browser bundles.
- Supabase, Neon and MongoDB are data services, not application hosting targets.
- Docker worker targets remain CI/local Compose validation artifacts.

## Release and verification

The exact current main SHA must pass required CI/security checks and explicit PUSH DEPLOY authorization. After deployment, verify function invocation, task completion, lease recovery, cancellation behavior, and audit receipts. Production migrations remain a separate, explicitly authorized operation.
