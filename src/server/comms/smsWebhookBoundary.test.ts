import { createHmac } from 'node:crypto';
import twilio from 'twilio';
import { describe, expect, it } from 'vitest';
import { HttpSmsProvider } from './httpSmsProvider.js';
import { TwilioSmsProvider } from './twilioSmsProvider.js';
import { parseSmsProviderWebhook } from './smsWebhookBoundary.js';

function httpSmsBearer(key: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ nbf: now - 5, exp: now + 300 })).toString('base64url');
  const signature = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
  return `Bearer ${header}.${payload}.${signature}`;
}

describe('shared SMS webhook trust boundary', () => {
  it('normalizes an authenticated httpSMS CloudEvent without changing its native envelope', () => {
    const key = 'http-sms-test-signing-key';
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    const body = {
      id: 'evt-inbound-1',
      type: 'message.phone.received',
      time: new Date().toISOString(),
      data: { message_id: 'sms-in-1', contact: '+27821234567', content: 'Hello RyanAI' },
    };
    const event = parseSmsProviderWebhook(provider, {
      url: '/api/webhooks/httpsms',
      headers: { authorization: httpSmsBearer(key) },
      body,
    }, 'message.phone.received');
    expect(event).toMatchObject({ id: 'evt-inbound-1', type: 'message.phone.received', data: body.data });
  });

  it('normalizes a Twilio signed form payload through the same boundary', () => {
    const url = 'https://example.test/api/webhooks/twilio/sms';
    const authToken = 'twilio-test-auth-token';
    const provider = new TwilioSmsProvider({
      accountSid: 'AC123',
      authToken,
      fromNumber: '+27821234567',
      webhookUrl: url,
    });
    const body = {
      MessageSid: 'SM12345678901234567890123456789012',
      AccountSid: 'AC123',
      From: '+27829876543',
      To: '+27821234567',
      Body: 'Hello RyanAI',
    };
    const signature = twilio.getExpectedTwilioSignature(authToken, url, body);
    const event = parseSmsProviderWebhook(provider, {
      url: '/api/webhooks/twilio/sms',
      headers: { 'x-twilio-signature': signature },
      body,
    }, 'message.received');
    expect(event).toMatchObject({ id: body.MessageSid, type: 'message.received', data: body });
  });

  it('rejects a Twilio signature presented to the httpSMS adapter', () => {
    const url = 'https://example.test/api/webhooks/twilio/sms';
    const authToken = 'twilio-test-auth-token';
    const body = { MessageSid: 'SM12345678901234567890123456789012', Body: 'hello' };
    const signature = twilio.getExpectedTwilioSignature(authToken, url, body);
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: 'different-http-sms-key' });
    expect(() => parseSmsProviderWebhook(provider, {
      url,
      headers: { 'x-twilio-signature': signature },
      body,
    }, 'message.phone.received')).toThrow('Invalid httpsms webhook authorization.');
  });

  it('rejects an httpSMS bearer token presented to the Twilio adapter', () => {
    const key = 'http-sms-test-signing-key';
    const provider = new TwilioSmsProvider({
      accountSid: 'AC123',
      authToken: 'different-twilio-key',
      fromNumber: '+27821234567',
      webhookUrl: 'https://example.test/api/webhooks/twilio/sms',
    });
    expect(() => parseSmsProviderWebhook(provider, {
      url: '/api/webhooks/twilio/sms',
      headers: { authorization: httpSmsBearer(key) },
      body: { MessageSid: 'SM12345678901234567890123456789012', AccountSid: 'AC123' },
    }, 'message.received')).toThrow('Invalid twilio webhook authorization.');
  });
});
