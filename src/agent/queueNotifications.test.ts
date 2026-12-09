import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchNetlifyAgentRunWakeup, publishAgentTaskNotification } from './queueNotifications.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('durable agent queue notification', () => {
  it('publishes a local PostgreSQL wake-up for the already-persisted run ID', async () => {
    vi.stubEnv('RYANAI_NETLIFY_SERVER', 'false');
    const notify = vi.fn().mockResolvedValue(undefined);
    await expect(publishAgentTaskNotification('run-123', notify)).resolves.toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith('run-123');
  });

  it('does not turn a committed local queued task into an API enqueue failure when NOTIFY is unavailable', async () => {
    vi.stubEnv('RYANAI_NETLIFY_SERVER', 'false');
    const notify = vi.fn().mockRejectedValue(new Error('listener notification unavailable'));
    await expect(publishAgentTaskNotification('run-456', notify)).resolves.toBe(false);
    expect(notify).toHaveBeenCalledWith('run-456');
  });
});

describe('Netlify AgentRun background dispatch', () => {
  it('dispatches an approved run by ID to the authenticated background function', async () => {
    vi.stubEnv('RYANAI_NETLIFY_WORKERS_ENABLED', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKER_TOKEN', 'test-only-worker-secret');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal('fetch', fetchMock);

    await expect(dispatchNetlifyAgentRunWakeup('run-123')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string | URL, RequestInit];
    expect(String(url)).toBe('https://ryanai.example.test/.netlify/functions/agent-run-background');
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer test-only-worker-secret');
    expect(JSON.parse(String(options.body))).toEqual({ runId: 'run-123' });
  });

  it('fails closed when the worker enable flag or token is absent', async () => {
    vi.stubEnv('RYANAI_NETLIFY_WORKERS_ENABLED', 'true');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(dispatchNetlifyAgentRunWakeup()).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports failed dispatches without claiming the worker was woken', async () => {
    vi.stubEnv('RYANAI_NETLIFY_WORKERS_ENABLED', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKER_TOKEN', 'test-only-worker-secret');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 500 }));

    await expect(dispatchNetlifyAgentRunWakeup()).resolves.toBe(false);
  });

  it('uses the background function rather than PG NOTIFY alone on Netlify', async () => {
    vi.stubEnv('RYANAI_NETLIFY_SERVER', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKERS_ENABLED', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKER_TOKEN', 'test-only-worker-secret');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 202 }));
    const notify = vi.fn().mockRejectedValue(new Error('NOTIFY unavailable'));

    await expect(publishAgentTaskNotification('run-456', notify)).resolves.toBe(true);
    expect(notify).toHaveBeenCalledWith('run-456');
  });

  it('does not dispatch when Netlify workers are not enabled', async () => {
    vi.stubEnv('RYANAI_NETLIFY_SERVER', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKERS_ENABLED', 'false');
    vi.stubEnv('RYANAI_NETLIFY_WORKER_TOKEN', 'test-only-worker-secret');
    const notify = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(publishAgentTaskNotification('run-789', notify)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
