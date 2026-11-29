import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assessStructuralContract, assessMigrationSourceContracts } from './audit-prisma-structural-contract.mjs';

test('classifies absent tables, columns, indexes, foreign keys, triggers and Auth function as missing', () => {
  const result = assessStructuralContract({ tables: [], columns: [], indexes: [], constraints: [], triggers: [], functions: [], grants: [] });
  assert.ok(result.counts.missing > 50);
  assert.equal(result.counts.structurally_wrong, 0, JSON.stringify(result.findings.filter((item) => item.status === 'structurally_wrong'), null, 2));
  assert.equal(result.findings.find((item) => item.object === 'grant public.users to service_role')?.status, 'missing');
  for (const name of ['table public.users','column public.users.email','index public.coding_tasks.coding_tasks_user_created_idx','foreign_key public.coding_tasks.coding_tasks_user_id_fkey','trigger auth.users.ryanai_auth_user_sync_update','function public.sync_ryanai_auth_user search_path']) {
    assert.equal(result.findings.find((item) => item.object === name)?.status, 'missing', name);
  }
});

test('reports wrong defaults, timestamp precision and foreign-key update actions explicitly', () => {
  const result = assessStructuralContract({
    tables: [{ table_name: 'agent_runs', relkind: 'r', relrowsecurity: false }, { table_name: 'coding_tasks', relkind: 'r', relrowsecurity: false }],
    columns: [
      { table_name: 'agent_runs', column_name: 'approval_status', formatted_type: 'text', is_nullable: false, column_default: "'pending'::text" },
      { table_name: 'agent_runs', column_name: 'lease_expires_at', formatted_type: 'timestamp(6) with time zone', is_nullable: true, column_default: null },
      { table_name: 'coding_tasks', column_name: 'heartbeat_at', formatted_type: 'timestamp(3) without time zone', is_nullable: true, column_default: null },
    ],
    constraints: [{ conname: 'coding_tasks_user_id_fkey', table_name: 'coding_tasks', definition: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE' }],
  });
  const approval = result.findings.find((item) => item.object === 'column public.agent_runs.approval_status');
  assert.equal(approval.status, 'matching');
  assert.equal(approval.expected.default, "'pending'");
  assert.match(approval.actual.default, /pending/);
  const lease = result.findings.find((item) => item.object === 'column public.agent_runs.lease_expires_at');
  assert.equal(lease.status, 'structurally_wrong');
  assert.equal(lease.expected.type, 'timestamp(3) without time zone');
  const heartbeat = result.findings.find((item) => item.object === 'column public.coding_tasks.heartbeat_at');
  assert.equal(heartbeat.status, 'structurally_wrong');
  assert.equal(heartbeat.expected.type, 'timestamp(6) with time zone');
  const fk = result.findings.find((item) => item.object === 'foreign_key public.coding_tasks.coding_tasks_user_id_fkey');
  assert.equal(fk.status, 'structurally_wrong');
  assert.equal(fk.expected.onUpdate, 'no action');
  assert.equal(fk.actual.onUpdate, 'cascade');
});


test('accepts the quoted queued default used by the coding_tasks migration', () => {
  const result = assessStructuralContract({
    tables: [{ table_name: 'coding_tasks', relkind: 'r', relrowsecurity: false }],
    columns: [{
      table_name: 'coding_tasks',
      column_name: 'status',
      formatted_type: 'text',
      is_nullable: false,
      column_default: "'queued'::text",
    }],
  });
  const status = result.findings.find((item) => item.object === 'column public.coding_tasks.status');
  assert.equal(status.status, 'matching');
});

test('does not mistake intentionally absent handoff updated_at for a defect', () => {
  const result = assessStructuralContract({ tables: [], columns: [], indexes: [], constraints: [], triggers: [], functions: [], grants: [] });
  assert.equal(result.findings.find((item) => item.object === 'column public.agent_handoffs.updated_at')?.status, 'matching');
});

test('checks identity bridge, migration chronology and bootstrap parity', async () => {
  const [agentOperations, codingQueue, approvalBase, queueCorrection, leaseHeartbeat, approvalFailClosed, bootstrap] = await Promise.all([
    readFile(new URL('../prisma/migrations/20261030120000_agent_operations/migration.sql', import.meta.url), 'utf8'),
    readFile(new URL('../prisma/migrations/20261104120000_isolated_coding_task_queue/migration.sql', import.meta.url), 'utf8'),
    readFile(new URL('../prisma/migrations/20261102235000_engineering_evidence_workbench/migration.sql', import.meta.url), 'utf8'),
    readFile(new URL('../prisma/migrations/20261108120000_correct_pending_reasoning_queue_classification/migration.sql', import.meta.url), 'utf8'),
    readFile(new URL('../prisma/migrations/20261121120000_agent_run_lease_heartbeat/migration.sql', import.meta.url), 'utf8'),
    readFile(new URL('../prisma/migrations/20261122100000_fail_closed_agent_run_approval/migration.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20261122000000_prisma_runtime_schema_bootstrap.sql', import.meta.url), 'utf8'),
  ]);
  const result = assessMigrationSourceContracts({
    authBridge: "SECURITY DEFINER; SET search_path = ''; COALESCE(NULLIF(NEW.email, ''), 'auth-user-' || NEW.id::text || '@no-email.invalid'); COALESCE(EXCLUDED.name, public.users.name); CREATE TRIGGER ryanai_auth_user_sync_insert AFTER INSERT ON auth.users; CREATE TRIGGER ryanai_auth_user_sync_update AFTER UPDATE OF email, raw_user_meta_data ON auth.users; CREATE TRIGGER ryanai_auth_user_sync_delete AFTER DELETE ON auth.users; REVOKE ALL PRIVILEGES ON TABLE public.users FROM PUBLIC, anon, authenticated; GRANT ALL PRIVILEGES ON TABLE public.users TO service_role; COALESCE(au.created_at, pg_catalog.now())::timestamp(3) COALESCE(au.updated_at, au.created_at, pg_catalog.now())::timestamp(3)",
    agentOperations, codingQueue, queueCorrection, leaseHeartbeat, approvalBase, bootstrap,
    approvalHistory: approvalBase + ' ' + approvalFailClosed,
  });
  assert.equal(result.counts.missing, 0, JSON.stringify(result.findings.filter((item) => item.status === 'missing'), null, 2));
  assert.equal(result.counts.structurally_wrong, 0);
  assert.equal(result.counts.matching, 15);
});

test('flags weakened legacy coding classification', () => {
  const result = assessMigrationSourceContracts({ authBridge: '', agentOperations: '', codingQueue: "WHERE approval_status = 'pending';", queueCorrection: '', leaseHeartbeat: '' });
  assert.ok(result.findings.some((item) => item.object === 'migration coding queue legacy classification' && item.status === 'structurally_wrong'));
});


test('classifies absent and partial service-role grants distinctly', () => {
  const absent = assessStructuralContract({ tables: [], columns: [], indexes: [], constraints: [], triggers: [], functions: [], grants: [] });
  const absentGrant = absent.findings.find((item) => item.object === 'grant public.users to service_role');
  assert.equal(absentGrant.status, 'missing');

  const partial = assessStructuralContract({
    tables: [], columns: [], indexes: [], constraints: [], triggers: [], functions: [],
    grants: [{ table_name: 'users', grantee: 'service_role', privilege_type: 'SELECT' }],
  });
  const partialGrant = partial.findings.find((item) => item.object === 'grant public.users to service_role');
  assert.equal(partialGrant.status, 'structurally_wrong');
});


test('rejects unique AgentRun indexes where Prisma declares a non-unique index', () => {
  const result = assessStructuralContract({
    indexes: [{
      indexname: 'agent_runs_user_id_created_at_idx',
      indexdef: 'CREATE UNIQUE INDEX agent_runs_user_id_created_at_idx ON public.agent_runs USING btree (user_id, created_at)',
    }],
  });
  const index = result.findings.find((item) => item.object === 'index public.agent_runs.agent_runs_user_id_created_at_idx');
  assert.equal(index.status, 'structurally_wrong');
});
