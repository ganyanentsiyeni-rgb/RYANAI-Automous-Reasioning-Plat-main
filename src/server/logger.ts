import { FastifyServerOptions } from 'fastify';

const isDevelopment = process.env.NODE_ENV === 'development';

// Staging and production use the same structured, redacting logger configuration.
export const loggerConfig: FastifyServerOptions['logger'] = !isDevelopment
  ? {
      level: process.env.LOG_LEVEL || 'info',
      // Redact entire request bodies and sensitive headers before structured log output.
      // Application code must still use an explicit safe-field allowlist for other log events.
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["set-cookie"]',
          'req.headers["x-api-key"]',
          'req.headers["x-twilio-signature"]',
          'req.headers["x-slack-signature"]',
          'req.body',
          'body',
          'password',
          '*.password',
          '*.accessToken',
          '*.refreshToken',
          '*.apiKey',
          '*.secret',
          '*.connectionString',
        ],
        censor: '[REDACTED]',
      },
      serializers: {
        req(request) {
          return {
            method: request.method,
            // Use Fastify's registered route template, never a raw URL that may
            // contain query-string values or user-controlled path identifiers.
            url: request.routeOptions?.url || '[ROUTE_UNKNOWN]',
          };
        },
      },
    }
  : {
      level: 'debug',
      transport: {
        target: 'pino-pretty',
        options: {
          translateTime: 'HH:MM:ss Z',
          ignore: 'pid,hostname',
        },
      },
    };
