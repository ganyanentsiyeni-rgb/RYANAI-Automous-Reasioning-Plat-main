import type { BrainId } from './operationsCore.js';
import type { BrainProviderConfig } from './providerConfig.js';
import type { ProviderId } from './providerRegistry.js';

type ProviderEnvironment = Record<string, string | undefined>;

/**
 * Keep the three reasoning roles stable while routing their execution through
 * the API-owned provider gateway. Non-canonical providers remain available
 * through separately authorized provider-selection workflows.
 */
export function resolveBrainProviderTarget(
  brain: BrainId,
  config: Pick<BrainProviderConfig, 'adapter'>,
  env: ProviderEnvironment = process.env,
): { providerId: ProviderId } {
  if (config.adapter === 'ollama') return { providerId: 'ollama' };
  if (brain === 'primary') return { providerId: 'nvidia' };
  if (brain === 'secondary') return { providerId: 'qwen' };

  const selector = (env.LOGIC_REASONING_PROVIDER || env.LOGIC_PROVIDER || '').trim().toLowerCase();
  return { providerId: selector === 'grok' || selector === 'xai' ? 'xai' : 'openai' };
}
