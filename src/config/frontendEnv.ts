export interface FrontendEnvironment {
  apiBaseUrl: string;
  commsBaseUrl?: string;
  appEnvironment: 'development' | 'staging' | 'production';
}

const SAFE_PUBLIC_KEY_NAMES = new Set([
  'VITE_SUPABASE_ANON_KEY',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
]);

const SECRET_NAME_PATTERN =
  /(SECRET|SERVICE[_-]?ROLE|PRIVATE[_-]?KEY|PASSWORD|DATABASE_URL|DIRECT_URL|REDIS_URL|AUTH[_-]?TOKEN|ACCESS[_-]?TOKEN|OPENAI_API_KEY|ANTHROPIC_API_KEY|TWILIO_AUTH_TOKEN|API[_-]?KEY)/i;

function normalizeSameOriginApiPath(value: string, name: string): string {
  const path = value.trim().replace(/\/+$/, '');
  let normalizedPath = '';
  try {
    normalizedPath = new URL(path, 'https://ryanai.invalid').pathname;
  } catch {
    // The explicit path checks below produce the public configuration error.
  }
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#')
    || path.includes('\\') || normalizedPath !== path
    || (path !== '/api' && !path.startsWith('/api/'))) {
    throw new Error('[CONFIG ERROR] ' + name + ' must be a same-origin /api path for Netlify.');
  }
  return path;
}

function normalizeSameOriginApiPath(value: string, name: string): string {
  const path = value.trim().replace(/\/+$/, '');
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#')
    || (path !== '/api' && !path.startsWith('/api/'))) {
    throw new Error('[CONFIG ERROR] ' + name + ' must be a same-origin /api path for Netlify.');
  }
  return path;
}

/**
 * Validate browser-visible values. Hosted builds use same-origin Netlify API
 * paths; server credentials and cross-origin API endpoints never enter Vite.
 */
/** Hosted browser traffic is same-origin; server credentials never enter Vite. */
export function validateFrontendEnvironment(
  values: Record<string, string | boolean | undefined>,
  mode: string,
): FrontendEnvironment {
  const exposedSecretNames = Object.keys(values).filter((key) =>
    key.startsWith('VITE_')
    && SECRET_NAME_PATTERN.test(key)
    && !SAFE_PUBLIC_KEY_NAMES.has(key),
  );

  if (exposedSecretNames.length > 0) {
    throw new Error(
      '[SECURITY GATE FAILURE] Server-only credentials must never use VITE_* names: '
      + exposedSecretNames.sort().join(', '),
    );
  }

  const configuredEnvironment = String(values.VITE_APP_ENV ?? '').trim().toLowerCase();
  const appEnvironment = configuredEnvironment === 'staging' || mode === 'staging'
    ? 'staging'
    : configuredEnvironment === 'production' || mode === 'production'
      ? 'production'
      : 'development';
  const hostedDeployment = appEnvironment !== 'development';

  const configuredApiUrl = String(
    values.VITE_API_BASE_URL || values.VITE_API_URL || (hostedDeployment ? '/api' : ''),
  ).trim();
  const configuredCommsUrl = String(
    values.VITE_COMMS_BASE_URL || (hostedDeployment ? '/api/comms' : ''),
  ).trim();

  let apiBaseUrl = '';
  if (configuredApiUrl) {
    if (configuredApiUrl.startsWith('/')) {
      apiBaseUrl = normalizeSameOriginApiPath(configuredApiUrl, 'VITE_API_BASE_URL');
    } else {
      if (hostedDeployment) {
        throw new Error('[SECURITY GATE FAILURE] Hosted API traffic must use the same-origin Netlify /api path.');
      }
      let apiUrl: URL;
      try {
        apiUrl = new URL(configuredApiUrl);
      } catch {
        throw new Error('[CONFIG ERROR] VITE_API_BASE_URL must be an HTTP(S) URL or a same-origin /api path.');
      }
      if (!['http:', 'https:'].includes(apiUrl.protocol)) {
        throw new Error('[CONFIG ERROR] VITE_API_BASE_URL must use HTTP or HTTPS.');
      }
      if (apiUrl.username || apiUrl.password) {
        throw new Error('[SECURITY GATE FAILURE] API URLs must not contain embedded credentials.');
      }
      if (isLoopbackHostname(apiUrl.hostname) && apiEnvironmentIsHosted(appEnvironment)) {
        throw new Error('[DEPLOY GATE FAILURE] Loopback API endpoints are forbidden in staging/production builds.');
      }
      apiBaseUrl = configuredApiUrl.replace(/\/+$/, '');
    }
  }

  let commsBaseUrl: string | undefined;
  if (configuredCommsUrl) {
    if (configuredCommsUrl.startsWith('/')) {
      commsBaseUrl = normalizeSameOriginApiPath(configuredCommsUrl, 'VITE_COMMS_BASE_URL');
    } else {
      if (hostedDeployment) {
        throw new Error('[SECURITY GATE FAILURE] Hosted Comms traffic must use the same-origin Netlify /api path.');
      }
      let commsUrl: URL;
      try {
        commsUrl = new URL(configuredCommsUrl);
      } catch {
        throw new Error('[CONFIG ERROR] VITE_COMMS_BASE_URL must be an HTTP(S) URL or a same-origin /api path.');
      }
      if (!['http:', 'https:'].includes(commsUrl.protocol)) {
        throw new Error('[CONFIG ERROR] VITE_COMMS_BASE_URL must use HTTP or HTTPS.');
      }
      if (commsUrl.username || commsUrl.password) {
        throw new Error('[SECURITY GATE FAILURE] Comms URLs must not contain embedded credentials.');
      }
      commsBaseUrl = configuredCommsUrl.replace(/\/+$/, '');
    }
  }

  return { apiBaseUrl, commsBaseUrl, appEnvironment };
}

function apiEnvironmentIsHosted(environment: FrontendEnvironment['appEnvironment']): boolean {
  return environment === 'staging' || environment === 'production';
}
