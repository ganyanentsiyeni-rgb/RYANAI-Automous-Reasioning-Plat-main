import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { auth: { getSession } } }));
vi.mock('./apiBaseUrl', () => ({ API_BASE_URL: '/api', COMMS_API_BASE_URL: '/api/comms' }));
import { authenticatedCommsFetch, authenticatedFetch } from './authenticatedFetch';

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://ryanai.example.test' } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')));
  getSession.mockReset().mockResolvedValue({
    data: { session: { access_token: 'current-session' } },
    error: null,
  });
});

afterEach(() => vi.unstubAllGlobals());

it('attaches the current access token to JSON and streaming API requests', async () => {
  const signal = new AbortController().signal;
  await authenticatedFetch('/api/reasoning/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'stale' },
    body: '{}',
    signal,
  });
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe('https://ryanai.example.test/api/reasoning/stream');
  expect(new Headers(init?.headers).get('authorization')).toBe(
    'Bearer current-session',
  );
  expect(new Headers(init?.headers).get('content-type')).toBe(
    'application/json',
  );
  expect(init).toMatchObject({
    signal,
    body: '{}',
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
  });
});

it('reads the refreshed session for each request', async () => {
  await authenticatedFetch('/api/reason');
  getSession.mockResolvedValue({
    data: { session: { access_token: 'refreshed' } },
    error: null,
  });
  await authenticatedFetch('/api/reason');
  expect(
    new Headers(vi.mocked(fetch).mock.calls[1][1]?.headers).get(
      'authorization',
    ),
  ).toBe('Bearer refreshed');
});

it.each([
  { data: { session: null }, error: null },
  { data: { session: null }, error: new Error('expired') },
])('does not call the backend without a usable session', async (result) => {
  getSession.mockResolvedValue(result);
  await expect(authenticatedFetch('/api/reason')).rejects.toThrow('sign in');
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  'https://other.example/api/reason',
  '//other.example/api/reason',
  'https://ryanai.example.test/health',
  'http://ryanai.example.test/api/reason',
  'https://ryanai.example.test:8443/api/reason',
  'https://ryanai.example.test.attacker.test/api/reason',
  '/api/../health',
  '/api/%2e%2e/health',
  '/apiary/reason',
])('does not disclose a token to %s', async (url) => {
  await expect(authenticatedFetch(url)).rejects.toThrow('configured API');
  expect(getSession).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('preserves caller headers without mutating them and overrides unsafe fetch options', async () => {
  const headers = new Headers({
    Authorization: 'stale',
    'X-Request-ID': 'fixture-id',
  });
  await authenticatedFetch('/api/reason?mode=fast', {
    headers,
    credentials: 'include',
    redirect: 'follow',
  });
  expect(headers.get('authorization')).toBe('stale');
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe('https://ryanai.example.test/api/reason?mode=fast');
  expect(new Headers(init?.headers).get('x-request-id')).toBe('fixture-id');
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
});

it('does not fetch when session retrieval rejects', async () => {
  const error = new Error('session service unavailable');
  getSession.mockRejectedValue(error);
  await expect(authenticatedFetch('/api/reason')).rejects.toBe(error);
  expect(fetch).not.toHaveBeenCalled();
});

it('rejects a session accompanied by an authentication error', async () => {
  getSession.mockResolvedValue({
    data: { session: { access_token: 'stale-session' } },
    error: new Error('expired'),
  });
  await expect(authenticatedFetch('/api/reason')).rejects.toThrow('sign in');
  expect(fetch).not.toHaveBeenCalled();
});

it('does not send a queued request when the signed-in account changed', async () => {
  getSession.mockResolvedValue({
    data: { session: { user: { id: 'user-b' }, access_token: 'user-b-token' } },
    error: null,
  });
  await expect(
    authenticatedFetch('/api/agent/ops/tasks/sync', { method: 'POST' }, 'user-a'),
  ).rejects.toThrow(/account changed/i);
  expect(fetch).not.toHaveBeenCalled();
});

it('sends a queued request only with the matching account session', async () => {
  getSession.mockResolvedValue({
    data: { session: { user: { id: 'user-a' }, access_token: 'user-a-token' } },
    error: null,
  });
  await authenticatedFetch('/api/agent/ops/tasks/sync', { method: 'POST' }, 'user-a');
  const [, init] = vi.mocked(fetch).mock.calls[0];
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer user-a-token');
});

it('sends authenticated Comms requests only to the configured Comms origin', async () => {
  await authenticatedCommsFetch('/api/comms/status');
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe('https://ryanai.example.test/api/comms/status');
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer current-session');
  await expect(authenticatedCommsFetch('https://attacker.example/api/comms/status')).rejects.toThrow('configured API');
  expect(fetch).toHaveBeenCalledTimes(1);
});
