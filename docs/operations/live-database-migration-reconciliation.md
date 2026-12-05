# Live database migration reconciliation — checkpoint 3

- Tracking: #1344 (EDV), governance incident #1347
- Live project: Supabase project ref `omqavyppdoniehseokvx`
- Repository baseline: `main` at `0a2fac689a933f296fb2cc7ef9522aad6d4ace0f`
- Method: read-only Git tree, Supabase migration-ledger, Prisma migration-ledger and PostgreSQL catalog queries
- Date: 2026-12-05

## 1. Ledger inventory

The repository tree at the baseline contains:
- 64 Prisma migration SQL files under `prisma/migrations`;
- 37 Supabase migration SQL files under `supabase/migrations` (excluding the seed file).

The live database reports:
- 57 Prisma ledger rows; all 57 have `finished_at`, none are rolled back, and none are incomplete;
- 24 Supabase migration ledger entries.

A count difference alone does not prove that the associated DDL is absent. Exact-name comparison is a first-pass reconciliation only; migration aliases and renamed historical versions must be resolved against checksums and live catalog effects.

## 2. Prisma ledger exact-name differences

Seven repository migration names are absent from `public._prisma_migrations`:

1. `20261122100000_fail_closed_agent_run_approval`
2. `20261122200000_durable_approval_thread_binding`
3. `20261124170000_studio_artifact_idempotency`
4. `20261124180000_pa_delegation_comms_run`
5. `20261202150000_release_control_plane`
6. `20261202170000_release_approvals`
7. `20261204100000_release_evidence_schema_alignment`

There were no live Prisma ledger names absent from the repository filename set. Do not run these seven migrations against the hosted project as a batch: first establish their dependency order, whether any effects were applied manually or through Supabase SQL, whether they are destructive, and whether the current schema can accept each migration.

## 3. Supabase ledger exact-name differences

Fourteen repository migration names are absent from the live Supabase migration ledger:

- `20261119000100_profile_backfill_and_jarvis_search_path`
- `20261119150000_shared_rooms_rls_and_creator_membership`
- `20261119160000_memory_entries_user_key_unique`
- `20261119170000_langgraph_checkpoint_writes_six_column_pk`
- `20261122000000_prisma_runtime_schema_bootstrap`
- `20261126100000_secure_attachment_worker_leases`
- `20261129120000_finalize_exhausted_attachment_scans`
- `20261129130000_coordinate_attachment_cleanup_leases`
- `20261129140000_quarantine_purge_leases`
- `20261129150000_immutable_attachment_object_generations`
- `20261202193000_restrict_attachment_scan_worker_rpcs`
- `20261202210000_harden_attachment_worker_lease_fencing`
- `20261202220000_use_wall_clock_for_attachment_lease_fences`
- `20261202230000_harden_trigger_function_search_paths`

The live Supabase ledger contains one extra alias, `prisma_runtime_schema_bootstrap_20261122`, corresponding by intent to the repository bootstrap migration. This is a likely rename/alias, not evidence of a missing bootstrap effect. The other historical ledger names also use version prefixes that differ from repository filenames. Exact-name absence must not be interpreted as fourteen proven unapplied migrations.

## 4. Live catalog findings

Read-only catalog inspection confirms:
- `public.agent_runs` exists and has the expected 32 runtime columns;
- `approval_status` has default `'approved'`, not the canonical fail-closed `'pending'`;
- `public.pa_delegations.comms_run_id` is absent;
- `public.pending_actions.thread_id` is absent;
- `public.studio_artifacts.idempotency_key` is absent;
- `public.release_manifests`, `public.release_evidence`, and `public.release_approvals` are absent;
- the core AgentRun, AgentRunEvidence, PA delegation, Comms and LangGraph checkpoint tables exist;
- LangGraph checkpoint migration version is 5;
- the live `agent_runs` table currently contains zero rows.

The missing columns/tables align with several of the seven Prisma migrations absent from the live ledger. The live approval default is a direct fail-closed contract mismatch, not merely a ledger-name discrepancy.

## 5. Runtime consequence

The launcher gates the durable AgentRun worker on brain-monitor health, Redis, `agentQueueContract`, and `paRuntime` schema checks. The live approval default and missing PA Comms relation are inconsistent with those contracts. Therefore, the live catalog is not ready to attest that the AgentRun worker and PA/Comms delegation path can start safely.

This is a schema/readiness finding. It does not by itself prove current process status, worker process count, or live lease acquisition. Those require runtime telemetry and a controlled staging verification.

## 6. Safe next sequence

1. Export and preserve the complete live Prisma and Supabase migration ledgers, including checksums, start/finish timestamps, rollback state and applied-step counts.
2. For each of the 7 Prisma and 14 Supabase exact-name differences, inspect the SQL and compare every intended table, column, index, constraint, trigger, RLS policy and function to the live catalog. Resolve aliases explicitly.
3. Reconstruct the canonical migration dependency graph. Verify the migration lock/provider and compare the repository's canonical `database.yml` routing against the actual project and runtime connection target.
4. Replay the full canonical history in a disposable PostgreSQL/Supabase-compatible environment from empty state. Run structural audits, Prisma validation, queue integration tests, PA/Comms tests, RLS/security tests and type/build checks.
5. Generate a narrowly scoped, idempotent remediation proposal only after the catalog diff is complete. Review data impact and rollback/recovery separately.
6. Obtain explicit human authorization for any hosted DDL or migration-ledger mutation. Run it only through the approved CI migration workflow with backups and exact-SHA gates.

## 7. Explicit non-actions

This checkpoint used read-only queries only. No SQL DDL, data update, migration, ledger repair, schema push, worker restart, configuration change, merge, or deployment was performed. The EDV workstream remains architecture/reconnaissance only; do not create EDV tables until the existing database history is reconciled.
