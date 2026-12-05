export type ProviderHealthStatus =
  | 'HEALTHY'
  | 'DEGRADED'
  | 'CONFIG_ERROR'
  | 'UNAVAILABLE'
  | 'UNVERIFIED';

export interface ProviderHealthAssessment {
  credentialConfigured: boolean;
  responseValidated: boolean;
  diagnostic?: string | null;
}

/**
 * Normalize probe outcomes without treating a configured key as proof of access.
 * Diagnostics are already sanitized by the provider probe before classification.
 */
export function normalizeProviderHealthStatus(
  assessment: ProviderHealthAssessment,
): ProviderHealthStatus {
  if (!assessment.credentialConfigured) return 'CONFIG_ERROR';
  if (assessment.responseValidated) return 'HEALTHY';

  const diagnostic = assessment.diagnostic ?? '';
  if (/HTTP (401|403|404)|credential is missing|configuration is invalid|model configuration is missing/i.test(diagnostic)) {
    return 'CONFIG_ERROR';
  }
  if (/HTTP (429|5\d\d)|rate limit|quota reached|server error/i.test(diagnostic)) {
    return 'DEGRADED';
  }
  if (/transport failed|network request failed|outbound DNS|connectivity|endpoint DNS\/TLS/i.test(diagnostic)) {
    return 'UNAVAILABLE';
  }
  return 'UNVERIFIED';
}
