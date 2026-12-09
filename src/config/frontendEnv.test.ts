import { describe, expect, it } from 'vitest';
import { validateFrontendEnvironment } from './frontendEnv';

describe('Netlify same-origin frontend environment boundary', () => {
  it('defaults hosted builds to the same-site API and Comms paths', () => {
  it('defaults hosted builds to same-site API and Comms paths', () => {
    expect(validateFrontendEnvironment({}, 'production')).toMatchObject({
      apiBaseUrl: '/api',
      commsBaseUrl: '/api/comms',
      appEnvironment: 'production',
    });
  });

  it('accepts explicit same-origin API paths for production and staging', () => {
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api/',
      VITE_COMMS_BASE_URL: '/api/comms///',
    }, 'production')).toMatchObject({
      apiBaseUrl: '/api',
      commsBaseUrl: '/api/comms',
    });
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api',
    }, 'staging').apiBaseUrl).toBe('/api');
    }, 'production')).toMatchObject({ apiBaseUrl: '/api', commsBaseUrl: '/api/comms' });
    expect(validateFrontendEnvironment({ VITE_API_BASE_URL: '/api' }, 'staging').apiBaseUrl).toBe('/api');
  });

  it.each(['https://api.example.test', 'http://api.example.test', 'https://127.0.0.1:3001', '//api.example.test'])(
    'rejects cross-origin or protocol-relative hosted API target %s',
    (url) => {
      expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: url }, 'production'))
        .toThrow(/same-origin/);
    },
  );

  it.each(['/other', '//evil.example/api', '/api?next=https://evil.example', '/api#fragment'])(
  it.each(['/other', '//evil.example/api', '/api?next=https://evil.example', '/api#fragment', '/api/../admin', '/api/%2e%2e/admin', '/api\\\\admin'])(
    'rejects unsafe API path %s',
    (path) => {
      expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: path }, 'production'))
        .toThrow(/same-origin \/api path/);
    },
  );

  it('allows absolute loopback API URLs only in development', () => {
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: 'http://127.0.0.1:3001',
    }, 'development').apiBaseUrl).toBe('http://127.0.0.1:3001');
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: 'http://127.0.0.1:3001',
    }, 'production')).toThrow(/same-origin Netlify/);
  });

  it('allows absolute remote API URLs only in development', () => {
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: 'https://api.example.test',
    }, 'development').apiBaseUrl).toBe('https://api.example.test');
  });

  it('rejects server credentials in VITE variables', () => {
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api',
      VITE_DATABASE_URL: 'postgres://example',
    }, 'production')).toThrow(/VITE_DATABASE_URL/);
  });

  it('allows only explicitly browser-safe Supabase key names', () => {
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
    }, 'production').appEnvironment).toBe('production');
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api',
      VITE_SUPABASE_SERVICE_ROLE_KEY: 'never-expose',
    }, 'production')).toThrow(/VITE_SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('rejects credentials embedded in development API URLs', () => {
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: 'https://user:pass@api.example.test',
    }, 'development')).toThrow(/embedded credentials/);
  });

  it('defaults and validates Comms on the same origin for hosted builds', () => {
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api',
      VITE_COMMS_BASE_URL: '/api/comms/',
    }, 'production').commsBaseUrl).toBe('/api/comms');
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: '/api',
      VITE_COMMS_BASE_URL: 'https://comms.example.test',
    }, 'production')).toThrow(/same-origin Netlify/);

  it('allows absolute API URLs only in development', () => {
    expect(validateFrontendEnvironment({ VITE_API_BASE_URL: 'http://127.0.0.1:3001' }, 'development').apiBaseUrl)
      .toBe('http://127.0.0.1:3001');
    expect(validateFrontendEnvironment({ VITE_API_BASE_URL: 'https://api.example.test' }, 'development').apiBaseUrl)
      .toBe('https://api.example.test');
    expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: 'https://api.example.test' }, 'production'))
      .toThrow(/same-origin/);
  });

  it('rejects server credentials in VITE variables', () => {
    expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: '/api', VITE_DATABASE_URL: 'postgres://example' }, 'production'))
      .toThrow(/VITE_DATABASE_URL/);
  });

  it('allows only explicitly browser-safe Supabase key names', () => {
    expect(validateFrontendEnvironment({ VITE_API_BASE_URL: '/api', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example' }, 'production').appEnvironment)
      .toBe('production');
    expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: '/api', VITE_SUPABASE_SERVICE_ROLE_KEY: 'never-expose' }, 'production'))
      .toThrow(/VITE_SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('rejects credentials embedded in development API URLs', () => {
    expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: 'https://user:pass@api.example.test' }, 'development'))
      .toThrow(/embedded credentials/);
  });

  it('defaults and validates Comms on the same origin for hosted builds', () => {
    expect(validateFrontendEnvironment({ VITE_API_BASE_URL: '/api', VITE_COMMS_BASE_URL: '/api/comms/' }, 'production').commsBaseUrl)
      .toBe('/api/comms');
    expect(() => validateFrontendEnvironment({ VITE_API_BASE_URL: '/api', VITE_COMMS_BASE_URL: 'https://comms.example.test' }, 'production'))
      .toThrow(/same-origin/);
  });
});
