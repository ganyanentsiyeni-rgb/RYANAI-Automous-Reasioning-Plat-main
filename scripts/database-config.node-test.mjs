import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { assertDatabaseManifestContract, getDatabaseStore, getDatabaseUrl, loadDatabaseManifest } from '../src/config/databaseConfig.js';

const root = resolve(process.cwd());
const manifest = loadDatabaseManifest(resolve(root, 'database.yml'));

assert.equal(manifest.version, 1);
assertDatabaseManifestContract('u2eb');
assertDatabaseManifestContract('staging');
assertDatabaseManifestContract('production');
assert.equal(manifest.environments.u2eb.primary.url_env, 'DATABASE_URL');
assert.equal(manifest.environments.u2eb.primary.direct_url_env, undefined,
  'U2EB primary datasource uses the verified Supabase Session Pooler DATABASE_URL only');
assert.deepEqual(manifest.environments.u2eb.primary.required_tables,
  manifest.environments.staging.primary.required_tables,
  'U2EB and staging must share the Supabase primary application schema contract');
assert.deepEqual(manifest.environments.u2eb.primary.required_runtime_tables,
  manifest.environments.staging.primary.required_runtime_tables,
  'U2EB and staging must share the runtime schema contract');
assert.equal(manifest.environments.staging.primary.url_env, 'DATABASE_URL');
assert.equal(manifest.environments.production.primary.url_env, 'DATABASE_URL');
assert.equal(manifest.environments.staging.primary.direct_url_env, undefined,
  'Supabase primary datasource uses its verified Session Pooler DATABASE_URL only');
assert.equal(manifest.environments.production.primary.direct_url_env, undefined,
  'Supabase primary datasource uses its verified Session Pooler DATABASE_URL only');
assert.equal(manifest.agent_runs.table, 'agent_runs');
assert.equal(manifest.agent_runs.schema, 'public');
[
  'coding_tasks',
  'communication_conversations',
  'communication_messages',
  'checkpoints',
  'checkpoint_blobs',
  'checkpoint_writes',
  'checkpoint_migrations',
].forEach(function (table) {
  assert.ok(manifest.environments.u2eb.primary.required_runtime_tables.includes(table),
    'U2EB database contract must declare runtime table: ' + table);
  assert.ok(manifest.environments.production.primary.required_runtime_tables.includes(table),
    'production database contract must declare runtime table: ' + table);
  assert.ok(manifest.environments.staging.primary.required_runtime_tables.includes(table),
    'staging database contract must declare runtime table: ' + table);
});
assert.equal(manifest.fleet_contract.expected_agents, 12);
assert.equal(manifest.fleet_contract.expected_workers, 10);
assert.equal(getDatabaseStore('u2eb', 'cache').url_env, 'REDIS_URL');
assert.equal(getDatabaseStore('production', 'cache').url_env, 'REDIS_URL');
assert.equal(getDatabaseStore('production', 'audiobook').url_env, 'AUDIOBOOK_DATABASE_URL');
assert.equal(getDatabaseStore('production', 'audiobook').direct_url_env, 'AUDIOBOOK_DATABASE_URL_UNPOOLED');
assert.equal(getDatabaseStore('staging', 'audiobook').direct_url_env, 'AUDIOBOOK_DATABASE_URL_UNPOOLED');
assert.equal(getDatabaseStore('production', 'documents').adapter, 'mongodb');
assert.equal(getDatabaseStore('production', 'documents').url_env, 'MONGODB_URI');
assert.equal(getDatabaseStore('production', 'documents').required, false);
assert.equal(getDatabaseStore('staging', 'documents').required, false);
process.env.AUDIOBOOK_DATABASE_URL_UNPOOLED = 'postgresql://neon.invalid/ryanai';
process.env.MONGODB_URI = 'mongodb://atlas.invalid/ryanai';
assert.equal(getDatabaseUrl('production', 'audiobook', true), 'postgresql://neon.invalid/ryanai');
assert.equal(getDatabaseUrl('production', 'documents'), 'mongodb://atlas.invalid/ryanai');
delete process.env.AUDIOBOOK_DATABASE_URL_UNPOOLED;
delete process.env.MONGODB_URI;

console.log('database.yml contract: OK');
