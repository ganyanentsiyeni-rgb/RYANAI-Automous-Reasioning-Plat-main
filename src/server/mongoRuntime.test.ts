import { describe, expect, it } from 'vitest';
import { inspectMongoRuntime, isMongoConnectionUri, MONGO_DECLARED_INDEX_INVENTORY, type MongoRuntimeClient } from './mongoRuntime.js';

describe('MongoDB runtime URI contract', () => {
  it('accepts standard and SRV MongoDB URIs without embedding credentials', () => {
    const standard = ['mongo', 'db://localhost:27017/ryanai'].join('');
    const srv = ['mongo', 'db+srv://example.mongodb.net/ryanai'].join('');
    expect(isMongoConnectionUri(standard)).toBe(true);
    expect(isMongoConnectionUri(srv)).toBe(true);
  });

  it('rejects malformed and non-MongoDB URLs', () => {
    expect(isMongoConnectionUri('')).toBe(false);
    expect(isMongoConnectionUri('postgresql://localhost/ryanai')).toBe(false);
    expect(isMongoConnectionUri('mongodb://')).toBe(false);
    expect(isMongoConnectionUri('not-a-uri')).toBe(false);
  });
});

function makeMongoMetadataClient({ offline = false } = {}) {
  const commands: Array<{ database: string; command: Record<string, unknown> }> = [];
  const client = {
    db: (database: string) => ({
      command: async (command: Record<string, unknown>) => {
        commands.push({ database, command });
        if (offline) throw new Error('private connection details');
        if (command.ping === 1) return { ok: 1 };
        throw new Error('unexpected metadata command');
      },
    }),
  };
  return { client: client as unknown as MongoRuntimeClient, commands };
}

describe('MongoDB connectivity-only readiness', () => {
  it('does not promote the legacy index inventory into required application structure', async () => {
    const { client, commands } = makeMongoMetadataClient();
    await expect(inspectMongoRuntime(client)).resolves.toMatchObject({
      connected: true,
      structureReady: false,
      validatorsReady: false,
      applicationContractReady: false,
      schemaReady: false,
      coverage: 'connectivity-only-no-verified-collections',
      unverifiedCollections: [
        'comms.message_templates',
        'music.music_metadata_documents',
        'music.music_scan_manifests',
        'ryanai.attachments',
      ],
      missingCollections: [],
      missingIndexes: [],
    });
    expect(commands).toHaveLength(1);
    expect(commands[0].command).toEqual({ ping: 1, maxTimeMS: 1500 });
  });

  it('keeps application schema readiness false even when MongoDB is reachable', async () => {
    const { client } = makeMongoMetadataClient();
    const result = await inspectMongoRuntime(client);
    expect(result.connected).toBe(true);
    expect(result.structureReady).toBe(false);
    expect(result.validatorsReady).toBe(false);
    expect(result.applicationContractReady).toBe(false);
    expect(result.schemaReady).toBe(false);
  });

  it('does not leak errors and reports disconnected when ping fails', async () => {
    const { client, commands } = makeMongoMetadataClient({ offline: true });
    const result = await inspectMongoRuntime(client);
    expect(result).toMatchObject({
      connected: false,
      structureReady: false,
      validatorsReady: false,
      applicationContractReady: false,
      schemaReady: false,
      missingCollections: [],
      missingIndexes: [],
    });
    expect(commands).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('private');
  });
});
