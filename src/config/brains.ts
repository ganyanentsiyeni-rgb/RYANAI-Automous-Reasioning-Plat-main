import { ChatOpenAI } from '@langchain/openai';
import { resolveBrainApiKey, resolveBrainProviderConfig } from '../agent/providerConfig.js';
import { guardBrainModel } from '../agent/brainPrivacyGuard.js';
import type { BrainId } from '../agent/operationsCore.js';

function createBrain(brain: BrainId, temperature: number) {
  const config = resolveBrainProviderConfig(brain);
  const apiKey = resolveBrainApiKey(brain, config);
  if (!config.model.trim()) {
    throw new Error('The selected ' + config.adapter + ' adapter for the ' + config.role + ' brain requires a model ID.');
  }
  return guardBrainModel(new ChatOpenAI({
    model: config.model,
    temperature,
    // Ollama's OpenAI-compatible endpoint does not require a cloud credential.
    apiKey,
    configuration: { baseURL: config.endpoint },
  }));
}

/** Canonical NVIDIA reasoning role; Nemotron is a model implementation. */
export const primaryBrain = createBrain('primary', 0.2);

/** Canonical Qwen reasoning role; provider/model names remain adapter details. */
export const secondaryBrain = createBrain('secondary', 0.4);

/** Canonical Logic verification and synthesis brain. */
export const logicBrain = createBrain('logic', 0.1);
