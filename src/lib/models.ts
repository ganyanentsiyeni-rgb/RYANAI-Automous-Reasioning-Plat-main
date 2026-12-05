// src/lib/models.ts
// LLM model and provider inventory metadata. Runtime authorization remains API-owned.

import type { ModelId } from './types.js';
import modelCatalog from '../../models/catalog.json';

export interface ModelMeta {
  id: ModelId;
  label: string;
  provider: string;
  contextWindow?: number;
  description: string;
}

export interface ProviderCatalogMeta {
  id: string;
  label: string;
  adapter: 'openai-compatible' | 'anthropic-messages' | 'ollama' | 'gigachat-oauth';
  authentication: 'api_key' | 'none_local' | 'oauth_token_exchange';
  credentialRef: string | null;
  modelIds: string[];
  discovery: 'explicit_allowlist_only' | 'local_endpoint_allowlist_only' | 'oauth_authenticated_explicit_allowlist_only';
  status: 'configured_unverified' | 'runtime_unverified';
}

export const DEFAULT_MODEL: ModelId = modelCatalog.defaultModel;

function catalogEnum<const T extends readonly string[]>(
  value: string,
  allowed: T,
  field: string,
): T[number] {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unsupported provider catalog ${field}: ${value}`);
  }
  return value as T[number];
}

export const PROVIDER_CATALOG: ProviderCatalogMeta[] = modelCatalog.providers.map((provider) => ({
export const PROVIDER_CATALOG: ProviderCatalogMeta[] = modelCatalog.providers.map((provider): ProviderCatalogMeta => ({
  ...provider,
  adapter: catalogEnum(provider.adapter, [
    'openai-compatible',
    'anthropic-messages',
    'ollama',
    'gigachat-oauth',
  ] as const, 'adapter'),
  authentication: catalogEnum(provider.authentication, [
    'api_key',
    'none_local',
    'oauth_token_exchange',
  ] as const, 'authentication'),
  discovery: catalogEnum(provider.discovery, [
    'explicit_allowlist_only',
    'local_endpoint_allowlist_only',
    'oauth_authenticated_explicit_allowlist_only',
  ] as const, 'discovery'),
  status: catalogEnum(provider.status, [
    'configured_unverified',
    'runtime_unverified',
  ] as const, 'status'),
}));
export const MODELS = Object.fromEntries(
  modelCatalog.models.map((model) => [model.id, model]),
) as Record<ModelId, ModelMeta>;

export const MODEL_LIST: ModelId[] = Object.keys(MODELS) as ModelId[];

export function modelMeta(modelId?: ModelId): ModelMeta {
  if (!modelId || !MODELS[modelId]) {
    return MODELS[DEFAULT_MODEL];
  }
  return MODELS[modelId];
}

export function getAvailableModels(): ModelMeta[] {
  return MODEL_LIST.map((id) => MODELS[id]);
}
