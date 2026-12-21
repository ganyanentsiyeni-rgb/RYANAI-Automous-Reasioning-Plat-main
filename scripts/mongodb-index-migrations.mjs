import { MongoClient } from 'mongodb';
import { pathToFileURL } from 'node:url';

export const MONGODB_INDEX_MIGRATION_ID = '20261211_01_core_indexes';

// Historical index declarations only; no application collection is approved for migration.
export const MONGODB_LEGACY_INDEX_INVENTORY = [
  { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_updated_idx', keys: { owner_id: 1, updated_at: -1 } },
  { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_key_idx', keys: { owner_id: 1, template_key: 1 } },
  { database: 'music', collection: 'music_metadata_documents', name: 'music_metadata_owner_updated_idx', keys: { ownerUserId: 1, updatedAt: -1 } },
  { database: 'music', collection: 'music_scan_manifests', name: 'music_scan_owner_created_idx', keys: { ownerUserId: 1, createdAt: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'owner_created', keys: { owner_id: 1, created_at: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'status_created', keys: { status: 1, created_at: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'storage_ref', keys: { storage_ref: 1 } },
];

export function assertMongoMigrationTarget(environment, database) {
  if (!['u2eb', 'staging', 'production'].includes(environment)) {
    throw new Error('MongoDB index migrations require an explicit U2EB, staging, or production environment.');
  }
  if (!['comms', 'music', 'ryanai'].includes(database)) {
    throw new Error('MongoDB migration database is not allowlisted; ryanai_test is explicitly excluded.');
  }
  return true;
}

export async function runMongoIndexMigration({ uri, environment, expectedHosts, apply = false, clientFactory = (value) => new MongoClient(value, { serverSelectionTimeoutMS: 10000 }) }) {
  if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) throw new Error('MONGODB_URI is missing or invalid.');
  if (!['u2eb', 'staging', 'production'].includes(environment)) throw new Error('RYANAI_DATABASE_ENVIRONMENT must be u2eb, staging, or production.');
  if (!Array.isArray(expectedHosts) || expectedHosts.length === 0) throw new Error('MONGODB_ALLOWED_HOSTS must explicitly allow the target Atlas cluster.');
  if (apply) throw new Error('MongoDB index apply is disabled: no application collection has a verified producer/consumer schema contract.');
  const authority = uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]+@)?([^/?]+)/i)?.[1];
  const targetHosts = authority?.split(',').map((host) => host.replace(/:\d+$/, '').toLowerCase()).filter(Boolean) ?? [];
  const allowedHosts = new Set(expectedHosts.map((host) => String(host).trim().toLowerCase()).filter(Boolean));
  if (targetHosts.length === 0 || targetHosts.some((host) => !allowedHosts.has(host))) {
    throw new Error('Every MONGODB_URI seed host must be allowlisted for the selected database environment.');
  }
  const client = clientFactory(uri);
  const plan = MONGODB_LEGACY_INDEX_INVENTORY.map((entry) => ({ ...entry, action: apply ? 'ensure-index' : 'would-ensure-index' }));
  try {
    await client.connect();
    const ledger = client.db('ryanai').collection('_schema_migrations');
    const existing = apply ? await ledger.findOne({ _id: MONGODB_INDEX_MIGRATION_ID }) : null;
    if (existing && existing.environment !== environment) {
      throw new Error('MongoDB migration ledger environment does not match the selected target.');
    }
    if (apply) {
      for (const entry of MONGODB_LEGACY_INDEX_INVENTORY) {
        assertMongoMigrationTarget(environment, entry.database);
        const database = client.db(entry.database);
        const collectionExists = await database.listCollections({ name: entry.collection }, { nameOnly: true }).hasNext();
        if (!collectionExists) throw new Error(`Refusing to create an index on missing collection ${entry.database}.${entry.collection}.`);
        const collection = database.collection(entry.collection);
        await collection.createIndex(entry.keys, { name: entry.name });
        const indexes = await collection.listIndexes().toArray();
        const observed = indexes.find((index) => index.name === entry.name);
        if (!observed || JSON.stringify(Object.entries(observed.key)) !== JSON.stringify(Object.entries(entry.keys))) {
          throw new Error('MongoDB index read-back mismatch for ' + entry.database + '.' + entry.collection + '.' + entry.name);
        }
      }
      if (!existing) await ledger.insertOne({ _id: MONGODB_INDEX_MIGRATION_ID, appliedAt: new Date(), environment });
      const recorded = await ledger.findOne({ _id: MONGODB_INDEX_MIGRATION_ID });
      if (!recorded || recorded.environment !== environment) {
        throw new Error('MongoDB migration ledger read-back failed.');
      }
    }
    return { environment, applied: apply, alreadyApplied: Boolean(existing), ledgerVerified: apply, migrationId: MONGODB_INDEX_MIGRATION_ID, plan };
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes('--apply');
  const environment = process.env.RYANAI_DATABASE_ENVIRONMENT;
  runMongoIndexMigration({ uri: process.env.MONGODB_URI, environment, expectedHosts: process.env.MONGODB_ALLOWED_HOSTS?.split(',').map((host) => host.trim()).filter(Boolean), apply })
    .then((result) => {
      console.log(JSON.stringify({ ...result, uri: '[redacted]' }));
    })
    .catch((error) => {
      console.error(`MongoDB index migration failed: ${error.name}: ${error.message}`);
      process.exitCode = 1;
    });
}
