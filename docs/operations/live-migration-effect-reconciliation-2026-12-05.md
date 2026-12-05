# Live migration effect reconciliation — 2026-12-05

## Scope and safety boundary

Read-only comparison of the repository migration SQL on `feat/edv-architecture-adr` against the connected Supabase project catalog and migration ledgers. This is an effect-level comparison, not a recommendation to replay missing files.

- Repository: `ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main`
- Branch under review: `feat/edv-architecture-adr`
- Supabase project ref: `omqavyppdoniehseokvx` (reported `ACTIVE_HEALTHY`, PostgreSQL 17.11, eu-central-1)
- `database.yml` declares Prisma as the primary application DB migration owner, `prisma/schema.prisma` as schema source, and `startup_must_not_run_ddl: true`.
- No DDL, DML, migration, ledger repair, worker restart, config change, merge, or deployment was performed.

## High-confidence live drift

The live catalog confirms the following application-schema effects are absent:

| Canonical Prisma migration | Expected effect | Live observation |
|---|---|---|
| `20261122100000_fail_closed_agent_run_approval` | Set `agent_runs.approval_status` default to `pending`; demote unapproved queued reasoning runs | Default remains `'approved'` |
| `20261122200000_durable_approval_thread_binding` | Add non-null `pending_actions.thread_id` and lookup index | Column and index absent |
| `20261124170000_studio_artifact_idempotency` | Add `studio_artifacts.idempotency_key` and unique index | Column and index absent |
| `20261124180000_pa_delegation_comms_run` | Add nullable `pa_delegations.comms_run_id`, unique index and FK to `agent_runs` | Column, index and FK absent |
| `20261202150000_release_control_plane` | Create immutable `release_manifests` and append-only `release_evidence`, with guards and RLS | Both tables absent |
| `20261202170000_release_approvals` | Create `release_approvals`, approval transition guard and manifest-consumption trigger | Table and trigger absent |
| `20261204100000_release_evidence_schema_alignment` | Drop redundant single-column release-evidence FK after composite-FK alignment | Parent release-evidence table is absent, so this migration's prerequisite is absent |

The live `agent_runs` table itself exists and has the 32 runtime-contract columns queried from `database.yml`. Its approval default is nevertheless unsafe relative to the canonical contract. The table had zero rows in the earlier live inspection, but that does not make the default safe for future inserts.

The live `pa_delegations` table has `agent_run_id` (a different existing relation) but not the canonical `comms_run_id`. Do not treat the former as satisfying the latter without an explicit schema/application compatibility decision.

## Supabase migration effect review

Fourteen repository Supabase migration filenames were absent by exact-name comparison against the live Supabase migration ledger. Catalog effects show that exact-name absence must not be equated with every effect being unapplied:

| Repository migration | Effect-level result |
|---|---|
| `20261119000100_profile_backfill_and_jarvis_search_path` | **Partial / not fully reconciled.** The target audit trigger function exists, but its catalog function settings do not show the migration's pinned `search_path=pg_catalog`. The profile backfill's historical data effect cannot be proven from catalog shape alone. |
| `20261119150000_shared_rooms_rls_and_creator_membership` | **Effect absent in inspected catalog.** No policies on `rooms`, `room_members`, or `room_messages` were found; no migration-owned private helper/trigger set was found. |
| `20261119160000_memory_entries_user_key_unique` | **Effect present under a different history name.** Live unique index `memory_entries_user_key_idx(user_id,key)` exists. Ledger contains `20261119160000_align_supabase_shared_schema`, so verify the alias's checksum and complete SQL effect before recording a formal equivalence. |
| `20261119170000_langgraph_checkpoint_writes_six_column_pk` | **Effect present under a different history name.** Live primary key is the intended six-column key `(thread_id,checkpoint_ns,checkpoint_id,task_id,idx,channel)`. Ledger contains `20261119171000_align_checkpoint_writes_primary_key`; reconcile its checksum and SQL before treating it as the canonical alias. |
| `20261122000000_prisma_runtime_schema_bootstrap` | **Ledger alias present.** Live Prisma ledger exists and Supabase migration ledger contains `prisma_runtime_schema_bootstrap_20261122`. This is a name alias, not proof that the embedded bootstrap payload matches every current canonical Prisma file. |
| `20261126100000_secure_attachment_worker_leases` | **Effect absent.** Live `ryanai_attachment_scans` lacks `lease_token` and `lease_expires_at`; v2 claim/finish RPCs were not found. |
| `20261129120000_finalize_exhausted_attachment_scans` | **Effect absent.** `finalize_ryanai_attachment_scan_exhausted_v1()` was not found. |
| `20261129130000_coordinate_attachment_cleanup_leases` | **Effect absent.** Orphan-cleanup lease token/expiry columns and v2 scanner claim function were not found. |
| `20261129140000_quarantine_purge_leases` | **Effect absent.** Quarantine purge lease columns and claim/finish RPCs were not found. |
| `20261129150000_immutable_attachment_object_generations` | **Effect absent.** The storage object-generation guard function/trigger was not found. |
| `20261202193000_restrict_attachment_scan_worker_rpcs` | **Privilege effect needs separate verification.** The legacy orphan-cleanup claim function exists, but this inspection did not establish the full EXECUTE grant matrix for every historical RPC. Do not mark this migration applied or unapplied from this evidence alone. |
| `20261202210000_harden_attachment_worker_lease_fencing` | **Effect absent for v2 lease contract.** The v2 finish functions were not found; lease columns are also absent. |
| `20261202220000_use_wall_clock_for_attachment_lease_fences` | **Effect absent for the v2 functions.** The wall-clock-fenced finish functions were not found. |
| `20261202230000_harden_trigger_function_search_paths` | **Effect absent in inspected function settings.** The seven target trigger functions exist, but their catalog `proconfig` values are empty rather than pinned to `search_path=pg_catalog`. |

### Important alias and ledger facts

- The live Prisma ledger contains 57 completed rows in the previous reconciliation; all were finished, none rolled back, none incomplete. The exact-name diff had seven repository migrations missing and no live-only Prisma migration names. Re-checked on `main` at `bccd4ac3` on 2026-12-05 (read-only): the diff is eight. The seven above plus `20261205120000_realtime_event_idempotency`, which landed on main later that day. All 57 live ledger names exist in the repository.
- The live Supabase ledger contains 24 entries. It includes the bootstrap alias above and historical names that differ from repository filenames.
- The live memory unique index and six-column checkpoint primary key are positive evidence that two migration effects are already present. They must be reconciled by SQL/checksum, not replayed merely because filenames differ.
- The bootstrap migration embeds a historical snapshot of many Prisma migrations and writes checksums into `_prisma_migrations`. It is not a safe substitute for verifying the canonical migration file checksums and catalog state individually.

## Operational consequences

1. `agent_runs` exists, but its permissive approval default contradicts `database.yml` and the fail-closed approval migration. This can undermine the queue's approval contract for newly inserted runs.
2. PA runtime schema is incomplete relative to `database.yml`: `pa_delegations.comms_run_id` is absent. The PA runtime preflight may therefore fail closed before durable worker startup.
3. Durable attachment scan/cleanup lease contracts are not represented in the inspected live table columns or v2 RPCs. Do not deploy a worker expecting these RPCs until the schema is reconciled.
4. Shared Rooms migration effects were not found in the inspected catalog; do not assume that a matching base table means RLS membership controls are installed.
5. Release-control schema is absent. Release approval/evidence features must remain disabled and no release manifest should be written to this project.
6. A live table's existence is not evidence of full schema parity, and a migration ledger row is not proof of correct current catalog state.

## Safe next sequence

1. Export both full migration ledgers with checksums, timestamps, rollback state, and applied-step counts; preserve the export with timestamp and checksum.
2. Retrieve the exact SQL and checksum for the three alias candidates (memory uniqueness, checkpoint key, Prisma bootstrap). Compare their complete effects with the repository files and record explicit alias mappings only when byte/content and catalog semantics support them.
3. Finish the Supabase function privilege matrix for all legacy and v2 attachment RPCs, including EXECUTE grants to `PUBLIC`, `anon`, `authenticated`, and `service_role`.
4. Reconcile the 8 missing Prisma migrations (seven on the inspected branch, plus `20261205120000_realtime_event_idempotency` on main) and remaining Supabase effects in a disposable PostgreSQL/Supabase-compatible environment. Replay the complete canonical chain from an empty database and compare schema, indexes, constraints, triggers, RLS, functions, and privileges.
5. Build an idempotent, minimal forward-only remediation plan from the verified catalog diff. Preserve data; never blindly replay bootstrap or historical backfill SQL.
6. Validate Prisma schema/migration drift, queue claiming, lease recovery, PA/Comms separation, RLS/security, and application tests on the disposable environment.
7. Only after that, request explicit human approval for any hosted DDL. Apply through the governed CI migration workflow with backups and exact-SHA CI/security gates.

## Explicit non-actions

No hosted schema changes, data updates, migration-ledger edits, migration replay, schema push, worker restart, secret/config edits, merge, or deployment occurred. PR #1348 remains draft; CI and independent review are not established by this investigation.

## Critical attachment-worker RPC exposure

A follow-up read-only privilege and function-definition inspection resolved the previous privilege uncertainty:

| SECURITY DEFINER RPC | anon EXECUTE | authenticated EXECUTE | service_role EXECUTE |
|---|---:|---:|---:|
| `claim_ryanai_attachment_scan()` | Yes | Yes | Yes |
| `finish_ryanai_attachment_scan(text,text,text,text)` | Yes | Yes | Yes |
| `claim_ryanai_orphan_attachment_cleanup(timestamptz,integer)` | Yes | Yes | Yes |

The catalog reports `PUBLIC` itself does not have EXECUTE, but the two browser-facing roles have effective EXECUTE grants. The scan claim and finish functions are SECURITY DEFINER. The legacy finish function accepts a caller-selected bucket/object and status; it can set a scanning row to `clean` without a lease token or proof of scanner identity. The claim RPC exposes a scan candidate. Together, the observed grants create a high-severity attachment trust-boundary failure: unauthenticated or ordinary authenticated clients can invoke privileged worker operations and may be able to mark an attachment clean without the intended trusted scanner workflow.

The intended hardening migrations are not reflected in this project:
- `20261126100000_secure_attachment_worker_leases`: v2 token-fenced RPCs and legacy RPC revocation absent.
- `20261202193000_restrict_attachment_scan_worker_rpcs`: intended browser-role revocation absent.
- `20261202210000_harden_attachment_worker_lease_fencing` and `20261202220000_use_wall_clock_for_attachment_lease_fences`: v2 expiry-fenced finish functions absent.

This is a live security finding, not merely a migration-ledger naming discrepancy. It must be escalated for controlled remediation. No grants or functions were changed during this inspection. Do not attempt to fix it by applying historical migrations individually: first validate the complete forward-only security migration sequence in a disposable environment, including the intended service-role grant matrix and storage/RLS behavior. Then obtain explicit authorization for the hosted privilege changes through the governed CI migration workflow.

## Exact live attachment ACL and migration-ledger confirmation

A second catalog pass queried the raw `pg_proc.proacl`, function owners, SECURITY DEFINER flags, `search_path`, the full live attachment-scan table columns, and both migration ledgers.

| Live legacy function | Raw ACL (effective grantees) | SECURITY DEFINER |
|---|---|---:|
| `claim_ryanai_attachment_scan()` | `postgres`, `service_role`, `anon`, `authenticated` | Yes |
| `finish_ryanai_attachment_scan(text,text,text,text)` | `postgres`, `service_role`, `anon`, `authenticated` | Yes |
| `claim_ryanai_orphan_attachment_cleanup(timestamptz,integer)` | `postgres`, `service_role`, `anon`, `authenticated` | Yes |

All three are owned by `postgres` and pin `search_path=pg_catalog, public`. `PUBLIC` is not an ACL grantee, but this does not neutralize the explicit `anon` and `authenticated` grants. The v2 scanner functions and v2 lease-fenced cleanup finalizers were not found.

The live `ryanai_attachment_scans` table has only 15 columns. It lacks:
- scanner `lease_token` and `lease_expires_at`;
- orphan-cleanup `orphan_cleanup_lease_token` and `orphan_cleanup_lease_expires_at`;
- quarantine purge attempt, timestamp, error, lease-token and lease-expiry fields.

The live Supabase migration ledger has 24 entries and ends with `prisma_runtime_schema_bootstrap_20261122`; none of the nine late-November/December attachment hardening migrations inspected for this report are recorded in that ledger. The Prisma migration ledger contains only two attachment/release/approval matches in the targeted query, neither being the seven missing canonical release/approval migrations. These ledger observations align with the catalog drift; they do not prove that no out-of-band SQL was ever run.

### Migration-order nuance

The source SQL demonstrates a sensitive grant sequence:
1. `20261126100000_secure_attachment_worker_leases` creates token-fenced scanner v2 RPCs and revokes legacy scanner grants, then grants service-role access to v2.
2. `20261202193000_restrict_attachment_scan_worker_rpcs` revokes browser-role access to legacy RPCs, but grants `service_role` access to those legacy entry points.
3. `20261202210000_harden_attachment_worker_lease_fencing` subsequently revokes `service_role` access to the legacy scan claim/finish functions and adds expiry-fenced cleanup finalizers.
4. `20261202220000_use_wall_clock_for_attachment_lease_fences` tightens cleanup completion checks to use `clock_timestamp()`.

The live ACL state is not a clean match for the intended final state. The exact migration files are absent from the live Supabase ledger, and the lease columns/v2 RPCs are absent. Do not infer that running only the later revoke migration is safe: it would remove legacy service-role access but would not create the missing lease columns or v2 scanner functions. Conversely, running the first migration alone leaves the later migration sequence's intended service-role grant state unresolved. The entire chain and its dependencies must be replayed and tested in order in a disposable database before designing the hosted forward-only repair.

### Immediate containment recommendation (not executed)

Treat the current public API role grants on the three SECURITY DEFINER worker RPCs as an urgent containment item. A separately reviewed, narrowly scoped ACL-only containment could revoke `EXECUTE` from `anon` and `authenticated` on the three legacy signatures while preserving current backend service access temporarily. However, this is not a complete repair: the scanner remains on the legacy non-token-fenced contract and the orphan cleanup path has no lease token/expiry columns. Do not apply even this containment to the hosted project without explicit authorization, verification that no browser-client code legitimately depends on these RPCs, and a controlled maintenance/rollback plan.
