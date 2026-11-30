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
});
