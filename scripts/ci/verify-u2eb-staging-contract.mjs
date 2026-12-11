#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
assert.ok(databaseUrl, "DATABASE_URL is required.");

const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10000 });
const requiredColumns = [
  "agent_runs.approval_status",
  "pa_delegations.comms_run_id",
  "pending_actions.thread_id",
  "studio_artifacts.idempotency_key",
  "realtime_events.idempotency_key",
  "outbound_comms_dispatches.approval_id",
  "phonelink_devices.push_provider",
  "phonelink_devices.push_token_ciphertext",
  "phonelink_devices.push_token_hash",
  "phonelink_devices.push_opted_in_at",
  "phonelink_devices.notifications_enabled",
  "phonelink_devices.notifications_opted_in_at",
  "phonelink_devices.notifications_opted_out_at",
  "ryanai_attachment_scans.lease_token",
  "ryanai_attachment_scans.lease_expires_at",
  "ryanai_attachment_scans.orphan_cleanup_lease_token",
  "ryanai_attachment_scans.orphan_cleanup_lease_expires_at",
  "ryanai_attachment_scans.quarantine_purge_lease_token",
  "ryanai_attachment_scans.quarantine_purge_lease_expires_at",
  "ryanai_attachment_scans.purged_at",
];

try {
  const prismaDirs = (await readdir("prisma/migrations", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const prismaRows = await pool.query(
    "SELECT migration_name, checksum, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY migration_name",
  );
  const separatelyGatedMigration = "20261209100000_netlify_runtime_state_store";
  assert.ok(prismaDirs.includes(separatelyGatedMigration),
    "The separately gated Netlify runtime-state migration must remain in the repository.");
  const prismaApplied = new Map(
    prismaRows.rows.filter((row) => row.finished_at && !row.rolled_back_at)
      .map((row) => [row.migration_name, row.checksum]),
  );
  const expectedAppliedPrismaDirs = prismaDirs.filter((name) => name !== separatelyGatedMigration);
  assert.deepEqual([...prismaApplied.keys()].sort(), expectedAppliedPrismaDirs,
    "Every approved Prisma migration must be applied; only the separately gated Netlify runtime-state migration may remain pending.");
  assert.equal(prismaApplied.has(separatelyGatedMigration), false,
    "Netlify runtime-state DDL requires its own explicit hosted-migration approval.");
  for (const name of expectedAppliedPrismaDirs) {
    const sql = await readFile(`prisma/migrations/${name}/migration.sql`);
    const checksum = createHash("sha256").update(sql).digest("hex");
    assert.equal(prismaApplied.get(name), checksum, `Prisma checksum mismatch: ${name}`);
  }
  assert.equal(prismaRows.rows.filter((row) => !row.finished_at && !row.rolled_back_at).length, 0,
    "Prisma ledger contains unfinished migrations.");

  const supabaseFiles = (await readdir("supabase/migrations"))
    .filter((file) => file.endsWith(".sql") && file !== "seed.sql").sort();
  for (const file of supabaseFiles) {
    assert.match(file, /^\d{12,14}_.+\.sql$/, `Invalid Supabase migration filename: ${file}`);
  }
  const expectedSupabaseMigrationNames = supabaseFiles.map((file) => file.replace(/\.sql$/, ""));
  const supabaseRows = await pool.query("SELECT name FROM supabase_migrations.schema_migrations ORDER BY name");
  const actualSupabaseMigrationNames = supabaseRows.rows.map((row) => String(row.name)).sort();
  assert.deepEqual(actualSupabaseMigrationNames, expectedSupabaseMigrationNames,
    "Supabase CLI migration ledger names must exactly match every committed migration filename.");

  const columnRows = await pool.query(`
    SELECT table_name, column_name, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `);
  const columns = new Map(columnRows.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
  for (const key of requiredColumns) assert.ok(columns.has(key), `Missing required staging column: ${key}`);
  assert.match(columns.get("agent_runs.approval_status").column_default ?? "", /pending/i,
    "AgentRun approval default must be pending.");
  assert.doesNotMatch(columns.get("agent_runs.approval_status").column_default ?? "", /approved/i,
    "AgentRun approval default must never be approved.");
  assert.equal(columns.get("pending_actions.thread_id").is_nullable, "NO",
    "Durable approval thread binding must be NOT NULL.");

  const requiredTables = [
    "phonelink_push_deliveries", "release_manifests", "release_approvals",
    "release_evidence",
  ];
  for (const table of requiredTables) {
    const result = await pool.query("SELECT to_regclass($1) AS relation", [`public.${table}`]);
    assert.ok(result.rows[0].relation, `Missing required staging table: public.${table}`);
  }
  const runtimeTables = await pool.query(`
    SELECT c.relname, c.relrowsecurity,
      has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
      has_table_privilege('anon', c.oid, 'INSERT') AS anon_insert,
      has_table_privilege('authenticated', c.oid, 'SELECT') AS authenticated_select,
      has_table_privilege('authenticated', c.oid, 'INSERT') AS authenticated_insert
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = ANY($1::text[])
      AND c.relkind = 'r'
    ORDER BY c.relname
  `, [["runtime_state", "runtime_rate_limits"]]);
  assert.deepEqual(runtimeTables.rows.map((row) => row.relname),
    ["runtime_rate_limits", "runtime_state"],
    "The already-recorded Netlify runtime-state migration must have both expected tables.");
  for (const table of runtimeTables.rows) {
    assert.equal(table.relrowsecurity, true, `RLS must remain enabled on public.${table.relname}.`);
    assert.equal(table.anon_select, false, `anon must not read public.${table.relname}.`);
    assert.equal(table.anon_insert, false, `anon must not insert into public.${table.relname}.`);
    assert.equal(table.authenticated_select, false, `authenticated must not read public.${table.relname}.`);
    assert.equal(table.authenticated_insert, false, `authenticated must not insert into public.${table.relname}.`);
  }
  const runtimeIndexes = await pool.query(`
    SELECT to_regclass('public.runtime_state_expires_at_idx') IS NOT NULL AS state_index,
           to_regclass('public.runtime_rate_limits_expires_at_idx') IS NOT NULL AS rate_limit_index
  `);
  assert.equal(runtimeIndexes.rows[0].state_index, true, "runtime_state expiry index is required.");
  assert.equal(runtimeIndexes.rows[0].rate_limit_index, true, "runtime_rate_limits expiry index is required.");

  const index = await pool.query(`
    SELECT i.indisunique,
           ARRAY(SELECT a.attname::text
                 FROM unnest(i.indkey) WITH ORDINALITY k(attnum, ordinality)
                 JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                 WHERE k.ordinality <= i.indnkeyatts ORDER BY k.ordinality) AS key_columns
    FROM pg_index i JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_namespace ns ON ns.oid = idx.relnamespace
    WHERE ns.nspname = 'public' AND idx.relname = 'memory_entries_user_key_idx'
  `);
  assert.equal(index.rows[0]?.indisunique, true, "Memory owner/key index must be unique.");
  assert.deepEqual(index.rows[0]?.key_columns, ["user_id", "key"]);

  const checkpoint = await pool.query(`
    SELECT array_agg(a.attname ORDER BY k.ordinality) AS columns
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum, ordinality)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = to_regclass('public.checkpoint_writes') AND c.contype = 'p'
    GROUP BY c.conname
  `);
  assert.deepEqual(checkpoint.rows[0]?.columns,
    ["thread_id", "checkpoint_ns", "checkpoint_id", "task_id", "idx", "channel"],
    "LangGraph checkpoint_writes must have its six-column primary key.");

  const workerFunctions = [
    "claim_ryanai_attachment_scan",
    "finish_ryanai_attachment_scan",
    "claim_ryanai_attachment_scan_v2",
    "finish_ryanai_attachment_scan_v2",
    "claim_ryanai_orphan_attachment_cleanup",
    "finish_ryanai_orphan_attachment_cleanup_v1",
    "claim_ryanai_quarantine_purge_v1",
    "finish_ryanai_quarantine_purge_v1",
    "finalize_ryanai_attachment_scan_exhausted_v1",
  ];
  const expectedServiceRole = new Map([
    ["claim_ryanai_attachment_scan", false],
    ["finish_ryanai_attachment_scan", false],
    ["claim_ryanai_attachment_scan_v2", true],
    ["finish_ryanai_attachment_scan_v2", true],
    ["claim_ryanai_orphan_attachment_cleanup", true],
    ["finish_ryanai_orphan_attachment_cleanup_v1", true],
    ["claim_ryanai_quarantine_purge_v1", true],
    ["finish_ryanai_quarantine_purge_v1", true],
    ["finalize_ryanai_attachment_scan_exhausted_v1", true],
  ]);
  const grants = await pool.query(`
    SELECT p.proname,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])
  `, [workerFunctions]);
  const present = new Set(grants.rows.map((row) => row.proname));
  for (const name of workerFunctions) assert.ok(present.has(name), `Missing worker RPC: ${name}`);
  for (const row of grants.rows) {
    assert.equal(row.anon_execute, false, `${row.proname} must not be executable by anon.`);
    assert.equal(row.authenticated_execute, false, `${row.proname} must not be executable by authenticated.`);
    assert.equal(row.service_role_execute, expectedServiceRole.get(row.proname),
      `${row.proname} has an unexpected service_role grant.`);
  }

  const pushPolicy = await pool.query(`
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'phonelink_push_deliveries'
      AND policyname = 'phonelink_push_deliveries_owner_select'
  `);
  assert.equal(pushPolicy.rowCount, 1, "PhoneLink push delivery reads must be owner-scoped.");

  console.log("PASS: U2EB Supabase Prisma and CLI migration ledgers, AgentRun approval, PA bindings, PhoneLink consent/FCM, attachment worker fencing, release tables, and core security grants verified. Netlify runtime-state migration remains pending separate approval.");
} finally {
  await pool.end();
}
