export const PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS = 20_000;
export const PROVIDER_HEALTH_MIN_TIMEOUT_MS = 1_000;
export const PROVIDER_HEALTH_MAX_TIMEOUT_MS = 120_000;

/**
 * Per-provider health probe deadline. Local models such as Ollama can need
 * longer than the default on a cold model load, so operators may raise it with
 * PROVIDER_HEALTH_TIMEOUT_MS. Blank or non-integer values fall back to the
 * default, and out-of-range values are clamped. A raised deadline changes only
 * how long a probe waits. It does not mark a provider healthy.
 */
export function resolveProviderHealthTimeoutMs(
  env: Record<string, string | undefined> = {},
): number {
  const raw = env.PROVIDER_HEALTH_TIMEOUT_MS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS;
  const value = Number(raw);
  return Math.min(PROVIDER_HEALTH_MAX_TIMEOUT_MS, Math.max(PROVIDER_HEALTH_MIN_TIMEOUT_MS, value));
}
