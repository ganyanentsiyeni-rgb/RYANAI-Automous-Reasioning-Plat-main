import assert from 'node:assert/strict';
import test from 'node:test';
import { MONGODB_INDEX_MIGRATIONS, MONGODB_INDEX_MIGRATION_ID, assertMongoMigrationTarget, runMongoIndexMigration } from './mongodb-index-migrations.mjs';

test('index migration inventory exactly matches the seven observed staging indexes', () => {
  assert.equal(MONGODB_INDEX_MIGRATION_ID, '20261211_01_core_indexes');
  assert.equal(MONGODB_INDEX_MIGRATIONS.length, 7);
  assert.equal(new Set(MONGODB_INDEX_MIGRATIONS.map((item) => item.name)).size, 7);
  assert.ok(MONGODB_INDEX_MIGRATIONS.every((item) => ['comms', 'music', 'ryanai'].includes(item.database)));
  assert.deepEqual(MONGODB_INDEX_MIGRATIONS.filter((item) => item.database === 'music'), [
    { database: 'music', collection: 'music_metadata_documents', name: 'music_metadata_owner_updated_idx', keys: { ownerUserId: 1, updatedAt: -1 } },
    { database: 'music', collection: 'music_scan_manifests', name: 'music_scan_owner_created_idx', keys: { ownerUserId: 1, createdAt: -1 } },
  ]);
  assert.deepEqual(MONGODB_INDEX_MIGRATIONS, [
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
  assert.deepEqual(MONGODB_INDEX_MIGRATIONS.map(({ database, collection, name, keys }) => [database, collection, name, keys]), expected);
});

test('migration target allowlist excludes ryanai_test and all unknown databases', () => {
  for (const environment of ['u2eb', 'staging', 'production']) {
    for (const database of ['comms', 'music', 'ryanai']) assert.equal(assertMongoMigrationTarget(environment, database), true);
    assert.throws(() => assertMongoMigrationTarget(environment, 'ryanai_test'), /explicitly excluded/);
  }
  assert.throws(() => assertMongoMigrationTarget('development', 'ryanai'), /explicit U2EB, staging, or production/);
});

test('default execution is dry-run and never creates indexes or writes the ledger', async () => {
  const calls = [];
  const client = {
    connect: async () => calls.push('connect'),
    close: async () => calls.push('close'),
    db: (name) => ({ listCollections: () => ({ hasNext: async () => true }), collection: (collection) => ({ createIndex: async (...args) => calls.push({ name, collection, args }), findOne: async () => null, insertOne: async (doc) => calls.push({ ledger: name, doc }) }) }),
    db: (name) => ({ collection: (collection) => ({
      createIndex: async (...args) => calls.push({ name, collection, args }),
      listIndexes: () => ({ toArray: async () => [] }),
      findOne: async () => null,
      insertOne: async (doc) => calls.push({ ledger: name, doc }),
    }) }),
  };
  const result = await runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: ['example.invalid'], clientFactory: () => client });
  assert.equal(result.applied, false);
  assert.equal(result.ledgerVerified, false);
  assert.equal(result.plan.length, 7);
  assert.deepEqual(calls, ['connect', 'close']);
});

function createApplyClient({ existingLedger = null, collectionExists = true } = {}) {
  const calls = [];
  const ledgerDocs = new Map(existingLedger ? [[existingLedger._id, existingLedger]] : []);
  const indexStore = new Map();
  const client = {
    calls,
    connect: async () => calls.push('connect'),
    close: async () => calls.push('close'),
    db: (name) => ({ listCollections: () => ({ hasNext: async () => true }), collection: (collection) => ({ createIndex: async (keys, options) => calls.push({ name, collection, keys, options }), findOne: async () => null, insertOne: async (doc) => calls.push({ ledger: name, doc }) }) }),
    db: (database) => ({
      listCollections: () => ({ hasNext: async () => collectionExists }),
      collection: (collection) => {
        if (database === 'ryanai' && collection === '_schema_migrations') {
          return {
            findOne: async ({ _id }) => ledgerDocs.get(_id) ?? null,
            insertOne: async (doc) => { ledgerDocs.set(doc._id, doc); calls.push({ ledger: database, doc }); },
          };
        }
        const key = database + '.' + collection;
        if (!indexStore.has(key)) indexStore.set(key, new Map());
        const indexes = indexStore.get(key);
        return {
          createIndex: async (keys, options) => {
            indexes.set(options.name, { name: options.name, key: structuredClone(keys) });
            calls.push({ database, collection, keys, options });
            return options.name;
          },
          listIndexes: () => ({ toArray: async () => [...indexes.values()] }),
        };
      },
    }),
  };
  return { client, ledgerDocs, calls };
}

test('U2EB apply mode is allowlisted and records the selected environment', async () => {
  const { client, ledgerDocs, calls } = createApplyClient();
  const result = await runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'u2eb', expectedHosts: ['example.invalid'], apply: true, clientFactory: () => client });
  assert.equal(result.applied, true);
  assert.equal(result.ledgerVerified, true);
  assert.equal(calls.filter((call) => typeof call === 'object' && call.keys).length, 7);
  assert.equal(ledgerDocs.get(MONGODB_INDEX_MIGRATION_ID)?.environment, 'u2eb');
  assert.equal(calls.at(-1), 'close');
});

test('apply mode creates and reads back all seven indexes plus the migration ledger', async () => {
  const { client, ledgerDocs, calls } = createApplyClient();
  const result = await runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: ['example.invalid'], apply: true, clientFactory: () => client });
  assert.equal(result.applied, true);
  assert.equal(result.alreadyApplied, false);
  assert.equal(result.ledgerVerified, true);
  assert.equal(calls.filter((call) => typeof call === 'object' && call.keys).length, 7);
  assert.equal(ledgerDocs.get(MONGODB_INDEX_MIGRATION_ID)?.environment, 'staging');
  assert.equal(calls.at(-1), 'close');
});

test('apply mode is idempotent when the staging migration ledger already exists', async () => {
  const existingLedger = { _id: MONGODB_INDEX_MIGRATION_ID, environment: 'staging' };
  const { client } = createApplyClient({ existingLedger });
  const result = await runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: ['example.invalid'], apply: true, clientFactory: () => client });
  assert.equal(result.alreadyApplied, true);
  assert.equal(result.ledgerVerified, true);
});

test('a ledger record for another environment blocks index writes', async () => {
  const { client, calls } = createApplyClient({
    existingLedger: { _id: MONGODB_INDEX_MIGRATION_ID, environment: 'production' },
  });
  await assert.rejects(
    () => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: ['example.invalid'], apply: true, clientFactory: () => client }),
    /ledger environment does not match/,
  );
  assert.deepEqual(calls, ['connect', 'close']);
});

test('missing URI and implicit environments fail closed', async () => {
  await assert.rejects(() => runMongoIndexMigration({ uri: '', environment: 'staging' }), /MONGODB_URI/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'development' }), /must be u2eb, staging, or production/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid', environment: 'staging', expectedHosts: [] }), /MONGODB_ALLOWED_HOSTS/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://wrong.invalid', environment: 'staging', expectedHosts: ['example.invalid'] }), /Every MONGODB_URI seed host/);
  await assert.rejects(() => runMongoIndexMigration({ uri: 'mongodb://example.invalid:27017,production.invalid:27017/db', environment: 'staging', expectedHosts: ['example.invalid'] }), /Every MONGODB_URI seed host/);
});

test('apply mode refuses to create an unexpected missing collection', async () => {
  const { client, ledgerDocs, calls } = createApplyClient({ collectionExists: false });
  await assert.rejects(
    () => runMongoIndexMigration({
      uri: 'mongodb://example.invalid',
      environment: 'u2eb',
      expectedHosts: ['example.invalid'],
      apply: true,
      clientFactory: () => client,
    }),
    /missing collection/,
  );
  assert.equal(ledgerDocs.has(MONGODB_INDEX_MIGRATION_ID), false);
  assert.deepEqual(calls, ['connect', 'close']);
});
