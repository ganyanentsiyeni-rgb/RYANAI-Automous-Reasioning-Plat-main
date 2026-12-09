import { validateFrontendEnvironment } from '@/config/frontendEnv';

const frontendEnvironment = validateFrontendEnvironment(
  import.meta.env as Record<string, string | boolean | undefined>,
  import.meta.env.MODE,
);

const configuredApiBaseUrl =
  frontendEnvironment.apiBaseUrl ||
  import.meta.env.VITE_API_URL?.trim();

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost'
    || normalized === '::1'
    || normalized === '[::1]'
    || /^127(?:\.\d{1,3}){3}$/.test(normalized);
}

/** Preserve same-origin API paths; normalize absolute development URLs only. */
export function normalizeApiBaseUrl(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return undefined;
    return trimmed.replace(/\/+$/, '') || '/';
  }
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }

  let protocol = 'https';
  try {
    const candidate = new URL(`http://${trimmed}`);
    if (isLoopbackHostname(candidate.hostname)) protocol = 'http';
  } catch {
    // Preserve the secure default; URL consumers report malformed configuration.
  }
  return `${protocol}://${trimmed}`.replace(/\/+$/, '');
}

/** Route loopback development APIs through the frontend proxy; preserve Netlify paths. */
export function resolveApiBaseUrl(
  configuredValue: string | undefined,
  isDevelopment: boolean,
  browserOrigin?: string,
): string {
  const normalized = normalizeApiBaseUrl(configuredValue);
  if (normalized?.startsWith('/')) return normalized;

  if (isDevelopment && normalized && browserOrigin) {
    try {
      if (isLoopbackHostname(new URL(normalized).hostname)) return browserOrigin;
    } catch {
      // Preserve the configured value below; callers surface invalid URLs.
    }
  }
  return normalized || browserOrigin || '';
}

export const API_BASE_URL = resolveApiBaseUrl(
  configuredApiBaseUrl,
  import.meta.env.DEV,
  typeof window === 'undefined' ? undefined : window.location.origin,
);

export const COMMS_API_BASE_URL = resolveApiBaseUrl(
  frontendEnvironment.commsBaseUrl || configuredApiBaseUrl,
  import.meta.env.DEV,
  typeof window === 'undefined' ? undefined : window.location.origin,
);
