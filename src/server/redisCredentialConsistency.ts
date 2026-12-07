/**
 * Secret-safe comparison between the password embedded in REDIS_URL and the
 * separate REDIS_PASSWORD setting. Only a status is returned. Neither
 * credential is returned, logged, or echoed in an error, so the result is safe
 * to print at startup. This module is a warning signal only: it never changes
 * how the Redis client connects.
 */
export type RedisCredentialConsistency =
  | 'not-configured'
  | 'consistent'
  | 'url-missing-password'
  | 'mismatch'
  | 'invalid-url';

/** Returns the decoded URL password, undefined when absent, or null when the URL is unusable. */
function embeddedPassword(url: string): string | undefined | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!parsed.password) return undefined;
  try {
    return decodeURIComponent(parsed.password);
  } catch {
    return null;
  }
}

export function assessRedisCredentialConsistency(
  url: string | undefined,
  redisPassword: string | undefined,
): RedisCredentialConsistency {
  const expected = redisPassword?.trim();
  if (!expected) return 'not-configured';

  const trimmedUrl = url?.trim();
  if (!trimmedUrl) return 'url-missing-password';

  const embedded = embeddedPassword(trimmedUrl);
  if (embedded === null) return 'invalid-url';
  if (!embedded) return 'url-missing-password';

  return embedded === expected ? 'consistent' : 'mismatch';
}

const DESCRIPTIONS: Record<RedisCredentialConsistency, string> = {
  'not-configured':
    'Redis credentials: REDIS_PASSWORD is not set, so no password consistency check was performed.',
  consistent:
    'Redis credentials: the password in REDIS_URL matches REDIS_PASSWORD.',
  'url-missing-password':
    'Redis credentials (warning): REDIS_PASSWORD is set but REDIS_URL carries no password; a password-protected Redis will reject the API connection.',
  mismatch:
    'Redis credentials (warning): the password in REDIS_URL differs from REDIS_PASSWORD; update REDIS_URL to the current value. Values are omitted.',
  'invalid-url':
    'Redis credentials (warning): REDIS_URL could not be parsed for a password comparison; verify its format. Values are omitted.',
};

export function describeRedisCredentialConsistency(status: RedisCredentialConsistency): string {
  return DESCRIPTIONS[status];
}
