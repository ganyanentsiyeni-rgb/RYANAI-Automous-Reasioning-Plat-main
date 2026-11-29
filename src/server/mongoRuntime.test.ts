import { describe, expect, it } from 'vitest';
import { isMongoConnectionUri } from './mongoRuntime.js';

describe('MongoDB runtime URI contract', () => {
  it('accepts standard and SRV MongoDB URIs without exposing credentials', () => {
    expect(isMongoConnectionUri('mongodb://user:secret@localhost:27017/ryanai')).toBe(true);
    expect(isMongoConnectionUri('mongodb+srv://user:secret@example.mongodb.net/ryanai')).toBe(true);
  });

  it('rejects malformed and non-MongoDB URLs', () => {
    expect(isMongoConnectionUri('')).toBe(false);
    expect(isMongoConnectionUri('postgresql://localhost/ryanai')).toBe(false);
    expect(isMongoConnectionUri('mongodb://')).toBe(false);
    expect(isMongoConnectionUri('not-a-uri')).toBe(false);
  });
});
