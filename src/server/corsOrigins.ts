/**
 * Production browser origins must be configured explicitly through the API
 * environment. Do not silently trust a retired hosting-provider hostname.
 * Local development origins are added by the launcher outside production.
 */
export const DEFAULT_CORS_ORIGINS = [] as const;

export function normalizeCorsOrigin(value: string): string | null {
  const candidate = value.trim();
  if (!candidate || candidate === '*') return null;

  const withProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(candidate)
    ? candidate
    : `https://${candidate}`;

  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseCorsOrigins(...values: Array<string | undefined>): Set<string> {
  const origins = new Set<string>(DEFAULT_CORS_ORIGINS);
  for (const value of values) {
    for (const entry of value?.split(',') ?? []) {
      const origin = normalizeCorsOrigin(entry);
      if (origin) origins.add(origin);
    }
  }
  return origins;
}
