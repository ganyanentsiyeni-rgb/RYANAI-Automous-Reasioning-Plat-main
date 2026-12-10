import { describe, expect, it } from 'vitest';
import { normalizeApiBaseUrl, resolveApiBaseUrl } from './apiBaseUrl';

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

describe('resolveApiBaseUrl', () => {
  it.each([
    'http://127.0.0.1:3001',
    'http://localhost:3001',
    'http://[::1]:3001',
  ])('routes loopback target %s through the browser origin in development', (target) => {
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
