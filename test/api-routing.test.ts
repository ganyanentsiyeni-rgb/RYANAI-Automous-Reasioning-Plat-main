import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigEnv } from 'vite';
import viteConfig from '../vite.config';

const config = viteConfig as (env: ConfigEnv) => { server?: { proxy?: Record<string, { target?: string }> } };
const productionBuild: ConfigEnv = { command: 'build', mode: 'production' };
const developmentServer: ConfigEnv = { command: 'serve', mode: 'development' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('Netlify same-origin API routing', () => {
  it('uses the same-origin /api path for production builds', () => {
    vi.stubEnv('VITE_API_BASE_URL', '/api');
    const resolved = config(productionBuild);
    expect(resolved.server?.proxy?.['/api']?.target).toBe('/api');
  });

  it('rejects legacy cross-origin provider API URLs in production', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com');
    expect(() => config(productionBuild)).toThrow(
      '[SECURITY GATE FAILURE] Hosted API traffic must use the same-origin Netlify /api path.',
    );
  });

  it('uses the local API proxy only for local development without deployment variables', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubEnv('VITE_API_URL', '');
    const resolved = config(developmentServer);
    expect(resolved.server?.proxy?.['/api']?.target).toBe('http://127.0.0.1:3001');
  });
});
