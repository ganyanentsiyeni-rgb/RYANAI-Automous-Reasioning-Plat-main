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

export async function runMongoIndexMigration({ uri, environment, expectedHosts, apply = false }) {
  if (typeof uri !== 'string') throw new Error('MONGODB_URI is missing or invalid.');
  const schemeEnd = uri.indexOf('://');
  const protocol = schemeEnd > 0 ? uri.slice(0, schemeEnd) : '';
  if (!['mongodb', 'mongodb+srv'].includes(protocol)) throw new Error('MONGODB_URI is missing or invalid.');
  if (!['u2eb', 'staging', 'production'].includes(environment)) throw new Error('RYANAI_DATABASE_ENVIRONMENT must be u2eb, staging, or production.');
  if (!Array.isArray(expectedHosts) || expectedHosts.length === 0) throw new Error('MONGODB_ALLOWED_HOSTS must explicitly allow the target Atlas cluster.');
  const authority = uri.slice(schemeEnd + 3).split(/[/?#]/, 1)[0];
  const hostList = authority.slice(authority.lastIndexOf('@') + 1);
  const targetHosts = hostList.split(',').map((host) => host.replace(/:\d+$/, '').toLowerCase()).filter(Boolean);
  const allowedHosts = new Set(expectedHosts.map((host) => String(host).trim().toLowerCase()).filter(Boolean));
  if (targetHosts.length === 0 || targetHosts.some((host) => !allowedHosts.has(host))) {
    throw new Error('Every MONGODB_URI seed host must be allowlisted for the selected database environment.');
  }
  if (apply) throw new Error('MongoDB index apply is disabled: no application collection has a verified producer/consumer schema contract.');
  return {
    environment,
    applied: false,
    alreadyApplied: false,
    ledgerVerified: false,
    migrationId: MONGODB_INDEX_MIGRATION_ID,
    plan: MONGODB_LEGACY_INDEX_INVENTORY.map((entry) => ({ ...entry, action: 'would-ensure-index' })),
  };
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
