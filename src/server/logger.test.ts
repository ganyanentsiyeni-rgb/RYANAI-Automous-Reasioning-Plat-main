import { describe, expect, it } from 'vitest';
import { loggerConfig } from './logger.js';

type ProductionLoggerConfig = {
  redact: { paths: string[]; censor: string };
  serializers: {
    req: (request: {
      method: string;
      url: string;
      ip: string;
      query: Record<string, string>;
      params: Record<string, string>;
      routeOptions: { url: string };
    }) => Record<string, unknown>;
  };
};

const config = loggerConfig as unknown as ProductionLoggerConfig;

describe('production request logging privacy boundary', () => {
  it('logs only the HTTP method and registered route template', () => {
    const serialized = config.serializers.req({
      method: 'POST',
      url: '/api/users/private-id?email=person%40example.com&token=secret',
      ip: '203.0.113.10',
      query: { email: 'person@example.com', token: 'secret' },
      params: { userId: 'private-id' },
      routeOptions: { url: '/api/users/:userId' },
    });

    expect(serialized).toEqual({
      method: 'POST',
      url: '/api/users/:userId',
    });
    expect(JSON.stringify(serialized)).not.toContain('person@example.com');
    expect(JSON.stringify(serialized)).not.toContain('203.0.113.10');
    expect(JSON.stringify(serialized)).not.toContain('private-id');
    expect(JSON.stringify(serialized)).not.toContain('secret');
  });

  it('fails closed to a constant route label when route metadata is unavailable', () => {
    const serialized = config.serializers.req({
      method: 'GET',
      url: '/users/private-id?email=person%40example.com',
      ip: '203.0.113.10',
      query: { email: 'person@example.com' },
      params: { userId: 'private-id' },
      routeOptions: { url: '' },
    });

    expect(serialized).toEqual({
      method: 'GET',
      url: '[ROUTE_UNKNOWN]',
    });
  });

  it('redacts request bodies and credential-bearing headers', () => {
    const paths = new Set(config.redact.paths);
    for (const path of [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["set-cookie"]',
      'req.headers["x-api-key"]',
      'req.headers["x-twilio-signature"]',
      'req.headers["x-slack-signature"]',
      'req.body',
      'body',
    ]) {
      expect(paths.has(path), `missing redaction path: ${path}`).toBe(true);
    }
    expect(config.redact.censor).toBe('[REDACTED]');
  });
});
