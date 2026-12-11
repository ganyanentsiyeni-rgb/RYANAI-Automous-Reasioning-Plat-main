import assert from 'node:assert/strict';
import test from 'node:test';
import { MONGODB_INDEX_MIGRATIONS, MONGODB_INDEX_MIGRATION_ID, assertMongoMigrationTarget, runMongoIndexMigration } from './mongodb-index-migrations.mjs';

test('index migration inventory is versioned and contains only the seven observed missing staging indexes', () => {
  assert.equal(MONGODB_INDEX_MIGRATION_ID, '20261211_01_core_indexes');
  assert.equal(MONGODB_INDEX_MIGRATIONS.length, 7);
  assert.equal(new Set(MONGODB_INDEX_MIGRATIONS.map((item) => item.name)).size, 7);
  assert.ok(MONGODB_INDEX_MIGRATIONS.every((item) => ['comms', 'music', 'ryanai'].includes(item.database)));
});

test('MongoDB index migration matches the seven observed production index definitions', () => {
  const expected = [
    ['comms', 'message_templates', 'comms_templates_owner_updated_idx', { owner_id: 1, updated_at: -1 }],
    ['comms', 'message_templates', 'comms_templates_owner_key_idx', { owner_id: 1, template_key: 1 }],
    ['music', 'music_metadata_documents', 'music_metadata_owner_updated_idx', { ownerUserId: 1, updatedAt: -1 }],
    ['music', 'music_scan_manifests', 'music_scan_owner_created_idx', { ownerUserId: 1, createdAt: -1 }],
    ['ryanai', 'attachments', 'owner_created', { owner_id: 1, created_at: -1 }],
    ['ryanai', 'attachments', 'status_created', { status: 1, created_at: -1 }],
    ['ryanai', 'attachments', 'storage_ref', { storage_ref: 1 }],
  ];
  assert.deepEqual(MONGODB_INDEX_MIGRATIONS.map(({ database, collection, name, keys }) => [database, collection, name, keys]), expected);
});

test('migration target allowlist excludes ryanai_test and all unknown databases', () => {
  for (const environment of ['staging', 'production']) {
    for (const database of ['comms', 'music', 'ryanai']) assert.equal(assertMongoMigrationTarget(environment, database), true);
    assert.throws(() => assertMongoMigrationTarget(environment, 'ryanai_test'), /explicitly excluded/);
  }
  assert.throws(() => assertMongoMigrationTarget('u2eb', 'ryanai'), /explicit staging or production/);
});

test('default execution is dry-run and never creates indexes', async () => {
  const calls = [];
  const client = {
    connect: async () => calls.push('connect'),
    close: async () => calls.push('close'),
    db: (name) => ({ collection: (collection) => ({ createIndex: async (...args) => calls.push({ name, collection, args }), findOne: async () => null, insertOne: async (doc) => calls.push({ ledger: name, doc }) }) }),
  };
  const result = await runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: ['example.invalid'], clientFactory: () => client });
  assert.equal(result.applied, false);
  assert.equal(result.plan.length, 7);
  assert.deepEqual(calls, ['connect', 'close']);
});

test('apply mode creates only the seven allowlisted indexes and always closes the client', async () => {
  const calls = [];
  const client = {
    connect: async () => calls.push('connect'),
    close: async () => calls.push('close'),
    db: (name) => ({ collection: (collection) => ({ createIndex: async (keys, options) => calls.push({ name, collection, keys, options }), findOne: async () => null, insertOne: async (doc) => calls.push({ ledger: name, doc }) }) }),
  };
  const result = await runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: ['example.invalid'], apply: true, clientFactory: () => client });
  assert.equal(result.applied, true);
  assert.equal(calls.filter((call) => typeof call === 'object' && call.keys).length, 7);
  assert.equal(calls.filter((call) => typeof call === 'object' && call.ledger === 'ryanai').length, 1);
  assert.ok(calls.every((call) => typeof call !== 'object' || !['ryanai_test'].includes(call.name)));
  assert.equal(calls.at(-1), 'close');
});

test('missing URI and implicit environments fail closed', async () => {
  await assert.rejects(() => runMongoIndexMigration({ uri: '', environment: 'staging' }), /MONGODB_URI/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'u2eb' }), /must be staging or production/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: [] }), /MONGODB_ALLOWED_HOSTS/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://wrong.invalid', environment: 'staging', expectedHosts: ['example.invalid'] }), /Every MONGODB_URI seed host/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid:27017,production.invalid:27017/db', environment: 'staging', expectedHosts: ['example.invalid'] }), /Every MONGODB_URI seed host/);
});
