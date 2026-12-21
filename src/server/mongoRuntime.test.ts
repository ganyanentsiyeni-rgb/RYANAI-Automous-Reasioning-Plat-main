import { describe, expect, it } from 'vitest';
import { inspectMongoRuntime, isMongoConnectionUri, MONGO_REQUIRED_INDEXES, type MongoRuntimeClient } from './mongoRuntime.js';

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

function makeMongoMetadataClient({ missingCollections = [], missingIndexes = [], offline = false } = {}) {
  const commands: Array<{ database: string; command: Record<string, unknown> }> = [];
  const collections = new Map<string, Set<string>>();
  for (const item of MONGO_REQUIRED_INDEXES) {
    if (!collections.has(item.database)) collections.set(item.database, new Set());
    if (!missingCollections.includes(item.database + '.' + item.collection)) collections.get(item.database)!.add(item.collection);
  }
  const indexes = new Map<string, Set<string>>();
  for (const item of MONGO_REQUIRED_INDEXES) {
    const key = item.database + '.' + item.collection;
    if (!indexes.has(key)) indexes.set(key, new Set());
    if (!missingIndexes.includes(key + '.' + item.name)) indexes.get(key)!.add(item.name);
  }
  const client = {
    db: (database: string) => ({
      command: async (command: Record<string, unknown>) => {
        commands.push({ database, command });
        if (offline) throw new Error('private connection details');
        if (command.ping === 1) return { ok: 1 };
        if (command.listCollections === 1) return {
          cursor: { firstBatch: [...(collections.get(database) ?? [])].map((name) => ({ name })) },
        };
        if (typeof command.listIndexes === 'string') {
          const key = database + '.' + command.listIndexes;
          return { cursor: { firstBatch: [...(indexes.get(key) ?? [])].map((name) => ({ name })) } };
        }
        throw new Error('unexpected command');
      },
    }),
  };
  return { client: client as unknown as MongoRuntimeClient, commands };
}

describe('MongoDB read-only structural readiness', () => {
  it('requires the declared collections and all seven declared indexes', async () => {
    const { client, commands } = makeMongoMetadataClient();
    await expect(inspectMongoRuntime(client)).resolves.toMatchObject({
      connected: true,
      structureReady: true,
      validatorsReady: false,
      applicationContractReady: false,
      schemaReady: false,
      coverage: 'declared-collections-and-indexes-only',
      missingCollections: [],
      missingIndexes: [],
    });
    expect(commands.some(({ command }) => command.create || command.drop || command.insert)).toBe(false);
  });

  it('fails readiness when any declared collection is absent without creating it', async () => {
    const { client, commands } = makeMongoMetadataClient({ missingCollections: ['music.music_metadata_documents'] });
    const result = await inspectMongoRuntime(client);
    expect(result.connected).toBe(true);
    expect(result.structureReady).toBe(false);
    expect(result.validatorsReady).toBe(false);
    expect(result.applicationContractReady).toBe(false);
    expect(result.schemaReady).toBe(false);
    expect(result.missingCollections).toContain('music.music_metadata_documents');
    expect(commands.some(({ command }) => command.create || command.drop || command.insert)).toBe(false);
  });

  it('fails readiness when a declared index is absent', async () => {
    const missing = 'comms.message_templates.comms_templates_owner_key_idx';
    const { client } = makeMongoMetadataClient({ missingIndexes: [missing] });
    const result = await inspectMongoRuntime(client);
    expect(result.connected).toBe(true);
    expect(result.structureReady).toBe(false);
    expect(result.validatorsReady).toBe(false);
    expect(result.applicationContractReady).toBe(false);
    expect(result.schemaReady).toBe(false);
    expect(result.missingIndexes).toContain(missing);
  });

  it('does not leak errors and reports disconnected when metadata inspection fails', async () => {
    const { client } = makeMongoMetadataClient({ offline: true });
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
    expect(JSON.stringify(result)).not.toContain('private');
  });
});
