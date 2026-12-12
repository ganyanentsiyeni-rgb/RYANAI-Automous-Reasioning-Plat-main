import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { createHmac } from 'node:crypto';
import twilio from 'twilio';
import { commsPlugin } from './index.js';
import { twilioStatusCallbackPlugin } from './twilioStatusCallback.js';
import { installAuthentication } from '../routes/auth.js';

const { enqueueInboundCommunicationRun, waitForInboundCommunicationRun, enqueueCommsAssistRun, waitForAutonomousTask, twilioSend, resendSend, resendVerify, resendReceiveGet, resendAttachmentList, prismaMock } = vi.hoisted(() => ({
  enqueueInboundCommunicationRun: vi.fn(),
  waitForInboundCommunicationRun: vi.fn(),
  enqueueCommsAssistRun: vi.fn(),
  waitForAutonomousTask: vi.fn(),
  twilioSend: vi.fn(),
  resendSend: vi.fn(),
  resendVerify: vi.fn(),
  resendReceiveGet: vi.fn(),
  resendAttachmentList: vi.fn(),
  prismaMock: {
    agentRun: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
    communicationConversation: { upsert: vi.fn().mockResolvedValue({ id: 'conversation-1', ownerUserId: '11111111-1111-4111-8111-111111111111' }), findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    $executeRawUnsafe: vi.fn().mockResolvedValue(1),
    $queryRawUnsafe: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
    commsDeliveryReceipt: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    outboundCommsDispatch: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockResolvedValue({ id: 'dispatch-inbound-reply', state: 'reserved', providerMessageId: null }),
      findUnique: vi.fn().mockResolvedValue({ id: 'dispatch-inbound-reply', state: 'reserved', updatedAt: new Date() }),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    agentRunEvidence: { findMany: vi.fn().mockResolvedValue([]) },
    communicationMessage: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  },
}));
vi.mock('./agentRuns.js', () => ({
  enqueueInboundCommunicationRun,
  waitForInboundCommunicationRun,
  enqueueCommsAssistRun,
}));
vi.mock('../../agent/operations.js', () => ({ waitForAutonomousTask }));
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: resendSend,
      receiving: { get: resendReceiveGet, attachments: { list: resendAttachmentList } },
    };
    webhooks = { verify: resendVerify };
  },
}));

vi.mock('./twilioSmsProvider.js', () => ({
  TwilioSmsProvider: class {
    readonly providerId = 'twilio';
    isConfigured() { return true; }
    verifyWebhook(request: { headers: Record<string, string | undefined> }) {
      return request.headers['x-twilio-signature'] !== 'invalid-signature';
    }
    parseWebhook(_type: string, payload: Record<string, string>, _authorization?: string) {
      return { id: payload.MessageSid, type: 'message.received', data: payload };
    }
    send(...args: unknown[]) { return twilioSend(...args); }
    normalizeDeliveryState() { return 'accepted'; }
    normalizeProviderStatus() { return 'queued'; }
    async healthCheck() { return { configured: true, apiReachable: true, gatewayState: 'unknown', checkedAt: new Date().toISOString(), safeNote: 'test' }; }
  },
}));


const apps: FastifyInstance[] = [];
const token = 'synthetic-voice-auth-token';
const voiceUrl = 'https://ryanai.example.test/api/webhooks/twilio/voice';
const actionUrl = 'https://ryanai.example.test/api/webhooks/twilio/voice/respond';
const smsUrl = 'https://ryanai.example.test/api/webhooks/twilio/sms';
const statusUrl = 'https://ryanai.example.test/api/webhooks/twilio/status';

async function send(path: string, url: string, payload: Record<string, string>, valid = true) {
  const app = Fastify();
  apps.push(app);
  installAuthentication(app);
  app.addHook('onRequest', async (request) => {
    request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true, pluginPreferences: {} };
  });
  app.decorate('prisma', prismaMock as never);
  await app.register(commsPlugin);
  const signature = valid
    ? twilio.getExpectedTwilioSignature(token, url, payload)
    : 'invalid-signature';
  return app.inject({
    method: 'POST',
    url: path,
    payload: new URLSearchParams(payload).toString(),
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature,
    },
  });
}

beforeEach(() => {
  vi.stubEnv('COMMUNICATIONS_ENABLED', 'true');
  vi.stubEnv('RYANAI_COMMS_TEST_AUTHORIZED', 'true');
  prismaMock.communicationConversation.upsert.mockResolvedValue({ id: 'conversation-1', ownerUserId: '11111111-1111-4111-8111-111111111111' });
  prismaMock.communicationConversation.findMany.mockResolvedValue([]);
  prismaMock.communicationConversation.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.communicationConversation.findFirst.mockResolvedValue({ id: 'conversation-1', messages: [{ direction: 'inbound', body: 'Please confirm the delivery window.', status: 'received', createdAt: new Date('2026-11-05T10:00:00.000Z') }] });
  prismaMock.$executeRawUnsafe.mockResolvedValue(1);
  prismaMock.$queryRawUnsafe.mockResolvedValue([]);
  prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock));
  prismaMock.communicationMessage.findUnique.mockResolvedValue(null);
  prismaMock.communicationMessage.upsert.mockResolvedValue({});
  prismaMock.communicationMessage.update.mockResolvedValue({});
  prismaMock.communicationMessage.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.communicationMessage.create.mockResolvedValue({});
  vi.stubEnv('TWILIO_AUTH_TOKEN', token);
  vi.stubEnv('TWILIO_VOICE_WEBHOOK_URL', voiceUrl);
  vi.stubEnv('TWILIO_VOICE_ACTION_URL', actionUrl);
  vi.stubEnv('TWILIO_SMS_WEBHOOK_URL', smsUrl);
  vi.stubEnv('TWILIO_STATUS_WEBHOOK_URL', statusUrl);
  vi.stubEnv('RYANAI_OWNER_PHONE', '+15555550123');
  vi.stubEnv('RYANAI_OWNER_AUTH_USER_ID', '11111111-1111-4111-8111-111111111111');
  vi.stubEnv('RYANAI_OWNER_TITLE', 'Sir G');
  vi.stubEnv('RYANAI_OWNER_LANGUAGE', 've-ZA');
  prismaMock.communicationMessage.create.mockResolvedValue({ id: 'voice-message-1' });
  prismaMock.commsDeliveryReceipt.findMany.mockResolvedValue([]);
  prismaMock.outboundCommsDispatch.create.mockResolvedValue({ id: 'dispatch-inbound-reply', state: 'reserved', providerMessageId: null });
  prismaMock.outboundCommsDispatch.findUnique.mockResolvedValue({ id: 'dispatch-inbound-reply', state: 'reserved', updatedAt: new Date() });
  prismaMock.outboundCommsDispatch.findFirst.mockResolvedValue(null);
  prismaMock.outboundCommsDispatch.updateMany.mockResolvedValue({ count: 1 });
  enqueueInboundCommunicationRun.mockResolvedValue({ runId: 'voice-run-1', status: 'queued', replayed: false, notified: true });
  waitForInboundCommunicationRun.mockResolvedValue({ completed: true, answer: 'RyanAI says hello & welcome' });
  enqueueCommsAssistRun.mockResolvedValue({ runId: 'assist-run-1', status: 'queued' });
  waitForAutonomousTask.mockResolvedValue({ result: 'RyanAI says hello & welcome' });
  twilioSend.mockResolvedValue({ providerMessageId: 'SM-OUTBOUND-REPLY-000000000000000000000000000000', providerStatus: 'queued', deliveryState: 'accepted' });
  resendSend.mockResolvedValue({ data: { id: 're_email_test' }, error: null });
  resendVerify.mockReturnValue({ type: 'email.sent', data: { email_id: 're_email_test' } });
  resendReceiveGet.mockResolvedValue({ data: null, error: null });
  resendAttachmentList.mockResolvedValue({ data: { data: [], has_more: false }, error: null });
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('Twilio delivery status route registration', () => {
  it('serves the status callback once when the comms plugin and the callback plugin share an app', async () => {
    const app = Fastify();
    apps.push(app);
    installAuthentication(app);
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    // Fastify throws FST_ERR_DUPLICATED_ROUTE here if both register POST /api/webhooks/twilio/status.
    await app.register(twilioStatusCallbackPlugin);
    await app.ready();

    // An unsigned callback must be refused by the callback plugin's signature check.
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/twilio/status',
      payload: new URLSearchParams({ MessageSid: 'SM' + 'a'.repeat(32), MessageStatus: 'delivered' }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ accepted: false, state: 'unauthorized' });
  });
});

describe('httpSMS heartbeat webhook handling', () => {
  it('accepts an authenticated heartbeat CloudEvent without a data payload', async () => {
    const signingKey = 'test-http-sms-heartbeat-signing-key';
    // Heartbeat ingress must not depend on outbound API credentials.
    vi.stubEnv('HTTPSMS_API_KEY', '');
    vi.stubEnv('HTTPSMS_WEBHOOK_SIGNING_KEY', signingKey);

    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(JSON.stringify({ nbf: now - 5, exp: now + 300 })).toString('base64url');
    const signature = createHmac('sha256', signingKey).update(`${header}.${claims}`).digest('base64url');
    const authorization = `Bearer ${header}.${claims}.${signature}`;

    const app = Fastify();
    apps.push(app);
    installAuthentication(app);
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    expect(process.env.HTTPSMS_API_KEY).toBe('');
    expect(process.env.HTTPSMS_WEBHOOK_SIGNING_KEY).toBe(signingKey);

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/httpsms',
      payload: {
        id: 'heartbeat-without-data',
        type: 'phone.heartbeat.online',
        time: new Date().toISOString(),
      },
      headers: {
        'content-type': 'application/json',
        authorization,
        'x-event-type': 'phone.heartbeat.online',
      },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      received: true,
      eventType: 'phone.heartbeat.online',
      gateway: { state: 'online', eventId: 'heartbeat-without-data' },
    });
    expect(prismaMock.communicationMessage.create).not.toHaveBeenCalled();
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });
});

describe('httpSMS accepted inbound reply recovery', () => {
  it('repairs outbound and inbound history from an accepted dispatch without resending', async () => {
    const signingKey = 'test-http-sms-recovery-signing-key';
    vi.stubEnv('HTTPSMS_WEBHOOK_SIGNING_KEY', signingKey);
    vi.stubEnv('HTTPSMS_PHONE_NUMBER', '+15555550999');
    vi.stubEnv('RYANAI_OWNER_PHONE', '+15555550123');
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(JSON.stringify({ nbf: now - 5, exp: now + 300 })).toString('base64url');
    const signature = createHmac('sha256', signingKey).update(`${header}.${claims}`).digest('base64url');
    const authorization = `Bearer ${header}.${claims}.${signature}`;
    const inboundId = 'HTTP-INBOUND-RECOVERY-1';
    const runId = 'httpSms-run-recovery-1';
    const outboundId = 'HTTP-OUTBOUND-ACCEPTED-1';
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique
      .mockResolvedValueOnce({
        id: 'inbound-message-1',
        status: 'processing',
        metadata: { httpSmsEventId: 'event-replay' },
        agentRunId: runId,
        body: 'Please check the system',
        conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
      })
      .mockResolvedValueOnce({ id: 'outbound-message-1', body: 'RyanAI confirms the system is operational.', providerMessageId: null, status: 'dispatching' })
      .mockResolvedValueOnce(null);
    prismaMock.communicationConversation.upsert.mockResolvedValue({
      id: 'conversation-1',
      ownerUserId: '11111111-1111-4111-8111-111111111111',
    });
    prismaMock.outboundCommsDispatch.findFirst.mockResolvedValue({
      id: 'dispatch-accepted-1',
      state: 'accepted',
      providerMessageId: outboundId,
      communicationMessageId: 'outbound-message-1',
    });

    const app = Fastify();
    apps.push(app);
    installAuthentication(app);
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/httpsms',
      payload: {
        id: 'event-replay',
        type: 'message.phone.received',
        data: {
          message_id: inboundId,
          contact: '+15555550123',
          owner: '+15555550999',
          content: 'Please check the system',
        },
      },
      headers: { 'content-type': 'application/json', authorization, 'x-event-type': 'message.phone.received' },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ received: true, duplicate: true, replied: true, providerMessageId: outboundId });
    expect(waitForInboundCommunicationRun).toHaveBeenCalledWith(runId, '11111111-1111-4111-8111-111111111111');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'inbound-message-1' },
      data: expect.objectContaining({
        status: 'replied',
        metadata: expect.objectContaining({ responseProviderMessageId: outboundId }),
      }),
    }));
    expect(prismaMock.communicationMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'outbound-message-1', providerMessageId: null, status: 'dispatching' },
      data: { providerMessageId: outboundId, status: 'accepted_by_provider' },
    }));
    // The existing reservation is the outbound history row; replay must not
    // create a second message or perform a second status write.
    expect(prismaMock.communicationMessage.create).toHaveBeenCalledTimes(1);
  });
  it('preserves an already delivered outbound reservation during replay', async () => {
    const signingKey = 'test-http-sms-recovery-signing-key';
    vi.stubEnv('HTTPSMS_WEBHOOK_SIGNING_KEY', signingKey);
    vi.stubEnv('HTTPSMS_PHONE_NUMBER', '+15555550999');
    vi.stubEnv('RYANAI_OWNER_PHONE', '+15555550123');
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(JSON.stringify({ nbf: now - 5, exp: now + 300 })).toString('base64url');
    const signature = createHmac('sha256', signingKey).update(`${header}.${claims}`).digest('base64url');
    const authorization = `Bearer ${header}.${claims}.${signature}`;
    const inboundId = 'HTTP-INBOUND-DELIVERED-REPLAY-1';
    const runId = 'httpSms-run-delivered-replay-1';
    const outboundId = 'HTTP-OUTBOUND-DELIVERED-1';
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique
      .mockResolvedValueOnce({
        id: 'inbound-message-delivered-1',
        status: 'processing',
        metadata: { httpSmsEventId: 'event-delivered-replay' },
        agentRunId: runId,
        body: 'Please confirm delivery',
        conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
      })
      .mockResolvedValueOnce({ id: 'outbound-message-delivered-1', body: 'RyanAI confirms the delivery.', providerMessageId: outboundId, status: 'delivered' })
      .mockResolvedValueOnce(null);
    prismaMock.communicationConversation.upsert.mockResolvedValue({
      id: 'conversation-1',
      ownerUserId: '11111111-1111-4111-8111-111111111111',
    });
    prismaMock.outboundCommsDispatch.findFirst.mockResolvedValue({
      id: 'dispatch-accepted-1',
      state: 'delivered',
      providerMessageId: outboundId,
      communicationMessageId: 'outbound-message-delivered-1',
    });

    const app = Fastify();
    apps.push(app);
    installAuthentication(app);
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/httpsms',
      payload: {
        id: 'event-delivered-replay',
        type: 'message.phone.received',
        data: {
          message_id: inboundId,
          contact: '+15555550123',
          owner: '+15555550999',
          content: 'Please confirm delivery',
        },
      },
      headers: { 'content-type': 'application/json', authorization, 'x-event-type': 'message.phone.received' },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ received: true, duplicate: true, replied: true, providerMessageId: outboundId, dispatchState: 'delivered' });
    expect(waitForInboundCommunicationRun).toHaveBeenCalledWith(runId, '11111111-1111-4111-8111-111111111111');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'inbound-message-delivered-1' },
      data: expect.objectContaining({
        status: 'replied',
        metadata: expect.objectContaining({ responseProviderMessageId: outboundId }),
      }),
    }));
    expect(prismaMock.communicationMessage.updateMany).not.toHaveBeenCalled();
    // Replay updates only the inbound row; the delivered outbound row is untouched.
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledTimes(1);
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'inbound-message-delivered-1' },
      data: expect.objectContaining({ status: 'replied' }),
    }));
    // Existing delivered history is authoritative; replay must not rewrite it.
    expect(prismaMock.communicationMessage.create).toHaveBeenCalledTimes(1);
  });
});

describe('Twilio inbound SMS retry handling', () => {
  it('persists inbound SMS but suppresses the automatic reply without explicit communications test authorization', async () => {
    vi.stubEnv('RYANAI_COMMS_TEST_AUTHORIZED', 'false');
    const response = await send('/api/webhooks/twilio/sms', smsUrl, { MessageSid: 'SM-DISABLED', From: '+15555550123', Body: 'Do not auto-reply' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<Response/>');
    expect(response.body).not.toContain('<Message>');
    expect(enqueueInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith({
      messageId: 'voice-message-1', ownerUserId: '11111111-1111-4111-8111-111111111111', providerMessageId: 'SM-DISABLED',
    });
    expect(prismaMock.communicationMessage.create).toHaveBeenCalledTimes(1);
  });

  it('returns the cached response without invoking RyanAI for a retried provider event', async () => {
    const payload = { MessageSid: 'SM-duplicate-1', From: '+15555550123', Body: 'Please check my system' };
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      status: 'replied',
      body: 'Please check my system',
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
      metadata: { reply: 'Certainly, Sir G. Already processed.' },
    });

    const response = await send('/api/webhooks/twilio/sms', smsUrl, payload);

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<Response/>');
    expect(response.body).not.toContain('<Message>');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    // A replay must not emit a second TwiML Message or write a second outbound row.
    expect(prismaMock.communicationMessage.upsert).not.toHaveBeenCalledWith(expect.objectContaining({
      where: { providerMessageId: 'sms-reply:SM-duplicate-1' },
    }));
  });


  it('does not emit a second SMS when a concurrent replay loses the reply-finalization claim', async () => {
    const payload = { MessageSid: 'SM-reply-race-1', From: '+15555550123', Body: 'Please check my system' };
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-existing-reply-race',
      status: 'processing',
      metadata: null,
      agentRunId: 'sms-run-existing',
      body: payload.Body,
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    // The other concurrent webhook already owns the processing -> replying transition.
    prismaMock.communicationMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    waitForInboundCommunicationRun.mockResolvedValueOnce({ completed: true, answer: 'This answer is already being finalized.' });

    const response = await send('/api/webhooks/twilio/sms', smsUrl, payload);

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ retryable: true });
    expect(response.body).toContain('already being finalized');
    expect(prismaMock.communicationMessage.upsert).not.toHaveBeenCalledWith(expect.objectContaining({
      where: { providerMessageId: 'sms-reply:SM-reply-race-1' },
    }));
  });

  it('requests a provider retry when a newly queued SMS AgentRun is still processing', async () => {
    waitForInboundCommunicationRun.mockResolvedValueOnce({ completed: false });
    const response = await send('/api/webhooks/twilio/sms', smsUrl, {
      MessageSid: 'SM-pending-new-run', From: '+15555550123', Body: 'Please check my system',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ retryable: true });
    expect(enqueueInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith({
      messageId: 'voice-message-1', ownerUserId: '11111111-1111-4111-8111-111111111111', providerMessageId: 'SM-pending-new-run',
    });
  });

  it('requests a provider retry when a duplicate SMS has no linked AgentRun yet', async () => {
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-existing-unlinked',
      status: 'processing',
      metadata: null,
      agentRunId: null,
      body: 'Please check my system',
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });

    const response = await send('/api/webhooks/twilio/sms', smsUrl, {
      MessageSid: 'SM-pending-unlinked', From: '+15555550123', Body: 'Please check my system',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ retryable: true });
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('resumes the existing SMS AgentRun and requests a retry while it remains unfinished', async () => {
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-existing-linked',
      status: 'processing',
      metadata: null,
      agentRunId: 'sms-run-existing',
      body: 'Please check my system',
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    waitForInboundCommunicationRun.mockResolvedValueOnce({ completed: false });

    const response = await send('/api/webhooks/twilio/sms', smsUrl, {
      MessageSid: 'SM-pending-linked', From: '+15555550123', Body: 'Please check my system',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ retryable: true });
    expect(waitForInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith('sms-run-existing', '11111111-1111-4111-8111-111111111111');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });


  it('keeps an interrupted reply finalization fenced instead of sending again', async () => {
    // Exercise the dispatch/finalization path rather than the missing-sender guard.
    vi.stubEnv('TWILIO_PHONE_NUMBER', '+15555550999');
    const payload = { MessageSid: 'SM-reply-finalize-failure', From: '+15555550123', Body: 'Please check my system' };
    prismaMock.communicationMessage.update.mockRejectedValueOnce(new Error('database write interrupted'));
    const first = await send('/api/webhooks/twilio/sms', smsUrl, payload);
    expect(first.statusCode).toBe(503);

    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-finalization-uncertain',
      messageId: 'sms-finalization-uncertain',
      status: 'replying',
      metadata: null,
      agentRunId: 'sms-run-existing',
      body: payload.Body,
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    prismaMock.communicationMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    // The outbound dispatch is already durable when final reply-history persistence fails.
    // Recovery must reconcile that dispatch and never send the same reply again.
    prismaMock.outboundCommsDispatch.findUnique.mockResolvedValue({
      id: 'dispatch-inbound-reply',
      state: 'accepted',
      providerMessageId: 'SM-OUTBOUND-REPLY-000000000000000000000000000000',
      communicationMessageId: 'outbound-reply-message',
      updatedAt: new Date(),
    });
    waitForInboundCommunicationRun.mockResolvedValueOnce({ completed: true, answer: 'Do not resend this uncertain answer.' });

    const retry = await send('/api/webhooks/twilio/sms', smsUrl, payload);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sms-finalization-uncertain' },
      data: expect.objectContaining({ status: 'reply_dispatch_awaiting_evidence' }),
    }));
    expect(prismaMock.communicationMessage.upsert).not.toHaveBeenCalledWith(expect.objectContaining({
      where: { providerMessageId: 'sms-reply:SM-reply-finalize-failure' },
    }));
    expect(twilioSend).toHaveBeenCalledTimes(1);
    expect(waitForInboundCommunicationRun).toHaveBeenCalledTimes(1);
    expect(prismaMock.outboundCommsDispatch.create).toHaveBeenCalledTimes(1);
  });

  it('recovers a replying SMS from its existing delivered receipt without creating or sending another SMS', async () => {
    const payload = { MessageSid: 'SM-recover-delivered-1', From: '+15555550123', Body: 'Please check my system' };
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-replying-delivered', status: 'replying', metadata: { agentRunId: 'sms-run-existing' },
      agentRunId: 'sms-run-existing', body: payload.Body,
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    prismaMock.outboundCommsDispatch.findUnique.mockResolvedValueOnce({
      id: 'dispatch-existing-reply', state: 'accepted', providerMessageId: 'SM-OUTBOUND-EXISTING',
      communicationMessageId: 'outbound-message-existing',
    });
    prismaMock.commsDeliveryReceipt.findMany.mockResolvedValueOnce([{
      providerMessageId: 'SM-OUTBOUND-EXISTING', deliveryState: 'delivered', providerStatus: 'delivered',
      occurredAt: new Date('2026-11-30T10:00:00.000Z'), createdAt: new Date('2026-11-30T10:00:01.000Z'),
    }]);

    const response = await send('/api/webhooks/twilio/sms', smsUrl, payload);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/xml');
    expect(response.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    expect(prismaMock.outboundCommsDispatch.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { idempotencyKey: 'twilio-inbound-reply:SM-recover-delivered-1' },
    }));
    expect(prismaMock.commsDeliveryReceipt.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { dispatchId: 'dispatch-existing-reply' },
    }));
    expect(prismaMock.outboundCommsDispatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-existing-reply', state: { in: expect.arrayContaining(['accepted', 'uncertain']) } },
      data: expect.objectContaining({ state: 'delivered' }),
    }));
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sms-replying-delivered' },
      data: expect.objectContaining({ status: 'replied', metadata: expect.objectContaining({
        replyDispatchId: 'dispatch-existing-reply', responseProviderMessageId: 'SM-OUTBOUND-EXISTING',
        replyRecovery: expect.objectContaining({ state: 'delivered', receiptCount: 1 }),
      }) }),
    }));
    expect(prismaMock.outboundCommsDispatch.create).not.toHaveBeenCalled();
    expect(twilioSend).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.create).toHaveBeenCalledTimes(1); // inbound idempotency claim only
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'accepted receipt', dispatchState: 'accepted', providerMessageId: 'SM-ACCEPTED', receipt: { providerMessageId: 'SM-ACCEPTED', deliveryState: 'accepted', providerStatus: 'queued', occurredAt: new Date(), createdAt: new Date() }, expectedStatus: 'reply_accepted', expectedRecovery: 'accepted' },
    { name: 'failed receipt', dispatchState: 'accepted', providerMessageId: 'SM-FAILED', receipt: { providerMessageId: 'SM-FAILED', deliveryState: 'failed', providerStatus: 'failed', occurredAt: new Date(), createdAt: new Date() }, expectedStatus: 'reply_dispatch_failed', expectedRecovery: 'failed' },
    { name: 'uncertain dispatch', dispatchState: 'uncertain', providerMessageId: null, receipt: null, expectedStatus: 'reply_dispatch_unknown', expectedRecovery: 'uncertain' },
    { name: 'accepted dispatch without a provider receipt', dispatchState: 'accepted', providerMessageId: 'SM-WAITING', receipt: null, expectedStatus: 'reply_dispatch_awaiting_evidence', expectedRecovery: 'accepted' },
  ])('reconciles $name without sending or rerunning the AgentRun', async (scenario) => {
    const payload = { MessageSid: `SM-recover-${scenario.expectedRecovery}-${scenario.expectedStatus}`, From: '+15555550123', Body: 'Please check my system' };
    const existingDispatch = {
      id: 'dispatch-existing-reply', state: scenario.dispatchState, providerMessageId: scenario.providerMessageId,
      communicationMessageId: 'outbound-message-existing',
    };
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-replying-receipt-case', status: 'replying', metadata: { reply: 'stale reply metadata' },
      agentRunId: 'sms-run-existing', body: payload.Body,
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    prismaMock.outboundCommsDispatch.findUnique
      .mockResolvedValueOnce(existingDispatch)
      .mockResolvedValueOnce(existingDispatch);
    prismaMock.commsDeliveryReceipt.findMany.mockResolvedValueOnce(scenario.receipt ? [scenario.receipt] : []);

    const response = await send('/api/webhooks/twilio/sms', smsUrl, payload);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/xml');
    expect(response.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sms-replying-receipt-case' },
      data: expect.objectContaining({ status: scenario.expectedStatus, metadata: expect.objectContaining({
        replyRecovery: expect.objectContaining({ state: scenario.expectedRecovery, receiptCount: scenario.receipt ? 1 : 0 }),
      }) }),
    }));
    expect(prismaMock.outboundCommsDispatch.create).not.toHaveBeenCalled();
    expect(twilioSend).not.toHaveBeenCalled();
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('handles concurrent webhook replays from the same delivered receipt without duplicate sends', async () => {
    const payload = { MessageSid: 'SM-recover-concurrent-1', From: '+15555550123', Body: 'Please check my system' };
    const existingInbound = {
      id: 'sms-replying-concurrent', status: 'replying', metadata: { reply: 'stale reply metadata' },
      agentRunId: 'sms-run-existing', body: payload.Body,
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    };
    const existingDispatch = {
      id: 'dispatch-concurrent-reply', state: 'accepted', providerMessageId: 'SM-OUTBOUND-CONCURRENT',
      communicationMessageId: 'outbound-message-concurrent',
    };
    prismaMock.communicationMessage.create.mockRejectedValue({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValue(existingInbound);
    prismaMock.outboundCommsDispatch.findUnique.mockResolvedValue(existingDispatch);
    prismaMock.commsDeliveryReceipt.findMany.mockResolvedValue([{
      providerMessageId: 'SM-OUTBOUND-CONCURRENT', deliveryState: 'delivered', providerStatus: 'delivered',
      occurredAt: new Date('2026-11-30T10:00:00.000Z'), createdAt: new Date('2026-11-30T10:00:01.000Z'),
    }]);

    const responses = await Promise.all([
      send('/api/webhooks/twilio/sms', smsUrl, payload),
      send('/api/webhooks/twilio/sms', smsUrl, payload),
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    expect(responses.every((response) => response.body === '<?xml version="1.0" encoding="UTF-8"?><Response/>')).toBe(true);
    expect(prismaMock.outboundCommsDispatch.create).not.toHaveBeenCalled();
    expect(twilioSend).not.toHaveBeenCalled();
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('acknowledges a replying SMS with no dispatch without rerunning the AgentRun or creating a dispatch', async () => {
    const payload = { MessageSid: 'SM-recover-no-dispatch', From: '+15555550123', Body: 'Please check my system' };
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'sms-replying-no-dispatch', status: 'replying', metadata: null,
      agentRunId: 'sms-run-existing', body: payload.Body,
      conversation: { channel: 'sms', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    prismaMock.outboundCommsDispatch.findUnique.mockResolvedValueOnce(null);

    const response = await send('/api/webhooks/twilio/sms', smsUrl, payload);

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sms-replying-no-dispatch' },
      data: expect.objectContaining({ status: 'reply_dispatch_recovery_required', metadata: expect.objectContaining({
        reconciliationRequired: true,
        replyRecovery: expect.objectContaining({ state: 'missing_dispatch' }),
      }) }),
    }));
    expect(prismaMock.outboundCommsDispatch.create).not.toHaveBeenCalled();
    expect(twilioSend).not.toHaveBeenCalled();
    expect(prismaMock.commsDeliveryReceipt.findMany).not.toHaveBeenCalled();
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('returns retryable 503 when durable SMS AgentRun enqueue fails', async () => {
    enqueueInboundCommunicationRun.mockRejectedValueOnce(new Error('database unavailable'));

    const response = await send('/api/webhooks/twilio/sms', smsUrl, {
      MessageSid: 'SM-enqueue-failed', From: '+15555550123', Body: 'Please check my system',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ retryable: true });
    expect(response.body).toContain('provider may retry');
  });
});

describe('Twilio conversational voice webhooks', () => {
  it('rejects forged incoming call webhooks', async () => {
    const response = await send('/api/webhooks/twilio/voice', voiceUrl, { CallSid: 'CA123', From: '+15555550123' }, false);
    expect(response.statusCode).toBe(401);
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('hangs up without speaking when explicit communications test authorization is absent', async () => {
    vi.stubEnv('RYANAI_COMMS_TEST_AUTHORIZED', 'false');
    const response = await send('/api/webhooks/twilio/voice', voiceUrl, { CallSid: 'CA-DISABLED', From: '+15555550123' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<Response><Hangup/></Response>');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('answers authenticated incoming calls with a speech gather loop', async () => {
    const response = await send('/api/webhooks/twilio/voice', voiceUrl, { CallSid: 'CA123', From: '+15555550123' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/xml');
    expect(response.body).toContain('This is RyanAI. How may I assist you?');
    expect(response.body).toContain('language="en-ZA"');
    expect(response.body).toContain('<Gather input="speech" language="en-ZA"');
    expect(response.body).toMatch(/Good (morning|afternoon|evening|night), Sir G\. Today is .+\. This is RyanAI\. How may I assist you\?/);
    expect(response.body).toContain('Please speak after the tone.');
    expect(response.body).toContain('language="en-ZA" voice="Polly.Ayanda-Neural"');
    expect(response.body).toContain('<Gather input="speech"');
    expect(response.body).toContain(actionUrl);
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('hangs up before persistence or AgentRun work without explicit communications test authorization', async () => {
    vi.stubEnv('RYANAI_COMMS_TEST_AUTHORIZED', 'false');
    const turnId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const payload = { CallSid: 'CA-DISABLED', From: '+15555550123', SpeechResult: 'Please do not reply' };
    const signedActionUrl = actionUrl + '?turnId=' + turnId;
    const response = await send('/api/webhooks/twilio/voice/respond?turnId=' + turnId, signedActionUrl, payload);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    expect(prismaMock.communicationConversation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.create).not.toHaveBeenCalled();
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('routes each signed speech turn through one durable AgentRun', async () => {
    const turnId = '11111111-1111-4111-8111-111111111111';
    const payload = { CallSid: 'CA123', From: '+15555550123', SpeechResult: 'Please check my system' };
    const response = await send('/api/webhooks/twilio/voice/respond?turnId=' + turnId, actionUrl + '?turnId=' + turnId, payload);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Certainly, Sir G. RyanAI says hello &amp; welcome');
    expect(enqueueInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith({
      messageId: 'voice-message-1', ownerUserId: '11111111-1111-4111-8111-111111111111', providerMessageId: 'voice:CA123:' + turnId,
    });
    expect(waitForInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith('voice-run-1', '11111111-1111-4111-8111-111111111111', 2_500);
  });

  it('replays the persisted answer for a duplicate signed voice turn without enqueueing another run', async () => {
    const turnId = '33333333-3333-4333-8333-333333333333';
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: 'voice-message-existing',
      status: 'replied',
      body: 'Please check my system',
      conversation: { channel: 'voice', ownerUserId: '11111111-1111-4111-8111-111111111111' },
      metadata: { reply: 'That turn was already answered.' },
      agentRunId: 'voice-run-existing',
    });
    const response = await send(
      '/api/webhooks/twilio/voice/respond?turnId=' + turnId,
      actionUrl + '?turnId=' + turnId,
      { CallSid: 'CA123', From: '+15555550123', SpeechResult: 'Please check my system' },
    );
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('That turn was already answered.');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('accepts the owner as the To party on outbound AI voice calls', async () => {
    const turnId = '22222222-2222-4222-8222-222222222222';
    const payload = { CallSid: 'CAOUT123', From: '+15555550000', To: '+15555550123', SpeechResult: 'What is the system status?' };
    const response = await send('/api/webhooks/twilio/voice/respond?turnId=' + turnId, actionUrl + '?turnId=' + turnId, payload);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Certainly, Sir G. RyanAI says hello &amp; welcome');
    expect(enqueueInboundCommunicationRun).toHaveBeenCalledWith(expect.objectContaining({ providerMessageId: 'voice:CAOUT123:' + turnId }));
  });

  it('fails closed when the signature token is not configured', async () => {
    vi.stubEnv('TWILIO_AUTH_TOKEN', '');
    const response = await send('/api/webhooks/twilio/voice', voiceUrl, { CallSid: 'CA123', From: '+15555550123' });
    expect(response.statusCode).toBe(503);
  });
});


// Delivery status callback behavior is covered by twilioStatusCallback.test.ts.

describe('Comms conversation ownership', () => {
  it('projects monotonic outbound dispatch state and latest receipt without mutating message or AgentRun state', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    prismaMock.communicationConversation.findMany.mockResolvedValueOnce([{
      id: 'conversation-1', channel: 'whatsapp', externalAddress: '+15555550123', updatedAt: new Date('2026-11-28T10:00:00.000Z'),
      messages: [{
        id: 'message-1', direction: 'outbound', body: 'Hello', status: 'accepted',
        providerMessageId: 'SM123', metadata: null, createdAt: new Date('2026-11-28T09:59:00.000Z'), attachments: [],
        outboundDispatch: { state: 'delivered', receipts: [{ providerStatus: 'delivered', deliveryState: 'delivered', occurredAt: new Date('2026-11-28T10:00:00.000Z') }] },
      }],
    }] as never);
    await app.register(commsPlugin);

    const response = await app.inject({ method: 'GET', url: '/api/comms/conversations' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.conversations[0].messages[0]).toMatchObject({
      status: 'accepted', deliveryStatus: 'delivered', deliveryProviderStatus: 'delivered',
    });
    expect(prismaMock.communicationConversation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: expect.objectContaining({
        messages: expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      }),
    }));
    expect(prismaMock.communicationConversation.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.updateMany).not.toHaveBeenCalled();
  });

  it('reports owner-scoped provider attempts and degraded reasoning without mutating AgentRun status', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    const runId = '22222222-2222-4222-8222-222222222222';
    const createdAt = new Date('2026-12-04T12:00:00.000Z');
    prismaMock.communicationConversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-1',
      messages: [{ agentRunId: runId }, { agentRunId: runId }, { agentRunId: null }],
    } as never);
    prismaMock.agentRun.findMany.mockResolvedValueOnce([{
      id: runId, status: 'completed', approvalStatus: 'approved', createdAt,
    }] as never);
    prismaMock.agentRunEvidence.findMany.mockResolvedValueOnce([
      { runId, sequence: 1, eventType: 'provider.attempt.failed', payload: { brain: 'secondary', provider: 'qwen', outcome: 'failure', fallback: false }, createdAt },
      { runId, sequence: 2, eventType: 'provider.attempt.completed', payload: { brain: 'logic', provider: 'openai', outcome: 'success', latencyMs: 420, fallback: false }, createdAt },
      { runId, sequence: 3, eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'standalone_logic', failedBrains: ['primary', 'secondary'], availableBrains: ['logic'], verified: false }, createdAt },
      { runId, sequence: 4, eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'verification_failed', failedBrains: [], availableBrains: ['primary', 'secondary', 'logic'], verified: false }, createdAt },
    ] as never);
    await app.register(commsPlugin);

    const response = await app.inject({ method: 'GET', url: '/api/comms/conversations/conversation-1/provider-report' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.runs[0]).toMatchObject({
      run: { id: runId, executionStatus: 'completed', approvalStatus: 'approved' },
      summary: { total: 2, succeeded: 1, failedOrBlocked: 1, degradedRuns: 1, fallbackEvents: 1 },
      fallbackEvents: [{ eventType: 'reasoning.degraded', payload: { fallbackStrategy: 'standalone_logic' } }],
    });
    expect(body.summary).toMatchObject({ runs: 1, providerAttempts: 2, succeeded: 1, failedOrBlocked: 1, degradedRuns: 1, fallbackEvents: 1 });
    expect(prismaMock.communicationConversation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-1', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    }));
    expect(prismaMock.agentRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: [runId] }, userId: '11111111-1111-4111-8111-111111111111' },
    }));
    expect(prismaMock.communicationConversation.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.updateMany).not.toHaveBeenCalled();
  });

  it('never assigns legacy ownerless conversations to the requesting owner during a read', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const response = await app.inject({ method: 'GET', url: '/api/comms/conversations' });

    expect(response.statusCode).toBe(200);
    expect(prismaMock.communicationConversation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { ownerUserId: '11111111-1111-4111-8111-111111111111' },
    }));
    expect(prismaMock.communicationConversation.updateMany).not.toHaveBeenCalled();
  });
});

describe('Comms conversation intelligence', () => {
  it('requires a request idempotency key before queuing Comms assist', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/assist',
      payload: { operation: 'summarize', conversationId: '7b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c11' },
    });
    expect(response.statusCode).toBe(400);
    expect(enqueueCommsAssistRun).not.toHaveBeenCalled();
  });

  it('keeps analysis owner-scoped and never dispatches a provider request', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/assist',
      payload: { operation: 'summarize', conversationId: '7b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c11', idempotencyKey: 'assist-request-key-0001' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      operation: 'summarize', output: 'RyanAI says hello & welcome', sourceMessageCount: 1, runId: 'assist-run-1',
    });
    expect(enqueueCommsAssistRun).toHaveBeenCalledWith(expect.objectContaining({
      ownerUserId: '11111111-1111-4111-8111-111111111111', idempotencyKey: 'assist-request-key-0001',
    }));
    expect(waitForAutonomousTask).toHaveBeenCalledExactlyOnceWith('assist-run-1', '11111111-1111-4111-8111-111111111111', 8_000);
    expect(prismaMock.communicationMessage.create).not.toHaveBeenCalled();
  });
});

describe('private RyanAI in-app Comms chat', () => {
  it('accepts an owner message, creates one durable AgentRun and persists RyanAI reply even when provider Comms is disabled', async () => {
    vi.stubEnv('COMMUNICATIONS_ENABLED', 'false');
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    prismaMock.communicationMessage.create.mockResolvedValueOnce({ id: 'in-app-message-1' });
    prismaMock.communicationMessage.findUnique
      .mockResolvedValueOnce({ metadata: { source: 'comms_in_app' }, conversationId: 'conversation-1' })
      // recordCommunication first checks for an existing reply; a new reply is absent.
      // The idempotency lookup misses before recordCommunication inserts a new reply.
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'in-app-reply-1',
        body: 'Certainly, Sir G. Your Comms chat is working.',
        status: 'response_generated',
        createdAt: new Date('2026-11-21T20:00:00.000Z'),
      });
    enqueueInboundCommunicationRun.mockResolvedValueOnce({
      runId: 'in-app-run-1', status: 'queued', replayed: false, notified: true,
    });
    waitForInboundCommunicationRun.mockResolvedValueOnce({
      completed: true, answer: 'Your Comms chat is working.',
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/chat',
      payload: { message: 'RyanAI, can you hear me?', idempotencyKey: 'in-app-chat-request-0001' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      messageId: 'in-app-message-1',
      runId: 'in-app-run-1',
      status: 'replied',
      reply: { id: 'in-app-reply-1', status: 'response_generated' },
    });
    expect(enqueueInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith({
      messageId: 'in-app-message-1',
      ownerUserId: '11111111-1111-4111-8111-111111111111',
      providerMessageId: 'inapp:11111111-1111-4111-8111-111111111111:in-app-chat-request-0001',
    });
    expect(waitForInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith('in-app-run-1', '11111111-1111-4111-8111-111111111111', 8_000);
    expect(prismaMock.communicationMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        providerMessageId: 'inapp-reply:in-app-message-1',
        direction: 'outbound',
        status: 'response_generated',
        direction: 'outbound',
        providerMessageId: 'inapp-reply:in-app-message-1',
        body: 'Certainly, Sir G. Your Comms chat is working.',
      }),
    }));
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'in-app-message-1' },
      data: { status: 'replied' },
    });
  });

  it('replays a completed in-app AgentRun without enqueueing another run or creating another logical reply', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    prismaMock.communicationMessage.create.mockRejectedValueOnce({ code: 'P2002' });
    prismaMock.communicationMessage.findUnique
      .mockResolvedValueOnce({
        id: 'in-app-message-existing',
        status: 'replied',
        metadata: { source: 'comms_in_app' },
        agentRunId: 'in-app-run-existing',
        body: 'RyanAI, can you hear me?',
        conversation: { channel: 'in_app', ownerUserId: '11111111-1111-4111-8111-111111111111' },
      })
      .mockResolvedValueOnce({
        metadata: { source: 'comms_in_app', agentRunId: 'in-app-run-existing' },
        conversationId: 'conversation-existing',
      })
      // No persisted reply exists yet; recordCommunication creates it.
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'in-app-reply-existing',
        direction: 'outbound',
        body: 'The persisted answer.',
        status: 'response_generated',
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
        conversation: {
          id: 'conversation-existing',
          channel: 'in_app',
          externalAddress: 'owner:11111111-1111-4111-8111-111111111111',
          ownerUserId: '11111111-1111-4111-8111-111111111111',
        },
      })
      .mockResolvedValueOnce({
        id: 'in-app-reply-existing',
        body: 'The persisted answer.',
        status: 'response_generated',
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
      });
    waitForInboundCommunicationRun.mockResolvedValueOnce({
      completed: true, answer: 'The persisted answer.',
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/chat',
      payload: { message: 'RyanAI, can you hear me?', idempotencyKey: 'in-app-chat-request-0001' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      messageId: 'in-app-message-existing',
      conversationId: 'conversation-existing',
      runId: 'in-app-run-existing',
      status: 'replied',
      replayed: true,
      reply: { id: 'in-app-reply-existing', body: 'The persisted answer.' },
    });
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
    expect(waitForInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith(
      'in-app-run-existing', '11111111-1111-4111-8111-111111111111', 8_000,
    );
    expect(prismaMock.communicationMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        direction: 'outbound',
        providerMessageId: 'inapp-reply:in-app-message-existing',
        body: 'Certainly, Sir G. The persisted answer.',
      }),
    }));
  });

  it('does not expose the private chat endpoint to non-owners', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: 'other-user', role: 'user', isOwner: false };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/chat',
      payload: { message: 'Hello', idempotencyKey: 'in-app-chat-request-0002' },
    });

    expect(response.statusCode).toBe(403);
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('returns a processing state rather than fabricating a reply when the AgentRun is not finished', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    prismaMock.communicationMessage.create.mockResolvedValueOnce({ id: 'in-app-message-2' });
    enqueueInboundCommunicationRun.mockResolvedValueOnce({ runId: 'in-app-run-1', status: 'queued', replayed: false, notified: true });
    waitForInboundCommunicationRun.mockResolvedValueOnce({ completed: false });

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/chat',
      payload: { message: 'Check my request', idempotencyKey: 'in-app-chat-request-0003' },
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ messageId: 'in-app-message-2', runId: 'in-app-run-1', status: 'processing' });
    expect(prismaMock.communicationMessage.upsert).not.toHaveBeenCalled();
  });

  it('polls the owner-scoped chat message and returns the persisted reply after the AgentRun completes', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    prismaMock.communicationMessage.findUnique
      .mockResolvedValueOnce({
        id: '11111111-1111-4111-8111-111111111111',
        conversationId: 'conversation-poll',
        direction: 'inbound',
        agentRunId: 'in-app-run-poll',
        conversation: { channel: 'in_app', ownerUserId: '11111111-1111-4111-8111-111111111111' },
      })
      .mockResolvedValueOnce({ conversationId: 'conversation-poll' })
      // The idempotency lookup misses before the reply row is inserted.
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'in-app-reply-poll',
        body: 'The persisted polling reply.',
        status: 'response_generated',
        createdAt: new Date('2026-11-29T08:00:00.000Z'),
      });
    waitForInboundCommunicationRun.mockResolvedValueOnce({
      completed: true, answer: 'The persisted polling reply.',
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/comms/chat/11111111-1111-4111-8111-111111111111',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      messageId: '11111111-1111-4111-8111-111111111111',
      conversationId: 'conversation-poll',
      runId: 'in-app-run-poll',
      status: 'replied',
      reply: { id: 'in-app-reply-poll', body: 'The persisted polling reply.' },
    });
    expect(waitForInboundCommunicationRun).toHaveBeenCalledExactlyOnceWith(
      'in-app-run-poll', '11111111-1111-4111-8111-111111111111', 1_000,
    );
    expect(prismaMock.communicationMessage.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: '11111111-1111-4111-8111-111111111111' },
      data: { status: 'replied' },
    });
  });

  it('keeps chat polling in processing state when the linked AgentRun has not completed', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: '22222222-2222-4222-8222-222222222222',
      conversationId: 'conversation-pending',
      direction: 'inbound',
      agentRunId: 'in-app-run-pending',
      conversation: { channel: 'in_app', ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });
    waitForInboundCommunicationRun.mockResolvedValueOnce({ completed: false });

    const response = await app.inject({
      method: 'GET',
      url: '/api/comms/chat/22222222-2222-4222-8222-222222222222',
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({
      messageId: '22222222-2222-4222-8222-222222222222',
      conversationId: 'conversation-pending',
      runId: 'in-app-run-pending',
      status: 'processing',
    });
    expect(prismaMock.communicationMessage.upsert).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.update).not.toHaveBeenCalled();
  });

});

describe('outbound Comms request validation', () => {
  it('rejects unsupported httpSMS attachments before approval lookup or reservation', async () => {
    vi.stubEnv('RYANAI_SMS_PROVIDER', 'httpsms');
    vi.stubEnv('HTTPSMS_API_KEY', 'test-httpsms-api-key');
    vi.stubEnv('HTTPSMS_WEBHOOK_SIGNING_KEY', 'test-httpsms-webhook-key');
    vi.stubEnv('HTTPSMS_PHONE_NUMBER', '+15555550000');
    vi.stubEnv('COMMUNICATION_ATTACHMENTS_ENABLED', 'true');
    vi.stubEnv('ATTACHMENT_SCANNER_ENABLED', 'true');

    const app = Fastify();
    apps.push(app);
    installAuthentication(app);
    app.addHook('onRequest', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true, pluginPreferences: {} };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/send',
      payload: {
        channel: 'sms',
        recipient: '+15555550123',
        message: 'This unsupported attachment send must be rejected safely.',
        idempotencyKey: 'comms-httpsms-attachment-0001',
        approvalId: '00000000-0000-4000-8000-000000000001',
        attachmentIds: ['00000000-0000-4000-8000-000000000002'],
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('httpSMS SMS sends do not support');
    expect(prismaMock.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(prismaMock.communicationConversation.upsert).not.toHaveBeenCalled();
    expect(prismaMock.communicationMessage.create).not.toHaveBeenCalled();
    expect(prismaMock.outboundCommsDispatch.create).not.toHaveBeenCalled();
  });

  it('blocks provider dispatch when explicit test authorization is absent', async () => {
    vi.stubEnv('RYANAI_COMMS_TEST_AUTHORIZED', 'false');
    const response = await send('/api/comms/send', '', {});
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toContain('owner explicitly authorizes a communications test');
    expect(prismaMock.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('blocks outbound dispatch when the recipient has not been verified', async () => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC00000000000000000000000000000000');
    vi.stubEnv('TWILIO_PHONE_NUMBER', '+15555550000');
    vi.stubEnv('TWILIO_STATUS_CALLBACK_URL', 'https://ryanai.example.test/api/webhooks/twilio/status');
    vi.stubEnv('TWILIO_STATUS_WEBHOOK_URL', 'https://ryanai.example.test/api/webhooks/twilio/status');
    const response = await send('/api/comms/send', '', {
      channel: 'sms',
      recipient: '+15555550123',
      message: 'This must not be sent',
      idempotencyKey: 'comms-test-key-0001',
      approvalId: '00000000-0000-4000-8000-000000000001',
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain('verified owner destination');
    expect(prismaMock.communicationConversation.upsert).not.toHaveBeenCalled();
  });

  it('rejects an AgentRun that is not owned by the authenticated owner before dispatch', async () => {
    const response = await send('/api/comms/send', '', {
      channel: 'sms',
      recipient: '+15555550123',
      message: 'This must not be sent',
      idempotencyKey: 'comms-test-key-agent-run',
      agentRunId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toContain('AgentRun was not found for this owner');
    expect(prismaMock.agentRun.findFirst).toHaveBeenCalledWith({
      where: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', userId: '11111111-1111-4111-8111-111111111111' },
      select: { id: true },
    });
    expect(prismaMock.communicationConversation.upsert).not.toHaveBeenCalled();
  });

  it('requires an idempotency key before reserving or sending a provider request', async () => {
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/send',
      payload: { channel: 'whatsapp', recipient: '+15555550123', message: 'Hello Sir' },
    });

    expect(response.statusCode).toBe(400);
    expect(prismaMock.communicationConversation.upsert).not.toHaveBeenCalled();
  });
});

describe('Resend outbound email dispatch', () => {
  it('uses an owner-approved idempotent Resend dispatch and records provider acceptance', async () => {
    const approvalId = '00000000-0000-4000-8000-000000000011';
    const messageId = 'email-message-1';
    const dispatchId = 'dispatch-email-send-1';
    vi.stubEnv('COMMUNICATIONS_ENABLED', 'true');
    vi.stubEnv('RYANAI_COMMS_TEST_AUTHORIZED', 'true');
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubEnv('RESEND_FROM_EMAIL', 'RyanAI <noreply@ryanai.example>');
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test_secret');
    vi.stubEnv('RYANAI_OWNER_EMAIL', 'owner@ryanai.example');
    resendSend.mockResolvedValue({ data: { id: 're_email_send_1' }, error: null });
    prismaMock.$transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) => callback(prismaMock));
    prismaMock.$queryRawUnsafe.mockImplementation(async (query: string) => {
      if (query.includes('comms_verified_destinations')) return [{ id: 'destination-1' }];
      if (query.includes('SELECT id, status')) return [{ id: approvalId, status: 'approved', unexpired: true }];
      if (query.includes('UPDATE public.comms_send_approvals')) return [{ id: approvalId }];
      return [];
    });
    prismaMock.communicationMessage.findUnique.mockResolvedValueOnce({
      id: messageId, conversationId: 'conversation-1', direction: 'outbound',
      body: 'A verified email message', status: 'dispatching', providerMessageId: null,
    });
    prismaMock.outboundCommsDispatch.findUnique
      .mockResolvedValueOnce({
        id: dispatchId, state: 'reserved', providerMessageId: null,
        communicationMessageId: messageId, agentRunId: null, approvalId,
        channel: 'email', recipient: 'verified@example.test', provider: 'resend',
      })
      .mockResolvedValueOnce({ id: dispatchId, state: 'reserved', updatedAt: new Date() });

    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true, pluginPreferences: {} };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    const response = await app.inject({
      method: 'POST',
      url: '/api/comms/send',
      payload: {
        channel: 'email',
        recipient: 'verified@example.test',
        message: 'A verified email message',
        subject: 'RyanAI delivery test',
        idempotencyKey: 'resend-email-idempotency-0001',
        approvalId,
      },
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ success: true, channel: 'email', provider: 'resend', providerId: 're_email_send_1', status: 'accepted_by_provider', dispatchId });
    expect(resendSend).toHaveBeenCalledWith(expect.objectContaining({
      from: 'RyanAI <noreply@ryanai.example>',
      to: ['verified@example.test'],
      subject: 'RyanAI delivery test',
      text: 'A verified email message',
      tags: [
        { name: 'ryanai_dispatch_id', value: dispatchId },
        { name: 'ryanai_message_id', value: messageId },
      ],
    }), { idempotencyKey: 'resend-email-idempotency-0001' });
    expect(prismaMock.outboundCommsDispatch.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ provider: 'resend', channel: 'email', approvalId })],
      skipDuplicates: true,
    }));
    expect(twilioSend).not.toHaveBeenCalled();
  });
});

describe('Resend delivery webhook', () => {
  it('persists a signed delivery event as an immutable receipt and advances the dispatch', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test_secret');
    resendVerify.mockReturnValue({
      type: 'email.delivered',
      data: {
        email_id: 're_email_test',
        created_at: '2026-12-12T00:00:00.000Z',
        tags: [{ name: 'ryanai_dispatch_id', value: 'dispatch-email-1' }],
      },
    });
    prismaMock.outboundCommsDispatch.findUnique.mockResolvedValue({
      id: 'dispatch-email-1',
      communicationMessageId: 'email-message-1',
      approvalId: '00000000-0000-4000-8000-000000000012',
      channel: 'email',
      provider: 'resend',
      providerMessageId: 're_email_test',
      state: 'accepted',
    });
    prismaMock.commsDeliveryReceipt.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'receipt-email-1' });
    prismaMock.commsDeliveryReceipt.createMany.mockResolvedValue({ count: 1 });
    prismaMock.communicationMessage.findUnique.mockResolvedValue({
      conversation: { ownerUserId: '11111111-1111-4111-8111-111111111111' },
    });

    const app = Fastify();
    apps.push(app);
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/resend/inbound',
      payload: '{}',
      headers: {
        'content-type': 'application/json',
        'svix-id': 'evt_resend_delivery_1',
        'svix-timestamp': '1797033600',
        'svix-signature': 'v1,test-signature',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ received: true, updated: true, deliveryState: 'delivered', replayed: false });
    expect(resendVerify).toHaveBeenCalledWith(expect.objectContaining({ webhookSecret: 'whsec_test_secret' }));
    expect(prismaMock.commsDeliveryReceipt.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ providerMessageId: 're_email_test', providerStatus: 'email.delivered', deliveryState: 'delivered' })],
      skipDuplicates: true,
    }));
    expect(prismaMock.outboundCommsDispatch.updateMany).toHaveBeenCalled();
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE public.comms_send_approvals'),
      '00000000-0000-4000-8000-000000000012',
      're_email_test',
      'email.delivered',
    );
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO public.phonelink_events'),
      'receipt-email-1',
      'comms.delivery.updated',
      'RyanAI email delivery update',
      'EMAIL delivery status: delivered',
      'delivered',
      '11111111-1111-4111-8111-111111111111',
    );
  });

  it('does not treat a Resend sent event as delivered', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test_secret');
    resendVerify.mockReturnValue({
      type: 'email.sent',
      data: { email_id: 're_email_test', tags: [{ name: 'ryanai_dispatch_id', value: 'dispatch-email-2' }] },
    });
    prismaMock.outboundCommsDispatch.findUnique.mockResolvedValue({
      id: 'dispatch-email-2', communicationMessageId: 'email-message-2', approvalId: null,
      channel: 'email', provider: 'resend', providerMessageId: 're_email_test', state: 'accepted',
    });
    prismaMock.commsDeliveryReceipt.findUnique.mockResolvedValue({ id: 'receipt-email-2' });
    const app = Fastify();
    apps.push(app);
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);
    const response = await app.inject({
      method: 'POST', url: '/api/webhooks/resend/inbound', payload: '{}',
      headers: { 'content-type': 'application/json', 'svix-id': 'evt_resend_sent_1', 'svix-timestamp': '1797033600', 'svix-signature': 'v1,test-signature' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ deliveryState: 'accepted_by_provider' });
    expect(prismaMock.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
  });
});

describe('Comms feature gates', () => {
  it('keeps workspace history and status routes available when outbound communications are disabled', async () => {
    vi.stubEnv('COMMUNICATIONS_ENABLED', 'false');
    const app = Fastify();
    apps.push(app);
    app.decorateRequest('authUser', null);
    app.addHook('preHandler', async (request) => {
      request.authUser = { id: '11111111-1111-4111-8111-111111111111', role: 'user', isOwner: true };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const [history, status] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/comms/conversations' }),
      app.inject({ method: 'GET', url: '/api/comms/status' }),
    ]);
    expect(history.statusCode).toBe(200);
    expect(history.json().conversations).toEqual([]);
    expect(status.statusCode).toBe(200);
    expect(status.json().enabled).toBe(false);
  });

  it('rejects non-owner attachment preparation, status, and download before touching storage', async () => {
    const app = Fastify();
    apps.push(app);
    installAuthentication(app);
    app.addHook('onRequest', async (request) => {
      request.authUser = { id: '22222222-2222-4222-8222-222222222222', role: 'user', isOwner: false, pluginPreferences: {} };
    });
    app.decorate('prisma', prismaMock as never);
    await app.register(commsPlugin);

    const [prepare, status, download] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/comms/attachments/prepare', payload: {}, headers: { 'content-type': 'application/json' } }),
      app.inject({ method: 'GET', url: '/api/comms/attachments/status?ids=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      app.inject({ method: 'GET', url: '/api/comms/attachments/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/download' }),
    ]);

    expect(prepare.statusCode).toBe(403);
    expect(status.statusCode).toBe(403);
    expect(download.statusCode).toBe(403);
    expect(prismaMock.communicationMessage.findUnique).not.toHaveBeenCalled();
  });

  it('blocks outbound dispatch with a clear 503 while keeping the route registered', async () => {
    vi.stubEnv('COMMUNICATIONS_ENABLED', 'false');
    const response = await send('/api/comms/send', '', {});
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toContain('history and workspace access remain available');
    expect(enqueueInboundCommunicationRun).not.toHaveBeenCalled();
  });

  it('blocks attachment upload preparation until the scanner and attachment flag are enabled', async () => {
    vi.stubEnv('COMMUNICATION_ATTACHMENTS_ENABLED', 'false');
    vi.stubEnv('ATTACHMENT_SCANNER_ENABLED', 'true');
    const response = await send('/api/comms/attachments/prepare', '', {});
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'Communication attachments are disabled.' });
  });
});
