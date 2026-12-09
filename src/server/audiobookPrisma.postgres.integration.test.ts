import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getAudiobookPrismaClient,
  inspectAudiobookStore,
  type AudiobookPrismaClient,
} from './audiobookPrisma.js';
import { getAudiobookPrismaClient, inspectAudiobookStore, type AudiobookPrismaClient } from './audiobookPrisma.js';

const enabled = process.env.RUN_AUDIOBOOK_POSTGRES_INTEGRATION === 'true';
const integration = enabled ? describe : describe.skip;

integration('audiobook PostgreSQL schema readiness against disposable CI database', () => {
  let client: AudiobookPrismaClient | null = null;

  beforeAll(() => {
    client = getAudiobookPrismaClient('u2eb');
    if (!client) throw new Error('Disposable AUDIOBOOK_DATABASE_URL is required for this integration test.');
  });

  afterAll(async () => {
    if (client) await client.$disconnect();
  });

  it('reports an absent optional store as unconfigured and not ready', async () => {
    await expect(inspectAudiobookStore(null, 'u2eb')).resolves.toEqual({
      configured: false,
      connected: false,
      schemaReady: false,
      missingTables: [],
      schemaCheckFailed: false,
    });
  });

  it('requires connectivity and every database.yml audiobook table', async () => {
    const readiness = await inspectAudiobookStore(client, 'u2eb');
    expect(readiness).toEqual({
      configured: true,
      connected: true,
      schemaReady: true,
      missingTables: [],
      schemaCheckFailed: false,
    });
  });
});
