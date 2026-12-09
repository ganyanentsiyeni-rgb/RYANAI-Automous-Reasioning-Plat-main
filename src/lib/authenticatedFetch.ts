import { supabase } from './supabase';
import { API_BASE_URL, COMMS_API_BASE_URL } from './apiBaseUrl';

/**
 * Send a current session only to our configured API, never an arbitrary URL.
 * Targets must have the configured origin and a /api/ path.
 * Relative URLs resolve against that API. Overrides Authorization, omits cookies, and
 * rejects redirects. Returns the fetch Response even for unsuccessful HTTP statuses.
 * Invalid URLs, disallowed targets, missing configuration/session, session lookup
 * failures, and fetch failures reject the request.
 */
async function authenticatedFetchToBase(
  input: string,
  init: RequestInit = {},
  expectedUserId: string | undefined,
  baseUrl: string | undefined,
) {
  if (!baseUrl) {
    throw new Error('API base URL is not configured for this runtime.');
  }
  const requestOrigin = typeof window === 'undefined' ? undefined : window.location.origin;
  let api: URL;
  try {
    api = new URL(baseUrl, requestOrigin);
  } catch {
    throw new Error('API base URL must be absolute or a same-origin path.');
  }
  const target = new URL(input, api);
  if (target.origin !== api.origin || !target.pathname.startsWith('/api/')) {
    throw new Error('Authenticated requests must target the configured API.');
  }
  if (!supabase)
    throw new Error(
      'Sign-in is unavailable. Please contact your administrator.',
    );
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error('Please sign in to continue.');
  if (expectedUserId && data.session.user.id !== expectedUserId) {
    throw new Error('Your signed-in account changed. Pending offline tasks remain saved for the original account.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${data.session.access_token}`);
  return fetch(target.toString(), {
    ...init,
    headers,
    credentials: 'omit',
    redirect: 'error',
  });
}

/** Send an authenticated request only to the configured RyanAI API origin. */
export function authenticatedFetch(input: string, init: RequestInit = {}, expectedUserId?: string) {
  return authenticatedFetchToBase(input, init, expectedUserId, API_BASE_URL);
}

/** Send an authenticated request only to the separately configured Comms origin. */
export function authenticatedCommsFetch(input: string, init: RequestInit = {}, expectedUserId?: string) {
  return authenticatedFetchToBase(input, init, expectedUserId, COMMS_API_BASE_URL);
}
