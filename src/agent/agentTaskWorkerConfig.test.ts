import { describe, expect, it } from 'vitest';
import { resolveAgentTaskWorkerConfig } from './agentTaskWorkerConfig.js';

describe('resolveAgentTaskWorkerConfig', () => {
  it('uses stable defaults when worker variables are absent', () => {
    expect(resolveAgentTaskWorkerConfig({}, {} as NodeJS.ProcessEnv)).toEqual({
      concurrency: 2,
      recoveryIntervalMs: 30_000,
    });
  });

  it('falls back safely when environment values are malformed or infinite', () => {
    expect(resolveAgentTaskWorkerConfig({}, {
      RYANAI_AGENT_WORKER_CONCURRENCY: 'not-a-number',
      RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS: 'Infinity',
    } as NodeJS.ProcessEnv)).toEqual({
      concurrency: 2,
      recoveryIntervalMs: 30_000,
    });
  });

  it('clamps concurrency to one through eight and recovery to at least ten seconds', () => {
    expect(resolveAgentTaskWorkerConfig({}, {
      RYANAI_AGENT_WORKER_CONCURRENCY: '99',
      RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS: '1',
    } as NodeJS.ProcessEnv)).toEqual({
      concurrency: 8,
      recoveryIntervalMs: 10_000,
    });
    expect(resolveAgentTaskWorkerConfig({}, {
      RYANAI_AGENT_WORKER_CONCURRENCY: '0',
    } as NodeJS.ProcessEnv).concurrency).toBe(1);
  });

  it('prefers explicit options over environment values', () => {
    expect(resolveAgentTaskWorkerConfig({ concurrency: 4, recoveryIntervalMs: 45_000 }, {
      RYANAI_AGENT_WORKER_CONCURRENCY: '1',
      RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS: '10_000',
    } as NodeJS.ProcessEnv)).toEqual({
      concurrency: 4,
      recoveryIntervalMs: 45_000,
    });
  });
});
