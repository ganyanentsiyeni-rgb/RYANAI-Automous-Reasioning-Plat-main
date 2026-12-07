import { describe, expect, it } from 'vitest';
import {
  PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS,
  PROVIDER_HEALTH_MAX_TIMEOUT_MS,
  PROVIDER_HEALTH_MIN_TIMEOUT_MS,
  resolveProviderHealthTimeoutMs,
} from './providerHealthTimeout.js';

describe('resolveProviderHealthTimeoutMs', () => {
  it('keeps the 20 second default when the override is unset', () => {
    expect(PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS).toBe(20_000);
    expect(resolveProviderHealthTimeoutMs({})).toBe(20_000);
  });

  it('honours a valid override for slow local model cold starts', () => {
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: '45000' })).toBe(45_000);
  });

  it('falls back to the default for blank, non-numeric, fractional or negative values', () => {
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: '' })).toBe(20_000);
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: 'slow' })).toBe(20_000);
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: '12.5' })).toBe(20_000);
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: '-5' })).toBe(20_000);
  });

  it('clamps values below the minimum and above the maximum', () => {
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: '10' })).toBe(PROVIDER_HEALTH_MIN_TIMEOUT_MS);
    expect(resolveProviderHealthTimeoutMs({ PROVIDER_HEALTH_TIMEOUT_MS: '999999999999' })).toBe(PROVIDER_HEALTH_MAX_TIMEOUT_MS);
  });
});
