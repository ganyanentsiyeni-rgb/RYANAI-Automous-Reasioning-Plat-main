import { performance } from 'node:perf_hooks';

export type ProviderHealthStatus = 'healthy' | 'degraded' | 'unavailable' | 'not_probed';

export interface ProviderHealthProbeResult {
  status: Exclude<ProviderHealthStatus, 'not_probed'>;
  checkedAt: string;
  latencyMs: number;
  safeNote: string;
}

type FetchLike = typeof fetch;

const REQUEST_TIMEOUT_MS = 10_000;

type ProbeConfig = {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
};

const PROBE_CONFIGS: Record<string, ProbeConfig> = {
  'google-calendar': {
    url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1',
  },
  gmail: { url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile' },
  'microsoft-365-calendar': { url: 'https://graph.microsoft.com/v1.0/me?$select=id' },
  github: {
    url: 'https://api.github.com/user',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  },
  slack: {
    url: 'https://slack.com/api/auth.test',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  },
  notion: {
    url: 'https://api.notion.com/v1/search?page_size=1',
    headers: { 'Notion-Version': '2022-06-28' },
  },
  asana: { url: 'https://app.asana.com/api/1.0/projects?limit=1' },
  linear: {
    url: 'https://api.linear.app/graphql',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'query RyanAIHealthProbe { viewer { id } }' }),
  },
};

function classifyResponse(status: number): { status: Exclude<ProviderHealthStatus, 'not_probed'>; safeNote: string } {
  if (status >= 200 && status < 300) return { status: 'healthy', safeNote: 'Authenticated provider probe succeeded.' };
  if (status === 401 || status === 403) return { status: 'unavailable', safeNote: 'Provider rejected the stored authorization.' };
  if (status === 408 || status === 429 || status >= 500) return { status: 'degraded', safeNote: 'Provider returned a transient health-check failure.' };
  return { status: 'unavailable', safeNote: 'Provider rejected the authenticated health probe.' };
}

export async function probeAuthenticatedProvider(
  providerId: string,
  accessToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<ProviderHealthProbeResult> {
  const config = PROBE_CONFIGS[providerId];
  if (!config) throw new Error('Authenticated health probe is not supported for this provider.');

  const started = performance.now();
  const checkedAt = new Date().toISOString();

  try {
    const response = await fetchImpl(config.url, {
      method: config.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer ' + accessToken,
        ...config.headers,
      },
      ...(config.body ? { body: config.body } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    let result = classifyResponse(response.status);
    if (response.ok && (providerId === 'slack' || providerId === 'linear')) {
      const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
      const valid = providerId === 'slack'
        ? payload?.ok === true
        : Array.isArray(payload?.errors) ? payload.errors.length === 0
          && Boolean((payload.data as Record<string, unknown> | undefined)?.viewer)
          : Boolean((payload?.data as Record<string, unknown> | undefined)?.viewer);
      if (!valid) result = { status: 'unavailable', safeNote: 'Provider rejected the authenticated health probe.' };
    }
    return {
      ...result,
      checkedAt,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
    };
  } catch {
    return {
      status: 'unavailable',
      checkedAt,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      safeNote: 'Provider health probe failed before an HTTP response.',
    };
  }
}

export interface StoredProviderHealthEvidence {
  status: ProviderHealthStatus;
  checkedAt: string | null;
  latencyMs: number | null;
  safeNote: string | null;
}

export function readStoredProviderHealthEvidence(metadata: unknown): StoredProviderHealthEvidence {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return { status: 'not_probed', checkedAt: null, latencyMs: null, safeNote: null };
  }
  const health = (metadata as Record<string, unknown>).health;
  if (!health || typeof health !== 'object' || Array.isArray(health)) {
    return { status: 'not_probed', checkedAt: null, latencyMs: null, safeNote: null };
  }

  const status = (health as Record<string, unknown>).status;
  const checkedAt = (health as Record<string, unknown>).checkedAt;
  const latencyMs = (health as Record<string, unknown>).latencyMs;
  const safeNote = (health as Record<string, unknown>).safeNote;

  const validStatus: ProviderHealthStatus =
    status === 'healthy' || status === 'degraded' || status === 'unavailable'
      ? status : 'not_probed';

  return {
    status: validStatus,
    checkedAt: typeof checkedAt === 'string' ? checkedAt : null,
    latencyMs: typeof latencyMs === 'number' && Number.isFinite(latencyMs) ? latencyMs : null,
    safeNote: typeof safeNote === 'string' ? safeNote : null,
  };
}
