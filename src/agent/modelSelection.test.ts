import { describe, expect, it } from 'vitest';
import { resolveSelectedReasoningModel } from './modelSelection.js';

describe('optional explicit Logic model selection', () => {
  it('keeps the configured Logic provider when no override is requested', () => {
    expect(resolveSelectedReasoningModel(undefined, {})).toBeNull();
  });

  it.each(['~openai/gpt-latest', '~anthropic/claude-sonnet-latest'])(
    'resolves the catalogued OpenRouter model without exposing endpoint or key: %s',
    (model) => {
      expect(resolveSelectedReasoningModel(model, { OPENROUTER_API_KEY: 'test-only-key' })).toEqual({
        providerId: 'openrouter',
        model,
      });
    },
  );

  it.each(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2'])(
    'resolves the catalogued native Anthropic model without exposing endpoint or key: %s',
    (model) => {
      expect(resolveSelectedReasoningModel(model, { ANTHROPIC_API_KEY: 'test-only-key' })).toEqual({
        providerId: 'anthropic',
        model,
      });
    },
  );

  it('keeps existing GPT-4o model selections on the configured Logic provider', () => {
    expect(resolveSelectedReasoningModel('gpt-4o', {})).toBeNull();
    expect(resolveSelectedReasoningModel('gpt-4o-mini', {})).toBeNull();
  });

  it('fails closed when the selected provider credential is unavailable', () => {
    expect(() => resolveSelectedReasoningModel('~openai/gpt-latest', {})).toThrow(/unconfigured/);
    expect(() => resolveSelectedReasoningModel('claude-fable-5-2', {})).toThrow(/unconfigured/);
  });

  it('rejects arbitrary model IDs rather than allowing client-selected provider routing', () => {
    expect(() => resolveSelectedReasoningModel('https://attacker.example/model', { ANTHROPIC_API_KEY: 'test' })).toThrow(/Unsupported reasoning model/);
  });

  it('uses canonical registry endpoint validation', () => {
    expect(() => resolveSelectedReasoningModel('~openai/gpt-latest', {
      OPENROUTER_API_KEY: 'test',
      OPENROUTER_API_ENDPOINT: 'http://gateway.example.test/v1',
    })).toThrow(/must use HTTPS/);
    expect(() => resolveSelectedReasoningModel('claude-fable-5-2', {
      ANTHROPIC_API_KEY: 'test',
      ANTHROPIC_API_ENDPOINT: 'http://gateway.example.test/v1',
    })).toThrow(/must use HTTPS/);
  });

  it('requires the model to be in a configured provider allowlist', () => {
    expect(() => resolveSelectedReasoningModel('~openai/gpt-latest', {
      OPENROUTER_API_KEY: 'test',
      OPENROUTER_MODEL_ALLOWLIST: '~anthropic/claude-sonnet-latest',
    })).toThrow(/not allowlisted/);
    expect(() => resolveSelectedReasoningModel('claude-fable-5-2', {
      ANTHROPIC_API_KEY: 'test',
      ANTHROPIC_MODEL_ALLOWLIST: 'claude-opus-5-6',
    })).toThrow(/not allowlisted/);
  });
});
