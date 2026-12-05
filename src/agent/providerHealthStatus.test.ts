import { describe, expect, it } from 'vitest';
import { normalizeProviderHealthStatus } from './providerHealthStatus.js';

describe('provider health status normalization', () => {
  it('marks a validated challenge healthy', () => {
    expect(normalizeProviderHealthStatus({
      credentialConfigured: true, responseValidated: true,
    })).toBe('HEALTHY');
  });

  it('fails closed when the credential is not configured', () => {
    expect(normalizeProviderHealthStatus({
      credentialConfigured: false, responseValidated: false,
    })).toBe('CONFIG_ERROR');
  });

  it.each([
    ['Provider rejected the credential (HTTP 401).', 'CONFIG_ERROR'],
    ['Provider denied this credential or model access (HTTP 403).', 'CONFIG_ERROR'],
    ['Provider endpoint or model was not found (HTTP 404).', 'CONFIG_ERROR'],
    ['Provider rate limit or quota reached (HTTP 429).', 'DEGRADED'],
    ['Provider returned a server error (HTTP 503).', 'DEGRADED'],
    ['Provider transport failed before an HTTP response.', 'UNAVAILABLE'],
    ['Provider network request failed (ECONNREFUSED).', 'UNAVAILABLE'],
    ['Unexpected challenge response.', 'UNVERIFIED'],
  ] as const)('classifies %s as %s', (diagnostic, expected) => {
    expect(normalizeProviderHealthStatus({
      credentialConfigured: true, responseValidated: false, diagnostic,
    })).toBe(expected);
  });
});
