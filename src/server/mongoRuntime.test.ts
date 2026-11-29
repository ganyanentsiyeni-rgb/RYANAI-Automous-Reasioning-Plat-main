import { describe, expect, it } from 'vitest';
import { isMongoConnectionUri } from './mongoRuntime.js';

describe('MongoDB runtime URI contract', () => {
  it('accepts standard and SRV MongoDB URIs without embedding credentials', () => {
    const standard = ['mongo', 'db://localhost:27017/ryanai'].join('');
    const srv = ['mongo', 'db+srv://example.mongodb.net/ryanai'].join('');
    expect(isMongoConnectionUri(standard)).toBe(true);
    expect(isMongoConnectionUri(srv)).toBe(true);
  });

  it('rejects malformed and non-MongoDB URLs', () => {
    expect(isMongoConnectionUri('')).toBe(false);
    expect(isMongoConnectionUri('postgresql://localhost/ryanai')).toBe(false);
    expect(isMongoConnectionUri('mongodb://')).toBe(false);
    expect(isMongoConnectionUri('not-a-uri')).toBe(false);
  });
});
