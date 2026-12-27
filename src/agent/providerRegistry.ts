/**
 * API-owned provider registry.
 *
 * This module resolves server-side provider configuration only. It does not
 * dispatch requests or make policy decisions; callers must authorize through
 * the API/Gen-X boundary before invoking a provider adapter.
 */
export type ProviderId =
  | 'openai'
  | 'deepseek'
  | 'anthropic'
  | 'openrouter'
  | 'nvidia'
  | 'qwen'
  | 'xai'
  | 'ollama'
  | 'gigachat'
  | 'orca'
  | 'ezkielyna';

export type ProviderAdapter =
  | 'openai-compatible'
  | 'anthropic-messages'
  | 'ollama'
  | 'gigachat-oauth';

export type ProviderConfigurationStatus = 'configured' | 'unconfigured';

export interface ProviderRegistryEntry {
  providerId: ProviderId;
  adapter: ProviderAdapter;
  endpoint: string;
  credentialRef: string | null;
  configured: boolean;
  modelAllowlist: readonly string[];
}

export interface ProviderEnvironment {
  [key: string]: string | undefined;
}

interface ProviderDefinition {
  adapter: ProviderAdapter;
  endpointEnv: string;
  endpointFallbackEnv?: string;
  defaultEndpoint: string;
  credentialEnv: string | null;
  credentialFallbackEnv?: string;
  modelEnv: string;
  modelFallbackEnv?: string;
  modelFallbackAliasEnv?: string;
  defaultModels: readonly string[];
  allowLoopbackHttp?: boolean;
}

const DEFINITIONS: Record<ProviderId, ProviderDefinition> = {
  openai: {
    adapter: 'openai-compatible',
    endpointEnv: 'OPENAI_API_ENDPOINT',
    endpointFallbackEnv: 'OPENAI_BASE_URL',
    defaultEndpoint: 'https://api.openai.com/v1',
    // The OpenAI provider ID is the canonical Logic brain target. Keep the
    // shared registry precedence identical to resolveBrainApiKey(): dedicated
    // Logic credentials win; OPENAI_API_KEY remains a compatibility fallback.
    credentialEnv: 'LOGIC_API_KEY',
    credentialFallbackEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_MODEL_ALLOWLIST',
    modelFallbackEnv: 'OPENAI_MODEL',
    defaultModels: ['gpt-6.3-astra', 'gpt-4o-mini', 'gpt-4o'],
    allowLoopbackHttp: true
  },
  deepseek: {
    adapter: 'openai-compatible',
    endpointEnv: 'DEEPSEEK_API_ENDPOINT',
    defaultEndpoint: 'https://api.deepseek.com/v1',
    credentialEnv: 'DEEPSEEK_API_KEY',
    modelEnv: 'DEEPSEEK_MODEL_ALLOWLIST',
    modelFallbackEnv: 'DEEPSEEK_MODEL',
    defaultModels: ['DeepSeek-V4.1-Flash-1017'],
    allowLoopbackHttp: true,
  },
  anthropic: {
    adapter: 'anthropic-messages',
    endpointEnv: 'ANTHROPIC_API_ENDPOINT',
    endpointFallbackEnv: 'ANTHROPIC_BASE_URL',
    defaultEndpoint: 'https://api.anthropic.com/v1',
    credentialEnv: 'ANTHROPIC_API_KEY',
    modelEnv: 'ANTHROPIC_MODEL_ALLOWLIST',
    modelFallbackEnv: 'ANTHROPIC_DEFAULT_MODEL',
    defaultModels: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2'],
  },
  openrouter: {
    adapter: 'openai-compatible',
    endpointEnv: 'OPENROUTER_API_ENDPOINT',
    endpointFallbackEnv: 'OPENROUTER_BASE_URL',
    defaultEndpoint: 'https://openrouter.ai/api/v1',
    credentialEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'OPENROUTER_MODEL_ALLOWLIST',
    modelFallbackEnv: 'OPENROUTER_MODEL',
    defaultModels: ['~openai/gpt-latest', '~anthropic/claude-sonnet-latest'],
  },
  nvidia: {
    adapter: 'openai-compatible',
    endpointEnv: 'NVIDIA_API_ENDPOINT',
    defaultEndpoint: 'https://integrate.api.nvidia.com/v1',
    credentialEnv: 'NVIDIA_API_KEY',
    modelEnv: 'NVIDIA_MODEL_ALLOWLIST',
    modelFallbackEnv: 'NVIDIA_MODEL',
    defaultModels: ['nvidia/nemotron-3-ultra-550b-a55b'],
    allowLoopbackHttp: true
  },
  qwen: {
    adapter: 'openai-compatible',
    endpointEnv: 'QWEN_API_ENDPOINT',
    endpointFallbackEnv: 'TOGETHER_API_ENDPOINT',
    defaultEndpoint: 'https://api.together.xyz/v1',
    credentialEnv: 'QWEN_API_KEY',
    modelEnv: 'QWEN_MODEL_ALLOWLIST',
    modelFallbackEnv: 'QWEN_MODEL',
    defaultModels: ['Qwen/Qwen3-235B-A22B-Instruct-2507-tput'],
    allowLoopbackHttp: true
  },
  xai: {
    adapter: 'openai-compatible',
    endpointEnv: 'GROK_API_ENDPOINT',
    endpointFallbackEnv: 'XAI_BASE_URL',
    defaultEndpoint: 'https://api.x.ai/v1',
    credentialEnv: 'GROK_API_KEY',
    credentialFallbackEnv: 'XAI_API_KEY',
    modelEnv: 'GROK_MODEL_ALLOWLIST',
    modelFallbackEnv: 'GROK_MODEL',
    modelFallbackAliasEnv: 'XAI_DEFAULT_MODEL',
    defaultModels: [],
  },
  ollama: {
    adapter: 'ollama',
    endpointEnv: 'OLLAMA_BASE_URL',
    endpointFallbackEnv: 'OLLAMA_URL',
    defaultEndpoint: 'http://127.0.0.1:11434/v1',
    credentialEnv: 'OLLAMA_AUTH_TOKEN',
    credentialFallbackEnv: 'OLLAMA_API_KEY',
    modelEnv: 'OLLAMA_MODEL_ALLOWLIST',
    modelFallbackEnv: 'OLLAMA_MODEL',
    defaultModels: [],
    allowLoopbackHttp: true,
  },
  gigachat: {
    adapter: 'gigachat-oauth',
    endpointEnv: 'GIGACHAT_API_ENDPOINT',
    defaultEndpoint: 'https://api.giga.chat/v1',
    credentialEnv: 'GIGACHAT_AUTH_KEY',
    modelEnv: 'GIGACHAT_MODEL_ALLOWLIST',
    modelFallbackEnv: 'GIGACHAT_MODEL',
    defaultModels: ['GigaChat'],
  },
  // OrcaCyber is a separately gated security-research provider, never a core brain.
  ezkielyna: {
    adapter: 'openai-compatible',
    endpointEnv: 'EZKIELYNA_API_ENDPOINT',
    defaultEndpoint: 'https://api.ezkielyna.store/v1',
    credentialEnv: 'EZKIELYNA_API_KEY',
    modelEnv: 'EZKIELYNA_MODEL_ALLOWLIST',
    defaultModels: [],
  },
  // OrcaCyber is a separately gated security-research provider, never a core brain.
  orca: {
    adapter: 'openai-compatible',
    endpointEnv: 'ORCAROUTER_API_ENDPOINT',
    defaultEndpoint: 'https://api.orcarouter.ai/v1',
    credentialEnv: 'ORCAROUTER_API_KEY',
    modelEnv: 'ORCA_MODEL_ALLOWLIST',
    // No default model: Security Research access and an explicit model allowlist are required.
    defaultModels: [],
  },
};

function parseModels(value: string | undefined, fallback: string | undefined, defaults: readonly string[]): string[] {
  const configured = value?.trim() || fallback?.trim();
  const models = configured?.split(',').map((model) => model.trim()).filter(Boolean);
  return [...new Set(models?.length ? models : defaults)];
}

function providerEndpoint(providerId: ProviderId, env: ProviderEnvironment): string {
  const definition = DEFINITIONS[providerId];
  const sharedLocalEndpoint = ['openai', 'nvidia', 'qwen'].includes(providerId)
    ? env.LM_STUDIO_URL?.trim()
    : '';
  return validateEndpoint(providerId,
    (providerId === 'openai' ? env.LOGIC_API_ENDPOINT?.trim() : '') ||
    env[definition.endpointEnv]?.trim() ||
    (definition.endpointFallbackEnv ? env[definition.endpointFallbackEnv]?.trim() : '') ||
    sharedLocalEndpoint ||
    definition.defaultEndpoint);
}

function providerModels(providerId: ProviderId, env: ProviderEnvironment): string[] {
  const definition = DEFINITIONS[providerId];
  if (providerId === 'orca') {
    return parseModels(env.ORCA_MODEL_ALLOWLIST, undefined, [])
      .filter((model) => model === 'orca/orcacyber-zero-1.5');
  }
  if (providerId === 'ezkielyna') {
    return parseModels(env.EZKIELYNA_MODEL_ALLOWLIST, undefined, []);
  }
  const roleModel = providerId === 'nvidia' ? env.PRIMARY_REASONING_MODEL
    : providerId === 'qwen' ? env.SECONDARY_REASONING_MODEL
      : providerId === 'openai' ? env.LOGIC_REASONING_MODEL
        : providerId === 'ollama'
          ? [env.OLLAMA_MODEL, env.PRIMARY_REASONING_MODEL, env.SECONDARY_REASONING_MODEL, env.LOGIC_REASONING_MODEL]
              .map((model) => model?.trim()).filter(Boolean).join(',')
          : undefined;
  const lmStudioModel = ['openai', 'nvidia', 'qwen'].includes(providerId)
    && providerEndpoint(providerId, env) === env.LM_STUDIO_URL
    ? env.LM_STUDIO_MODEL
    : undefined;
  const qwenDefault = providerId === 'qwen'
    ? (() => {
      const hostname = (() => { try { return new URL(providerEndpoint(providerId, env)).hostname.toLowerCase(); } catch { return ''; } })();
      if (hostname === 'openrouter.ai' || hostname.endsWith('.openrouter.ai')) return 'qwen/qwen3-235b-a22b-2507';
      if (hostname.includes('dashscope') || hostname.includes('.maas.')) return 'qwen3-235b-a22b-instruct-2507';
      if (hostname === 'siliconflow.com' || hostname.endsWith('.siliconflow.com')
          || hostname === 'siliconflow.cn' || hostname.endsWith('.siliconflow.cn')) return 'Qwen/Qwen3-235B-A22B-Instruct-2507';
      return 'Qwen/Qwen3-235B-A22B-Instruct-2507-tput';
    })()
    : undefined;
  const fallback = roleModel?.trim()
    || lmStudioModel?.trim()
    || (definition.modelFallbackEnv ? env[definition.modelFallbackEnv]?.trim() : '')
    || (definition.modelFallbackAliasEnv ? env[definition.modelFallbackAliasEnv]?.trim() : '')
    || qwenDefault;
  return parseModels(env[definition.modelEnv], fallback, definition.defaultModels);
}

function providerCredential(providerId: ProviderId, endpoint: string, env: ProviderEnvironment): { value: string; ref: string | null } {
  const definition = DEFINITIONS[providerId];
  if (providerId === 'qwen') {
    let hostname = '';
    try { hostname = new URL(endpoint).hostname.toLowerCase(); } catch { /* endpoint validation reports malformed URLs */ }
    const hostKey = hostname === 'together.ai' || hostname.endsWith('.together.ai')
      || hostname === 'together.xyz' || hostname.endsWith('.together.xyz') ? 'TOGETHER_API_KEY'
      : hostname === 'openrouter.ai' || hostname.endsWith('.openrouter.ai') ? 'OPENROUTER_API_KEY'
        : hostname === 'dashscope-intl.aliyuncs.com' || hostname.endsWith('.dashscope-intl.aliyuncs.com')
          || hostname === 'dashscope.aliyuncs.com' || hostname.endsWith('.dashscope.aliyuncs.com')
          || hostname === 'maas.aliyuncs.com' || hostname.endsWith('.maas.aliyuncs.com') ? 'DASHSCOPE_API_KEY'
          : hostname === 'siliconflow.com' || hostname.endsWith('.siliconflow.com')
            || hostname === 'siliconflow.cn' || hostname.endsWith('.siliconflow.cn') ? 'SILICONFLOW_API_KEY'
            : null;
    if (hostKey && env[hostKey]?.trim()) return { value: env[hostKey]!.trim(), ref: hostKey };
  }
  const direct = definition.credentialEnv ? env[definition.credentialEnv]?.trim() : '';
  if (direct) return { value: direct, ref: definition.credentialEnv };
  const fallback = definition.credentialFallbackEnv ? env[definition.credentialFallbackEnv]?.trim() : '';
  if (fallback) return { value: fallback, ref: definition.credentialFallbackEnv ?? null };
  if (['openai', 'nvidia', 'qwen'].includes(providerId)
      && endpoint === env.LM_STUDIO_URL?.trim()
      && env.LM_STUDIO_API_KEY?.trim()) {
    return { value: env.LM_STUDIO_API_KEY.trim(), ref: 'LM_STUDIO_API_KEY' };
  }
  return { value: '', ref: definition.credentialEnv };
}

/**
 * Ollama reports untagged pulls with an explicit :latest tag. Accept that
 * documented default-tag equivalence only when the configured model omitted
 * a tag; explicit tags and digests must still match exactly.
 */
export function isOllamaModelAvailable(requestedModel: string, availableModels: readonly string[]): boolean {
  const requested = requestedModel.trim();
  if (!requested) return false;
  if (availableModels.includes(requested)) return true;
  if (requested.includes(':') || requested.includes('@')) return false;
  return availableModels.includes(requested + ':latest');
}

export function isLocalOllamaEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    const hostname = parsed.hostname.toLowerCase();
    if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname)) return true;
    return parsed.protocol === 'http:'
      && ['host.docker.internal', 'ollama'].includes(hostname)
      && parsed.port === '11434'
      && ['', '/', '/v1', '/v1/'].includes(parsed.pathname);
  } catch { return false; }
}

function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const hostname = new URL(endpoint).hostname.toLowerCase();
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
  } catch { return false; }
}

function validateEndpoint(providerId: ProviderId, endpoint: string): string {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error('Invalid endpoint configured for provider ' + providerId + '.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (providerId === 'ezkielyna' && (hostname !== 'api.ezkielyna.store' || !['/v1', '/v1/'].includes(parsed.pathname))) {
    throw new Error('Ezkielyna provider endpoint must use the verified API host and /v1 path.');
  }
  if (providerId === 'orca' && (hostname !== 'api.orcarouter.ai' || !['/v1', '/v1/'].includes(parsed.pathname))) {
    throw new Error('OrcaCyber provider endpoint must use the verified OrcaRouter API host and /v1 path.');
  }
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
  const allowLoopback = DEFINITIONS[providerId].allowLoopbackHttp === true;
  const dockerOllamaHost = providerId === 'ollama'
    && parsed.protocol === 'http:'
    && ['host.docker.internal', 'ollama'].includes(hostname)
    && parsed.port === '11434'
    && ['', '/', '/v1', '/v1/'].includes(parsed.pathname);
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.protocol !== 'https:' && !(allowLoopback && loopback) && !dockerOllamaHost)
  ) {
    throw new Error('Provider ' + providerId + ' endpoint must use HTTPS, except for explicitly supported loopback adapters or the Ollama Docker host or service alias, and cannot contain credentials, query strings, or fragments.');
  }
  return parsed.toString().replace(/\/$/, '');
}

export function getProviderRegistryEntry(
  providerId: ProviderId,
  env: ProviderEnvironment = process.env,
): ProviderRegistryEntry {
  const definition = DEFINITIONS[providerId];
  const endpoint = providerEndpoint(providerId, env);
  const modelAllowlist = providerModels(providerId, env);
  const genericKeyName = env.NODE_ENV === 'production' ? 'RYANAI_PROD_MODEL_KEY' : 'RYANAI_DEV_MODEL_KEY';
  const selectedCredential = providerCredential(providerId, endpoint, env);
  const genericKeySelected = providerId !== 'orca'
    && env.RYANAI_MODEL_PROVIDER?.trim().toLowerCase() === providerId
    && Boolean(env[genericKeyName]?.trim());
  const configured = providerId === 'ollama'
    ? modelAllowlist.length > 0 && (isLocalOllamaEndpoint(endpoint) || Boolean(selectedCredential.value))
    : providerId === 'orca' || providerId === 'ezkielyna'
      ? modelAllowlist.length > 0 && Boolean(selectedCredential.value)
      : Boolean(selectedCredential.value || genericKeySelected);

  return {
    providerId,
    adapter: definition.adapter,
    endpoint,
    credentialRef: selectedCredential.value
      ? selectedCredential.ref
      : genericKeySelected
        ? genericKeyName
        : providerId === 'ollama' && isLocalOllamaEndpoint(endpoint)
          ? null
          : selectedCredential.ref,
    configured,
    modelAllowlist,
  };
}

export function listProviderRegistry(
  env: ProviderEnvironment = process.env,
): ProviderRegistryEntry[] {
  return (Object.keys(DEFINITIONS) as ProviderId[])
    .map((providerId) => getProviderRegistryEntry(providerId, env));
}

export interface ResolvedProviderRuntime {
  providerId: ProviderId;
  adapter: ProviderAdapter;
  endpoint: string;
  model: string;
  /** Server-side only. Never serialize or return this value to clients or MCP. */
  credential: string | null;
}

/**
 * Resolve a server-side provider runtime after the caller has completed
 * authentication and Gen-X authorization. The returned credential is secret.
 */
export function resolveProviderRuntime(
  providerId: ProviderId,
  model: string,
  env: ProviderEnvironment = process.env,
): ResolvedProviderRuntime {
  const definition = DEFINITIONS[providerId];
  if (!definition) throw new Error('Unsupported provider.');
  const modelAllowlist = providerModels(providerId, env);
  if (!model || !modelAllowlist.includes(model)) {
    throw new Error('The requested model is not allowlisted for provider ' + providerId + '.');
  }

  const endpoint = providerEndpoint(providerId, env);
  const genericKeyName = env.NODE_ENV === 'production' ? 'RYANAI_PROD_MODEL_KEY' : 'RYANAI_DEV_MODEL_KEY';
  const genericKey = providerId !== 'orca' && env.RYANAI_MODEL_PROVIDER?.trim().toLowerCase() === providerId
    ? env[genericKeyName]?.trim() || null
    : null;
  const selectedCredential = providerCredential(providerId, endpoint, env);
  const credential = selectedCredential.value || genericKey || null;
  const localUnauthenticated = providerId === 'ollama'
    ? isLocalOllamaEndpoint(endpoint)
    : definition.allowLoopbackHttp === true && isLoopbackEndpoint(endpoint);
  if (!localUnauthenticated && !credential) {
    throw new Error('Provider ' + providerId + ' is unconfigured; no provider request was made.');
  }

  return { providerId, adapter: definition.adapter, endpoint, model, credential };
}
