import type { ProviderId } from './providerRegistry.js';

/**
 * Protocol-level capabilities implemented by RyanAI's current invocation
 * adapters. These flags describe what this code can serialize and parse;
 * they do not certify that a selected upstream model supports the feature.
 * Runtime credential, model allowlist, and policy gates still apply.
 */
export interface ProviderAdapterCapabilities {
  prompt: true;
  chatMessages: boolean;
  functionTools: boolean;
  structuredJson: boolean;
  hostedWebSearch: boolean;
  streaming: false;
  vision: false;
  abortSignal: true;
}

const OPENAI_COMPATIBLE_CAPABILITIES: ProviderAdapterCapabilities = {
  prompt: true,
  chatMessages: true,
  functionTools: true,
  structuredJson: true,
  hostedWebSearch: false,
  streaming: false,
  vision: false,
  abortSignal: true,
};

const ANTHROPIC_CAPABILITIES: ProviderAdapterCapabilities = {
  prompt: true,
  chatMessages: false,
  functionTools: false,
  structuredJson: false,
  hostedWebSearch: false,
  streaming: false,
  vision: false,
  abortSignal: true,
};

const GIGACHAT_CAPABILITIES: ProviderAdapterCapabilities = {
  prompt: true,
  chatMessages: false,
  functionTools: false,
  structuredJson: true,
  hostedWebSearch: false,
  streaming: false,
  vision: false,
  abortSignal: true,
};

/**
 * Returns the implemented wire-contract capabilities for a provider/model
 * pair. Hosted web search is only serialized by the Astra Responses adapter;
 * the separate server-side allowlist and Gen-X authorization remain required.
 */
export function getProviderAdapterCapabilities(
  providerId: ProviderId,
  model: string,
): ProviderAdapterCapabilities {
  if (providerId === 'anthropic') return { ...ANTHROPIC_CAPABILITIES };
  if (providerId === 'gigachat') return { ...GIGACHAT_CAPABILITIES };
  if (providerId === 'openai' && model === 'gpt-6.3-astra') {
    return { ...OPENAI_COMPATIBLE_CAPABILITIES, hostedWebSearch: true };
  }
  return { ...OPENAI_COMPATIBLE_CAPABILITIES };
}
