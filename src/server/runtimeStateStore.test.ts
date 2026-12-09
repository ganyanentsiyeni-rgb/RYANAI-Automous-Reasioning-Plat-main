import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  PostgresRateLimitStore,
  PostgresRuntimeStateStore,
  createPostgresRateLimitStore,
} from './runtimeStateStore';

function createPool() {
  return { query: vi.fn() } as unknown as Pool & { query: ReturnType<typeof vi.fn> };
}

describe('PostgresRuntimeStateStore', () => {
  let pool: ReturnType<typeof createPool>;
  let store: PostgresRuntimeStateStore;

  beforeEach(() => {
    pool = createPool();
    store = new PostgresRuntimeStateStore(pool);
  });

  it('uses an atomic insert-on-conflict guard for one-time NX reservations', async () => {
    pool.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ key: 'ticket:1' }] });
    await expect(store.set('ticket:1', 'payload', 'EX', 30, 'NX')).resolves.toBe('OK');
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (key) DO UPDATE');
    expect(sql).toContain('WHERE public.runtime_state.expires_at <= NOW()');
    expect(params).toEqual(['ticket:1', 'payload', 30]);
  });

  it('rejects a duplicate NX reservation while the first ticket is live', async () => {
    pool.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    await expect(store.set('ticket:1', 'payload', 'EX', 30, 'NX')).resolves.toBeNull();
  });

  it('atomically consumes a live ticket with DELETE RETURNING', async () => {
    pool.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ value: 'ticket-payload' }] });
    await expect(store.getdel('ticket:1')).resolves.toBe('ticket-payload');
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('DELETE FROM public.runtime_state');
    expect(sql).toContain('expires_at > NOW()');
    expect(sql).toContain('RETURNING value');
    expect(params).toEqual(['ticket:1']);
  });

  it('does not return expired ticket values', async () => {
    pool.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    await expect(store.getdel('ticket:expired')).resolves.toBeNull();
  });

  it('uses parameterized keys for reads and deletes', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ value: 'ok' }] });
    await expect(store.get('safe-key')).resolves.toBe('ok');
    expect(pool.query.mock.calls[0][1]).toEqual(['safe-key']);
    pool.query.mockResolvedValueOnce({ rowCount: 2, rows: [] });
    await expect(store.del('a', 'b')).resolves.toBe(2);
    expect(pool.query.mock.calls[1][1]).toEqual([['a', 'b']]);
  });

  it('returns a missing-key TTL sentinel and live TTL values', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await expect(store.ttl('missing')).resolves.toBe(-2);
    pool.query.mockResolvedValueOnce({ rows: [{ ttl: '19' }] });
    await expect(store.ttl('live')).resolves.toBe(19);
    const [sql] = pool.query.mock.calls[1];
    expect(sql).toContain('FLOOR(EXTRACT(EPOCH FROM (expires_at - NOW())))');
    expect(sql.match(/SELECT GREATEST/g)).toHaveLength(1);
  });

  it('validates positive ticket expiries', async () => {
    await expect(store.set('ticket', 'value', 'EX', 0, 'NX')).rejects.toThrow(/positive EX lifetime/);
  });

  it('pings the shared primary pool without owning its lifecycle', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    await expect(store.ping()).resolves.toBe('PONG');
    await expect(store.close()).resolves.toBeUndefined();
  });
});

describe('PostgresRateLimitStore', () => {
  it('increments a window atomically and returns remaining TTL in milliseconds', async () => {
    const pool = createPool();
    pool.query.mockResolvedValueOnce({ rows: [{ current: '4', ttl: 12500 }] });
    const callback = vi.fn();
    const store = new PostgresRateLimitStore({}, pool);
    store.incr('ip:127.0.0.1', callback, 60000);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(callback).toHaveBeenCalledWith(null, { current: 4, ttl: 12500 });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (key) DO UPDATE');
    expect(sql).toContain('runtime_rate_limits.count + 1');
    expect(sql).toContain('FLOOR(EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000)');
    expect(params).toEqual(['global:ip:127.0.0.1', 60000]);
  });

  it('resets an expired counter atomically', async () => {
    const pool = createPool();
    pool.query.mockResolvedValueOnce({ rows: [{ current: '1', ttl: 60000 }] });
    const callback = vi.fn();
    const store = new PostgresRateLimitStore({}, pool);
    store.incr('ip:127.0.0.1', callback, 60000);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(callback).toHaveBeenCalledWith(null, { current: 1, ttl: 60000 });
  });

  it('supports child stores for per-route rate-limit overrides', () => {
    const pool = createPool();
    const Store = createPostgresRateLimitStore(pool);
    const root = new Store({ max: 100, timeWindow: 60000 });
    const child = root.child({ max: 5, timeWindow: 10000 });
    expect(child).toBeInstanceOf(PostgresRateLimitStore);
  });

  it('reports database errors through the plugin callback', async () => {
    const pool = createPool();
    pool.query.mockRejectedValueOnce(new Error('database unavailable'));
    const callback = vi.fn();
    new PostgresRateLimitStore({}, pool).incr('ip:127.0.0.1', callback, 60000);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(callback.mock.calls[0][0]).toMatchObject({ message: 'database unavailable' });
  });
  it('isolates per-route rate-limit counters from the global counter', async () => {
    const pool = createPool();
    pool.query.mockResolvedValueOnce({ rows: [{ current: '1', ttl: 60000 }] });
    const Store = createPostgresRateLimitStore(pool);
    const child = new Store({ max: 5, timeWindow: 60000 }).child({
      routeInfo: { method: 'POST', url: '/api/login' },
    });
    const callback = vi.fn();
    child.incr('ip:127.0.0.1', callback, 60000);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(pool.query.mock.calls[0][1]).toEqual(['POST:/api/login:ip:127.0.0.1', 60000]);
  });

  it('reads an existing rate-limit counter without incrementing it', async () => {
    const pool = createPool();
    pool.query.mockResolvedValueOnce({ rows: [{ current: '3', ttl: 22000 }] });
    const Store = createPostgresRateLimitStore(pool);
    const store = new Store({}).child({ routeInfo: { method: 'GET', url: '/api/status' } });
    const callback = vi.fn();
    store.read('ip:127.0.0.1', callback, 60000, 100);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(callback).toHaveBeenCalledWith(null, { current: 3, ttl: 22000 });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('SELECT count::text AS current');
    expect(sql).not.toContain('count + 1');
    expect(params).toEqual(['GET:/api/status:ip:127.0.0.1']);
  });

  it('returns an empty snapshot for a rate-limit key with no live counter', async () => {
    const pool = createPool();
    pool.query.mockResolvedValueOnce({ rows: [] });
    const callback = vi.fn();
    new PostgresRateLimitStore({}, pool).read('ip:127.0.0.1', callback, 60000);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(callback).toHaveBeenCalledWith(null, { current: 0, ttl: 60000 });
  });

});
