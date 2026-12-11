import type { PrismaClient as PrimaryPrismaClient } from '@prisma/client';
import type { AudiobookPrismaClient } from '../server/audiobookPrisma.js';
import type { MongoRuntimeClient } from '../server/mongoRuntime.js';

export interface AgentRunDatabaseStores {
  /** Supabase PostgreSQL: authoritative AgentRun queue, lease and evidence store. */
  primary: PrimaryPrismaClient;
  /** Neon PostgreSQL: audiobook data store; never falls back to primary. */
  audiobook: AudiobookPrismaClient;
  /** MongoDB Atlas: RyanAI documents store. */
  documents: MongoRuntimeClient;
}

async function withProbeTimeout<T>(label: string, operation: Promise<T>, timeoutMs = 2_000): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(label + ' database probe exceeded ' + timeoutMs + 'ms.')), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export interface AgentRunDatabaseStoreProbe {
  store: 'supabase' | 'neon' | 'mongodb';
  latencyMs: number;
}

/**
 * Execute bounded, read-only round trips to all three configured stores in parallel.
 * This verifies worker-reachable clients, not application-level CRUD permissions.
 */
export async function probeAgentRunDatabaseStores(
  stores: AgentRunDatabaseStores,
): Promise<AgentRunDatabaseStoreProbe[]> {
  const probes = await Promise.all([
    (async () => {
      const started = performance.now();
      await withProbeTimeout('Supabase', stores.primary.$queryRawUnsafe('SELECT 1'));
      return { store: 'supabase' as const, latencyMs: Math.round(performance.now() - started) };
    })(),
    (async () => {
      const started = performance.now();
      await withProbeTimeout('Neon', stores.audiobook.$queryRawUnsafe('SELECT 1'));
      return { store: 'neon' as const, latencyMs: Math.round(performance.now() - started) };
    })(),
    (async () => {
      const started = performance.now();
      await withProbeTimeout('MongoDB', stores.documents.db('admin').command({ ping: 1 }));
      return { store: 'mongodb' as const, latencyMs: Math.round(performance.now() - started) };
    })(),
  ]);
  return probes;
}
