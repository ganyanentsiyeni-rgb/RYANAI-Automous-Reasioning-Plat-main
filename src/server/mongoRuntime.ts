import { MongoClient } from 'mongodb';
import { getDatabaseUrl } from '../config/databaseConfig.js';

export type MongoRuntimeClient = MongoClient;

export const MONGO_REQUIRED_INDEXES = [
  { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_updated_idx', key: { owner_id: 1, updated_at: -1 } },
  { database: 'comms', collection: 'message_templates', name: 'comms_templates_owner_key_idx', key: { owner_id: 1, template_key: 1 } },
  { database: 'music', collection: 'music_metadata_documents', name: 'music_metadata_owner_updated_idx', key: { ownerUserId: 1, updatedAt: -1 } },
  { database: 'music', collection: 'music_scan_manifests', name: 'music_scan_owner_created_idx', key: { ownerUserId: 1, createdAt: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'owner_created', key: { owner_id: 1, created_at: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'status_created', key: { status: 1, created_at: -1 } },
  { database: 'ryanai', collection: 'attachments', name: 'storage_ref', key: { storage_ref: 1 } },
] as const;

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
  coverage: 'declared-collections-and-indexes-only';
  missingCollections: string[];
  missingIndexes: string[];
}

/**
 * Read-only structural readiness. It verifies only the repository's declared
 * collection/index inventory; it does not claim document-validator or field
 * schema parity, and it never creates collections or indexes.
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
    coverage: 'declared-collections-and-indexes-only',
    missingCollections: [],
    missingIndexes: [],
  };
  try {
    await client.db('admin').command({ ping: 1, maxTimeMS: timeoutMs });
    result.connected = true;

    const collectionsByDatabase = new Map<string, Set<string>>();
    for (const database of ['comms', 'music', 'ryanai']) {
      const response = await client.db(database).command({
        listCollections: 1,
        nameOnly: true,
        maxTimeMS: timeoutMs,
      });
      const names = new Set<string>(
        (response.cursor?.firstBatch ?? []).map((item: { name: string }) => item.name),
      );
      collectionsByDatabase.set(database, names);
    }

    const indexesByCollection = new Map<string, Set<string>>();
    for (const database of ['comms', 'music', 'ryanai']) {
      for (const collection of new Set(
        MONGO_REQUIRED_INDEXES.filter((item) => item.database === database).map((item) => item.collection),
      )) {
        if (!collectionsByDatabase.get(database)?.has(collection)) {
          result.missingCollections.push(database + '.' + collection);
          continue;
        }
        const response = await client.db(database).command({
          listIndexes: collection,
          maxTimeMS: timeoutMs,
        });
        indexesByCollection.set(database + '.' + collection, new Set(
          (response.cursor?.firstBatch ?? []).map((item: { name: string }) => item.name),
        ));
      }
    }

    for (const required of MONGO_REQUIRED_INDEXES) {
      const key = required.database + '.' + required.collection;
      if (collectionsByDatabase.get(required.database)?.has(required.collection)
        && !indexesByCollection.get(key)?.has(required.name)) {
        result.missingIndexes.push(key + '.' + required.name);
      }
    }
    result.structureReady = result.missingCollections.length === 0 && result.missingIndexes.length === 0;
    // Collection/index names alone are not a document schema contract. Keep the
    // application store unready until ownership, validators and CRUD paths are verified.
    return result;
  } catch {
    return result;
  }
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
