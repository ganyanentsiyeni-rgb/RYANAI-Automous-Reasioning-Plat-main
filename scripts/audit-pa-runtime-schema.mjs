#!/usr/bin/env node
/**
 * Read-only PA/AgentRun schema audit. Never runs DDL or prints connection details.
 */
import pg from 'pg';

const { Pool } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('PA runtime schema audit requires DATABASE_URL.');
  process.exitCode = 1;
} else {
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      const result = await client.query(`
        SELECT
          to_regclass('public.pa_delegations') IS NOT NULL AS pa_delegations,
          to_regclass('public.pa_identity_nonces') IS NOT NULL AS pa_identity_nonces,
          to_regclass('public.pa_execution_receipts') IS NOT NULL AS pa_execution_receipts,
          (
            SELECT column_default IN ('''pending''::text', '''pending''')
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'agent_runs'
              AND column_name = 'approval_status'
              AND is_nullable = 'NO'
          ) AS approval_default_pending,
          (
            EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'pa_delegations'
                AND column_name = 'comms_run_id' AND data_type = 'text' AND is_nullable = 'YES'
            )
            AND EXISTS (
              SELECT 1 FROM pg_catalog.pg_indexes
              WHERE schemaname = 'public' AND tablename = 'pa_delegations'
                AND indexdef ILIKE 'CREATE UNIQUE INDEX% (comms_run_id)'
            )
            AND EXISTS (
              SELECT 1
              FROM pg_catalog.pg_constraint c
              JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
              JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
              WHERE n.nspname = 'public' AND t.relname = 'pa_delegations'
                AND c.contype = 'f'
                AND c.confrelid = to_regclass('public.agent_runs')
                AND c.confdeltype = 'n' AND c.confupdtype = 'c'
                AND pg_catalog.pg_get_constraintdef(c.oid)
                  ILIKE 'FOREIGN KEY (comms_run_id) REFERENCES agent_runs(id)%'
            )
          ) AS pa_comms_run_contract
      `);
      await client.query('COMMIT');
      const row = result.rows[0] ?? {};
      const checks = [
        ['public.pa_delegations', row.pa_delegations],
        ['public.pa_identity_nonces', row.pa_identity_nonces],
        ['public.pa_execution_receipts', row.pa_execution_receipts],
        ['agent_runs.approval_status DEFAULT pending', row.approval_default_pending],
        ['pa_delegations.comms_run_id nullable unique FK to agent_runs (SET NULL/CASCADE)', row.pa_comms_run_contract],
      ];
      for (const [name, passed] of checks) {
        console.log(`${passed === true ? 'PASS' : 'FAIL'} ${name}`);
      }
      if (checks.some(([, passed]) => passed !== true)) process.exitCode = 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('PA runtime schema audit failed:', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
