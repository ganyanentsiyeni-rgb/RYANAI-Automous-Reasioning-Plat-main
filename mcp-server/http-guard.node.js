import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPrincipalRateLimiter,
  extractBearerToken,
  MCP_HTTP_MAX_REQUEST_BODY_BYTES,
  MCP_HTTP_RATE_LIMIT,
  MCP_HTTP_RATE_WINDOW_MS,
} from './http-guard.js';

test('MCP HTTP body limit is one MiB', () => {
  assert.equal(MCP_HTTP_MAX_REQUEST_BODY_BYTES, 1024 * 1024);
});

test('principal limiter permits the configured number then returns retry-after', () => {
  let now = 10_000;
  const allow = createPrincipalRateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
  assert.equal(allow('user-1').allowed, true);
  assert.equal(allow('user-1').allowed, true);
  assert.deepEqual(allow('user-1'), { allowed: false, retryAfterSeconds: 60 });
  assert.equal(allow('user-2').allowed, true);
  now += 60_000;
  assert.equal(allow('user-1').allowed, true);
});

test('principal limiter rejects empty identities and bounds tracked principals', () => {
  let now = 1_000;
  const allow = createPrincipalRateLimiter({ limit: 1, windowMs: 60_000, maxPrincipals: 1, now: () => now });
  assert.equal(allow('').allowed, false);
  assert.equal(allow('user-1').allowed, true);
  assert.equal(allow('user-2').allowed, false);
  now += 60_000;
  assert.equal(allow('user-2').allowed, true);
});

test('production limiter defaults are aligned with the transport contract', () => {
  assert.equal(MCP_HTTP_RATE_LIMIT, 120);
  assert.equal(MCP_HTTP_RATE_WINDOW_MS, 60_000);
});

test('bearer extraction accepts JWT-safe characters including s and rejects whitespace', () => {
  assert.equal(extractBearerToken('Bearer abc.signed.token_123-'), 'abc.signed.token_123-');
  assert.equal(extractBearerToken('bearer abcdef'), 'abcdef');
  assert.equal(extractBearerToken('Bearer token with-space'), undefined);
  assert.equal(extractBearerToken('Basic abcdef'), undefined);
  assert.equal(extractBearerToken(undefined), undefined);
});
