import type { Pool } from 'pg';

export interface RuntimeStateStore {
  readonly status: string;
  set(key: string, value: string, expiryMode: 'EX', seconds: number, condition?: 'NX'): Promise<string | null>;
  get(key: string): Promise<string | null>;
  getdel(key: string): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  ttl(key: string): Promise<number>;
  ping(): Promise<string>;
  close?(): Promise<void>;
}

declare module 'fastify' {
  interface FastifyInstance {
    runtimeStateStore: RuntimeStateStore;
  }
}
type RuntimeStateRow = { value: string };
type TtlRow = { ttl: number | string };
type RateLimitRow = { current: number | string; ttl: number | string };
export type RateLimitCallback = (error: Error | null, result?: { current: number; ttl: number }) => void;

/** PostgreSQL-backed atomic ticket/state operations for Netlify Server. */
export class PostgresRuntimeStateStore implements RuntimeStateStore {
  private cleanupCount = 0;

  constructor(private readonly pool: Pool) {}

  private cleanupExpiredRows(): void {
    this.cleanupCount += 1;
    if (this.cleanupCount % 100 !== 0) return;
    void this.pool.query(
      `WITH expired AS (
         SELECT key FROM public.runtime_state
          WHERE expires_at <= NOW()
          ORDER BY expires_at
          LIMIT 100
          FOR UPDATE SKIP LOCKED
       )
       DELETE FROM public.runtime_state AS state USING expired
        WHERE state.key = expired.key`,
    ).catch(() => undefined);
  }

  get status(): string {
    return 'ready';
  }

  async ping(): Promise<string> {
    await this.pool.query('SELECT 1');
    return 'PONG';
  }

  async set(
    key: string,
    value: string,
    expiryMode: 'EX',
    seconds: number,
    condition?: 'NX',
  ): Promise<string | null> {
    if (!key || typeof value !== 'string' || expiryMode !== 'EX'
      || !Number.isFinite(seconds) || seconds <= 0) {
      throw new Error('Runtime state SET requires a key, value, and positive EX lifetime.');
    }

    this.cleanupExpiredRows();
    if (condition === 'NX') {
      const result = await this.pool.query<{ key: string }>(
        `INSERT INTO public.runtime_state (key, value, expires_at)
         VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 second'))
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value,
               expires_at = EXCLUDED.expires_at,
               updated_at = NOW()
         WHERE public.runtime_state.expires_at <= NOW()
         RETURNING key`,
        [key, value, seconds],
      );
      return result.rowCount === 1 ? 'OK' : null;
    }

    await this.pool.query(
      `INSERT INTO public.runtime_state (key, value, expires_at)
       VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 second'))
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value,
             expires_at = EXCLUDED.expires_at,
             updated_at = NOW()`,
      [key, value, seconds],
    );
    return 'OK';
  }

  async get(key: string): Promise<string | null> {
    const result = await this.pool.query<RuntimeStateRow>(
      `SELECT value
         FROM public.runtime_state
        WHERE key = $1
          AND expires_at > NOW()
        LIMIT 1`,
      [key],
    );
    return result.rows[0]?.value ?? null;
  }

  /** Atomic one-time consumption: expired or already-used tickets cannot replay. */
  async getdel(key: string): Promise<string | null> {
    const result = await this.pool.query<RuntimeStateRow>(
      `DELETE FROM public.runtime_state
        WHERE key = $1
          AND expires_at > NOW()
        RETURNING value`,
      [key],
    );
    return result.rows[0]?.value ?? null;
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const result = await this.pool.query(
      `DELETE FROM public.runtime_state WHERE key = ANY($1::text[])`,
      [keys],
    );
    return result.rowCount ?? 0;
  }

  async ttl(key: string): Promise<number> {
    const result = await this.pool.query<TtlRow>(
      `SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (expires_at - NOW()))))::integer AS ttl
      `SELECT GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - NOW()))))::integer AS ttl
         FROM public.runtime_state
        WHERE key = $1
          AND expires_at > NOW()
        LIMIT 1`,
      [key],
    );
    const value = result.rows[0]?.ttl;
    return value === undefined ? -2 : Number(value);
  }

  async close(): Promise<void> {
    // The PostgreSQL pool is shared with Prisma/checkpointer and is closed by
    // the API shutdown coordinator, not by this adapter.
  }
}

/** Custom @fastify/rate-limit store with atomic, database-time-based counters. */
export class PostgresRateLimitStore {
  private cleanupCount = 0;

  private readonly options: Record<string, unknown>;

  constructor(options: object, private readonly pool: Pool) {
    this.options = options as Record<string, unknown>;
  }

  private scopedKey(key: string): string {
    const routeInfo = this.options.routeInfo as { method?: string; url?: string; path?: string } | undefined;
    const route = routeInfo ? `${routeInfo.method ?? 'ANY'}:${routeInfo.url ?? routeInfo.path ?? 'route'}` : 'global';
    return `${route}:${key}`;
  }

  /** Non-mutating snapshot required by @fastify/rate-limit's increment:false path. */
  read(key: string, callback: RateLimitCallback, timeWindow: number, _max?: number): void {
    if (!key || !Number.isFinite(timeWindow) || timeWindow <= 0) {
      callback(new Error('Rate-limit store read requires a key and positive time window.'));
      return;
    }

    void this.pool.query<RateLimitRow>(
      `SELECT count::text AS current,
         GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000))::integer AS ttl
         FROM public.runtime_rate_limits
        WHERE key = $1
          AND expires_at > NOW()
        LIMIT 1`,
      [this.scopedKey(key)],
    ).then((result) => {
      const row = result.rows[0];
      callback(null, row
        ? { current: Number(row.current), ttl: Number(row.ttl) }
        : { current: 0, ttl: timeWindow });
    }).catch((error: unknown) => {
      callback(error instanceof Error ? error : new Error('Rate-limit store read failed.'));
    });
  }

  incr(key: string, callback: RateLimitCallback, timeWindow: number): void {
    if (!key || !Number.isFinite(timeWindow) || timeWindow <= 0) {
      callback(new Error('Rate-limit store requires a key and positive time window.'));
      return;
    }

    this.cleanupCount += 1;
    if (this.cleanupCount % 100 === 0) {
      void this.pool.query(
        `WITH expired AS (
           SELECT key FROM public.runtime_rate_limits
            WHERE expires_at <= NOW()
            ORDER BY expires_at
            LIMIT 100
            FOR UPDATE SKIP LOCKED
         )
         DELETE FROM public.runtime_rate_limits AS limits USING expired
          WHERE limits.key = expired.key`,
      ).catch(() => undefined);
    }
    void this.pool.query<RateLimitRow>(
      `INSERT INTO public.runtime_rate_limits (key, count, expires_at)
       VALUES ($1, 1, NOW() + ($2::double precision * INTERVAL '1 millisecond'))
       ON CONFLICT (key) DO UPDATE
         SET count = CASE
               WHEN public.runtime_rate_limits.expires_at <= NOW() THEN 1
               ELSE public.runtime_rate_limits.count + 1
             END,
             expires_at = CASE
               WHEN public.runtime_rate_limits.expires_at <= NOW()
                 THEN NOW() + ($2::double precision * INTERVAL '1 millisecond')
               ELSE public.runtime_rate_limits.expires_at
             END,
             updated_at = NOW()
       RETURNING count::text AS current,
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000))::integer AS ttl`,
         GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000))::integer AS ttl`,
      [this.scopedKey(key), timeWindow],
    ).then((result) => {
      const row = result.rows[0];
      if (!row) throw new Error('Rate-limit store did not return its atomic counter.');
      callback(null, { current: Number(row.current), ttl: Number(row.ttl) });
    }).catch((error: unknown) => {
      callback(error instanceof Error ? error : new Error('Rate-limit store query failed.'));
    });
  }

  child(routeOptions: object): PostgresRateLimitStore {
    return new PostgresRateLimitStore({ ...this.options, ...routeOptions }, this.pool);
  }
}

export function createPostgresRateLimitStore(pool: Pool): new (options: object) => PostgresRateLimitStore {
  return class NetlifyPostgresRateLimitStore extends PostgresRateLimitStore {
    constructor(options: object) {
      super(options, pool);
    }
  };
}
