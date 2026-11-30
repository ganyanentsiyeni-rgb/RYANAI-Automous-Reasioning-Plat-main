import { afterEach, describe, expect, it, vi } from 'vitest';
import { describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { HttpSmsProvider } from './httpSmsProvider.js';

describe('HttpSmsProvider', () => {
  afterEach(() => {
    HttpSmsProvider.resetHeartbeatForTests();
    vi.unstubAllGlobals();
  });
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
    expect(provider.verifyWebhook({ url: '', headers: { authorization: `Bearer ${token}` }, body: {} })).toBe(true);
    expect(provider.verifyWebhook({ url: '', headers: { authorization: `Bearer ${token.slice(0, -1)}x` }, body: {} })).toBe(false);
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
    expect(provider.verifyWebhook({ url: '', headers: { authorization: sign({ nbf: now - 10, exp: now - 1 }) }, body: {} })).toBe(false);
    expect(provider.verifyWebhook({ url: '', headers: { authorization: sign({ nbf: now + 30, exp: now + 300 }) }, body: {} })).toBe(false);
    expect(provider.verifyWebhookAuthorization(sign({ nbf: now - 10, exp: now - 1 }))).toBe(false);
    expect(provider.verifyWebhookAuthorization(sign({ nbf: now + 30, exp: now + 300 }))).toBe(false);
  });

  it('rejects a token without required temporal claims', () => {
    const key = 'test-http-sms-signing-key';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'httpsms' })).toString('base64url');
    const signature = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    expect(provider.verifyWebhook({ url: '', headers: { authorization: `Bearer ${header}.${payload}.${signature}` }, body: {} })).toBe(false);
    expect(provider.verifyWebhookAuthorization(`Bearer ${header}.${payload}.${signature}`)).toBe(false);
  });


  it('accepts heartbeat events through the authenticated webhook parser', () => {
    const key = 'test-http-sms-signing-key';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    const event = provider.parseWebhook('phone.heartbeat.online', {
      id: 'heartbeat-event-parse',
      type: 'phone.heartbeat.online',
      data: { phone_id: 'phone-1' },
    }, (() => {
      const claims = Buffer.from(JSON.stringify({ nbf: now - 5, exp: now + 300 })).toString('base64url');
      const signed = createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url');
      return `Bearer ${header}.${claims}.${signed}`;
    })());
    expect(event.type).toBe('phone.heartbeat.online');
    expect(event.data).toMatchObject({ phone_id: 'phone-1' });
  });

  it('recognizes and records httpSMS gateway heartbeat events', () => {
    const now = new Date().toISOString();
    const event = {
      id: 'heartbeat-event-1',
      type: 'phone.heartbeat.online',
      time: now,
      data: {
        phone_id: 'phone-1',
        monitor_id: 'monitor-1',
        owner: '+27821234567',
        last_heartbeat_timestamp: now,
      },
    };
    expect(HttpSmsProvider.isHeartbeatEvent(event.type)).toBe(true);
    expect(HttpSmsProvider.recordHeartbeat(event)).toMatchObject({
      state: 'online',
      phoneId: 'phone-1',
      monitorId: 'monitor-1',
      owner: '+27821234567',
      lastHeartbeatAt: now,
      eventId: 'heartbeat-event-1',
    });
    expect(HttpSmsProvider.latestHeartbeat()).toMatchObject({ state: 'online', phoneId: 'phone-1' });
    expect(HttpSmsProvider.gatewayHealthSnapshot(Date.parse(now) + 30_000)).toMatchObject({ state: 'online' });
    expect(HttpSmsProvider.gatewayHealthSnapshot(Date.parse(now) + 3_600_001)).toMatchObject({ state: 'stale' });
    expect(HttpSmsProvider.isHeartbeatEvent('message.phone.received')).toBe(false);
  });

  it('records gateway offline heartbeat events without treating them as message failures', () => {
    const event = {
      id: 'heartbeat-event-2',
      type: 'phone.heartbeat.offline',
      data: { phone_id: 'phone-1', monitor_id: 'monitor-1' },
    };
    expect(HttpSmsProvider.recordHeartbeat(event)).toMatchObject({
      state: 'offline',
      phoneId: 'phone-1',
      monitorId: 'monitor-1',
    });
    expect(HttpSmsProvider.mapDeliveryState(event.type)).toBeNull();
  });

  it('requires a provider message ID before accepting an outbound send', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ data: { status: 'PENDING' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )));
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: 'secret' });
    await expect(provider.send({
      from: '+27821234567',
      to: '+27829876543',
      body: 'test message',
      requestId: 'dispatch-123',
    })).rejects.toThrow('provider message ID');
    vi.unstubAllGlobals();
  });

  it('sends an E.164 message with the governed request ID', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ data: { id: 'msg-123', status: 'PENDING' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new HttpSmsProvider({ baseUrl: 'https://example.test', apiKey: 'api-key', webhookSigningKey: 'secret' });
    const result = await provider.send({
      from: '+27821234567',
      to: '+27829876543',
      body: 'test message',
      requestId: 'dispatch-123',
    });
    expect(result).toEqual({
      providerMessageId: 'msg-123',
      providerStatus: 'PENDING',
      deliveryState: 'accepted',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.test/v1/messages/send',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-api-key': 'api-key' }),
        body: JSON.stringify({
          from: '+27821234567',
          to: '+27829876543',
          content: 'test message',
          request_id: 'dispatch-123',
        }),
      }),
    );
    vi.unstubAllGlobals();
  });


  it('implements the provider-neutral SMS contract and reports API/gateway health separately', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new HttpSmsProvider({ baseUrl: 'https://example.test', apiKey: 'api-key', webhookSigningKey: 'secret' });
    const health = await provider.healthCheck();
    expect(provider.providerId).toBe('httpsms');
    expect(health).toMatchObject({ configured: true, apiReachable: true, gatewayState: 'unknown' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.test/v1/messages',
      expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ 'x-api-key': 'api-key' }) }),
    );
  });

  it('rejects an unsigned webhook payload', () => {
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: 'secret' });
    expect(() => provider.parseWebhook('message.phone.received', {
      id: 'event-1',
      data: { contact: '+27821234567', content: 'hello' },
    }, undefined)).toThrow('Invalid httpSMS webhook authorization.');
  });
  it('rejects webhook requests with missing or malformed authorization headers', () => {
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: 'secret' });
    expect(provider.verifyWebhook({ url: '', headers: {}, body: {} })).toBe(false);
    expect(provider.verifyWebhook({ url: '', headers: { authorization: 'Basic abc' }, body: {} })).toBe(false);
  });

  it('rejects a validly signed token when the CloudEvent envelope is malformed', () => {
    const key = 'test-http-sms-signing-key';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(JSON.stringify({ nbf: now - 5, exp: now + 300 })).toString('base64url');
    const signature = createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url');
    const provider = new HttpSmsProvider({ apiKey: 'api-key', webhookSigningKey: key });
    expect(() => provider.parseWebhook('message.phone.received', { data: {} }, `Bearer ${header}.${claims}.${signature}`))
      .toThrow('missing an event ID');
  });

});
