import { describe, expect, it } from 'vitest';
import { PROVIDER_CATALOG } from './models.js';

import { listProviderRegistry } from '../agent/providerRegistry.js';

describe('model catalogue provider inventory', () => {
  it('covers all nine API-owned providers without claiming runtime availability', () => {
    expect(PROVIDER_CATALOG.map((provider) => provider.id)).toEqual([
      'openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat',
    ]);
    expect(PROVIDER_CATALOG.every((provider) =>
      provider.status === 'configured_unverified' || provider.status === 'runtime_unverified',
    )).toBe(true);
  });

  it('keeps the static default inventory in parity with API registry defaults', () => {
    const registry = listProviderRegistry({});
    expect(PROVIDER_CATALOG.map((provider) => ({
      id: provider.id,
      adapter: provider.adapter,
      credentialRef: provider.credentialRef,
      modelIds: provider.modelIds,
    }))).toEqual(registry.map((provider) => ({
      id: provider.providerId,
      adapter: provider.adapter,
      credentialRef: provider.credentialRef,
      modelIds: provider.modelAllowlist,
    })));
  });

  it('keeps provider-specific adapters and authentication contracts explicit', () => {
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'anthropic')?.adapter).toBe('anthropic-messages');
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'gigachat')).toMatchObject({
      adapter: 'gigachat-oauth',
      authentication: 'oauth_token_exchange',
      credentialRef: 'GIGACHAT_AUTH_KEY',
      discovery: 'oauth_authenticated_explicit_allowlist_only',
    });
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'ollama')).toMatchObject({
      adapter: 'ollama',
      authentication: 'none_local',
      credentialRef: null,
      discovery: 'local_endpoint_allowlist_only',
      status: 'runtime_unverified',
    });
  });

  it('does not advertise undiscovered model IDs for providers without registry defaults', () => {
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'anthropic')?.modelIds).toEqual([]);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'xai')?.modelIds).toEqual([]);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'ollama')?.modelIds).toEqual([]);
  });

  it('does not turn provider inventory entries into selectable model IDs', () => {
    const allModelIds = new Set(PROVIDER_CATALOG.flatMap((provider) => provider.modelIds));
    expect(allModelIds.has('gpt-4o')).toBe(true);
    expect(allModelIds.has('~openai/gpt-latest')).toBe(true);
    expect(allModelIds.has('claude-sonnet-4-5')).toBe(false);
  });
});
