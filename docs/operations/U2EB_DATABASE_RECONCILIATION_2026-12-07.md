# U2EB database reconciliation — 7 December 2026

## Scope and safety

This is a read-only reconciliation of the RyanAI U2EB primary database and the separate legacy Render PostgreSQL resource. No SQL writes, DDL, migration application, migration-ledger repair, secret changes, service restarts, or deployments were performed.

## Canonical database identity

- Supabase project: `omqavyppdoniehseokvx`
- Region: `eu-central-1`
- Status at inspection: `ACTIVE_HEALTHY`
- Canonical runtime contract: `database.yml` requires the Supabase project URL and exact Session Pooler mapping for hosted API startup.
- The Render U2EB API service must be verified against this project; its runtime connection target cannot be inferred from project existence alone.

## Live Supabase schema evidence

The current public schema includes the core RyanAI application tables, including:

- `users`, `agent_runs`, `agent_handoffs`, `agent_brain_health`, `agent_run_evidence`
- `coding_tasks`
- `communication_conversations`, `communication_messages`
- `checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `checkpoint_migrations`
- `pa_delegations`, `pa_identity_nonces`, `pa_execution_receipts`
- `pending_actions`, `studio_artifacts`

The checkpoint migration table contains six rows (versions 0 through 5). The live `agent_runs` table has 32 runtime columns, but its `approval_status` default is `'approved'`, not the fail-closed `'pending'` contract.

## Live schema drift confirmed

The following expected effects are absent or incomplete in the live catalog:

- `agent_runs.approval_status` default is not `pending`.
- `pa_delegations.comms_run_id`, its unique index and its nullable FK to `agent_runs` are absent.
- `pending_actions.thread_id` is absent.
- `studio_artifacts.idempotency_key` is absent.
- `release_manifests`, `release_evidence`, and `release_approvals` are absent.

The core PA tables, communication tables and LangGraph checkpoint tables exist. Table presence alone does not establish full contract correctness.

## Migration-ledger evidence

- Prisma ledger: 57 rows at the read-only inspection.
- Supabase migration ledger: 24 entries at the read-only inspection.
- Seven repository Prisma migrations are absent by exact filename from the Prisma ledger, as documented in `docs/operations/live-database-migration-reconciliation.md`.
- Fourteen repository Supabase migrations are absent by exact filename from the Supabase ledger; the bootstrap alias `prisma_runtime_schema_bootstrap_20261122` is a known historical alias and must not be treated as a missing bootstrap effect.
- A separate exact-name difference is not proof of absent DDL. Each migration requires SQL/checksum/catalog comparison before any decision to apply or reconcile history.


## Seven Prisma migrations absent from the live ledger

Read-only SQL found no completed Prisma ledger rows for these exact migration names. The live table inventory and migration source were compared as follows:

| Migration | Expected effect | Current evidence | Data-impact observation |
|---|---|---|---|
| `20261122100000_fail_closed_agent_run_approval` | Set the AgentRun approval default to `pending`; demote unapproved queued reasoning runs | Default is still `approved`; `agent_runs` exists | `agent_runs` currently has 0 rows, so the migration's UPDATE matched 0 rows at inspection |
| `20261122200000_durable_approval_thread_binding` | Add and require `pending_actions.thread_id` with lookup index | Column absent | `pending_actions` currently has 0 rows; the backfill matched 0 rows at inspection |
| `20261124170000_studio_artifact_idempotency` | Add nullable idempotency key and unique index | Column/index absent | `studio_artifacts` currently has 0 rows |
| `20261124180000_pa_delegation_comms_run` | Add nullable `pa_delegations.comms_run_id`, unique index and FK to `agent_runs` | Column/index/FK absent | `pa_delegations` currently has 0 rows |
| `20261202150000_release_control_plane` | Create immutable release manifests and append-only release evidence with integrity triggers | Both tables absent | New empty tables and extension/functions/triggers; no existing rows to migrate |
| `20261202170000_release_approvals` | Create release approval records and approval-consumption guards; add manifest FK | Table absent; depends on release manifests from the prior migration | New empty table; dependency requires the control-plane migration first |
| `20261204100000_release_evidence_schema_alignment` | Drop redundant single-column FK while retaining composite manifest FK | Release evidence table absent | Depends on release-control-plane table and composite FK; must be last in this chain |

The observed row counts are a snapshot, not a promise that they remain zero at execution time. Any approved migration runner must recheck row counts, ledger state, and schema immediately before applying DDL.

## Required migration dependency order

The source SQL establishes this safe dependency order:

1. `20261122100000_fail_closed_agent_run_approval`
2. `20261122200000_durable_approval_thread_binding`
3. `20261124170000_studio_artifact_idempotency`
4. `20261124180000_pa_delegation_comms_run`
5. `20261202150000_release_control_plane`
6. `20261202170000_release_approvals`
7. `20261204100000_release_evidence_schema_alignment`

This is a proposed order from source dependencies, not authorization to apply the migrations. The release migrations must remain grouped in dependency order. Before any hosted execution, reconcile every migration against both ledgers, validate checksums, and verify that the exact live target is the Supabase U2EB project.

## Separate legacy Render PostgreSQL resource

The Render workspace contains a PostgreSQL resource:

- Resource ID: `dpg-dbtev2rm8hqs73anvf00-a`
- Database: `ryanai_database`
- User: `ryanai_database_user`
- Region: Oregon
- Status: available

Its read-only catalog contains only the one-off Comms/LangGraph tables and the custom `_ryanai_staging_migration_evidence` record. It has no `agent_runs` and no Prisma `_prisma_migrations` ledger. Repository incident evidence identifies this as a separate legacy Render database, not proof of the U2EB API's primary database target. Do not bind the API to it to work around missing schema.


## Render U2EB API runtime correlation

Read-only Render inspection of service `ryanai-api-u2eb` (`srv-dbu9f1afngtc73e5fii0`) found:

- Latest listed deploy: `build_failed` on 29 November 2026, candidate commit `4b96c25820f27fe8a5881cb42e2d6b45f54e07fb`.
- On 7 December 2026, application logs repeatedly report PostgreSQL `42P01`: relation `agent_runs` does not exist.
- The same logs report `agentWorker=false` and overall work state `degraded`, while the `/health` liveness route returns HTTP 200.
- The service-level environment key inventory contains `DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_SESSION_POOLER_HOST`. It does not expose values; variables inherited from linked Render environment groups are not included in that inventory.

The canonical Supabase project inspected above does contain `public.agent_runs` with 32 columns. Therefore the running Render process is not demonstrably querying the inspected schema. The exact runtime database target and search path remain unverified because the connection string is secret. Do not infer that the legacy Render database is the target, and do not change or print connection credentials. A safe next check must compare the Render service's secret target identity to the Supabase project ref and EU Central pooler host without disclosing the password.

The `/health` response is liveness only. It must not be used as evidence that the AgentRun worker is ready.

## Three-brain status snapshot

The Supabase `public.agent_brain_health` rows currently report:

| Brain | Model | Status | Last success |
|---|---|---|---|
| Primary / NVIDIA | `nvidia/nemotron-3-ultra-550b-a55b` | `UNCONFIGURED` | None |
| Secondary / Qwen | `Qwen/Qwen3-235B-A22B-Instruct-2507-tput` | `UNCONFIGURED` | None |
| Logic | `gpt-4o-mini` | `UNCONFIGURED` | None |

This is database health-state evidence, not a successful live provider probe. No provider credentials were read or exposed, and no provider API calls were made.


## Provider runtime credential deployment gap

The live Supabase `agent_brain_health` rows were read with diagnostics:

- `primary` / NVIDIA: `UNCONFIGURED`; diagnostic says credential missing and no network request was made.
- `secondary` / Qwen: `UNCONFIGURED`; diagnostic says credential missing and no network request was made.
- `logic` / GPT-4o-mini: `UNCONFIGURED`; diagnostic says credential missing and no network request was made.

The Render U2EB API service's service-level environment-key inventory was inspected without reading values. It includes Supabase and database connection key names but does not list provider credential keys. Important limitation: Render's inventory endpoint explicitly excludes variables inherited from linked environment groups, and the available Render integration does not expose a linked-group secret inventory. Therefore this is not proof that provider secrets are absent from all inherited configuration. The stronger runtime evidence is the three Supabase brain-health diagnostics, each of which says the selected credential was missing and no provider request was made at probe time. The separate `RyanAI_API_Repair` service also has no provider credential key names at service level. MCP services do not host the reasoning provider credentials.

The repository's manual `provider-verification.yml` workflow correctly maps each brain to its canonical secret names and deliberately performs real provider calls only after a manual `workflow_dispatch`. The available GitHub integration in this execution can inspect workflow runs and repository content but does not expose a workflow-dispatch operation or secret-existence inspection. Therefore no real provider request was initiated from this session, and Actions environment secret presence remains unverified.

**Operational blocker:** add the actual provider credentials to the Render U2EB API service's secret environment and the GitHub Actions environment `ryanai-provider-verification` (using the exact names already referenced in the workflow). Do not paste values into chat, commit them, or substitute the Supabase service-role/publishable keys for model-provider credentials. Then manually run `Isolated Provider Verification` with provider `all`; require all three challenge responses and database readbacks to pass before marking the brains healthy. After adding the Render secrets, redeploy through the approved CI-gated deployment process and verify live runtime calls.

## 7 December read-only Supabase migration-effect verification

A second catalog-only pass checked representative DDL effects for the fourteen Supabase migrations whose exact names are absent from the live ledger. This prevents treating every filename mismatch as an unapplied migration.

**Effects already present in the live catalog:**
- `public.profiles` exists, and the aggregate Auth-user profile backfill gap is 0 at this snapshot.
- `public.memory_entries_user_key_idx` exists as a valid unique index on `(user_id, key)`.
- `public.checkpoint_writes` already has the expected six-column primary key `(thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel)`.
- The LangGraph checkpoint schema and existing attachment baseline objects remain present.

**Effects not present / contract failures confirmed:**
- Shared Rooms: no policies were returned for `rooms`, `room_members`, or `room_messages`; the four expected private helper functions are absent. The RLS/creator-membership migration's security behavior is therefore not established.
- Profile/audit hardening: `reject_jarvis_audit_event_mutation` currently has default function search_path configuration, not the migration's explicit `pg_catalog` setting.
- Attachment worker leases: `ryanai_attachment_scans` has only the older orphan-cleanup counters/timestamps and `purged_at`; lease tokens/expiry fields, quarantine purge lease fields, and the v2 lease-fenced worker functions are absent.
- Attachment RPC privileges: the existing legacy scan/cleanup RPCs currently report executable by `anon`, `authenticated`, and `service_role` in the privilege check. This does not satisfy the intended backend-only grant contract.
- Immutable attachment object generations: no matching immutable-generation trigger was found. Existing path/quota/enqueue triggers are present, but they are not equivalent.

**Migration classification:** at least three of the fourteen exact-name differences have their principal schema effects present already (profiles/backfill, memory unique index, checkpoint six-column key). The shared-room RLS, audit search-path hardening, attachment lease/fencing, RPC privilege restriction, and immutable-generation effects are not established by the current catalog. Remaining migrations still require function-definition, trigger-definition, grant and policy comparisons before any ledger repair or DDL proposal.

The profile count and catalog state are point-in-time read-only observations. No migration ledger or database object was changed. These findings are a reconciliation aid, not authorization to apply migrations.

## 8. Release decision

The previous `.github/workflows/migrate-u2eb.yml` workflow attempted to apply exactly one Prisma migration through the scoped runner. That runner correctly refuses to proceed if more than the single approved migration is pending. The live database has multiple outstanding migration-history differences and several known schema gaps. The workflow therefore cannot safely repair the current state and has been removed in this PR.

Next safe step: complete per-migration SQL, checksum, dependency, and catalog reconciliation for the seven missing Prisma entries and fourteen Supabase ledger entries; then produce a narrowly scoped migration/ledger-repair proposal for explicit human approval. Do not dispatch migrations or run `prisma migrate resolve`, `supabase migration repair`, or `supabase db push` as a shortcut.
