import { isLocalOllamaEndpoint, isOllamaModelAvailable, listProviderRegistry, type ProviderEnvironment, type ProviderId } from './providerRegistry.js';
import { invokeConfiguredProvider, type ProviderInvocationRequest } from './providerInvocation.js';
import { resolveProviderHealthTimeoutMs } from './providerHealthTimeout.js';
import { resolveBrainProviderConfig } from './providerConfig.js';

export const PROVIDER_HEALTH_CHALLENGE = 'RYANAI_PROVIDER_READY';
export const RYANAI_PROVIDER_PROBE_IDS = ['openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'orca', 'ezkielyna'] as const satisfies readonly ProviderId[];

export type ProviderHealthStatus = 'HEALTHY' | 'UNCONFIGURED' | 'DEGRADED';

export interface ProviderHealthResult {
  providerId: ProviderId;
  status: ProviderHealthStatus;
  model: string | null;
  latencyMs: number | null;
  checkedAt: string;
  lastError: string | null;
  endpointReachable?: boolean;
  modelCount?: number;
  modelAvailable?: boolean | null;
}

function safeProbeError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message.includes('authentication') || message.includes('401') || message.includes('403')) {
    return 'Provider authentication was rejected.';
  }
  if (message.includes('rate limit') || message.includes('quota') || message.includes('429')) {
    return 'Provider rate limit or quota was reached.';
  }
  if (message.includes('timeout') || message.includes('timed out') || message.includes('abort')) {
    return 'Provider inference timed out.';
  }
  if (message.includes('unconfigured') || message.includes('not configured')) {
    return 'Provider configuration is incomplete.';
  }
  if (message.includes('temporarily unavailable') || message.includes('5xx') || message.includes('503')) {
    return 'Provider is temporarily unavailable.';
  }
  return 'Provider inference probe failed.';
}

/**
 * Executes one independent challenge inference per configured registry entry.
 * Probes run concurrently with a fixed upper bound (the registry size), have
 * individual hard deadlines, and never invoke the task fallback chain.
 * Error details are normalized so endpoint URLs and transport messages cannot
 * leak through the operations response.
 */
export async function probeConfiguredProviders(
  env: ProviderEnvironment = process.env,
  invoke: (request: ProviderInvocationRequest, signal: AbortSignal) => Promise<{ response: string }> = invokeConfiguredProvider,
  providerIds?: readonly ProviderId[],
  modelOverrides: Partial<Record<ProviderId, string>> = {},
): Promise<ProviderHealthResult[]> {
  const timeoutMs = resolveProviderHealthTimeoutMs(env);
  const registry = listProviderRegistry(env).filter((provider) => !providerIds || providerIds.includes(provider.providerId));
  const results = await Promise.all(registry.map(async (provider): Promise<ProviderHealthResult> => {
    const checkedAt = new Date().toISOString();
    const model = modelOverrides[provider.providerId] ?? provider.modelAllowlist[0] ?? null;
    if (model && !provider.modelAllowlist.includes(model)) {
      return {
        providerId: provider.providerId, status: 'DEGRADED', model,
        latencyMs: null, checkedAt,
        lastError: 'The selected runtime model is not in the provider registry allowlist.',
      };
    }
    const isOllama = provider.providerId === 'ollama';
    const localOllamaEndpoint = isOllama && isLocalOllamaEndpoint(provider.endpoint);
    if (!provider.configured && !localOllamaEndpoint) {
      return {
        providerId: provider.providerId,
        status: 'UNCONFIGURED',
        model,
        latencyMs: null,
        checkedAt,
        lastError: 'Provider credentials, local endpoint, or model allowlist are not configured.',
      };
    }

    if (provider.providerId === 'orca' &&
        (env.ORCA_SECURITY_RESEARCH_APPROVED !== 'true' || env.NODE_ENV === 'production' || env.NODE_ENV === 'staging')) {
      return {
        providerId: provider.providerId, status: 'DEGRADED', model,
        latencyMs: null, checkedAt, lastError: 'OrcaCyber security-research evaluation is not approved for this environment.',
      };
    }
    const runtimeEnvironment = String(env.NODE_ENV ?? '').trim().toLowerCase();
    const ryanaiEnvironment = String(env.RYANAI_ENV ?? '').trim().toLowerCase();
    if (provider.providerId === 'ezkielyna' &&
        (['production', 'staging'].includes(runtimeEnvironment) ||
         ['production', 'staging'].includes(ryanaiEnvironment) ||
         env.EZKIELYNA_EVAL_APPROVED !== 'true')) {
      return {
        providerId: provider.providerId,
        status: 'DEGRADED',
        model,
        latencyMs: null,
        checkedAt,
        lastError: 'Ezkielyna evaluation-only policy blocks probes outside explicitly approved development/evaluation.',
      };
    }

    if (provider.providerId === 'gigachat' &&
        (env.NODE_ENV === 'production' || env.NODE_ENV === 'staging' || env.GIGACHAT_EVAL_APPROVED !== 'true')) {
      return {
        providerId: provider.providerId,
        status: 'DEGRADED',
        model,
        latencyMs: null,
        checkedAt,
        lastError: 'GigaChat evaluation-only policy blocks probes outside explicitly approved development/evaluation.',
      };
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        const error = new Error('Provider inference timed out.');
        controller.abort(error);
        reject(error);
      }, timeoutMs);
    });
    let endpointReachable: boolean | undefined;
    let modelCount: number | undefined;
    let modelAvailable: boolean | null | undefined;
    try {
      if (isOllama) {
        const tagsUrl = new URL('/api/tags', provider.endpoint);
        const tagsHeaders: Record<string, string> = {};
        if (provider.credentialRef && env[provider.credentialRef]?.trim()) {
          tagsHeaders.authorization = 'Bearer ' + env[provider.credentialRef]!.trim();
        }
        const tagsResponse = await Promise.race([
          fetch(tagsUrl, { headers: tagsHeaders, signal: controller.signal }),
          timeout,
        ]);
        if (!tagsResponse.ok) throw new Error('Ollama endpoint returned HTTP ' + tagsResponse.status + '.');
        const tags = await Promise.race([
          tagsResponse.json() as Promise<{ models?: Array<{ name?: unknown }> }>,
          timeout,
        ]);
        const names = Array.isArray(tags.models)
          ? tags.models.flatMap((item) => typeof item?.name === 'string' ? [item.name] : [])
          : [];
        endpointReachable = true;
        modelCount = names.length;
        modelAvailable = model ? isOllamaModelAvailable(model, names) : null;
        if (!model) {
          return {
            providerId: provider.providerId, status: 'UNCONFIGURED', model: null,
            latencyMs: Date.now() - startedAt, checkedAt,
            lastError: 'Ollama is reachable, but no model is explicitly allowlisted.',
            endpointReachable, modelCount, modelAvailable,
          };
        }
        if (!modelAvailable) {
          return {
            providerId: provider.providerId, status: 'DEGRADED', model,
            latencyMs: Date.now() - startedAt, checkedAt,
            lastError: 'The configured Ollama model is not available in the local model list.',
            endpointReachable, modelCount, modelAvailable,
          };
        }
      }

      if (!model) {
        return {
          providerId: provider.providerId,
          status: 'UNCONFIGURED',
          model,
          latencyMs: null,
          checkedAt,
          lastError: 'Provider credentials, local endpoint, or model allowlist are not configured.',
        };
      }

      const invocation = invoke({
        providerId: provider.providerId,
        model,
        prompt: 'Reply with exactly this text and nothing else: ' + PROVIDER_HEALTH_CHALLENGE,
      }, controller.signal);
      // The race enforces the deadline even when a custom adapter ignores AbortSignal.
      const result = await Promise.race([invocation, timeout]);
      const latencyMs = Date.now() - startedAt;
      if (result.response.trim() !== PROVIDER_HEALTH_CHALLENGE) {
        return {
          providerId: provider.providerId, status: 'DEGRADED', model, latencyMs,
          checkedAt, lastError: 'Provider returned an unexpected probe response.',
          ...(endpointReachable === undefined ? {} : { endpointReachable }),
          ...(modelCount === undefined ? {} : { modelCount }),
          ...(modelAvailable === undefined ? {} : { modelAvailable }),
        };
      }
      return {
        providerId: provider.providerId, status: 'HEALTHY', model, latencyMs,
        checkedAt, lastError: null,
        ...(endpointReachable === undefined ? {} : { endpointReachable }),
        ...(modelCount === undefined ? {} : { modelCount }),
        ...(modelAvailable === undefined ? {} : { modelAvailable }),
      };
    } catch (error) {
      return {
        providerId: provider.providerId,
        status: 'DEGRADED',
        model,
        latencyMs: Date.now() - startedAt,
        checkedAt,
        lastError: safeProbeError(error),
        ...(endpointReachable === undefined ? {} : { endpointReachable }),
        ...(modelCount === undefined ? {} : { modelCount }),
        ...(modelAvailable === undefined ? {} : { modelAvailable }),
      };
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }));

  return results;
}


export interface BrainRoleHealthResult {
  brain: 'primary' | 'secondary' | 'logic';
  providerId: ProviderId;
  model: string | null;
  status: ProviderHealthStatus;
  latencyMs: number | null;
  checkedAt: string;
  lastError: string | null;
}

/**
 * Probes the exact provider and model selected by each live brain resolver.
 * A registry provider can be healthy while a brain is not: endpoint/model
 * mismatches are reported as degraded rather than borrowing unrelated health.
 */
function sameProviderEndpoint(left: string, right: string): boolean {
  try {
    const normalize = (value: string) => {
      const url = new URL(value);
      url.pathname = url.pathname.replace(/\/+$/, '') || '/';
      return url.toString().replace(/\/$/, '');
    };
    return normalize(left) === normalize(right);
  } catch {
    return false;
  }
}

export async function probeConfiguredBrainRoles(
  env: ProviderEnvironment = process.env,
  invoke?: (request: ProviderInvocationRequest, signal: AbortSignal) => Promise<{ response: string }>,
): Promise<BrainRoleHealthResult[]> {
  const roles = ['primary', 'secondary', 'logic'] as const;
  const results = await Promise.all(roles.map(async (brain): Promise<BrainRoleHealthResult> => {
    const checkedAt = new Date().toISOString();
    try {
      const config = resolveBrainProviderConfig(brain, env);
      const selector = brain === 'primary'
        ? env.PRIMARY_REASONING_PROVIDER || env.NVIDIA_PROVIDER || 'nvidia'
        : brain === 'secondary'
          ? env.SECONDARY_REASONING_PROVIDER || env.QWEN_PROVIDER || 'qwen'
          : env.LOGIC_REASONING_PROVIDER || env.LOGIC_PROVIDER || 'logic';
      const normalized = selector.trim().toLowerCase();
      const providerId: ProviderId = config.adapter === 'ollama' ? 'ollama'
        : normalized === 'grok' || normalized === 'xai' ? 'xai'
          : brain === 'primary' ? 'nvidia'
            : brain === 'secondary' ? 'qwen' : 'openai';
      const registryEntry = listProviderRegistry(env).find((entry) => entry.providerId === providerId);
      if (!config.model || !registryEntry || !sameProviderEndpoint(registryEntry.endpoint, config.endpoint)) {
        return {
          brain, providerId, model: config.model || null, status: 'DEGRADED',
          latencyMs: null, checkedAt,
          lastError: !config.model
            ? 'The selected brain has no runtime model configured.'
            : 'The selected brain endpoint does not match its provider registry endpoint.',
        };
      }
      const [probe] = await probeConfiguredProviders(
        env, invoke, [providerId], { [providerId]: config.model },
      );
      if (!probe) {
        return { brain, providerId, model: config.model, status: 'UNCONFIGURED', latencyMs: null, checkedAt, lastError: 'No provider probe result was returned.' };
      }
      return {
        brain, providerId, model: config.model, status: probe.status,
        latencyMs: probe.latencyMs, checkedAt: probe.checkedAt, lastError: probe.lastError,
      };
    } catch {
      return {
        brain,
        providerId: brain === 'primary' ? 'nvidia' : brain === 'secondary' ? 'qwen' : 'openai',
        model: null, status: 'DEGRADED', latencyMs: null, checkedAt,
        lastError: 'The selected brain runtime configuration could not be resolved.',
      };
    }
  }));
  return results;
}
