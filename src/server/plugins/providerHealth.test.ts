import { describe, expect, it, vi } from 'vitest';
import { probeAuthenticatedProvider, readStoredProviderHealthEvidence } from './providerHealth.js';

describe('probeAuthenticatedProvider', () => {
  it('records a healthy result without exposing the access token', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const token = 'secret-access-token';

    const result = await probeAuthenticatedProvider('gmail', token, fetchImpl);

    expect(result.status).toBe('healthy');
    expect(result.safeNote).not.toContain(token);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
      }),
    );
  });

  it('classifies provider authorization rejection as unavailable', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 401 }));
    const result = await probeAuthenticatedProvider('google-calendar', 'token', fetchImpl);
    expect(result.status).toBe('unavailable');
  });

  it('classifies rate limits and server errors as degraded', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 429 }));
    const result = await probeAuthenticatedProvider('microsoft-365-calendar', 'token', fetchImpl);
    expect(result.status).toBe('degraded');
  });

  it('never treats unsupported providers as healthy', async () => {
    await expect(probeAuthenticatedProvider('unknown-provider', 'token', vi.fn())).rejects.toThrow(
      'not supported',
    );
  });
  it('probes GitHub, Notion and Asana with provider-specific authenticated endpoints', async () => {
    const cases = [
      { provider: 'github', url: 'https://api.github.com/user', header: 'X-GitHub-Api-Version', value: '2022-11-28' },
      { provider: 'notion', url: 'https://api.notion.com/v1/search?page_size=1', header: 'Notion-Version', value: '2022-06-28' },
      { provider: 'asana', url: 'https://app.asana.com/api/1.0/projects?limit=1', header: null, value: null },
    ];
    for (const item of cases) {
      const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
      const result = await probeAuthenticatedProvider(item.provider, 'provider-token', fetchImpl);
      expect(result.status).toBe('healthy');
      expect(fetchImpl).toHaveBeenCalledWith(item.url, expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer provider-token' }),
      }));
      if (item.header) {
        const requestInit = fetchImpl.mock.calls[0]?.[1] as RequestInit | undefined;
        expect(new Headers(requestInit?.headers).get(item.header)).toBe(item.value);
      }
    }
  });

  it('checks Slack and Linear application-level health responses, not only HTTP 200', async () => {
    const slackFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, team_id: 'T123' }), { status: 200 }));
    expect((await probeAuthenticatedProvider('slack', 'slack-token', slackFetch)).status).toBe('healthy');
    expect(slackFetch).toHaveBeenCalledWith('https://slack.com/api/auth.test', expect.objectContaining({ method: 'POST' }));

    const slackRejected = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error: 'invalid_auth' }), { status: 200 }));
    expect((await probeAuthenticatedProvider('slack', 'bad-token', slackRejected)).status).toBe('unavailable');

    const linearFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { viewer: { id: 'viewer-1' } } }), { status: 200 }));
    expect((await probeAuthenticatedProvider('linear', 'linear-token', linearFetch)).status).toBe('healthy');
    expect(linearFetch).toHaveBeenCalledWith('https://api.linear.app/graphql', expect.objectContaining({ method: 'POST' }));

    const linearRejected = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: [{ message: 'unauthorized' }] }), { status: 200 }));
    expect((await probeAuthenticatedProvider('linear', 'bad-token', linearRejected)).status).toBe('unavailable');
  });

});

describe('readStoredProviderHealthEvidence', () => {
  it('fails closed for missing or malformed metadata', () => {
    expect(readStoredProviderHealthEvidence(null)).toMatchObject({ status: 'not_probed' });
    expect(readStoredProviderHealthEvidence({ health: { status: 'healthy', checkedAt: '2026-11-25T03:00:00.000Z', latencyMs: 42 } }))
      .toMatchObject({ status: 'healthy', latencyMs: 42 });
    expect(readStoredProviderHealthEvidence({ health: { status: 'bogus' } }))
      .toMatchObject({ status: 'not_probed' });
  });
});
