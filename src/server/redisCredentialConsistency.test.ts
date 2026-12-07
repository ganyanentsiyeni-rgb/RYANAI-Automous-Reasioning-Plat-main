import { describe, expect, it } from 'vitest';
import {
  assessRedisCredentialConsistency,
  describeRedisCredentialConsistency,
  type RedisCredentialConsistency,
} from './redisCredentialConsistency.js';

const SECRET = 'correct-horse-battery-staple-42';

describe('assessRedisCredentialConsistency', () => {
  it('reports not-configured when REDIS_PASSWORD is absent or blank', () => {
    expect(assessRedisCredentialConsistency(`redis://:${SECRET}@redis.internal:6379`, undefined)).toBe('not-configured');
    expect(assessRedisCredentialConsistency(`redis://:${SECRET}@redis.internal:6379`, '   ')).toBe('not-configured');
  });

  it('reports consistent when the URL password equals REDIS_PASSWORD', () => {
    expect(assessRedisCredentialConsistency(`redis://default:${SECRET}@redis.internal:6379`, SECRET)).toBe('consistent');
    expect(assessRedisCredentialConsistency(`redis://:${SECRET}@redis.internal:6379/0`, SECRET)).toBe('consistent');
  });

  it('ignores trailing whitespace in REDIS_PASSWORD copied from a secret store', () => {
    expect(assessRedisCredentialConsistency(`redis://:${SECRET}@redis.internal:6379`, `${SECRET}\n`)).toBe('consistent');
  });

  it('reports url-missing-password when REDIS_PASSWORD is set but the URL has no password', () => {
    expect(assessRedisCredentialConsistency('redis://redis.internal:6379', SECRET)).toBe('url-missing-password');
    expect(assessRedisCredentialConsistency(undefined, SECRET)).toBe('url-missing-password');
    expect(assessRedisCredentialConsistency('', SECRET)).toBe('url-missing-password');
  });

  it('reports mismatch when the URL password differs from REDIS_PASSWORD', () => {
    expect(assessRedisCredentialConsistency('redis://default:stale-password@redis.internal:6379', SECRET)).toBe('mismatch');
  });

  it('decodes percent-encoded URL passwords before comparing', () => {
    expect(assessRedisCredentialConsistency('redis://:p%40ss%2Fword@redis.internal:6379', 'p@ss/word')).toBe('consistent');
  });

  it('reports invalid-url for an unparseable URL or a broken percent escape, without throwing', () => {
    expect(assessRedisCredentialConsistency('not a url', SECRET)).toBe('invalid-url');
    expect(assessRedisCredentialConsistency('redis://:bad%ZZ@redis.internal:6379', SECRET)).toBe('invalid-url');
  });
});

describe('describeRedisCredentialConsistency', () => {
  const statuses: RedisCredentialConsistency[] = [
    'not-configured',
    'consistent',
    'url-missing-password',
    'mismatch',
    'invalid-url',
  ];

  it('gives an operator-facing description for every status', () => {
    for (const status of statuses) {
      expect(describeRedisCredentialConsistency(status).length).toBeGreaterThan(10);
    }
  });

  it('never embeds credential material in a description', () => {
    for (const status of statuses) {
      expect(describeRedisCredentialConsistency(status)).not.toContain(SECRET);
    }
  });
});
