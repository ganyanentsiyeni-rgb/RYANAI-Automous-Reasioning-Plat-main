import { PrismaClient } from '../generated/audiobook-prisma/index.js';
import {
  getDatabaseStore,
  getDatabaseUrl,
  resolveDatabaseEnvironment,
  type DatabaseEnvironment,
} from '../config/databaseConfig.js';
import { getDatabaseStore, getDatabaseUrl, resolveDatabaseEnvironment, type DatabaseEnvironment } from '../config/databaseConfig.js';
import { getDatabaseUrl } from '../config/databaseConfig.js';

export type AudiobookPrismaClient = PrismaClient;

type AudiobookPrismaGlobal = typeof globalThis & {
  __ryanaiAudiobookPrisma?: PrismaClient;
  __ryanaiAudiobookDatabaseUrl?: string;
};

const prismaGlobal = globalThis as AudiobookPrismaGlobal;

/**
 * Create a dedicated client for the Neon audiobook database.
 * This client must never fall back to the platform DATABASE_URL.
 */
export function createAudiobookPrismaClient(connectionString: string): PrismaClient {
  const url = connectionString.trim();
  if (!url) throw new Error('AUDIOBOOK_DATABASE_URL is required.');

  return new PrismaClient({
    datasources: { db: { url } },
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });
}

/**
 * Return the optional audiobook client for the explicitly selected deployment.
 * Missing AUDIOBOOK_DATABASE_URL disables audiobook routes without redirecting
 * them to the primary DATABASE_URL.
 * Return the optional audiobook client for the selected deployment environment.
 * Missing configuration disables audiobook routes; it never falls back to the
 * primary DATABASE_URL.
 */
export function getAudiobookPrismaClient(
  environment: DatabaseEnvironment = resolveDatabaseEnvironment(
    process.env.NODE_ENV,
    process.env.RYANAI_DATABASE_ENVIRONMENT,
  ),
): PrismaClient | null {
  const url = getDatabaseUrl(environment, 'audiobook');
  const url = getDatabaseUrl(environment, 'audiobook')?.trim();
  if (!url) return null;

  if (prismaGlobal.__ryanaiAudiobookPrisma) {
    if (prismaGlobal.__ryanaiAudiobookDatabaseUrl !== url) {
      throw new Error('AUDIOBOOK_DATABASE_URL changed after client initialization; restart the process.');
    }
    return prismaGlobal.__ryanaiAudiobookPrisma;
  }

  const client = createAudiobookPrismaClient(url);
  if (process.env.NODE_ENV !== 'production') {
    prismaGlobal.__ryanaiAudiobookPrisma = client;
    prismaGlobal.__ryanaiAudiobookDatabaseUrl = url;
  }
  return client;
}

export interface AudiobookStoreReadiness {
  configured: boolean;
  connected: boolean;
  schemaReady: boolean;
  missingTables: string[];
  schemaCheckFailed: boolean;
}

/**
 * Read-only probe for the optional audiobook PostgreSQL store. A successful
 * TCP/query ping is insufficient unless all required database.yml tables exist.
 * Read-only probe for the optional audiobook PostgreSQL store. Connectivity
 * alone is not enough: the selected database must contain every table declared
 * by the selected environment's database.yml contract.
 */
export async function inspectAudiobookStore(
  client: PrismaClient | null,
  environment: DatabaseEnvironment,
): Promise<AudiobookStoreReadiness> {
  if (!client) {
    return {
      configured: false,
      connected: false,
      schemaReady: false,
      missingTables: [],
      schemaCheckFailed: false,
    };
    return { configured: false, connected: false, schemaReady: false, missingTables: [], schemaCheckFailed: false };
  }

  try {
    await client.$queryRawUnsafe('SELECT 1');
  } catch {
    return {
      configured: true,
      connected: false,
      schemaReady: false,
      missingTables: [],
      schemaCheckFailed: false,
    };
    return { configured: true, connected: false, schemaReady: false, missingTables: [], schemaCheckFailed: false };
  }

  const requiredTables = getDatabaseStore(environment, 'audiobook').required_tables ?? [];
  const missingTables: string[] = [];
  let schemaCheckFailed = false;

  for (const table of requiredTables) {
    try {
      const rows = await client.$queryRawUnsafe<Array<{ exists: boolean }>>(
        'SELECT to_regclass($1) IS NOT NULL AS exists',
        'public.' + table,
      );
      if (rows[0]?.exists !== true) missingTables.push(table);
    } catch {
      schemaCheckFailed = true;
    }
  }

  return {
    configured: true,
    connected: true,
    schemaReady: missingTables.length === 0 && !schemaCheckFailed,
    missingTables,
    schemaCheckFailed,
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    audiobookPrisma: PrismaClient | null;
  }
}
