import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchNetlifyStudioTaskWakeup } from './netlifyStudioWorker';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Netlify Studio background dispatch', () => {
  it('dispatches an approved profile to the authenticated Studio background function', async () => {
    vi.stubEnv('RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKER_TOKEN', 'test-only-worker-secret');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal('fetch', fetchMock);

    await expect(dispatchNetlifyStudioTaskWakeup('repository-auditor')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string | URL, RequestInit];
    expect(String(url)).toBe('https://ryanai.example.test/.netlify/functions/studio-task-background');
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer test-only-worker-secret');
    expect(JSON.parse(String(options.body))).toEqual({ workerProfileId: 'repository-auditor' });
  });

  it('fails closed when Studio workers are disabled or the shared token is absent', async () => {
    vi.stubEnv('RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED', 'true');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(dispatchNetlifyStudioTaskWakeup('coordinator')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not report successful dispatch when Netlify rejects the invocation', async () => {
    vi.stubEnv('RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED', 'true');
    vi.stubEnv('RYANAI_NETLIFY_WORKER_TOKEN', 'test-only-worker-secret');
    vi.stubEnv('URL', 'https://ryanai.example.test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 500 }));

    await expect(dispatchNetlifyStudioTaskWakeup('coordinator')).resolves.toBe(false);
  });
});
