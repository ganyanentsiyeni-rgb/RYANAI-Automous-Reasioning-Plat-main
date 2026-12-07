import { supabase } from './supabase';
import { API_BASE_URL } from './apiBaseUrl';

/**
 * Send a current session only to our configured API, never an arbitrary URL.
 * Targets must have the configured origin and a /api/ path.
 * Relative URLs resolve against that API. Overrides Authorization, omits cookies, and
 * rejects redirects. Returns the fetch Response even for unsuccessful HTTP statuses.
 * Invalid URLs, disallowed targets, missing configuration/session, session lookup
 * failures, and fetch failures reject the request.
 */
export async function authenticatedFetch(
  input: string,
  init: RequestInit = {},
  expectedUserId?: string,
  baseUrl: string | undefined = API_BASE_URL,
) {
  if (!baseUrl) {
    throw new Error('API base URL is not configured for this runtime.');
  }
  const api = new URL(baseUrl);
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
