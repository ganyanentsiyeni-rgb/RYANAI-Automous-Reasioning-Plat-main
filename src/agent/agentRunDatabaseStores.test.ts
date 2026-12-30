import { describe, expect, it, vi } from 'vitest';
import { probeAgentRunDatabaseStores, type AgentRunDatabaseStores } from './agentRunDatabaseStores.js';

describe('AgentRun three-database runtime access', () => {
  it('uses mocked clients to exercise the read-only probes concurrently', async () => {
    const calls: string[] = [];
    const stores = {
      primary: { $queryRawUnsafe: vi.fn(async () => { calls.push('supabase'); return 1; }) },
      audiobook: { $queryRawUnsafe: vi.fn(async () => { calls.push('neon'); return 1; }) },
      documents: { db: vi.fn(() => ({ command: vi.fn(async () => { calls.push('mongodb'); return { ok: 1 }; }) })) },
    } as unknown as AgentRunDatabaseStores;

    const results = await probeAgentRunDatabaseStores(stores);
    expect(calls).toHaveLength(3);
    expect(new Set(calls)).toEqual(new Set(['supabase', 'neon', 'mongodb']));
    expect(results.map((item) => item.store).sort()).toEqual(['mongodb', 'neon', 'supabase']);
    expect(results.every((item) => item.status === 'connected' && Number.isFinite(item.latencyMs) && item.latencyMs! >= 0)).toBe(true);
  });

  it('retains every store outcome when one required database is unavailable', async () => {
    const stores = {
      primary: { $queryRawUnsafe: vi.fn().mockResolvedValue(1) },
      audiobook: { $queryRawUnsafe: vi.fn().mockRejectedValue(Object.assign(new Error('Neon unavailable'), { code: 'ECONNREFUSED' })) },
      documents: { db: vi.fn(() => ({ command: vi.fn().mockResolvedValue({ ok: 1 }) })) },
    } as unknown as AgentRunDatabaseStores;

    const results = await probeAgentRunDatabaseStores(stores);
    expect(results).toEqual([
      expect.objectContaining({ store: 'supabase', status: 'connected', errorCode: null }),
      expect.objectContaining({ store: 'neon', status: 'unavailable', latencyMs: null, errorCode: 'ECONNREFUSED' }),
      expect.objectContaining({ store: 'mongodb', status: 'connected', errorCode: null }),
    ]);
    expect(results.every((result) => result.status === 'connected')).toBe(false);
  });
});
