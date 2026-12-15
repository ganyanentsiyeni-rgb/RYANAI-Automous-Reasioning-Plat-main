/** sessionStorage key that carries a failed OAuth return from the app shell to the sign-in page. */
export const OAUTH_CALLBACK_ERROR_KEY = 'ryanai-oauth-callback-error';

const MAX_MESSAGE_LENGTH = 300;

/**
 * Read the error Supabase places on an OAuth return URL. PKCE returns errors in the query
 * string; some providers and flows return them in the fragment. Hash-router routes such as
 * "#/signin" are app navigation, not OAuth fragments, so they are ignored. Only the error
 * fields are read: access tokens, codes and refresh tokens are never returned.
 */
export function readOAuthCallbackError(location: { search: string; hash: string }): string | null {
  const params = new URLSearchParams(location.search.replace(/^\?/, ''));
  const hash = location.hash.replace(/^#/, '');
  if (!hash.startsWith('/')) {
    new URLSearchParams(hash).forEach((value, key) => {
      if (!params.has(key)) params.set(key, value);
    });
  }

  const text = (params.get('error_description') ?? params.get('error') ?? '').trim();
  if (!text) return null;
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text;
}

/** Keep a callback error across the redirect to the sign-in page. Storage may be blocked; fail quietly. */
export function storeOAuthCallbackError(message: string): void {
  try {
    sessionStorage.setItem(OAUTH_CALLBACK_ERROR_KEY, message);
  } catch {
    // Private or blocked storage: the sign-in page still renders without the reason.
  }
}

/** Read the stored callback error without removing it, so repeated mounts still see it. */
export function peekOAuthCallbackError(): string | null {
  try {
    return sessionStorage.getItem(OAUTH_CALLBACK_ERROR_KEY);
  } catch {
    return null;
  }
}

/** Remove the stored callback error once the sign-in page has shown it. */
export function clearOAuthCallbackError(): void {
  try {
    sessionStorage.removeItem(OAUTH_CALLBACK_ERROR_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
