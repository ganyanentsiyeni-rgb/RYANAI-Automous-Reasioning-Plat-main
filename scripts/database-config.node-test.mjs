import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { assertDatabaseManifestContract, getDatabaseStore, getDatabaseUrl, loadDatabaseManifest, resolveDatabaseEnvironment } from '../src/config/databaseConfig.js';

const root = resolve(process.cwd());
const manifest = loadDatabaseManifest(resolve(root, 'database.yml'));

assert.equal(manifest.version, 1);

assert.equal(resolveDatabaseEnvironment('production'), 'production');
assert.equal(resolveDatabaseEnvironment('staging'), 'staging');
assert.equal(resolveDatabaseEnvironment('development'), 'u2eb',
  'local development must use the isolated U2EB contract, not silently staging');
assert.equal(resolveDatabaseEnvironment('test'), 'u2eb');
assert.equal(resolveDatabaseEnvironment('production', 'u2eb'), 'u2eb',
  'an explicit deployment environment must override NODE_ENV');
assert.equal(resolveDatabaseEnvironment('development', 'staging'), 'staging');
assert.equal(resolveDatabaseEnvironment('production', 'u2eb'), 'u2eb',
  'Docker Compose production NODE_ENV must still resolve its explicitly selected U2EB databases');
assert.equal(resolveDatabaseEnvironment('production', 'production'), 'production',
  'production must resolve all stores through the production manifest contract');
assert.throws(
  () => resolveDatabaseEnvironment('production', 'preview'),
  /RYANAI_DATABASE_ENVIRONMENT must be u2eb, staging, or production/,
  'unknown explicit environments must fail closed rather than silently selecting another database',
);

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
  'runtime_state',
  'runtime_rate_limits',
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
for (const environment of ['u2eb', 'staging', 'production']) {
  assert.equal(getDatabaseStore(environment, 'audiobook').required, true,
    environment + ' must require the separate Neon audiobook store');
  assert.equal(getDatabaseStore(environment, 'documents').required, true,
    environment + ' must require the MongoDB documents store');
}
process.env.AUDIOBOOK_DATABASE_URL_UNPOOLED = 'postgresql://neon.invalid/ryanai';
process.env.MONGODB_URI = 'mongodb://atlas.invalid/ryanai';
assert.equal(getDatabaseUrl('production', 'audiobook', true), 'postgresql://neon.invalid/ryanai');
assert.equal(getDatabaseUrl('production', 'documents'), 'mongodb://atlas.invalid/ryanai');
delete process.env.AUDIOBOOK_DATABASE_URL_UNPOOLED;
delete process.env.MONGODB_URI;

const tempDirectory = mkdtempSync(resolve(tmpdir(), 'ryanai-database-contract-'));
try {
  const drifted = structuredClone(manifest);
  drifted.environments.production.primary.required_runtime_tables =
    drifted.environments.production.primary.required_runtime_tables.filter((table) => table !== 'checkpoint_writes');
  const driftedPath = resolve(tempDirectory, 'database-drift.yml');
  writeFileSync(driftedPath, JSON.stringify(drifted), 'utf8');
  assert.throws(
    () => assertDatabaseManifestContract('production', driftedPath),
    /production environment schema contracts must match the canonical U2EB contract/,
    'The manifest validator must reject cross-environment schema drift before runtime startup.',
  );
} finally {
  rmSync(tempDirectory, { recursive: true, force: true });
}

for (const environment of ['u2eb', 'staging', 'production']) {
  const config = manifest.environments[environment];
  assert.equal(config.primary.adapter, 'postgresql');
  assert.equal(config.primary.url_env, 'DATABASE_URL');
  assert.equal(config.cache.adapter, 'redis');
  assert.equal(config.cache.url_env, 'REDIS_URL');
  assert.equal(config.audiobook.adapter, 'postgresql');
  assert.equal(config.audiobook.url_env, 'AUDIOBOOK_DATABASE_URL');
  assert.equal(config.audiobook.direct_url_env, 'AUDIOBOOK_DATABASE_URL_UNPOOLED');
  assert.equal(config.documents.adapter, 'mongodb');
  assert.equal(config.documents.url_env, 'MONGODB_URI');
}

console.log('database.yml contract: OK');
