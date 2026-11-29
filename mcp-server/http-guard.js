export const MCP_HTTP_MAX_REQUEST_BODY_BYTES = 1024 * 1024;
export const MCP_HTTP_RATE_LIMIT = 120;
export const MCP_HTTP_RATE_WINDOW_MS = 60_000;
const MAX_PRINCIPALS = 10_000;

/**
 * Fixed-window limiter keyed only by the verified delegated subject.
 * It deliberately does not trust X-Forwarded-For or other client IP headers.
 * The bounded in-memory map is process-local; use an edge/shared limiter if
 * deployment-wide enforcement across multiple replicas is required.
 */
export function createPrincipalRateLimiter({
  limit = MCP_HTTP_RATE_LIMIT,
  windowMs = MCP_HTTP_RATE_WINDOW_MS,
  maxPrincipals = MAX_PRINCIPALS,
  now = Date.now,
} = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
  if (!Number.isFinite(windowMs) || windowMs < 1) throw new RangeError('windowMs must be positive');
  if (!Number.isInteger(maxPrincipals) || maxPrincipals < 1) throw new RangeError('maxPrincipals must be a positive integer');

  const windows = new Map();
  let calls = 0;

  return function allowPrincipal(principal) {
    if (typeof principal !== 'string' || !principal.trim()) {
      return { allowed: false, retryAfterSeconds: Math.ceil(windowMs / 1000) };
    }

    const timestamp = now();
    let entry = windows.get(principal);
    if (!entry || timestamp - entry.startedAt >= windowMs || timestamp < entry.startedAt) {
      if (!entry && windows.size >= maxPrincipals) {
        for (const [key, value] of windows) {
          if (timestamp - value.startedAt >= windowMs || timestamp < value.startedAt) windows.delete(key);
        }
        if (windows.size >= maxPrincipals) {
          return { allowed: false, retryAfterSeconds: Math.ceil(windowMs / 1000) };
        }
      }
      entry = { startedAt: timestamp, count: 0 };
      windows.set(principal, entry);
    }

    calls += 1;
    if (calls % 256 === 0) {
      for (const [key, value] of windows) {
        if (timestamp - value.startedAt >= windowMs || timestamp < value.startedAt) windows.delete(key);
      }
    }

    if (entry.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.startedAt + windowMs - timestamp) / 1000)),
      };
    }
    entry.count += 1;
    return { allowed: true, remaining: limit - entry.count };
  };
}

/** Extract a single RFC-style Bearer credential without accepting whitespace. */
export function extractBearerToken(authorization) {
  return typeof authorization === 'string'
    ? /^Bearer ([^\s]+)$/i.exec(authorization)?.[1]
    : undefined;
}
