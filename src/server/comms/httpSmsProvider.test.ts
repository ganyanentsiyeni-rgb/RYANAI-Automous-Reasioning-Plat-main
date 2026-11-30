import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { HttpSmsProvider } from './httpSmsProvider.js';

describe('HttpSmsProvider', () => {
  it('maps provider webhook events to RyanAI delivery states', () => {
    expect(HttpSmsProvider.mapDeliveryState('message.phone.sent')).toBe('sent');
    expect(HttpSmsProvider.mapDeliveryState('message.phone.delivered')).toBe('delivered');
    expect(HttpSmsProvider.mapDeliveryState('message.send.failed')).toBe('failed');
    expect(HttpSmsProvider.mapDeliveryState('message.send.expired')).toBe('failed');
    expect(HttpSmsProvider.mapDeliveryState('phone.heartbeat.offline')).toBeNull();
  });

  it('verifies HS256 webhook authorization with the configured signing key', () => {
    const key = 'test-http-sms-signing-key';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(JSON.stringify({ sub: 'httpsms', nbf: now - 5, exp: now + 300 })).toString('base64url');
    const signature = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
    const token = `${header}.${payload}.${signature}`;

    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    expect(provider.verifyWebhookAuthorization(`Bearer ${token}`)).toBe(true);
    expect(provider.verifyWebhookAuthorization(`Bearer ${token.slice(0, -1)}x`)).toBe(false);
  });

  it('rejects expired and not-yet-valid webhook tokens', () => {
    const key = 'test-http-sms-signing-key';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const sign = (payload: Record<string, unknown>) => {
      const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const signature = createHmac('sha256', key).update(`${header}.${encodedPayload}`).digest('base64url');
      return `Bearer ${header}.${encodedPayload}.${signature}`;
    };
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    const now = Math.floor(Date.now() / 1000);
    expect(provider.verifyWebhookAuthorization(sign({ nbf: now - 10, exp: now - 1 }))).toBe(false);
    expect(provider.verifyWebhookAuthorization(sign({ nbf: now + 30, exp: now + 300 }))).toBe(false);
  });

  it('rejects a token without required temporal claims', () => {
    const key = 'test-http-sms-signing-key';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'httpsms' })).toString('base64url');
    const signature = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    expect(provider.verifyWebhookAuthorization(`Bearer ${header}.${payload}.${signature}`)).toBe(false);
  });

  it('rejects an unsigned webhook payload', () => {
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: 'secret' });
    expect(() => provider.parseWebhook('message.phone.received', {
      id: 'event-1',
      data: { contact: '+27821234567', content: 'hello' },
    }, undefined)).toThrow('Invalid httpSMS webhook authorization.');
  });
});
