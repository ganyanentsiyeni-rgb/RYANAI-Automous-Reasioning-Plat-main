import { describe, expect, it } from 'vitest';
import { MODELS, PROVIDER_CATALOG } from './models.js';

import { listProviderRegistry } from '../agent/providerRegistry.js';

describe('model catalogue provider inventory', () => {
  it('covers all eleven API-owned providers without claiming runtime availability', () => {
    expect(PROVIDER_CATALOG.map((provider) => provider.id)).toEqual([
      'openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'ezkielyna', 'orca',
    ]);
    expect(PROVIDER_CATALOG.every((provider) =>
      provider.status === 'configured_unverified' || provider.status === 'runtime_unverified' || provider.status === 'evaluation_only',
    )).toBe(true);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'gigachat')?.status).toBe('evaluation_only');
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'ezkielyna')?.status).toBe('evaluation_only');
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'orca')?.status).toBe('evaluation_only');
    expect(MODELS['orca/orcacyber-zero-1.5']).toBeUndefined();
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

  it('advertises only explicitly allowlisted model IDs for providers with registry defaults', () => {
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'anthropic')?.modelIds).toEqual([
      'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2',
    ]);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'xai')?.modelIds).toEqual([]);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'ollama')?.modelIds).toEqual([]);
  });

  it('provides metadata for every explicitly allowlisted static model ID', () => {
    for (const provider of PROVIDER_CATALOG) {
      for (const modelId of provider.modelIds) {
        expect(MODELS[modelId], `missing model metadata for ${provider.id}:${modelId}`).toBeDefined();
        expect(MODELS[modelId]?.id).toBe(modelId);
      }
    }
  });

  it('keeps runtime-discovered and non-allowlisted models out of the static catalogue', () => {
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'anthropic')?.modelIds).toEqual([
      'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2',
    ]);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'xai')?.modelIds).toEqual([]);
    expect(PROVIDER_CATALOG.find((provider) => provider.id === 'ollama')?.modelIds).toEqual([]);
    expect(MODELS['claude-sonnet-4-5']).toBeUndefined();
  });
});
