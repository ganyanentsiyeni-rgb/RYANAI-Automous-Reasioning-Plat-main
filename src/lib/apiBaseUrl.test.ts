import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeApiBaseUrl, resolveApiBaseUrl } from './apiBaseUrl';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('VITE_API_BASE_URL', '');
  vi.stubEnv('VITE_API_URL', '');
  vi.stubEnv('VITE_COMMS_BASE_URL', '');
  vi.stubEnv('VITE_APP_ENV', '');
  vi.stubGlobal('window', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('normalizeApiBaseUrl', () => {
  it.each([
    ['https://api.example.test///', 'https://api.example.test'],
    ['/api///', '/api'],
    ['', undefined],
    ['   ', undefined],
    ['api.example.test', 'https://api.example.test'],
    ['localhost:3001', 'http://localhost:3001'],
  ])('normalizes %j', (input, expected) => {
    expect(normalizeApiBaseUrl(input)).toBe(expected);
  });

  it('rejects protocol-relative paths', () => {
    expect(normalizeApiBaseUrl('//api.example.test')).toBeUndefined();
  });
});

describe('hosted browser defaults', () => {
  it('uses same-origin Netlify API and Comms paths for hosted browser requests', async () => {
    vi.stubEnv('VITE_APP_ENV', 'production');
    vi.stubGlobal('window', { location: { origin: 'https://ryanai.example.test' } });

    const api = await import('./apiBaseUrl');
    expect(api.API_BASE_URL).toBe('/api');
    expect(api.COMMS_API_BASE_URL).toBe('/api/comms');
  });

  it('preserves the browser origin when no development API is configured', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://web.example.test' } });

    const api = await import('./apiBaseUrl');
    expect(api.API_BASE_URL).toBe('https://web.example.test');
    expect(api.COMMS_API_BASE_URL).toBe('https://web.example.test');
  });

  it('rejects a cross-origin API endpoint in a hosted build', async () => {
    vi.stubEnv('VITE_APP_ENV', 'production');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test');
    await expect(import('./apiBaseUrl')).rejects.toThrow(/same-origin Netlify/);
  });
});

describe('development API proxy resolution', () => {
  it.each([
    'http://127.0.0.1:3001',
    'http://localhost:3001',
    'http://[::1]:3001',
  ])('routes loopback target %s through the browser origin', (target) => {
    expect(resolveApiBaseUrl(target, true, 'https://dev.example.test'))
      .toBe('https://dev.example.test');
  });

  it('keeps a remote API URL direct in development', () => {
    expect(resolveApiBaseUrl('https://api.example.test/', true, 'https://dev.example.test'))
      .toBe('https://api.example.test');
  });

  it('preserves same-origin API paths in production', () => {
    expect(resolveApiBaseUrl('/api/', false, 'https://ryanai.example.test')).toBe('/api');
  });

  it('does not rewrite explicit loopback URLs in production', () => {
    expect(resolveApiBaseUrl('http://127.0.0.1:3001', false, 'https://web.example.test'))
      .toBe('http://127.0.0.1:3001');
  });

  it('uses browser origin when no API URL is configured', () => {
    expect(resolveApiBaseUrl(undefined, false, 'https://web.example.test'))
      .toBe('https://web.example.test');
  });
});
