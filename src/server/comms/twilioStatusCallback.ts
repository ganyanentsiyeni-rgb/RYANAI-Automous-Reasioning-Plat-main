import { createHash } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import formbody from '@fastify/formbody';
import twilio from 'twilio';
import type { CommsDeliveryState, RyanAIEvent } from '../selfPatch/ryanAIEventContract.js';
import { ryanAIPaEventBridge } from '../selfPatch/ryanAIPaEventBridge.js';
import { appendCommsDeliveryReceiptIdempotent } from './deliveryReceipts.js';
import { advanceOutboundCommsDispatchFromReceipt } from './outboundDispatch.js';
import { TwilioSmsProvider } from './twilioSmsProvider.js';

type TwilioStatusBody = Record<string, string | undefined>;

const TERMINAL_FAILURES = new Set(['failed', 'undelivered', 'busy', 'no-answer', 'canceled']);

export function mapTwilioDeliveryState(channel: string, providerStatus: string): CommsDeliveryState {
  const status = providerStatus.trim().toLowerCase();
  if (TERMINAL_FAILURES.has(status)) return 'failed';
  if (status === 'delivered' && (channel === 'sms' || channel === 'whatsapp')) return 'delivered';
  if (['queued', 'scheduled'].includes(status)) return 'queued';
  if (['accepted', 'sending', 'sent', 'in-progress', 'ringing', 'initiated', 'completed'].includes(status)) {
    // A completed voice call proves call completion, not that the recipient heard the message.
    return 'accepted_by_provider';
  }
  return 'unknown';
}

function statusFromBody(body: TwilioStatusBody): string {
  return (body.MessageStatus || body.SmsStatus || body.CallStatus || '').trim().toLowerCase();
}

function providerIdFromBody(body: TwilioStatusBody): string {
  return (body.MessageSid || body.CallSid || '').trim();
}

function webhookAuth(urlEnv: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = process.env.TWILIO_AUTH_TOKEN?.trim();
    const configuredUrl = process.env[urlEnv]?.trim();
    const signature = request.headers['x-twilio-signature'];
    const secureUrl = (() => {
      try {
        return Boolean(configuredUrl && new URL(configuredUrl).protocol === 'https:');
      } catch {
        return false;
      }
    })();
    if (!token || !configuredUrl || !secureUrl) {
      return reply.code(503).send({ accepted: false, state: 'not_configured' });
    }
    if (typeof signature !== 'string' || !twilio.validateRequest(
      token, signature, configuredUrl, (request.body || {}) as Record<string, string>,
    )) return reply.code(401).send({ accepted: false, state: 'unauthorized' });
    const expectedAccountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const body = request.body as TwilioStatusBody;
    if (expectedAccountSid && body.AccountSid !== expectedAccountSid) {
      return reply.code(401).send({ accepted: false, state: 'account_mismatch' });
    }
  };
}

/**
 * Receives Twilio's signed outbound delivery callbacks. Provider status is
 * persisted against the already-created outbound message before PA observes
 * a metadata-only RyanAI event. No callback body, address, or message content
 * is forwarded to PA.
 */
export const twilioStatusCallbackPlugin: FastifyPluginAsync = async (fastify) => {
  await fastify.register(formbody);
  fastify.post('/api/webhooks/twilio/status', {
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    preHandler: webhookAuth('TWILIO_STATUS_WEBHOOK_URL'),
  }, async (request, reply) => {
    const body = request.body as TwilioStatusBody;
    const providerMessageId = providerIdFromBody(body);
    const providerStatus = statusFromBody(body);
    if (!providerMessageId || !providerStatus || !/^(SM|MM|CA)[a-f0-9]{32}$/i.test(providerMessageId)) {
      return reply.code(400).send({ accepted: false, state: 'invalid_callback' });
    }

    const dispatch = await fastify.prisma.outboundCommsDispatch.findUnique({
      where: { providerMessageId },
      select: {
        id: true,
        communicationMessageId: true,
        approvalId: true,
        state: true,
        agentRunId: true,
        channel: true,
      },
    });
    // The governed dispatch reservation is the callback correlation boundary.
    // Retry the provider callback if it races the dispatch commit.
    if (!dispatch) {
      return reply.code(503).send({ accepted: false, state: 'dispatch_record_not_ready' });
    }

    const channel = dispatch.channel;
    if (!['whatsapp', 'sms', 'voice'].includes(channel)) {
      return reply.code(400).send({ accepted: false, state: 'unsupported_channel' });
    }
    let deliveryState = mapTwilioDeliveryState(channel, providerStatus);
    if (channel === 'sms') {
      const smsProvider = new TwilioSmsProvider();
      const normalized = smsProvider.normalizeDeliveryState({
        id: providerMessageId,
        type: 'message.status',
        data: body,
      });
      if (normalized === 'delivered') deliveryState = 'delivered';
      else if (normalized === 'failed' || normalized === 'undelivered') deliveryState = 'failed';
      else if (normalized === 'sent') deliveryState = 'accepted_by_provider';
      else if (normalized === 'accepted' && !['queued', 'scheduled'].includes(providerStatus.trim().toLowerCase())) {
        deliveryState = 'accepted_by_provider';
      }
    }
    const metadata = {
      accountSid: body.AccountSid ?? null,
      errorCode: body.ErrorCode ?? null,
      errorMessage: body.ErrorMessage ?? null,
    };
    const receipt = await appendCommsDeliveryReceiptIdempotent(fastify.prisma, {
      dispatchId: dispatch.id,
      communicationMessageId: dispatch.communicationMessageId,
      providerMessageId,
      providerStatus,
      deliveryState,
      metadata,
    });
    await advanceOutboundCommsDispatchFromReceipt(fastify.prisma, {
      dispatchId: dispatch.id,
      deliveryState,
    });
    // Queued and unknown callbacks are persisted as evidence, but they do not
    // prove provider acceptance and must not advance the owner approval.
    if (dispatch.approvalId && deliveryState !== 'queued' && deliveryState !== 'unknown') {
      await fastify.prisma.$executeRawUnsafe(
        `UPDATE public.comms_send_approvals
            SET status = CASE
                  -- Dispatch state is monotonic; a late failure callback must not
                  -- reverse a delivery already confirmed by an earlier receipt.
                  WHEN (
                    SELECT state FROM public.outbound_comms_dispatches
                     WHERE provider_message_id = $2
                     LIMIT 1
                  ) = 'delivered' THEN 'accepted'
                  WHEN (
                    SELECT delivery_state FROM public.comms_delivery_receipts
                     WHERE provider_message_id = $2
                     ORDER BY occurred_at DESC, created_at DESC
                     LIMIT 1
                  ) = 'failed' THEN 'failed'
                  ELSE 'accepted'
                END,
                provider_status = COALESCE((
                  SELECT provider_status FROM public.comms_delivery_receipts
                   WHERE provider_message_id = $2
                   ORDER BY occurred_at DESC, created_at DESC
                   LIMIT 1
                ), $3),
                updated_at = NOW()
          WHERE id = $1::uuid
            AND provider_message_id = $2
            AND status IN ('dispatching', 'accepted', 'unknown', 'failed')`,
        dispatch.approvalId,
        providerMessageId,
        providerStatus,
      );
    }

    // Mirror the immutable provider receipt into each opted-in paired PhoneLink inbox.
    // The event ID is deterministic per receipt/device, so callback retries cannot duplicate it.
    // This is best-effort: a PhoneLink storage outage must never reject an authenticated
    // provider callback after the Comms receipt has already been durably recorded.
    try {
      const message = await fastify.prisma.communicationMessage.findUnique({
        where: { id: dispatch.communicationMessageId },
        select: { conversation: { select: { ownerUserId: true } } },
      });
      const ownerUserId = message?.conversation?.ownerUserId;
      if (ownerUserId) {
        await fastify.prisma.$executeRawUnsafe(
          `INSERT INTO public.phonelink_events
             (id, user_id, device_id, event_type, title, body, metadata, status, expires_at)
           SELECT md5($1::text || ':' || d.id::text)::uuid, d.user_id, d.id, $2, $3, $4,
                  jsonb_build_object('channel', $5::text, 'state', $6::text, 'receiptId', $1::text),
                  'queued', NOW() + INTERVAL '7 days'
             FROM public.phonelink_devices d
            WHERE d.user_id = $7::uuid
              AND d.status = 'paired'
              AND d.capabilities @> '[\"comms.receive\"]'::jsonb
           ON CONFLICT (id) DO NOTHING`,
          receipt.receiptId,
          'comms.delivery.updated',
          'RyanAI Comms delivery update',
          `${channel.toUpperCase()} delivery status: ${deliveryState}`,
          channel,
          deliveryState,
          ownerUserId,
        );
      }
    } catch (error) {
      request.log.warn({ err: error, receiptId: receipt.receiptId }, 'Comms receipt persisted; PhoneLink inbox update could not be queued');
    }

    const commitSha = (
      process.env.VERCEL_GIT_COMMIT_SHA
      || process.env.RENDER_GIT_COMMIT
      || process.env.RAILWAY_GIT_COMMIT_SHA
      || process.env.GITHUB_SHA
      || ''
    ).trim();
    if (/^[a-f0-9]{40}$/i.test(commitSha)) {
      const event: RyanAIEvent = {
        schemaVersion: 1,
        eventType: 'comms.delivery.receipt',
        source: 'ryanai-comms',
        repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
        commitSha,
        // The immutable receipt UUID is also the PA event id, so webhook replays
        // carry the same identity and downstream consumers can deduplicate them.
        eventId: receipt.receiptId,
        correlationId: `twilio:${providerMessageId}:dispatch:${dispatch.id}`,
        occurredAt: new Date().toISOString(),
        channel: channel as 'whatsapp' | 'sms' | 'voice',
        state: deliveryState,
        providerReferenceHash: createHash('sha256').update(providerMessageId).digest('hex'),
      };
      ryanAIPaEventBridge.publish(event);
    } else {
      request.log.warn({ providerMessageId, dispatchId: dispatch.id }, 'Twilio delivery receipt persisted; PA event omitted because runtime commit SHA is unavailable');
    }

    request.log.info({
      providerMessageId,
      channel,
      providerStatus,
      deliveryState,
      receiptId: receipt.receiptId,
      replayed: receipt.replayed,
      dispatchId: dispatch.id,
      agentRunId: dispatch.agentRunId,
    }, 'Authenticated Twilio delivery receipt appended');
    return reply.code(202).send({ accepted: true, state: deliveryState });
  });
};
