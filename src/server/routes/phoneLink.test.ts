import Fastify, { type FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { phoneLinkRoutes } from './phoneLink.js';

const store = vi.hoisted(() => ({
  query: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  redisSet: vi.fn(),
}));
const prismaMock = {
  $queryRawUnsafe: store.query,
  $executeRawUnsafe: store.execute,
  $transaction: store.transaction,
};
const apps: FastifyInstance[] = [];
const deviceId = '7b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c11';

async function createApp() {
  const app = Fastify();
  apps.push(app);
  app.decorateRequest('authUser', null);
  app.decorate('prisma', prismaMock as unknown as PrismaClient);
  app.decorate('runtimeStateStore', { set: store.redisSet } as never);
  app.addHook('onRequest', async (request) => {
    const id = request.headers['x-test-user'];
    if (typeof id === 'string') request.authUser = { id, role: 'user', isOwner: false };
  });
  await app.register(phoneLinkRoutes);
  await app.ready();
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  store.query.mockResolvedValue([]);
  store.execute.mockResolvedValue(1);
  store.redisSet.mockResolvedValue('OK');
  store.transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));
});

afterEach(() => vi.unstubAllEnvs());

afterAll(async () => {
  await Promise.all(apps.splice(0).map(app => app.close()));
});

describe('RyanAI PhoneLink native device sessions', () => {
  it('keeps the native exchange endpoint independent from browser auth and consumes the code once', async () => {
    store.query
      .mockResolvedValueOnce([{ device_id: deviceId }])
      .mockResolvedValueOnce([{ id: deviceId, device_name: 'Android phone', capabilities: ['comms.receive'] }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/device-sessions/exchange',
      payload: { exchangeCode: 'a'.repeat(32) },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().deviceToken).toMatch(/^[A-Za-z0-9_-]{40,60}$/);
    expect(store.query).toHaveBeenCalledTimes(2);
    expect(store.query.mock.calls[0]?.[0]).toContain('consumed_at = NOW()');
    expect(store.query.mock.calls[1]?.[0]).toContain('device_token_hash');
  });

  it('blocks a sixth active PhoneLink device under the per-owner transaction lock without consuming the QR code', async () => {
    store.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 5 }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST', url: '/api/phonelink/pairings/claim',
      headers: { 'x-test-user': 'user-a' },
      payload: { pairingCode: 'A'.repeat(24), deviceName: 'New Android phone', platform: 'android', capabilities: ['comms.receive'] },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain('five active PhoneLink devices');
    expect(store.query).toHaveBeenCalledTimes(2);
    expect(store.query.mock.calls[0]?.[0]).toContain('pg_advisory_xact_lock');
    expect(store.query.mock.calls[0]?.[1]).toBe('user-a');
    expect(store.query.mock.calls[1]?.[0]).toContain("status = $2");
    expect(store.query.mock.calls[1]?.[1]).toBe('user-a');
    expect(store.query.mock.calls[1]?.[2]).toBe('paired');
    expect(store.execute).not.toHaveBeenCalled();
  });

  it('allows a new device after an earlier device is revoked and consumes the pairing code once', async () => {
    store.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 4 }])
      .mockResolvedValueOnce([{ user_id: 'user-a' }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST', url: '/api/phonelink/pairings/claim',
      headers: { 'x-test-user': 'user-a' },
      payload: { pairingCode: 'B'.repeat(24), deviceName: 'Replacement phone', platform: 'android', capabilities: ['comms.receive'] },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().device).toMatchObject({ deviceName: 'Replacement phone', platform: 'android', status: 'paired' });
    expect(response.json().exchangeExpiresInSeconds).toBe(120);
    expect(store.query).toHaveBeenCalledTimes(3);
    expect(store.query.mock.calls[2]?.[0]).toContain('consumed_at = NOW()');
    expect(store.query.mock.calls[2]?.[0]).toContain('expires_at > NOW()');
    expect(store.execute).toHaveBeenCalledTimes(2);
    expect(store.execute.mock.calls[0]?.[0]).toContain('INSERT INTO phonelink_devices');
    expect(store.execute.mock.calls[1]?.[0]).toContain('INSERT INTO phonelink_device_exchanges');
  });

  it('advertises the implemented Comms inbox capability as grantable', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/phonelink/capabilities',
      headers: { 'x-test-user': 'user-a' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().capabilities).toContainEqual(expect.objectContaining({
      id: 'comms.receive',
      state: 'available',
    }));
  });

  it('records explicit per-device notification opt-in and opt-out without provider credentials', async () => {
    store.query.mockResolvedValueOnce([{
      id: deviceId, user_id: 'user-a', capabilities: ['comms.receive'], notifications_enabled: false,
    }]);
    const app = await createApp();
    const enabled = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/notifications/consent',
      headers: { authorization: `Bearer ${'x'.repeat(43)}`, 'content-type': 'application/json' },
      payload: { enabled: true },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toEqual({ success: true, notificationsEnabled: true, provider: 'unconfigured' });
    expect(store.execute.mock.calls[1]?.[0]).toContain('notifications_enabled = $1');
    expect(store.execute.mock.calls[1]?.[0]).toContain(`capabilities || '["notifications.receive"]'::jsonb`);
    expect(store.execute.mock.calls[1]?.[1]).toBe(true);

    store.query.mockResolvedValueOnce([{
      id: deviceId, user_id: 'user-a', capabilities: ['comms.receive', 'notifications.receive'], notifications_enabled: true,
    }]);
    const disabled = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/notifications/consent',
      headers: { authorization: `Bearer ${'x'.repeat(43)}`, 'content-type': 'application/json' },
      payload: { enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().notificationsEnabled).toBe(false);
    expect(store.execute.mock.calls[3]?.[1]).toBe(false);
  });

  it('rejects notification consent requests without a valid device session', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/notifications/consent',
      payload: { enabled: true },
    });
    expect(response.statusCode).toBe(401);
    expect(store.execute).not.toHaveBeenCalled();
  });

  it('turns off notification consent and registration when an owner removes the notification scope', async () => {
    store.execute.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    const app = await createApp();
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/phonelink/devices/${deviceId}`,
      headers: { 'x-test-user': 'user-a', 'content-type': 'application/json' },
      payload: { deviceName: 'Android phone', capabilities: ['comms.receive'] },
    });
    expect(response.statusCode).toBe(200);
    const scopeUpdate = store.execute.mock.calls[0]?.[0] as string;
    expect(scopeUpdate).toContain('notifications_enabled = CASE');
    expect(scopeUpdate).toContain('notifications_opted_out_at = CASE');
    expect(store.execute.mock.calls[1]?.[0]).toContain('push_token_ciphertext = NULL');
  });

  it('dispatches PA human review requests to paired Comms inbox devices', async () => {
    store.query.mockResolvedValueOnce([{ id: 'approval-event-1' }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/events',
      headers: { 'x-test-user': 'user-a', 'content-type': 'application/json' },
      payload: {
        type: 'comms.approval.requested',
        title: 'RyanAI human review / approval required',
        body: 'PA Agent is requesting a decision. Open Human Approval UI.',
        metadata: { requestType: 'pa_delegation_human_decision', delegationId: 'delegation-1', agentRunId: 'run-1' },
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ queued: 1, eventIds: ['approval-event-1'] });
    expect(store.query.mock.calls[0]?.[0]).toContain('INSERT INTO phonelink_events');
    expect(store.query.mock.calls[0]?.[1]).toBe('user-a');
    expect(store.query.mock.calls[0]?.[2]).toBe('comms.approval.requested');
    expect(store.query.mock.calls[0]?.[8]).toBe(JSON.stringify(['comms.receive']));
  });

  it('requires a valid device bearer token for the mobile inbox', async () => {
    const app = await createApp();
    const response = await app.inject({ method: 'GET', url: '/api/phonelink/mobile/events' });
    expect(response.statusCode).toBe(401);
    expect(store.query).not.toHaveBeenCalled();
  });

  it('filters inbox events against the device current capability scopes', async () => {
    store.query
      .mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['comms.receive'] }])
      .mockResolvedValueOnce([
        { id: '1', deviceId, eventType: 'comms.dispatch.accepted', title: 'Comms update', body: 'Ready' },
        { id: '2', eventType: 'studio.task.updated', title: 'Studio update', body: 'Ready' },
      ]);
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/phonelink/mobile/events',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().notificationsEnabled).toBe(false);
    expect(response.json().events.map((event: { id: string }) => event.id)).toEqual(['1']);
    expect(response.json().events[0].deviceId).toBe(deviceId);
    expect(store.query.mock.calls[1]?.[0]).toContain('device_id AS "deviceId"');
    expect(store.execute).toHaveBeenCalled();
  });

  it('deletes a retained inbox event only when it belongs to the signed-in owner', async () => {
    store.execute.mockResolvedValueOnce(1);
    const app = await createApp();
    const eventId = '8b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c22';
    const response = await app.inject({ method: 'DELETE', url: `/api/phonelink/events/${eventId}`, headers: { 'x-test-user': 'user-a' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, deleted: true });
    expect(store.execute.mock.calls[0]?.[0]).toContain('DELETE FROM phonelink_events WHERE id = $1 AND user_id = $2');
    expect(store.execute.mock.calls[0]?.[1]).toBe(eventId);
    expect(store.execute.mock.calls[0]?.[2]).toBe('user-a');
  });

  it('requires the separately granted voice.live device capability before issuing a voice ticket', async () => {
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['comms.receive'] }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/voice-ticket',
      headers: { authorization: `Bearer ${'x'.repeat(43)}`, 'content-type': 'application/json' },
      payload: { language: 'en-ZA' },
    });
    expect(response.statusCode).toBe(403);
    expect(store.redisSet).not.toHaveBeenCalled();
  });

  it('issues a short-lived single-use voice ticket only for a paired device with voice.live', async () => {
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['voice.live'] }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/voice-ticket',
      headers: { authorization: `Bearer ${'x'.repeat(43)}`, 'content-type': 'application/json' },
      payload: { language: 'en-ZA' },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ expiresIn: 30 });
    expect(response.json().ticket).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(store.redisSet).toHaveBeenCalledWith(
      expect.stringMatching(/^ryanai:realtime-voice:/),
      expect.any(String),
      'EX',
      30,
      'NX',
    );
    const ticketPayload = JSON.parse(store.redisSet.mock.calls[0]?.[1] as string);
    expect(ticketPayload).toMatchObject({
      userId: 'user-a',
      isOwner: false,
      language: 'en-ZA',
      voice: 'ash',
      anniversaryEvolution: true,
      anniversaryYears: expect.any(Number),
      deviceId,
    });
  });

  it('rejects expired or revoked device tokens', async () => {
    store.query.mockResolvedValueOnce([]);
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/phonelink/mobile/events',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('acknowledges a mobile inbox event only for the authenticated paired device', async () => {
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['comms.receive'] }]);
    store.execute.mockResolvedValueOnce(1);
    const app = await createApp();
    const eventId = '8b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c22';
    const response = await app.inject({
      method: 'POST',
      url: `/api/phonelink/mobile/events/${eventId}/ack`,
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, status: 'acknowledged' });
    // Device authentication updates last_seen_at before the scoped inbox ACK.
    const acknowledgement = store.execute.mock.calls[1];
    expect(acknowledgement?.[0]).toContain('WHERE id = $2 AND device_id = $3 AND status IN ($4, $1)');
    expect(acknowledgement?.[1]).toBe('acknowledged');
    expect(acknowledgement?.[3]).toBe(deviceId);
  });

  it('does not acknowledge a mobile inbox event owned by another device', async () => {
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['comms.receive'] }]);
    store.execute.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const app = await createApp();
    const eventId = '8b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c22';
    const response = await app.inject({
      method: 'POST',
      url: `/api/phonelink/mobile/events/${eventId}/ack`,
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatch(/not found/i);
    expect(store.execute.mock.calls[1]?.[0]).toContain('WHERE id = $2 AND device_id = $3 AND status IN ($4, $1)');
    expect(store.execute.mock.calls[1]?.[3]).toBe(deviceId);
  });

  it('still requires an authenticated RyanAI account to create browser pairing codes', async () => {
    const app = await createApp();
    const response = await app.inject({ method: 'POST', url: '/api/phonelink/pairings' });
    expect(response.statusCode).toBe(401);
  });

  it('returns an actionable 503 without leaking storage details when PhoneLink is not migrated', async () => {
    store.execute.mockRejectedValueOnce(Object.assign(new Error('relation "phonelink_pairings" does not exist'), { code: '42P01' }));
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/pairings',
      headers: { 'x-test-user': 'user-a' },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toMatch(/database migration/i);
    expect(response.body).not.toContain('phonelink_pairings');
  });

  it('reports push capability and opt-in state only for the authenticated paired device', async () => {
    vi.stubEnv('PHONELINK_FCM_ENABLED', 'true');
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', JSON.stringify({ project_id: 'ryanai-test', client_email: 'fcm-test@ryanai-test.iam.gserviceaccount.com', private_key: 'test-private-key' }));
    store.query
      .mockResolvedValueOnce([{
        id: deviceId, user_id: 'user-a', capabilities: ['notifications.receive'], notifications_enabled: true,
      }])
      .mockResolvedValueOnce([{ enabled: true, opted_in_at: new Date('2026-12-10T12:00:00.000Z') }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      capable: true, consented: true, enabled: true, optedInAt: '2026-12-10T12:00:00.000Z',
    });
  });

  it('preserves explicit consent when an invalid FCM token has been cleared for rotation', async () => {
    store.query
      .mockResolvedValueOnce([{
        id: deviceId, user_id: 'user-a', capabilities: ['notifications.receive'], notifications_enabled: true,
      }])
      .mockResolvedValueOnce([{ enabled: false, opted_in_at: null }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ capable: true, consented: true, enabled: false, optedInAt: null });
  });

  it('requires explicit consent and the notification capability before storing an encrypted FCM token', async () => {
    vi.stubEnv('PHONELINK_FCM_ENABLED', 'true');
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', JSON.stringify({ project_id: 'ryanai-test', client_email: 'fcm-test@ryanai-test.iam.gserviceaccount.com', private_key: 'test-private-key' }));
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['notifications.receive'] }]);
    const app = await createApp();
    const token = 'fcm-device-token-value-that-is-never-logged-or-shipped-to-apk';
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
      payload: { token, consent: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, provider: 'fcm', enabled: true });
    const registration = store.execute.mock.calls[1];
    expect(registration?.[0]).toContain('notifications_enabled = TRUE');
    expect(registration?.[0]).toContain('push_token_ciphertext');
    expect(registration?.[1]).toBe('fcm');
    expect(registration?.[2]).not.toContain(token);
    expect(registration?.[3]).toMatch(/^[a-f0-9]{64}$/);
  });

  it('keeps local Android notification consent disabled after FCM opt-out', async () => {
    store.query.mockResolvedValueOnce([{
      id: deviceId, user_id: 'user-a', capabilities: ['comms.receive', 'notifications.receive'],
      notifications_enabled: true,
    }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(200);
    const optOut = store.execute.mock.calls[1]?.[0] as string;
    expect(optOut).toContain('notifications_enabled = FALSE');
    expect(optOut).toContain('push_opted_in_at = NULL');
    expect(optOut).toContain('notifications_opted_out_at = NOW()');
  });

  it('does not claim opt-out succeeded when the server cannot persist it', async () => {
    store.query.mockResolvedValueOnce([{
      id: deviceId, user_id: 'user-a', capabilities: ['notifications.receive'], notifications_enabled: true,
    }]);
    store.execute.mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('database unavailable'));
    const app = await createApp();
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toMatch(/could not confirm notification opt-out/i);
  });

  it('rejects FCM token registration when the paired device lacks notification scope', async () => {
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['comms.receive'] }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
      payload: { token: 'fcm-device-token-value-that-is-never-logged-or-shipped-to-apk', consent: true },
    });
    expect(response.statusCode).toBe(403);
    expect(store.execute).toHaveBeenCalledTimes(1);
  });

  it('allows a paired device to opt out and clears its FCM token registration', async () => {
    store.query.mockResolvedValueOnce([{ id: deviceId, user_id: 'user-a', capabilities: ['notifications.receive'] }]);
    const app = await createApp();
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/phonelink/mobile/push-token',
      headers: { authorization: `Bearer ${'x'.repeat(43)}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, enabled: false });
    expect(store.execute.mock.calls[1]?.[0]).toContain('notifications_enabled = FALSE');
    expect(store.execute.mock.calls[1]?.[0]).toContain('notifications_opted_out_at = NOW()');
    expect(store.execute.mock.calls[1]?.[0]).toContain('push_token_ciphertext = NULL');
  });

});
