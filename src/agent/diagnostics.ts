import { createHash } from 'node:crypto';

export type PADiagnosticStatus = 'passed' | 'failed' | 'unavailable' | 'timeout' | 'not_required';

export interface PADiagnosticCheck {
  status: PADiagnosticStatus;
  latencyMs: number | null;
  code: string | null;
}

export interface PADiagnosticSnapshot {
  schemaVersion: 1;
  collectedAt: string;
  checks: {
    postgres: PADiagnosticCheck;
    redis: PADiagnosticCheck;
    queue: PADiagnosticCheck;
    brains: Record<'primary' | 'secondary' | 'logic', PADiagnosticCheck>;
  };
  digest: string;
}

export interface PADiagnosticProbes {
  postgres: () => Promise<unknown>;
  redis: () => Promise<unknown>;
  redisRequired?: boolean;
  queue: () => Promise<{ running: boolean; claimReady: boolean }>;
  brains: Record<'primary' | 'secondary' | 'logic', () => Promise<unknown>>;
}

const DEFAULT_TIMEOUT_MS = 3_000;

async function runProbe(
  probe: () => Promise<unknown>,
  timeoutMs: number,
): Promise<PADiagnosticCheck> {
  const startedAt = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(probe),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('PROBE_TIMEOUT')), timeoutMs);
        timeout.unref?.();
      }),
    ]);
    return { status: 'passed', latencyMs: Date.now() - startedAt, code: null };
  } catch (error) {
    const timedOut = error instanceof Error && error.message === 'PROBE_TIMEOUT';
    return {
      status: timedOut ? 'timeout' : 'failed',
      latencyMs: Date.now() - startedAt,
      code: timedOut ? 'PROBE_TIMEOUT' : 'PROBE_FAILED',
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** Collect independent, bounded health signals. Never serializes raw provider or connection errors. */
export async function collectPADiagnostics(
  probes: PADiagnosticProbes,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now: () => Date = () => new Date(),
): Promise<PADiagnosticSnapshot> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new Error('PA diagnostics timeout must be an integer between 1 and 30000 ms.');
  }

  const [postgres, redis, queueResult, primary, secondary, logic] = await Promise.all([
    runProbe(probes.postgres, timeoutMs),
    probes.redisRequired === false
      ? Promise.resolve({ status: 'not_required' as const, latencyMs: null, code: 'REDIS_NOT_REQUIRED_ON_NETLIFY' })
      : runProbe(probes.redis, timeoutMs),
    runProbe(async () => {
      const state = await probes.queue();
      if (!state.running || !state.claimReady) throw new Error('QUEUE_NOT_READY');
    }, timeoutMs),
    runProbe(probes.brains.primary, timeoutMs),
    runProbe(probes.brains.secondary, timeoutMs),
    runProbe(probes.brains.logic, timeoutMs),
  ]);

  const checks = {
    postgres,
    redis,
    queue: queueResult,
    brains: { primary, secondary, logic },
  };
  const collectedAt = now().toISOString();
  const canonical = JSON.stringify({ schemaVersion: 1, collectedAt, checks });
  return {
    schemaVersion: 1,
    collectedAt,
    checks,
    digest: createHash('sha256').update(canonical, 'utf8').digest('hex'),
  };
}
