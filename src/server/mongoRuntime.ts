import { MongoClient } from 'mongodb';
import { getDatabaseUrl } from '../config/databaseConfig.js';

export type MongoRuntimeClient = MongoClient;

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

/** A bounded ping only: this must never create, update, or delete collections/documents. */
export async function pingMongoRuntime(
  client: MongoRuntimeClient,
  timeoutMs = 1500,
): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.db('admin').command({ ping: 1 }),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('MongoDB ping timeout')), timeoutMs);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
