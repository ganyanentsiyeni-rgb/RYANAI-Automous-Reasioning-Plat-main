import { listProviderRegistry, type ProviderEnvironment, type ProviderId } from './providerRegistry.js';
import { invokeConfiguredProvider, type ProviderInvocationRequest } from './providerInvocation.js';

export const PROVIDER_HEALTH_CHALLENGE = 'RYANAI_PROVIDER_READY';

export type ProviderHealthStatus = 'HEALTHY' | 'UNCONFIGURED' | 'DEGRADED';

export interface ProviderHealthResult {
  providerId: ProviderId;
  status: ProviderHealthStatus;
  model: string | null;
  latencyMs: number | null;
  checkedAt: string;
  lastError: string | null;
}

/**
 * Executes a bounded, fixed-prompt inference probe for every registered provider.
 * It never reports a provider healthy based on configuration alone and never
 * falls back to another provider. Credentials remain inside the invocation adapter.
 */
export async function probeConfiguredProviders(
  env: ProviderEnvironment = process.env,
  invoke: (request: ProviderInvocationRequest, signal: AbortSignal) => Promise<{ response: string }> = invokeConfiguredProvider,
): Promise<ProviderHealthResult[]> {
  const registry = listProviderRegistry(env);
  const results: ProviderHealthResult[] = [];

  for (const provider of registry) {
    const checkedAt = new Date().toISOString();
    const model = provider.modelAllowlist[0] ?? null;
    if (!provider.configured || !model) {
      results.push({
        providerId: provider.providerId,
        status: 'UNCONFIGURED',
        model,
        latencyMs: null,
        checkedAt,
        lastError: 'Provider credentials, local endpoint, or model allowlist are not configured.',
      });
      continue;
    }

    const startedAt = Date.now();
    try {
      const result = await invoke({
        providerId: provider.providerId,
        model,
        prompt: 'Reply with exactly this text and nothing else: ' + PROVIDER_HEALTH_CHALLENGE,
      }, AbortSignal.timeout(20_000));
      const latencyMs = Date.now() - startedAt;
      if (result.response.trim() !== PROVIDER_HEALTH_CHALLENGE) {
        results.push({
          providerId: provider.providerId, status: 'DEGRADED', model, latencyMs,
          checkedAt, lastError: 'Provider returned an unexpected probe response.',
        });
      } else {
        results.push({
          providerId: provider.providerId, status: 'HEALTHY', model, latencyMs,
          checkedAt, lastError: null,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Provider inference probe failed.';
      results.push({
        providerId: provider.providerId,
        status: 'DEGRADED',
        model,
        latencyMs: Date.now() - startedAt,
        checkedAt,
        lastError: message.slice(0, 300),
      });
    }
  }

  return results;
}
