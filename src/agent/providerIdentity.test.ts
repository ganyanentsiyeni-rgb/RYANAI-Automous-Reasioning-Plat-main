import { describe, expect, it } from 'vitest';
import { providerIdentityForAttempt } from './providerIdentity.js';

describe('providerIdentityForAttempt', () => {
  it('preserves a normalized explicit provider override', () => {
    expect(providerIdentityForAttempt('primary', 'https://api.openai.com/v1', 'openai-compatible', ' Custom-Provider ')).toBe('custom-provider');
  });

  it('preserves the Ollama adapter identity without relying on its hostname', () => {
    expect(providerIdentityForAttempt('logic', 'http://127.0.0.1:11434/v1', 'ollama')).toBe('ollama');
  });

  it('identifies configured provider endpoints', () => {
    expect(providerIdentityForAttempt('primary', 'https://integrate.api.nvidia.com/v1', 'openai-compatible')).toBe('nvidia');
    expect(providerIdentityForAttempt('secondary', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('secondary', 'https://api.siliconflow.com/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('secondary', 'https://api.siliconflow.cn/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('logic', 'https://gigachat.devices.sberbank.ru/api/v1', 'openai-compatible')).toBe('gigachat');
    expect(providerIdentityForAttempt('logic', 'https://api.orcarouter.ai/v1', 'openai-compatible')).toBe('orca');
    expect(providerIdentityForAttempt('logic', 'https://api.ezkielyna.store/v1', 'openai-compatible')).toBe('ezkielyna');
    expect(providerIdentityForAttempt('logic', 'https://api.openai.com/v1', 'openai-compatible')).toBe('openai');
    expect(providerIdentityForAttempt('logic', 'https://api.giga.chat/v1', 'gigachat-oauth')).toBe('gigachat');
  });

  it('matches provider domains and true subdomains without accepting lookalike hosts', () => {
    expect(providerIdentityForAttempt('primary', 'https://gateway.integrate.api.nvidia.com/v1', 'openai-compatible')).toBe('nvidia');
    expect(providerIdentityForAttempt('primary', 'https://integrate.api.nvidia.com.attacker.example/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('logic', 'https://not-openai.com/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('secondary', 'https://dashscope.aliyuncs.com.attacker.example/v1', 'openai-compatible')).toBe('custom');
  });

  it('preserves the configured Together secondary routing rule', () => {
    expect(providerIdentityForAttempt('secondary', 'https://api.together.xyz/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('primary', 'https://api.together.xyz/v1', 'openai-compatible')).toBe('together');
  });

  it('attributes OpenRouter according to the selected reasoning role', () => {
    expect(providerIdentityForAttempt('secondary', 'https://openrouter.ai/api/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('primary', 'https://openrouter.ai/api/v1', 'openai-compatible')).toBe('openrouter');
  });

  it('returns custom for malformed and unrecognized endpoints instead of guessing', () => {
    expect(providerIdentityForAttempt('primary', 'not a URL', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('secondary', 'https://private-gateway.example/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('logic', 'https://custom.example/v1', 'openai-compatible')).toBe('custom');
  });
});
