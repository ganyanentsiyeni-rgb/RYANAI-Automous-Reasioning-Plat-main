import { describe, expect, it } from 'vitest';
import { providerIdentityForAttempt } from './providerIdentity.js';

describe('providerIdentityForAttempt', () => {
  it('preserves an explicit provider override', () => {
    expect(providerIdentityForAttempt('primary', 'https://api.openai.com/v1', 'openai', 'custom-provider')).toBe('custom-provider');
  });

  it('preserves the Ollama adapter identity without relying on its hostname', () => {
    expect(providerIdentityForAttempt('logic', 'http://127.0.0.1:11434/v1', 'ollama')).toBe('ollama');
  });

  it('identifies all five agreed providers from their configured endpoint identity', () => {
    expect(providerIdentityForAttempt('primary', 'https://integrate.api.nvidia.com/v1', 'openai-compatible')).toBe('nvidia');
    expect(providerIdentityForAttempt('secondary', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('logic', 'http://127.0.0.1:11434/v1', 'ollama')).toBe('ollama');
    expect(providerIdentityForAttempt('logic', 'https://gigachat.devices.sberbank.ru/api/v1', 'openai-compatible')).toBe('gigachat');
    expect(providerIdentityForAttempt('logic', 'https://api.openai.com/v1', 'openai-compatible')).toBe('openai');
    expect(providerIdentityForAttempt('logic', 'https://api.giga.chat/v1', 'gigachat-oauth')).toBe('gigachat');
  });

  it('matches provider domains and true subdomains without accepting lookalike hostnames', () => {
    expect(providerIdentityForAttempt('primary', 'https://gateway.integrate.api.nvidia.com/v1', 'openai-compatible')).toBe('nvidia');
    expect(providerIdentityForAttempt('primary', 'https://integrate.api.nvidia.com.attacker.example/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('logic', 'https://not-openai.com/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('secondary', 'https://dashscope.aliyuncs.com.attacker.example/v1', 'openai-compatible')).toBe('custom');
  });

  it('never infers provider identity from the brain role', () => {
    expect(providerIdentityForAttempt('secondary', 'https://api.together.xyz/v1', 'openai-compatible')).toBe('together');
  it('matches known provider hosts and their true subdomains', () => {
    expect(providerIdentityForAttempt('primary', 'https://integrate.api.nvidia.com/v1', 'openai-compatible')).toBe('nvidia');
    expect(providerIdentityForAttempt('logic', 'https://api.openai.com/v1', 'openai-compatible')).toBe('openai');
    expect(providerIdentityForAttempt('logic', 'https://gateway.openrouter.ai/v1', 'openai-compatible')).toBe('openrouter');
  });

  it('does not trust lookalike hostnames', () => {
    expect(providerIdentityForAttempt('primary', 'https://integrate.api.nvidia.com.attacker.example/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('logic', 'https://not-openai.com/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('secondary', 'https://together.xyz.attacker.example/v1', 'openai-compatible')).toBe('custom');
  });

  it('distinguishes Together from Qwen unless it is the secondary brain route', () => {
    expect(providerIdentityForAttempt('secondary', 'https://api.together.xyz/v1', 'openai-compatible')).toBe('qwen');
    expect(providerIdentityForAttempt('primary', 'https://api.together.xyz/v1', 'openai-compatible')).toBe('together');
  });

  it('returns custom for malformed and unrecognized endpoints instead of guessing from brain role', () => {
    expect(providerIdentityForAttempt('primary', 'not a URL', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('secondary', 'https://private-gateway.example/v1', 'openai-compatible')).toBe('custom');
    expect(providerIdentityForAttempt('logic', 'https://custom.example/v1', 'openai-compatible')).toBe('custom');
  });
});
