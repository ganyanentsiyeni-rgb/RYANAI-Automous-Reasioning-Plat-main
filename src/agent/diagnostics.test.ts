import { describe, expect, it } from 'vitest';
import { collectPADiagnostics } from './diagnostics.js';

const healthy: () => Promise<unknown> = () => Promise.resolve('ok');
const unavailable: () => Promise<never> = async () => { throw new Error('optional Redis is unavailable'); };
const healthyProbes = () => ({
  postgres: healthy,
  redis: healthy,
  queue: async () => ({ running: true, claimReady: true }),
  brains: { primary: healthy, secondary: healthy, logic: healthy },
});

describe('PA diagnostics collector', () => {
  it('collects independent database, Redis, queue and three-brain signals', async () => {
    const snapshot = await collectPADiagnostics(healthyProbes(), 100, () => new Date('2026-12-03T12:00:00.000Z'));
    expect(snapshot.checks.postgres.status).toBe('passed');
    expect(snapshot.checks.redis.status).toBe('passed');
    expect(snapshot.checks.queue.status).toBe('passed');
    expect(Object.values(snapshot.checks.brains).every((check) => check.status === 'passed')).toBe(true);
    expect(snapshot.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('does not let a healthy signal mask a failed dependency', async () => {
    const probes = healthyProbes();
    probes.redis = async () => { throw new Error('redis://secret-user:secret-password@host'); };
    const snapshot = await collectPADiagnostics(probes, 100);
    expect(snapshot.checks.postgres.status).toBe('passed');
    expect(snapshot.checks.redis).toMatchObject({ status: 'failed', code: 'PROBE_FAILED' });
    expect(JSON.stringify(snapshot)).not.toContain('secret-password');
  });

  it('marks an unready queue independently from healthy infrastructure', async () => {
    const probes = healthyProbes();
    probes.queue = async () => ({ running: true, claimReady: false });
    const snapshot = await collectPADiagnostics(probes, 100);
    expect(snapshot.checks.postgres.status).toBe('passed');
    expect(snapshot.checks.queue).toMatchObject({ status: 'failed', code: 'PROBE_FAILED' });
  });

  it('bounds a stalled probe and reports timeout without exposing its error', async () => {
    const probes = healthyProbes();
    probes.brains.logic = () => new Promise(() => undefined);
    const snapshot = await collectPADiagnostics(probes, 10);
    expect(snapshot.checks.brains.logic).toMatchObject({ status: 'timeout', code: 'PROBE_TIMEOUT' });
  });

  it('rejects unsafe timeout values', async () => {
    await expect(collectPADiagnostics(healthyProbes(), 0)).rejects.toThrow('timeout must be an integer');
    await expect(collectPADiagnostics(healthyProbes(), 30_001)).rejects.toThrow('timeout must be an integer');
  });
  it('marks Redis not required for the Netlify PostgreSQL runtime without masking other failures', async () => {
    const snapshot = await collectPADiagnostics({
      postgres: healthy,
      redis: unavailable,
      redisRequired: false,
      queue: async () => ({ running: true, claimReady: true }),
      brains: { primary: healthy, secondary: healthy, logic: healthy },
    });

    expect(snapshot.checks.redis).toMatchObject({
      status: 'not_required',
      code: 'REDIS_NOT_REQUIRED_ON_NETLIFY',
    });
    expect(snapshot.checks.postgres.status).toBe('passed');
    expect(snapshot.checks.queue.status).toBe('passed');
  });

});
