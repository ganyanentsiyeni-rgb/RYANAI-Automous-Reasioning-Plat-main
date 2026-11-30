import twilio from 'twilio';
import { describe, expect, it } from 'vitest';
import { TwilioSmsProvider } from './twilioSmsProvider.js';

describe('TwilioSmsProvider', () => {
  it('reports incomplete configuration without claiming provider availability', async () => {
    const provider = new TwilioSmsProvider({
      accountSid: '',
      authToken: '',
      fromNumber: '',
      webhookUrl: '',
    });
    expect(provider.providerId).toBe('twilio');
    expect(provider.isConfigured()).toBe(false);
    await expect(provider.healthCheck()).resolves.toMatchObject({
      configured: false,
      apiReachable: false,
      gatewayState: 'unknown',
    });
  });

  it('normalizes Twilio delivery statuses through the common SMS contract', () => {
    const provider = new TwilioSmsProvider({
      accountSid: 'AC123',
      authToken: 'token',
      fromNumber: '+27821234567',
      webhookUrl: 'https://example.test/api/webhooks/twilio/sms',
    });
    const base = { id: 'SM123', type: 'message.status', data: {} };
    expect(provider.normalizeDeliveryState({ ...base, data: { MessageStatus: 'queued' } })).toBe('accepted');
    expect(provider.normalizeDeliveryState({ ...base, data: { MessageStatus: 'sent' } })).toBe('sent');
    expect(provider.normalizeDeliveryState({ ...base, data: { MessageStatus: 'delivered' } })).toBe('delivered');
    expect(provider.normalizeDeliveryState({ ...base, data: { MessageStatus: 'failed' } })).toBe('failed');
    expect(provider.normalizeDeliveryState({ ...base, data: { MessageStatus: 'undelivered' } })).toBe('undelivered');
    expect(provider.normalizeDeliveryState({ ...base, data: { MessageStatus: 'received' } })).toBeNull();
  });

  it('normalizes provider status from Twilio webhook evidence', () => {
    const provider = new TwilioSmsProvider({
      accountSid: 'AC123',
      authToken: 'token',
      fromNumber: '+27821234567',
      webhookUrl: 'https://example.test/api/webhooks/twilio/sms',
    });
    expect(provider.normalizeProviderStatus({
      id: 'SM123',
      type: 'message.status',
      data: { MessageStatus: 'delivered' },
    })).toBe('delivered');
  });
  it('parses a signed inbound SMS through the common webhook contract', () => {
    const url = 'https://example.test/api/webhooks/twilio/sms';
    const authToken = 'auth-token';
    const provider = new TwilioSmsProvider({
      accountSid: 'AC123',
      authToken,
      fromNumber: '+27821234567',
      webhookUrl: url,
    });
    const payload = {
      MessageSid: 'SM12345678901234567890123456789012',
      AccountSid: 'AC123',
      From: '+27821234568',
      To: '+27821234567',
      Body: 'Hello RyanAI',
    };
    const signature = twilio.getExpectedTwilioSignature(authToken, url, payload);
    const event = provider.parseWebhook('message.received', payload, signature);
    expect(event).toMatchObject({
      id: payload.MessageSid,
      type: 'message.received',
      data: payload,
    });
  });

  it('rejects a correctly signed webhook for a different Twilio account', () => {
    const url = 'https://example.test/api/webhooks/twilio/sms';
    const authToken = 'auth-token';
    const provider = new TwilioSmsProvider({
      accountSid: 'AC_EXPECTED',
      authToken,
      fromNumber: '+27821234567',
      webhookUrl: url,
    });
    const payload = {
      MessageSid: 'SM12345678901234567890123456789012',
      AccountSid: 'AC_OTHER',
      From: '+27821234568',
      To: '+27821234567',
      Body: 'Hello',
    };
    const signature = twilio.getExpectedTwilioSignature(authToken, url, payload);
    expect(provider.verifyWebhook({
      url,
      headers: { 'x-twilio-signature': signature },
      body: payload,
    })).toBe(false);
  });

});
