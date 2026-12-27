import { resolveProviderRuntime } from './providerRegistry.js';

const OPENROUTER_MODEL_IDS = new Set([
  '~openai/gpt-latest',
  '~anthropic/claude-sonnet-latest',
]);
const ANTHROPIC_MODEL_IDS = new Set([
  'claude-opus-5-6',
  'claude-sonnet-5-6',
  'claude-fable-5-2',
]);

export interface SelectedReasoningModel {
  providerId: 'openrouter' | 'anthropic';
  model: string;
}

/**
 * Resolve only explicitly catalogued reasoning models through the canonical
 * API-owned registry. This returns no endpoint or credential to the worker.
 * Provider selection is explicit; failures never silently fall back.
 */
export function resolveSelectedReasoningModel(
  model: string | undefined,
  env: Record<string, string | undefined> = process.env,
): SelectedReasoningModel | null {
  if (!model || model === 'gpt-4o' || model === 'gpt-4o-mini') return null;
  if (OPENROUTER_MODEL_IDS.has(model)) {
    resolveProviderRuntime('openrouter', model, env);
    return { providerId: 'openrouter', model };
  }
  if (ANTHROPIC_MODEL_IDS.has(model)) {
    resolveProviderRuntime('anthropic', model, env);
    return { providerId: 'anthropic', model };
  }
  throw new Error('Unsupported reasoning model selection.');
}
