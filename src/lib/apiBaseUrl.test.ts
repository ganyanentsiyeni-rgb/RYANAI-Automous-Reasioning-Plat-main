import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeApiBaseUrl, resolveApiBaseUrl } from './apiBaseUrl';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('VITE_API_BASE_URL', '');
  vi.stubEnv('VITE_API_URL', '');
  vi.stubEnv('VITE_APP_ENV', '');
  vi.stubGlobal('window', undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['https://api.example.test///', 'https://api.example.test'],
  ['/api///', '/api'],
  ['', undefined],
])('normalizes API path %j', (input, expected) => {
  expect(normalizeApiBaseUrl(input)).toBe(expected);
});

it('defaults hosted browser requests to the same-origin API path', async () => {
  vi.stubEnv('VITE_APP_ENV', 'production');
  vi.stubGlobal('window', { location: { origin: 'https://ryanai.example.test' } });
  expect((await import('./apiBaseUrl')).API_BASE_URL).toBe('/api');
  expect((await import('./apiBaseUrl')).COMMS_API_BASE_URL).toBe('/api/comms');
});

it('preserves the browser origin when no development API is configured', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://web.example.test' } });
  expect((await import('./apiBaseUrl')).API_BASE_URL).toBe('https://web.example.test');
});

describe('development API proxy resolution', () => {
  it.each([
    'http://127.0.0.1:3001',
    'http://localhost:3001',
    'http://[::1]:3001',
  ])('routes loopback API target %s through the frontend origin', (target) => {
    expect(resolveApiBaseUrl(target, true, 'https://dev.example.test')).toBe('https://dev.example.test');
  });

  it('keeps a remote API URL direct in development', () => {
    expect(resolveApiBaseUrl('https://api.example.test/', true, 'https://dev.example.test'))
      .toBe('https://api.example.test');
  });

  it('keeps same-origin API paths in every environment', () => {
    expect(resolveApiBaseUrl('/api/', false, 'https://ryanai.example.test')).toBe('/api');
  });

  it('does not rewrite loopback URLs in production', () => {
    expect(resolveApiBaseUrl('http://127.0.0.1:3001', false, 'https://web.example.test'))
      .toBe('http://127.0.0.1:3001');
])('normalizes API paths %j', (input, expected) => {
  expect(normalizeApiBaseUrl(input)).toBe(expected);
});

it('defaults hosted browser requests to same-origin API paths', async () => {
  vi.stubEnv('VITE_APP_ENV', 'production');
  vi.stubGlobal('window', { location: { origin: 'https://ryanai.example.test' } });
  expect((await import('./apiBaseUrl')).API_BASE_URL).toBe('/api');
  expect((await import('./apiBaseUrl')).COMMS_API_BASE_URL).toBe('/api/comms');
});

it('preserves browser origin when no development API is configured', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://web.example.test' } });
  expect((await import('./apiBaseUrl')).API_BASE_URL).toBe('https://web.example.test');
});

describe('development API proxy resolution', () => {
  it.each(['http://127.0.0.1:3001', 'http://localhost:3001', 'http://[::1]:3001'])(
    'routes loopback API target %s through the frontend origin',
    (target) => expect(resolveApiBaseUrl(target, true, 'https://dev.example.test')).toBe('https://dev.example.test'),
  );
  it('keeps a remote API URL direct in development', () => {
    expect(resolveApiBaseUrl('https://api.example.test/', true, 'https://dev.example.test')).toBe('https://api.example.test');
  });
  it('keeps same-origin API paths in every environment', () => {
    expect(resolveApiBaseUrl('/api/', false, 'https://ryanai.example.test')).toBe('/api');
  });
});
