import { describe, expect, it, vi } from 'vitest';
import { getDatabaseStore } from '../config/databaseConfig.js';
import {
  inspectAudiobookStore,
  type AudiobookPrismaClient,
} from './audiobookPrisma.js';

function mockAudiobookClient(
  query: (sql: string, ...values: unknown[]) => Promise<unknown>,
): AudiobookPrismaClient {
  return {
    $queryRawUnsafe: vi.fn(query),
  } as unknown as AudiobookPrismaClient;
}

describe('inspectAudiobookStore readiness contract', () => {
  it('fails closed when the audiobook client is not configured', async () => {
    await expect(inspectAudiobookStore(null, 'u2eb')).resolves.toEqual({
      configured: false,
      connected: false,
      schemaReady: false,
      missingTables: [],
      schemaCheckFailed: false,
    });
  });

  it('fails closed when the connection probe fails', async () => {
    const client = mockAudiobookClient(async () => {
      throw new Error('database unavailable');
    });

    await expect(inspectAudiobookStore(client, 'u2eb')).resolves.toMatchObject({
      configured: true,
      connected: false,
      schemaReady: false,
    });
  });

  it('does not admit workers when any required audiobook table is missing', async () => {
    const requiredTables = getDatabaseStore('u2eb', 'audiobook').required_tables ?? [];
    expect(requiredTables.length).toBeGreaterThan(0);
    const client = mockAudiobookClient(async (sql) => {
      if (sql === 'SELECT 1') return [];
      return [{ exists: false }];
    });

    const readiness = await inspectAudiobookStore(client, 'u2eb');

    expect(readiness.configured).toBe(true);
    expect(readiness.connected).toBe(true);
    expect(readiness.schemaReady).toBe(false);
    expect(readiness.missingTables).toEqual(requiredTables);
  });

  it('recovers worker eligibility only after connectivity and every required table recover', async () => {
    const requiredTables = getDatabaseStore('u2eb', 'audiobook').required_tables ?? [];
    let connected = false;
    let schemaReady = false;
    const client = mockAudiobookClient(async (sql) => {
      if (!connected) throw new Error('database unavailable');
      if (sql === 'SELECT 1') return [];
      return [{ exists: schemaReady }];
    });

    const unavailable = await inspectAudiobookStore(client, 'u2eb');
    expect(unavailable.connected && unavailable.schemaReady).toBe(false);

    connected = true;
    const incomplete = await inspectAudiobookStore(client, 'u2eb');
    expect(incomplete.connected).toBe(true);
    expect(incomplete.schemaReady).toBe(false);
    expect(incomplete.missingTables).toEqual(requiredTables);

    schemaReady = true;
    const recovered = await inspectAudiobookStore(client, 'u2eb');
    expect(recovered).toMatchObject({
      configured: true,
      connected: true,
      schemaReady: true,
      missingTables: [],
      schemaCheckFailed: false,
    });
    expect(recovered.connected && recovered.schemaReady).toBe(true);
  });
});
