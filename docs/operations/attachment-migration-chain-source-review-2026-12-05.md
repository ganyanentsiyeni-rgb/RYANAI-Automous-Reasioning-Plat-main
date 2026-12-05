# Attachment worker migration-chain source review — 2026-12-05

## Scope and evidence boundary

This is a source-only review of the nine attachment hardening migrations on `main`. It is not a disposable-database execution, migration dry-run, live-database change, or release sign-off.

Reviewed files and Git blob SHAs:

| Order | Migration | Blob SHA |
|---:|---|---|
| 1 | `20261126100000_secure_attachment_worker_leases.sql` | `5d30e1b3886ede25a94fc2ca3cbd0da9d9ba4fc1` |
| 2 | `20261129120000_finalize_exhausted_attachment_scans.sql` | `69c3051d3aada32fe37c15d225767d7e83c2fef7` |
| 3 | `20261129130000_coordinate_attachment_cleanup_leases.sql` | `d9ca8c4282f37609934116604807869c195159e1` |
| 4 | `20261129140000_quarantine_purge_leases.sql` | `31b91947e00386b79f3b90ae00a7075b9e8efab9` |
| 5 | `20261129150000_immutable_attachment_object_generations.sql` | `e593ee15d20dd466e4da257495421c3e2c305f98` |
| 6 | `20261202193000_restrict_attachment_scan_worker_rpcs.sql` | `e320b00c54e26dbca402794a60c75692ac9a2fc0` |
| 7 | `20261202210000_harden_attachment_worker_lease_fencing.sql` | `847687bd81c39580e025396a1ac35b29fd3a344a` |
| 8 | `20261202220000_use_wall_clock_for_attachment_lease_fences.sql` | `c8cf8e08982a2bfd396967c399b8251baba40fe6` |
| 9 | `20261202230000_harden_trigger_function_search_paths.sql` | `29a094d9f7eb10e1f872862159f0b9a3b266af69` |

## Migration sequence and resulting contract

1. **Scanner v2 foundation (261000):** adds scanner lease token/expiry columns; creates token-fenced v2 claim and finish RPCs; removes browser and service-role access to legacy scanner claim/finish; grants service-role execution on v2 scanner RPCs and orphan claim; changes default privileges for functions created by the migration executor.
2. **Exhausted scan finalizer (291200):** converts exhausted pending/expired scans to failed; never marks a scan clean.
3. **Orphan cleanup coordination (291300):** adds orphan cleanup lease columns/index; recreates orphan claim with row locking and scanner-lease coordination; adds token-bound cleanup finalizer; refreshes scanner claim to respect cleanup leases.
4. **Quarantine purge (291400):** adds durable purge attempts, error, token and expiry fields plus token-bound claim/finalizer RPCs.
5. **Immutable object generations (291500):** blocks replacement/reuse of attachment object paths after scan history exists and prevents replacement while cleanup leases are active.
6. **Legacy RPC restriction (021930):** revokes browser-role execution on legacy scanner/orphan RPCs, then explicitly grants service-role access to the legacy scanner claim/finish and orphan claim functions.
7. **Lease-fencing correction (022100):** removes service-role access to legacy scanner claim/finish again; tightens orphan and quarantine finalizers to reject expired leases.
8. **Wall-clock cleanup fencing (022200):** replaces transaction-start `now()` with `clock_timestamp()` in the orphan and quarantine finalizer predicates and completion timestamps.
9. **Trigger search-path hardening (022300):** pins selected trigger functions to `pg_catalog` and revokes direct browser-role EXECUTE while retaining trigger attachments.

The temporary service-role re-grant in migration 021930 is subsequently undone for the two legacy scanner signatures by 022100. The final intended worker interface is the v2 scanner plus lease-bound cleanup/purge operations, not the legacy scanner completion RPC.

## Finding: scanner completion still uses transaction-start time

**Severity: High — source-level correctness/security gap; runtime exploitability not tested.**

The scanner v2 completion function created in `20261126100000_secure_attachment_worker_leases.sql` uses this lease predicate:

```sql
AND s.lease_token = p_lease_token
AND s.lease_expires_at > now();
```

It then writes the requested scan status, including `clean`, and clears the lease. PostgreSQL `now()` is fixed at transaction start. A worker transaction can therefore begin before lease expiry, wait on a row lock until after expiry, and still evaluate the predicate using its earlier transaction-start timestamp. The later wall-clock correction in `20261202220000_use_wall_clock_for_attachment_lease_fences.sql` updates only the orphan-cleanup and quarantine-purge finalizers; it does not replace the scanner v2 completion function.

This leaves the most security-sensitive completion path without the same wall-clock expiry fence already added to the cleanup paths. Token matching prevents completion after a replacement claim rotates the token, but it does not independently prevent a transaction holding the old token from completing after expiry if no replacement claim has yet rotated it.

### Required forward-only correction

Prepare a new migration (do not rewrite historical migrations) that replaces `public.finish_ryanai_attachment_scan_v2(text,text,text,text,uuid)` and evaluates the lease-expiry predicate with `clock_timestamp()` at the database write. Preserve:
- the accepted terminal statuses (`clean`, `infected`, `failed`);
- mandatory non-null lease token;
- exact bucket/object/token/status matching;
- error truncation and scan timestamp semantics;
- clearing token and expiry only after a successful fenced update;
- an exception when no matching unexpired claim is updated;
- SECURITY DEFINER and pinned `search_path = pg_catalog, public`;
- browser-role revocations and service-role-only EXECUTE.

Do not apply this correction to the hosted project until the complete migration chain has passed disposable PostgreSQL/Supabase-compatible validation and independent review.

## Required disposable validation

No disposable database was identified or used during this source review. Before any live change:

1. Provision or identify an explicitly disposable PostgreSQL/Supabase-compatible database; verify its project/branch identity and that it contains no production data.
2. Apply the exact nine migrations in timestamp order to a clean baseline and to a representative pre-hardening schema snapshot.
3. Verify every expected column, index, trigger, function definition, owner, SECURITY DEFINER flag, search path, and role ACL after the full chain—not after an isolated migration.
4. Assert that `anon` and `authenticated` cannot execute privileged worker RPCs; assert that only `service_role` can execute the intended worker RPCs; assert legacy scanner claim/finish are not executable by service_role.
5. Exercise concurrent scanner claims, lease rotation, expired-lease recovery, stale token rejection, cleanup/scanner mutual exclusion, quarantine purge fencing, object-path immutability, and retry exhaustion.
6. Add a regression test in which a transaction begins before scanner lease expiry, waits on a row lock until after expiry, and attempts to finish with the old token. It must fail after the forward-only wall-clock correction.
7. Verify migration idempotency/replay expectations using the repository's actual migration runner and ledger semantics. Do not repair live migration ledgers by hand.

## Non-actions

No live SQL was executed for this review. No DDL/DML, ACL change, migration, ledger edit, worker restart, deployment, history rewrite, or governance-rule change was performed. This document does not authorize any of those actions.

## Addendum: scanner claim path has the same transaction-time defect

A complete pass across the migration sequence found a second scanner-path use of transaction-start time. The claim_ryanai_attachment_scan_v2() definition in both 20261126100000_secure_attachment_worker_leases.sql and its replacement in 20261129130000_coordinate_attachment_cleanup_leases.sql uses now() for:
- deciding whether an existing scanning lease has expired;
- checking that an orphan-cleanup lease is no longer active; and
- assigning the new scanner lease expiry.

Because now() is fixed at transaction start, a claim transaction that waits on a row lock can make its reclaim decision using stale time. It can delay reclaim after a lease actually expires, and the new lease expiry can be shortened by time spent waiting. The scanner claim function therefore also needs a wall-clock review; correcting only the finish function is incomplete.

### Superseding correction scope

The forward-only correction described above must replace both:
- public.claim_ryanai_attachment_scan_v2(); and
- public.finish_ryanai_attachment_scan_v2(text,text,text,text,uuid).

For claim, use clock_timestamp() for expiry comparisons and for the new lease_expires_at value at the row update. Preserve the row-locking/skip-locked claim contract, attempt ceiling, cleanup mutual exclusion, token rotation, ordering, and service-role-only execution. For finish, use clock_timestamp() in the final UPDATE expiry predicate so a transaction that waited past expiry cannot mark an attachment clean with a stale claim. Keep the same exact-token fence and failure behavior.

The disposable concurrency suite must cover both sides: (a) a claimant waiting across expiry must make its reclaim decision against wall-clock time and issue a fresh lease with a full lease interval; (b) a finisher waiting across expiry must be rejected even when its transaction began before expiry. This addendum supersedes the narrower finish-only correction scope above.