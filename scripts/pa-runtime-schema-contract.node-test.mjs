import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('existing PA Comms AgentRun migration matches the Prisma nullable unique relation', async () => {
  const migration = await readFile(new URL('../prisma/migrations/20261124180000_pa_delegation_comms_run/migration.sql', import.meta.url), 'utf8');
  assert.match(migration, /ADD COLUMN "comms_run_id" TEXT/i);
  assert.match(migration, /CREATE UNIQUE INDEX "pa_delegations_comms_run_id_key"[\s\S]*?\("comms_run_id"\)/i);
  assert.match(migration, /ADD CONSTRAINT "pa_delegations_comms_run_id_fkey"[\s\S]*?FOREIGN KEY \("comms_run_id"\)[\s\S]*?REFERENCES "public"\."agent_runs"\("id"\)[\s\S]*?ON DELETE SET NULL[\s\S]*?ON UPDATE CASCADE/i);
  assert.doesNotMatch(migration, /DROP\s+(?:TABLE|COLUMN)|DELETE\s+FROM/i);
});

test('PA and queue schema drift degrades readiness without taking down API liveness', async () => {
  const schema = await readFile(new URL('../src/server/databaseSchema.ts', import.meta.url), 'utf8');
  const manifest = await readFile(new URL('../database.yml', import.meta.url), 'utf8');
  const launcher = await readFile(new URL('../src/server/launcher.ts', import.meta.url), 'utf8');
  const audit = await readFile(new URL('./audit-pa-runtime-schema.mjs', import.meta.url), 'utf8');

  for (const table of ['pa_delegations', 'pa_identity_nonces', 'pa_execution_receipts']) {
    assert.match(schema, new RegExp(`to_regclass\\('public\\.${table}'\\)`));
    assert.ok(manifest.includes(`- ${table}`), `database.yml must require ${table} in pa_runtime`);
    assert.ok(audit.includes(table), `read-only audit must verify ${table}`);
  }

  assert.match(schema, /agentQueueContract/);
  assert.match(schema, /paRuntime/);
  assert.match(schema, /agent_runs_pending_approval_default/);
  assert.match(schema, /pa_comms_run_contract/);
  assert.match(schema, /comms_run_id/);
  assert.match(manifest, /agent_runs:[\\s\\S]*?default_approval_status: pending/);
  assert.match(launcher, /fastify\.get\('\/health', livenessCheck\)/);
  assert.match(launcher, /const fullyReady = readiness\.ready[\s\S]*?serviceStatus\.agentQueueContract[\s\S]*?serviceStatus\.paRuntime/);
  assert.match(launcher, /const canRun = canMonitorBrains[\s\S]*?serviceStatus\.agentQueueContract[\s\S]*?serviceStatus\.paRuntime/);
  assert.match(launcher, /status: 'alive'/);
  assert.doesNotMatch(schema, /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|COLUMN)/i);
  assert.match(audit, /BEGIN READ ONLY/);
  assert.doesNotMatch(audit, /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|COLUMN)/i);
});
