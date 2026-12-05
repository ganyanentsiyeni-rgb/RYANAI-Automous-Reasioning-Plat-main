# PA AgentRun schema and readiness reconciliation

**Status:** proposed repair on PR #1341; no provider database has been changed.

## Canonical contract

Prisma `PaDelegation` declares two independent nullable one-to-one links:
- `agent_run_id` for the PA reasoning run
- `comms_run_id` for the Comms-associated AgentRun

Both links are unique and use `ON DELETE SET NULL`; the Comms relation uses the explicit Prisma relation name `PaCommsRun`. The existing migration `20261124180000_pa_delegation_comms_run` already creates the nullable text column, unique index, and foreign key to `public.agent_runs(id)` with `ON UPDATE CASCADE`. The repair must retain and validate this canonical migration; it must not introduce a duplicate migration.

The AgentRun approval default is `pending`. The historical `approved` default is not an acceptable runtime state; the existing fail-closed migration `20261122100000_fail_closed_agent_run_approval` remains part of the canonical migration chain and must be present in the target ledger before the worker is considered ready.

## Runtime behavior

API startup performs read-only catalog inspection. Operational readiness (`/readyz`) requires:
- the core 32-column AgentRun queue/lease contract and checkpointer tables;
- `agent_runs.approval_status` defaulting to `pending`;
- `pa_delegations`, `pa_identity_nonces`, and `pa_execution_receipts`;
- `pa_delegations.comms_run_id` as nullable text with its unique index and AgentRun FK;
- communication and required runtime tables.

A missing PA or approval contract does **not** prevent the API process from starting. `/health` remains a liveness probe and returns 200 while the process is alive; `/readyz` remains 503 until all operational dependencies are ready. The AgentRun/PA worker stays disabled until both the pending-approval and PA schema contracts pass, preventing queries against missing PA columns. Startup never creates or alters tables.

The durable AgentRun queue/lease implementation remains unchanged by this schema repair. Queue claiming, lease expiry/recovery, heartbeat fencing, retry limits, and explicit approval continue to be governed by the existing worker implementation and tests.

## Safe verification and rollout

1. Run the complete Prisma migration chain against the disposable PostgreSQL CI database. Verify the exact migration ledger, a second no-op deploy, Prisma schema diff, and the PA runtime audit.
2. Verify the exact deployed candidate SHA and all required CI/security checks before considering any provider action.
3. Identify the API's actual database target using a sanitized host/project identifier only. Never print, copy, or expose a connection string or credentials. Confirm the target is the intended isolated staging database and that TLS verification is enabled.
4. Compare the target's `_prisma_migrations` ledger and catalog with the canonical migration chain. Do not infer the target from the presence of an unrelated Render-managed database.
5. Apply only the explicitly approved, allowlisted migration set to the verified isolated target. Do not run production migrations or enable startup auto-migration as part of this PR.
6. Verify `/health` for process liveness and `/readyz` for database, Redis, checkpointer, queue listener, and PA readiness. Then verify PA status/monitoring and queue lease recovery with non-production test work.

## Current safety boundary

The prior read-only inspection found the Supabase project has the PA base tables and AgentRun lease columns, but its migration ledger contains neither `20261122100000_fail_closed_agent_run_approval` nor `20261124180000_pa_delegation_comms_run`. The latter is the canonical migration that adds `pa_delegations.comms_run_id`; the immediate discrepancy is migration application/ledger state, not missing migration source. A fresh read-only ledger query confirmed both migration names return no completed rows. A separate Render-managed PostgreSQL instance was empty; the API's actual `DATABASE_URL` target was not exposed, so that empty instance must not be assumed to be the API's database.

No migration, database write, merge, or deployment is authorized by this document or PR.
