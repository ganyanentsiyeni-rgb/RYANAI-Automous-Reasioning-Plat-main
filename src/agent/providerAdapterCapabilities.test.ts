import { describe, expect, it } from 'vitest';
import { getProviderAdapterCapabilities } from './providerAdapterCapabilities.js';

describe('provider adapter capability contract', () => {
  it('reports protocol capabilities without claiming model certification', () => {
    expect(getProviderAdapterCapabilities('nvidia', 'nvidia-model')).toEqual({
      prompt: true, chatMessages: true, functionTools: true, structuredJson: true,
      hostedWebSearch: false, streaming: false, vision: false, abortSignal: true,
    });
  });

  it('advertises native Anthropic chat messages and function tools supported by the Messages adapter', () => {
  it('advertises native Anthropic chat messages and declared function tools', () => {
  it('advertises native Anthropic chat history and function-tool support', () => {
  it('advertises implemented Anthropic chat and function-tool protocol support', () => {
    expect(getProviderAdapterCapabilities('anthropic', 'claude-model')).toMatchObject({
      prompt: true, chatMessages: true, functionTools: true, structuredJson: false,
      hostedWebSearch: false, streaming: false, vision: false, abortSignal: true,
    });
  });

  it('keeps GigaChat JSON mode distinct from unsupported graph chat and tool calls', () => {
    expect(getProviderAdapterCapabilities('gigachat', 'GigaChat')).toMatchObject({
      prompt: true, chatMessages: false, functionTools: false, structuredJson: true,
      hostedWebSearch: false, streaming: false, vision: false, abortSignal: true,
    });
  });

  it('exposes hosted web search only on the Astra Responses adapter', () => {
    expect(getProviderAdapterCapabilities('openai', 'gpt-6.3-astra').hostedWebSearch).toBe(true);
    expect(getProviderAdapterCapabilities('openai', 'gpt-4o-mini').hostedWebSearch).toBe(false);
    expect(getProviderAdapterCapabilities('qwen', 'qwen-model').hostedWebSearch).toBe(false);
  });

  it('does not advertise streaming or vision until those paths are implemented', () => {
    for (const provider of ['openai', 'nvidia', 'qwen', 'xai', 'ollama', 'openrouter', 'deepseek', 'ezkielyna', 'orca'] as const) {
      const capabilities = getProviderAdapterCapabilities(provider, 'test-model');
      expect(capabilities.streaming).toBe(false);
      expect(capabilities.vision).toBe(false);
    }
  });
});
