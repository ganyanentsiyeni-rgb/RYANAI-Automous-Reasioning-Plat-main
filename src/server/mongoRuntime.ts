import { MongoClient } from 'mongodb';
import { getDatabaseUrl } from '../config/databaseConfig.js';

export type MongoRuntimeClient = MongoClient;

export const MONGO_DECLARED_INDEX_INVENTORY = [
  { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_updated_idx', key: { owner_id: 1, updated_at: -1 } },
  { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_key_idx', key: { owner_id: 1, template_key: 1 } },
  { database: 'music', collection: 'music_metadata_documents', name: 'music_metadata_owner_updated_idx', key: { ownerUserId: 1, updatedAt: -1 } },
  { database: 'music', collection: 'music_scan_manifests', name: 'music_scan_owner_created_idx', key: { ownerUserId: 1, createdAt: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'owner_created', key: { owner_id: 1, created_at: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'status_created', key: { status: 1, created_at: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'storage_ref', key: { storage_ref: 1 } },
] as const;

// No application collection has a verified live producer/consumer contract yet.
// Keep the legacy index inventory informational until source-backed CRUD contracts exist.
export const MONGO_REQUIRED_INDEXES = [] as const;

export function isMongoConnectionUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return (parsed.protocol === 'mongodb:' || parsed.protocol === 'mongodb+srv:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/** Resolve the required Atlas URI only through database.yml's documents store contract. */
export function createMongoRuntimeClient(environment: string): MongoRuntimeClient | null {
  const uri = getDatabaseUrl(environment, 'documents');
  if (!uri) return null;
  if (!isMongoConnectionUri(uri)) {
    throw new Error('Invalid MONGODB_URI: expected a mongodb:// or mongodb+srv:// connection URI.');
  }
  return new MongoClient(uri, {
    appName: 'RyanAI',
    connectTimeoutMS: 5000,
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 10,
    minPoolSize: 0,
    retryReads: true,
    retryWrites: true,
  });
}

export interface MongoRuntimeInspection {
  connected: boolean;
  structureReady: boolean;
  /** Always false until a versioned BSON validator is installed and read back. */
  validatorsReady: false;
  /** Always false until real producers/consumers and owner-bound repositories are verified. */
  applicationContractReady: false;
  /** Derived gate; remains false until both independent contracts are verified. */
  schemaReady: false;
  coverage: 'connectivity-only-no-verified-collections';
  unverifiedCollections: string[];
  missingCollections: string[];
  missingIndexes: string[];
}

/**
 * Connectivity-only readiness. The historical collection/index inventory is not
 * a verified application contract, so it must not be treated as required structure.
 * This probe intentionally performs no collection/index metadata reads.
 */
export async function inspectMongoRuntime(
  client: MongoRuntimeClient,
  timeoutMs = 1500,
): Promise<MongoRuntimeInspection> {
  const result: MongoRuntimeInspection = {
    connected: false,
    structureReady: false,
    validatorsReady: false,
    applicationContractReady: false,
    schemaReady: false,
    coverage: 'connectivity-only-no-verified-collections',
    unverifiedCollections: [...new Set(MONGO_DECLARED_INDEX_INVENTORY.map(
      (item) => item.database + '.' + item.collection,
    ))],
    missingCollections: [],
    missingIndexes: [],
  };
  try {
    await client.db('admin').command({ ping: 1, maxTimeMS: timeoutMs });
    result.connected = true;
  } catch {
    // Keep the probe fail-closed and do not expose connection details.
  }
  return result;
}

/** Compatibility probe for callers that need connectivity only, not schema readiness. */
export async function pingMongoRuntime(
  client: MongoRuntimeClient,
  timeoutMs = 1500,
): Promise<boolean> {
  try {
    await client.db('admin').command({ ping: 1, maxTimeMS: timeoutMs });
    return true;
  } catch {
    return false;
  }
}
