import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { twilioStatusCallbackPlugin, mapTwilioDeliveryState } from './twilioStatusCallback.js';
import { ryanAIPaEventBridge } from '../selfPatch/ryanAIPaEventBridge.js';

const token = 'twilio-status-test-auth-token';
const url = 'https://api.example.test/api/webhooks/twilio/status';
const sid = 'SM' + 'a'.repeat(32);
const commitSha = 'b'.repeat(40);
const receiptId = '11111111-1111-4111-8111-111111111111';
const apps: FastifyInstance[] = [];
const agentRunTransaction = {
  $queryRaw: vi.fn().mockResolvedValue([]),
  agentRunEvidence: {
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
  },
};
const prisma = {
  outboundCommsDispatch: {
    findUnique: vi.fn().mockResolvedValue({
      id: 'dispatch-1',
      communicationMessageId: 'message-1',
      approvalId: 'approval-1',
      providerMessageId: sid,
      state: 'accepted',
      agentRunId: 'run-1',
      channel: 'sms',
    }),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  },
  commsDeliveryReceipt: {
    findUnique: vi.fn().mockResolvedValue({ id: receiptId }),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
  },
  communicationMessage: {
    findUnique: vi.fn().mockResolvedValue({ conversation: { ownerUserId: '22222222-2222-4222-8222-222222222222' } }),
  },
  $executeRawUnsafe: vi.fn().mockResolvedValue(1),
  // A receipt linked to an AgentRun is appended inside prisma.$transaction
  // (linkReceiptToAgentRun -> appendRunEvidence). Provide the transaction client
  // those helpers use; raw SQL here stays on $queryRaw, so the $executeRawUnsafe
  // assertions above still see only the approval and PhoneLink statements.
  $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(agentRunTransaction)),
};

async function post(body: Record<string, string>, overrides: { signature?: string; configuredUrl?: string; authToken?: string | null } = {}) {
  if (overrides.authToken === null) delete process.env.TWILIO_AUTH_TOKEN;
  else process.env.TWILIO_AUTH_TOKEN = overrides.authToken ?? token;
  process.env.TWILIO_STATUS_WEBHOOK_URL = overrides.configuredUrl ?? url;
  process.env.TWILIO_ACCOUNT_SID = 'AC' + 'c'.repeat(32);
  process.env.NETLIFY_COMMIT_REF = commitSha;
  const signature = overrides.signature ?? twilio.getExpectedTwilioSignature(token, url, body);
  const app = Fastify();
  apps.push(app);
  app.decorate('prisma', prisma as never);
  await app.register(twilioStatusCallbackPlugin);
  return app.inject({
    method: 'POST',
    url: '/api/webhooks/twilio/status',
    payload: new URLSearchParams(body).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
  });
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map(app => app.close()));
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_STATUS_WEBHOOK_URL;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.NETLIFY_COMMIT_REF;
  vi.clearAllMocks();
});

describe('Twilio delivery status callback', () => {
  it('maps only messaging delivered to delivered; voice completion is not delivery proof', () => {
    expect(mapTwilioDeliveryState('sms', 'delivered')).toBe('delivered');
    expect(mapTwilioDeliveryState('voice', 'completed')).toBe('accepted_by_provider');
    expect(mapTwilioDeliveryState('whatsapp', 'undelivered')).toBe('failed');
    expect(mapTwilioDeliveryState('sms', 'mystery')).toBe('unknown');
    expect(mapTwilioDeliveryState('sms', 'queued')).toBe('queued');
  });

  it('rejects a missing authentication configuration', async () => {
    const response = await post({ MessageSid: sid, MessageStatus: 'delivered' }, { authToken: null, configuredUrl: '' });
    expect(response.statusCode).toBe(503);
  });

  it('rejects a forged Twilio signature before touching the dispatch store', async () => {
    const response = await post({ MessageSid: sid, MessageStatus: 'delivered' }, { signature: 'forged' });
    expect(response.statusCode).toBe(401);
    expect(prisma.outboundCommsDispatch.findUnique).not.toHaveBeenCalled();
    expect(prisma.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
  });

  it('appends an authenticated receipt, advances only dispatch state, and forwards metadata-only PA evidence', async () => {
    const received = vi.fn();
    ryanAIPaEventBridge.on('event', received);
    const body = {
      AccountSid: 'AC' + 'c'.repeat(32),
      MessageSid: sid,
      MessageStatus: 'delivered',
      To: '+15555550123',
      From: '+15555550124',
    };
    try {
      prisma.commsDeliveryReceipt.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: receiptId });
      prisma.commsDeliveryReceipt.createMany.mockResolvedValueOnce({ count: 1 });
      const response = await post(body);
      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ accepted: true, state: 'delivered' });
      expect(prisma.commsDeliveryReceipt.createMany).toHaveBeenCalledTimes(1);
      const rawStatements = prisma.$executeRawUnsafe.mock.calls.map(([query]) => String(query));
      const approvalUpdate = rawStatements.find(query => query.includes('public.comms_send_approvals')) ?? '';
      const phoneLinkUpdate = rawStatements.find(query => query.includes('public.phonelink_events')) ?? '';
      expect(rawStatements).toHaveLength(2);
      expect(phoneLinkUpdate).toContain("md5($1::text || ':' || d.id::text)::uuid");
      expect(phoneLinkUpdate).toContain('d.capabilities @>');
      expect(phoneLinkUpdate).toContain('comms.receive');
      expect(phoneLinkUpdate).toContain('ON CONFLICT (id) DO NOTHING');
      expect(approvalUpdate).toContain('public.comms_delivery_receipts');
      expect(approvalUpdate).toContain('WHERE id = $1::uuid');
      expect(approvalUpdate).toContain('AND provider_message_id = $2');
      expect(approvalUpdate).toContain('ORDER BY occurred_at DESC, created_at DESC');
      expect(approvalUpdate).toContain("status IN ('dispatching', 'accepted', 'unknown', 'failed')");
      expect(approvalUpdate).toContain('FROM public.outbound_comms_dispatch');
      expect(approvalUpdate).toContain('FROM public.outbound_comms_dispatches');
      expect(approvalUpdate).not.toContain('FROM public.outbound_comms_dispatch ');
      expect(approvalUpdate).toContain(") = 'delivered' THEN 'accepted'");
      expect(approvalUpdate).toContain(") = 'failed' THEN 'failed'");
      expect(prisma.outboundCommsDispatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'dispatch-1', state: { in: expect.arrayContaining(['accepted']) } },
        data: expect.objectContaining({ state: 'delivered' }),
      }));
      // Delivery callbacks may update dispatch, approval, and PhoneLink inbox evidence.
      // They must never write AgentRun execution status or lifecycle fields.
      expect(rawStatements.join('\n')).not.toMatch(/agent_runs|agent_run_id|UPDATE\s+.*agent_run/i);
      expect(prisma.outboundCommsDispatch.update).not.toHaveBeenCalled();
      expect(received).toHaveBeenCalledTimes(1);
      expect(received.mock.calls[0][0]).toMatchObject({
        eventId: '11111111-1111-4111-8111-111111111111',
        eventType: 'comms.delivery.receipt',
        source: 'ryanai-comms',
        channel: 'sms',
        state: 'delivered',
        commitSha,
      });
      expect(JSON.stringify(received.mock.calls[0][0])).not.toContain('+15555550123');
      expect(JSON.stringify(received.mock.calls[0][0])).not.toContain('+15555550124');
    } finally {
      ryanAIPaEventBridge.off('event', received);
    }
  });

  it('does not update an owner approval for inbound automated replies without an approval binding', async () => {
    prisma.outboundCommsDispatch.findUnique.mockResolvedValue({
      id: 'dispatch-inbound-reply',
      communicationMessageId: 'message-inbound-reply',
      approvalId: null,
      providerMessageId: sid,
      state: 'accepted',
      agentRunId: 'run-inbound-reply',
      channel: 'sms',
    }).mockResolvedValueOnce({
      id: 'dispatch-inbound-reply',
      communicationMessageId: 'message-inbound-reply',
      channel: 'sms',
      providerMessageId: sid,
    });
    const response = await post({
      AccountSid: 'AC' + 'c'.repeat(32),
      MessageSid: sid,
      MessageStatus: 'delivered',
    });
    expect(response.statusCode).toBe(202);
    expect(prisma.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect(String(prisma.$executeRawUnsafe.mock.calls[0][0])).toContain('public.phonelink_events');
  });

  it('keeps the authenticated provider callback successful if the PhoneLink inbox is unavailable', async () => {
    prisma.outboundCommsDispatch.findUnique.mockResolvedValue({
      id: 'dispatch-phone-link-outage',
      communicationMessageId: 'message-phone-link-outage',
      approvalId: null,
      providerMessageId: sid,
      state: 'accepted',
      agentRunId: 'run-phone-link-outage',
      channel: 'sms',
    }).mockResolvedValueOnce({
      id: 'dispatch-phone-link-outage',
      communicationMessageId: 'message-phone-link-outage',
      channel: 'sms',
      providerMessageId: sid,
    });
    prisma.$executeRawUnsafe.mockRejectedValueOnce(new Error('PhoneLink inbox table is unavailable'));
    const response = await post({
      AccountSid: 'AC' + 'c'.repeat(32),
      MessageSid: sid,
      MessageStatus: 'delivered',
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, state: 'delivered' });
  });

  it.each([
    ['queued', 'queued'],
    ['mystery', 'unknown'],
  ])('does not promote owner approval for a %s callback', async (providerStatus, expectedState) => {
    const response = await post({
      AccountSid: 'AC' + 'c'.repeat(32),
      MessageSid: sid,
      MessageStatus: providerStatus,
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, state: expectedState });
    expect(prisma.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
    expect(prisma.outboundCommsDispatch.updateMany).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect(String(prisma.$executeRawUnsafe.mock.calls[0][0])).toContain('public.phonelink_events');
  });

  it('returns retryable when the governed dispatch is not committed yet', async () => {
    prisma.outboundCommsDispatch.findUnique.mockResolvedValueOnce(null);
    const response = await post({ AccountSid: 'AC' + 'c'.repeat(32), MessageSid: sid, MessageStatus: 'delivered' });
    expect(response.statusCode).toBe(503);
    expect(prisma.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
  });

  it('deduplicates an authenticated replay without creating a second receipt', async () => {
    prisma.commsDeliveryReceipt.findUnique.mockResolvedValueOnce({ id: '11111111-1111-4111-8111-111111111111' });
    const response = await post({ AccountSid: 'AC' + 'c'.repeat(32), MessageSid: sid, MessageStatus: 'delivered' });
    expect(response.statusCode).toBe(202);
    expect(prisma.commsDeliveryReceipt.createMany).not.toHaveBeenCalled();
  });

  it('reuses the immutable receipt ID as the PA event ID on callback replay', async () => {
    const received = vi.fn();
    ryanAIPaEventBridge.on('event', received);
    const body = {
      AccountSid: 'AC' + 'c'.repeat(32),
      MessageSid: sid,
      MessageStatus: 'delivered',
    };
    try {
      const first = await post(body);
      prisma.commsDeliveryReceipt.findUnique.mockResolvedValueOnce({
        id: '11111111-1111-4111-8111-111111111111',
      });
      const replay = await post(body);
      expect(first.statusCode).toBe(202);
      expect(replay.statusCode).toBe(202);
      expect(received).toHaveBeenCalledTimes(2);
      const inboxCalls = prisma.$executeRawUnsafe.mock.calls.filter(([query]) => String(query).includes('public.phonelink_events'));
      expect(inboxCalls).toHaveLength(2);
      expect(inboxCalls[0][1]).toBe(receiptId);
      expect(inboxCalls[1][1]).toBe(receiptId);
      expect(received.mock.calls[0][0].eventId).toBe(receiptId);
      expect(received.mock.calls[1][0].eventId).toBe(received.mock.calls[0][0].eventId);
    } finally {
      ryanAIPaEventBridge.off('event', received);
    }
  });
});
