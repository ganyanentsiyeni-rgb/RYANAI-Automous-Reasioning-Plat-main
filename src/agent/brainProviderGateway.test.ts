import { describe, expect, it } from 'vitest';
import { resolveBrainProviderTarget } from './brainProviderGateway.js';

describe('canonical brain provider gateway routing', () => {
  it('routes the three canonical roles to their default provider identities', () => {
    expect(resolveBrainProviderTarget('primary', { adapter: 'openai-compatible' })).toEqual({ providerId: 'nvidia' });
    expect(resolveBrainProviderTarget('secondary', { adapter: 'openai-compatible' })).toEqual({ providerId: 'qwen' });
    expect(resolveBrainProviderTarget('logic', { adapter: 'openai-compatible' })).toEqual({ providerId: 'openai' });
  });

  it('routes an explicitly selected local Ollama adapter without changing brain identity', () => {
    for (const brain of ['primary', 'secondary', 'logic'] as const) {
      expect(resolveBrainProviderTarget(brain, { adapter: 'ollama' })).toEqual({ providerId: 'ollama' });
    }
  });

  it('routes the supported Logic xAI alias to the xAI gateway adapter', () => {
    expect(resolveBrainProviderTarget('logic', { adapter: 'openai-compatible' }, {
      LOGIC_REASONING_PROVIDER: 'grok',
    })).toEqual({ providerId: 'xai' });
    expect(resolveBrainProviderTarget('logic', { adapter: 'openai-compatible' }, {
      LOGIC_PROVIDER: 'xai',
    })).toEqual({ providerId: 'xai' });
  });

  it('does not promote non-canonical registry providers into brain roles', () => {
    expect(resolveBrainProviderTarget('primary', { adapter: 'openai-compatible' }, {
      PRIMARY_REASONING_PROVIDER: 'deepseek',
    })).toEqual({ providerId: 'nvidia' });
  });
});
