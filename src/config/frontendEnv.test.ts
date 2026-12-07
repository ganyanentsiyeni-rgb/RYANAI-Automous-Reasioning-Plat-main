import { describe, expect, it } from 'vitest';
import { validateFrontendEnvironment } from './frontendEnv';

describe('frontend environment security boundary', () => {
  it('allows loopback only in development', () => {
    expect(validateFrontendEnvironment(
      { VITE_API_BASE_URL: 'http://127.0.0.1:3001' },
      'development',
    ).apiBaseUrl).toBe('http://127.0.0.1:3001');

    expect(() => validateFrontendEnvironment(
      { VITE_API_BASE_URL: 'http://127.0.0.1:3001' },
      'production',
    )).toThrow(/Loopback API endpoints/);
  });

  it.each(['localhost', '127.0.0.1', '0.0.0.0', 'service.localhost'])(
    'rejects %s in hosted builds',
    (host) => {
      expect(() => validateFrontendEnvironment(
        { VITE_API_BASE_URL: `https://${host}:3001` },
        'production',
      )).toThrow(/Loopback API endpoints/);
    },
  );

  it('allows non-hosted CI production builds without an API URL when no URL can leak', () => {
    expect(validateFrontendEnvironment({}, 'production').apiBaseUrl).toBe('');
  });

  it('requires the API URL for Vercel production builds', () => {
    expect(() => validateFrontendEnvironment({ VERCEL: '1' }, 'production'))
      .toThrow(/VITE_API_BASE_URL is required/);
  });

  it('treats the staging Vite mode as a hosted environment', () => {
    expect(() => validateFrontendEnvironment(
      { VITE_API_BASE_URL: 'http://api.example.com' },
      'staging',
    )).toThrow(/must use HTTPS/);
  });

  it('requires a hosted API URL outside development', () => {
    expect(() => validateFrontendEnvironment({ VITE_APP_ENV: 'production' }, 'production'))
      .toThrow(/VITE_API_BASE_URL is required/);
  });

  it('requires HTTPS in staging and production', () => {
    expect(() => validateFrontendEnvironment(
      { VITE_API_BASE_URL: 'http://api.example.com' },
      'staging',
    )).toThrow(/must use HTTPS/);
  });

  it('rejects server credentials in VITE variables', () => {
    expect(() => validateFrontendEnvironment(
      {
        VITE_API_BASE_URL: 'https://api.example.com',
        VITE_DATABASE_URL: 'postgres://example',
      },
      'production',
    )).toThrow(/VITE_DATABASE_URL/);
  });

  it('allows only explicitly browser-safe Supabase key names', () => {
    expect(validateFrontendEnvironment(
      {
        VITE_API_BASE_URL: 'https://api.example.com',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
      },
      'production',
    ).appEnvironment).toBe('production');
    expect(() => validateFrontendEnvironment(
      {
        VITE_API_BASE_URL: 'https://api.example.com',
        VITE_SUPABASE_SERVICE_ROLE_KEY: 'never-expose',
      },
      'production',
    )).toThrow(/VITE_SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('rejects credentials embedded in the API URL', () => {
    expect(() => validateFrontendEnvironment(
      { VITE_API_BASE_URL: 'https://user:pass@api.example.com' },
      'production',
    )).toThrow(/embedded credentials/);
  });

  it('validates an optional dedicated Comms origin and requires HTTPS when hosted', () => {
    expect(validateFrontendEnvironment({
      VITE_API_BASE_URL: 'https://api.example.com',
      VITE_COMMS_BASE_URL: 'https://comms.example.com///',
    }, 'production').commsBaseUrl).toBe('https://comms.example.com');
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: 'https://api.example.com',
      VITE_COMMS_BASE_URL: 'http://comms.example.com',
    }, 'production')).toThrow(/Comms URLs must use HTTPS/);
    expect(() => validateFrontendEnvironment({
      VITE_API_BASE_URL: 'https://api.example.com',
      VITE_COMMS_BASE_URL: 'https://user:pass@comms.example.com',
    }, 'production')).toThrow(/embedded credentials/);
  });

  it('normalizes trailing slashes without rewriting hosted origins', () => {
    expect(validateFrontendEnvironment(
      { VITE_API_BASE_URL: 'https://api.example.com///' },
      'production',
    ).apiBaseUrl).toBe('https://api.example.com');
  });
});
