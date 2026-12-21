import assert from 'node:assert/strict';
import test from 'node:test';
import { MONGODB_LEGACY_INDEX_INVENTORY, MONGODB_INDEX_MIGRATION_ID, assertMongoMigrationTarget, runMongoIndexMigration } from './mongodb-index-migrations.mjs';

test('index migration inventory exactly matches the seven observed staging indexes', () => {
  assert.equal(MONGODB_INDEX_MIGRATION_ID, '20261211_01_core_indexes');
  assert.equal(MONGODB_LEGACY_INDEX_INVENTORY.length, 7);
  assert.equal(new Set(MONGODB_LEGACY_INDEX_INVENTORY.map((item) => item.name)).size, 7);
  assert.ok(MONGODB_LEGACY_INDEX_INVENTORY.every((item) => ['comms', 'music', 'ryanai'].includes(item.database)));
  assert.deepEqual(MONGODB_LEGACY_INDEX_INVENTORY.filter((item) => item.database === 'music'), [
    { database: 'music', collection: 'music_metadata_documents', name: 'music_metadata_owner_updated_idx', keys: { ownerUserId: 1, updatedAt: -1 } },
    { database: 'music', collection: 'music_scan_manifests', name: 'music_scan_owner_created_idx', keys: { ownerUserId: 1, createdAt: -1 } },
  ]);
  assert.deepEqual(MONGODB_LEGACY_INDEX_INVENTORY, [
    { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_updated_idx', keys: { owner_id: 1, updated_at: -1 } },
    { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_key_idx', keys: { owner_id: 1, template_key: 1 } },
    { database: 'music', collection: 'music_metadata_documents', name: 'music_metadata_owner_updated_idx', keys: { ownerUserId: 1, updatedAt: -1 } },
    { database: 'music', collection: 'music_scan_manifests', name: 'music_scan_owner_created_idx', keys: { ownerUserId: 1, createdAt: -1 } },
    { database: 'ryanai', collection: 'attachments', name: 'owner_created', keys: { owner_id: 1, created_at: -1 } },
    { database: 'ryanai', collection: 'attachments', name: 'status_created', keys: { status: 1, created_at: -1 } },
    { database: 'ryanai', collection: 'attachments', name: 'storage_ref', keys: { storage_ref: 1 } },
  ]);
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
  assert.deepEqual(MONGODB_LEGACY_INDEX_INVENTORY.map(({ database, collection, name, keys }) => [database, collection, name, keys]), expected);
});

test('migration target allowlist excludes ryanai_test and all unknown databases', () => {
  for (const environment of ['u2eb', 'staging', 'production']) {
    for (const database of ['comms', 'music', 'ryanai']) assert.equal(assertMongoMigrationTarget(environment, database), true);
    assert.throws(() => assertMongoMigrationTarget(environment, 'ryanai_test'), /explicitly excluded/);
  }
  assert.throws(() => assertMongoMigrationTarget('development', 'ryanai'), /explicit U2EB, staging, or production/);
});

test('dry-run validates explicit environment and every MongoDB seed host without connecting', async () => {
  await assert.rejects(() => runMongoIndexMigration({ uri: '', environment: 'staging', expectedHosts: ['example.invalid'] }), /MONGODB_URI/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'postgresql://example.invalid/db', environment: 'staging', expectedHosts: ['example.invalid'] }), /MONGODB_URI/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'development', expectedHosts: ['example.invalid'] }), /must be u2eb, staging, or production/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: [] }), /MONGODB_ALLOWED_HOSTS/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://wrong.invalid', environment: 'staging', expectedHosts: ['example.invalid'] }), /Every MONGODB_URI seed host/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid:27017,wrong.invalid:27017/db', environment: 'staging', expectedHosts: ['example.invalid'] }), /Every MONGODB_URI seed host/);
  const result = await runMongoIndexMigration({
    uri: 'mongodb://user:pass@example.invalid:27017,example.invalid:27018/db',
    environment: 'staging',
    expectedHosts: ['example.invalid'],
  });
  assert.equal(result.applied, false);
});

test('default execution is a local dry-run and never connects to MongoDB', async () => {
  let factoryCalls = 0;
  const result = await runMongoIndexMigration({
    uri: 'mongodb://example.invalid',
    environment: 'staging',
    expectedHosts: ['example.invalid'],
    clientFactory: () => { factoryCalls += 1; throw new Error('must not connect'); },
  });
  assert.equal(result.applied, false);
  assert.equal(result.ledgerVerified, false);
  assert.equal(result.plan.length, 7);
  assert.ok(result.plan.every((entry) => entry.action === 'would-ensure-index'));
  assert.equal(factoryCalls, 0);
});

test('apply mode is blocked until a source-backed application collection contract is approved', async () => {
  let connected = false;
  const client = { connect: async () => { connected = true; }, close: async () => undefined };
  await assert.rejects(
    () => runMongoIndexMigration({
      uri: 'mongodb://example.invalid',
      environment: 'staging',
      expectedHosts: ['example.invalid'],
      apply: true,
      clientFactory: () => client,
    }),
    /no application collection has a verified producer\/consumer schema contract/,
  );
  assert.equal(connected, false);
});
