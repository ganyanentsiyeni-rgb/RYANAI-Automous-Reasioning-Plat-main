import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import twilio from 'twilio';
import formbody from '@fastify/formbody';
import rawBody from 'fastify-raw-body';
import { Resend } from 'resend';
import { enqueueInboundCommunicationRun, waitForInboundCommunicationRun, enqueueCommsAssistRun } from './agentRuns.js';
import { beginOutboundCommunication, claimInboundCommunication, claimInboundCommunicationReply, completeOutboundCommunication, markOutboundCommunicationUnknown, OutboundIdempotencyConflictError, prepareOutboundCommunication, recordCommunication } from './history.js';
import { addressOwnerMessage, getOwnerGreeting } from './personalization.js';
import { waitForAutonomousTask } from '../../agent/operations.js';
import { createCommsUploadIntents, createCommsStorageAdmin, cleanCommsAttachmentUrls, downloadCleanCommsAttachments, downloadResendMedia, getCommsAttachmentScanStates, getCommsAttachmentStatuses, getOwnerInboundUserId, storeInboundCommsAttachment, storeTwilioMediaForCommunication } from './attachments.js';
import { addressOwnerResponse, RYANAI_LOCALE } from '../../shared/ryanIdentity.js';
import { areCommunicationAttachmentsEnabled, isCommunicationsEnabled, isCommunicationsTestAuthorized } from './featureFlags.js';
import { assertCommsActionAuthorized, buildCommsActionPayload, claimCommsAction, finishCommsAction } from './authorization.js';
import { reserveOutboundCommsDispatch, claimOutboundCommsDispatch, markOutboundCommsDispatchAccepted, markOutboundCommsDispatchUncertain, advanceOutboundCommsDispatchFromReceipt, reconcileOutboundCommsDispatchFromReceipts } from './outboundDispatch.js';
import { appendCommsDeliveryReceiptIdempotent } from './deliveryReceipts.js';
import { HttpSmsProvider } from './httpSmsProvider.js';
import { TwilioSmsProvider } from './twilioSmsProvider.js';
import type { SmsProvider } from './smsProvider.js';
import { parseSmsProviderWebhook } from './smsWebhookBoundary.js';
import { getSupabaseAdminKey } from '../supabaseAdmin.js';
import { captureHumanGateInboundResponse } from './humanGateInboundResponse.js';

async function reconcileReplayApproval(
  prisma: Parameters<typeof finishCommsAction>[0],
  approvalId: string,
  dispatchState: string,
  providerMessageId: string | null,
): Promise<void> {
  const status = dispatchState === 'failed'
    ? 'failed'
    : ['accepted', 'delivered'].includes(dispatchState)
      ? 'accepted'
      : 'unknown';
  await finishCommsAction(prisma, approvalId, { status, providerMessageId });
}

type Channel = 'whatsapp' | 'sms' | 'voice' | 'email';
type CommsBody = { channel?: Channel; recipient?: string; message?: string; subject?: string; contentSid?: string; contentVariables?: string; idempotencyKey?: string; attachmentIds?: string[]; approvalId?: string; agentRunId?: string };
const MAX_MESSAGE_LENGTH = 4000;
const E164 = /^\+[1-9]\d{7,14}$/;

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
  })[char] ?? char);
}
function normalizePhone(value: string): string {
  return value.replace(/^whatsapp:/i, '').replace(/[^+\d]/g, '');
}
function emailAddress(value: string): string {
  const match = value.match(/<([^<>]+)>/);
  return (match?.[1] ?? value).trim().toLowerCase();
}
function resendDeliveryState(eventType: string): 'accepted_by_provider' | 'delivered' | 'failed' | 'queued' | null {
  switch (eventType) {
    case 'email.sent': return 'accepted_by_provider';
    case 'email.delivered':
    case 'email.opened':
    case 'email.clicked': return 'delivered';
    case 'email.bounced':
    case 'email.complained':
    case 'email.failed':
    case 'email.suppressed': return 'failed';
    case 'email.delivery_delayed': return 'queued';
    default: return null;
  }
}
function twilioClient() {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  return sid && token ? twilio(sid, token) : null;
}
function webhookAuth(urlEnv: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = process.env.TWILIO_AUTH_TOKEN?.trim();
    const url = process.env[urlEnv]?.trim();
    const signature = request.headers['x-twilio-signature'];
    if (!token || !url) return reply.code(503).send({ error: 'Twilio webhook authentication is not configured.' });
    const signedUrl = request.url.includes('?') ? new URL(request.url, url).toString() : url;
    if (typeof signature !== 'string' || !twilio.validateRequest(
      token, signature, signedUrl, (request.body || {}) as Record<string, string>,
    )) return reply.code(401).send({ error: 'Invalid Twilio request signature.' });
  };
}
function twimlSay(message: string, gather = true): string {
  const action = process.env.TWILIO_VOICE_ACTION_URL?.trim();
  const voice = escapeXml(process.env.RYANAI_TWILIO_VOICE?.trim() || 'Polly.Ayanda-Neural');
  const say = (value: string) => `<Say language="${RYANAI_LOCALE}" voice="${voice}">${escapeXml(value)}</Say>`;
  if (!action || !gather) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${say(message)}<Hangup/></Response>`;
  }
  const actionWithTurn = new URL(action);
  actionWithTurn.searchParams.set('turnId', randomUUID());
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say(message)}<Gather input="speech" language="${RYANAI_LOCALE}" action="${escapeXml(actionWithTurn.toString())}" method="POST" speechTimeout="auto" timeout="5">${say('Please speak after the tone.')}</Gather>${say('I did not hear a response. Goodbye.')}<Hangup/></Response>`;
}

function parseTwilioMedia(body: Record<string, string | undefined>) {
  const rawCount = body.NumMedia ?? '0';
  if (!/^\d+$/.test(rawCount)) throw new Error('Invalid Twilio media count.');
  const count = Number(rawCount);
  if (!Number.isSafeInteger(count) || count < 0 || count > 8) throw new Error('Twilio media count must be between 0 and 8.');
  return Array.from({ length: count }, (_, index) => {
    const url = body[`MediaUrl${index}`];
    const mimeType = body[`MediaContentType${index}`];
    if (!url || !mimeType) throw new Error('Twilio media payload is incomplete.');
    return { url, mimeType, index };
  });
}

/** Real provider-backed channels. Twilio and Resend webhooks are signature verified. */
export const commsPlugin: FastifyPluginAsync = async (fastify) => {
  // Keep the Comms workspace and read-only history/status routes registered.
  // Dispatch remains separately gated below; attachments retain their scanner gate.
  await fastify.register(formbody);
  await fastify.register(rawBody, { field: 'rawBody', global: false, encoding: 'utf8', runFirst: true });

  const getInAppConversationId = async (messageId: string) => {
    const message = await fastify.prisma.communicationMessage.findUnique({
      where: { id: messageId },
      select: { conversationId: true },
    });
    return message?.conversationId ?? null;
  };

  const finishInAppChatTurn = async (messageId: string, runId: string, ownerUserId: string, timeoutMs = 8_000) => {
    const completed = await waitForInboundCommunicationRun(runId, ownerUserId, timeoutMs);
    if (!completed.completed) return null;
    const answer = addressOwnerResponse(completed.answer || 'I could not prepare a response.');
    const inbound = await fastify.prisma.communicationMessage.findUnique({
      where: { id: messageId },
      select: { conversationId: true },
    });
    if (!inbound) throw new Error('The persisted in-app message could not be found.');
    await recordCommunication(fastify.prisma, {
      channel: 'in_app',
      externalAddress: 'owner:' + ownerUserId,
      ownerUserId,
      direction: 'outbound',
      body: answer,
      providerMessageId: 'inapp-reply:' + messageId,
      status: 'response_generated',
      metadata: { inReplyTo: messageId, agentRunId: runId },
    });
    const replyMessage = await fastify.prisma.communicationMessage.findUnique({
      where: { providerMessageId: 'inapp-reply:' + messageId },
      select: { id: true, body: true, status: true, createdAt: true },
    });
    await fastify.prisma.communicationMessage.update({
      where: { id: messageId },
      // AgentRun linkage and source metadata are already durable. Updating only the
      // status avoids replacing JSON metadata read by a concurrent finalizer.
      data: { status: 'replied' },
    });
    return replyMessage ? {
      conversationId: inbound.conversationId,
      reply: {
        id: replyMessage.id,
        body: replyMessage.body,
        status: replyMessage.status,
        createdAt: replyMessage.createdAt.toISOString(),
      },
    } : null;
  };


  fastify.post<{ Body: { channel?: Channel; recipient?: string; message?: string; subject?: string; idempotencyKey?: string; files?: Array<{ name: string; mimeType: string; size: number }> } }>('/api/comms/attachments/prepare', async (request, reply) => {
    if (!areCommunicationAttachmentsEnabled()) return reply.code(503).send({ error: 'Communication attachments are disabled.' });
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    const { channel, recipient, message, subject, idempotencyKey, files } = request.body ?? {};
    if (!channel || !['whatsapp', 'sms', 'email'].includes(channel)) return reply.code(400).send({ error: 'Attachments are supported for WhatsApp, SMS and email.' });
    const targetValue = recipient || (String(channel) === 'email' ? process.env.RYANAI_OWNER_EMAIL : process.env.RYANAI_OWNER_PHONE);
    const target = typeof targetValue === 'string' ? targetValue.trim() : '';
    const bodyText = typeof message === 'string' ? message.trim() : '';
    const key = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
    if (!target || !bodyText || bodyText.length > MAX_MESSAGE_LENGTH) return reply.code(400).send({ error: 'A recipient and message of at most 4,000 characters are required.' });
    if (!key || key.length < 16 || key.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(key)) return reply.code(400).send({ error: 'A valid 16–128 character idempotency key is required.' });
    if (String(channel) === 'email' ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target) : !E164.test(target)) return reply.code(400).send({ error: 'Recipient address is invalid.' });
    if (!Array.isArray(files)) return reply.code(400).send({ error: 'An attachment file list is required.' });
    try {
      const ownerRecipient = String(channel) === 'email'
        ? target.toLowerCase() === process.env.RYANAI_OWNER_EMAIL?.trim().toLowerCase()
        : Boolean(process.env.RYANAI_OWNER_PHONE && normalizePhone(target) === normalizePhone(process.env.RYANAI_OWNER_PHONE));
      const prepared = await prepareOutboundCommunication(fastify.prisma, {
        channel,
        externalAddress: String(channel) === 'email' ? target.toLowerCase() : target,
        body: ownerRecipient ? addressOwnerMessage(bodyText) : bodyText,
        idempotencyKey: key,
        ownerUserId: request.authUser.id,
        ...(String(channel) === 'email' ? { metadata: { subject: typeof subject === 'string' && subject.trim() ? subject.trim() : 'RyanAI notification' } } : {}),
      });
      const uploads = await createCommsUploadIntents(fastify.prisma, request.authUser.id, prepared.id, files);
      return reply.code(prepared.replayed ? 200 : 201).send({ success: true, messageId: prepared.id, replayed: prepared.replayed, attachments: uploads });
    } catch (error) {
      request.log.warn({ err: error }, 'Comms attachment preparation rejected');
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Unable to prepare attachment uploads.' });
    }
  });

  fastify.get<{ Querystring: { ids?: string } }>('/api/comms/attachments/status', async (request, reply) => {
    if (!areCommunicationAttachmentsEnabled()) return reply.code(503).send({ error: 'Communication attachments are disabled.' });
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    const ids = (request.query.ids || '').split(',').filter(Boolean);
    if (!ids.length || ids.length > 8 || ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) return reply.code(400).send({ error: 'Provide 1–8 valid attachment IDs.' });
    try {
      const attachments = await getCommsAttachmentStatuses(fastify.prisma, request.authUser.id, ids);
      return { attachments };
    } catch {
      return reply.code(404).send({ error: 'One or more attachments were not found for this owner.' });
    }
  });

  fastify.get<{ Params: { id: string } }>('/api/comms/attachments/:id/download', async (request, reply) => {
    if (!areCommunicationAttachmentsEnabled()) return reply.code(503).send({ error: 'Communication attachments are disabled.' });
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    if (!/^[0-9a-f-]{36}$/i.test(request.params.id)) return reply.code(400).send({ error: 'Invalid attachment ID.' });
    try {
      const urls = await cleanCommsAttachmentUrls(fastify.prisma, request.authUser.id, [request.params.id], 60);
      return { url: urls.get(request.params.id) };
    } catch {
      return reply.code(404).send({ error: 'Attachment is not available until its security scan is clean.' });
    }
  });

  fastify.post<{ Body: { operation?: 'summarize' | 'draft' | 'translate' | 'extract_tasks'; conversationId?: string; language?: string; instruction?: string; idempotencyKey?: string } }>('/api/comms/assist', async (request, reply) => {
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required for communications intelligence.' });
    const operation = request.body?.operation;
    const conversationId = request.body?.conversationId?.trim();
    const language = request.body?.language?.trim();
    const instruction = request.body?.instruction?.trim();
    if (!operation || !['summarize', 'draft', 'translate', 'extract_tasks'].includes(operation)) {
      return reply.code(400).send({ error: 'Unsupported communications intelligence operation.' });
    }
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) {
      return reply.code(400).send({ error: 'A valid conversation ID is required.' });
    }
    if (instruction && instruction.length > 1000) {
      return reply.code(400).send({ error: 'The additional instruction is too long.' });
    }
    const idempotencyKey = request.body?.idempotencyKey?.trim();
    if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(idempotencyKey)) {
      return reply.code(400).send({ error: 'A valid 16–128 character request idempotency key is required.' });
    }

    const conversation = await fastify.prisma.communicationConversation.findFirst({
      where: { id: conversationId, ownerUserId: request.authUser.id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          take: 50,
          select: { direction: true, body: true, status: true, createdAt: true },
        },
      },
    });
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found for this owner.' });

    const transcript = conversation.messages.map((item) =>
      `[${item.createdAt.toISOString()}] ${item.direction} (${item.status}): ${item.body}`,
    ).join('\n');
    const prompts: Record<string, string> = {
      summarize: 'Summarize this conversation into concise, factual bullets. Separate confirmed facts, open questions and next steps. Do not invent details.',
      draft: 'Prepare a proposed reply to the latest inbound message. Preserve the conversation context and owner intent. This is a draft only and must never imply approval or sending.',
      translate: `Translate the conversation context into ${language || 'the requested target language'}. Preserve meaning and names. Return only the translated text.`,
      extract_tasks: 'Extract actionable tasks from the conversation. For each task give owner, action, due date if explicitly stated, and evidence from the transcript. If a field is unknown, say unknown. Do not create or execute tasks.',
    };
    const prompt = [
      prompts[operation],
      instruction ? `Additional owner instruction: ${instruction}` : '',
      '',
      'Conversation transcript:',
      transcript || '(no messages)',
    ].filter(Boolean).join('\n');

    try {
      const queued = await enqueueCommsAssistRun({
        ownerUserId: request.authUser.id,
        idempotencyKey,
        objective: prompt,
      });
      const completed = await waitForAutonomousTask(queued.runId, request.authUser.id, 8_000);
      const output = typeof completed === 'string' ? completed
        : typeof completed === 'object' && completed !== null && 'result' in completed
          ? String((completed as { result: unknown }).result)
          : JSON.stringify(completed);
      return { operation, output, sourceMessageCount: conversation.messages.length, runId: queued.runId };
    } catch (error) {
      if (error instanceof Error && error.message.includes('still queued or running')) {
        return reply.code(202).send({ operation, processing: true, retryable: true });
      }
      request.log.warn({ err: error, operation }, 'Comms intelligence durable run failed');
      return reply.code(502).send({ error: 'Communications intelligence is temporarily unavailable.' });
    }
  });

  fastify.post<{ Body: { message?: string; idempotencyKey?: string } }>('/api/comms/chat', async (request, reply) => {
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    const message = typeof request.body?.message === 'string' ? request.body.message.trim() : '';
    const idempotencyKey = typeof request.body?.idempotencyKey === 'string' ? request.body.idempotencyKey.trim() : '';
    if (!message || message.length > MAX_MESSAGE_LENGTH) return reply.code(400).send({ error: 'A message of 1–4,000 characters is required.' });
    if (!/^[a-zA-Z0-9._:-]{16,128}$/.test(idempotencyKey)) return reply.code(400).send({ error: 'A valid 16–128 character idempotency key is required.' });
    const ownerUserId = request.authUser.id;
    const providerMessageId = 'inapp:' + ownerUserId + ':' + idempotencyKey;
    try {
      const claim = await claimInboundCommunication(fastify.prisma, {
        channel: 'in_app',
        externalAddress: 'owner:' + ownerUserId,
        body: message,
        providerMessageId,
        status: 'processing',
        ownerUserId,
        metadata: { source: 'comms_in_app' },
      });
      if (!claim.claimed) {
        if (claim.existing?.channel !== 'in_app' || claim.existing.ownerUserId !== ownerUserId || claim.existing.body !== message) {
          return reply.code(409).send({ error: 'This idempotency key is already bound to a different owner or message.' });
        }
        if (claim.existing?.agentRunId) {
          const response = await finishInAppChatTurn(claim.existing.messageId, claim.existing.agentRunId, ownerUserId);
          if (response) return { messageId: claim.existing.messageId, conversationId: response.conversationId, runId: claim.existing.agentRunId, status: 'replied', reply: response.reply, replayed: true };
          return reply.code(202).send({ messageId: claim.existing.messageId, conversationId: await getInAppConversationId(claim.existing.messageId), runId: claim.existing.agentRunId, status: 'processing', replayed: true });
        }
        return reply.code(202).send({ messageId: claim.existing?.messageId, conversationId: claim.existing?.messageId ? await getInAppConversationId(claim.existing.messageId) : null, status: 'processing', replayed: true });
      }
      if (!claim.messageId) throw new Error('The in-app message reservation did not return an ID.');
      const queued = await enqueueInboundCommunicationRun({
        messageId: claim.messageId,
        ownerUserId,
        providerMessageId,
      });
      const response = await finishInAppChatTurn(claim.messageId, queued.runId, ownerUserId);
      if (!response) return reply.code(202).send({ messageId: claim.messageId, conversationId: await getInAppConversationId(claim.messageId), runId: queued.runId, status: 'processing', replayed: false });
      return { messageId: claim.messageId, conversationId: response.conversationId, runId: queued.runId, status: 'replied', reply: response.reply, replayed: false };
    } catch (error) {
      request.log.error({ err: error }, 'RyanAI in-app Comms turn failed');
      return reply.code(503).send({ error: 'RyanAI could not complete this message yet. The message remains safely recorded; retry with the same idempotency key.' });
    }
  });

  fastify.get<{ Params: { messageId: string } }>('/api/comms/chat/:messageId', async (request, reply) => {
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    if (!/^[0-9a-f-]{36}$/i.test(request.params.messageId)) return reply.code(400).send({ error: 'Invalid message ID.' });
    const message = await fastify.prisma.communicationMessage.findUnique({
      where: { id: request.params.messageId },
      select: {
        id: true,
        conversationId: true,
        direction: true,
        agentRunId: true,
        conversation: { select: { channel: true, ownerUserId: true } },
      },
    });
    if (!message || message.direction !== 'inbound' || message.conversation.channel !== 'in_app'
      || message.conversation.ownerUserId !== request.authUser.id) {
      return reply.code(404).send({ error: 'In-app message not found.' });
    }
    if (!message.agentRunId) return reply.code(202).send({ messageId: message.id, conversationId: message.conversationId, status: 'processing' });
    try {
      const response = await finishInAppChatTurn(message.id, message.agentRunId, request.authUser.id, 1_000);
      if (!response) return reply.code(202).send({ messageId: message.id, conversationId: message.conversationId, runId: message.agentRunId, status: 'processing' });
      return { messageId: message.id, conversationId: response.conversationId, runId: message.agentRunId, status: 'replied', reply: response.reply };
    } catch (error) {
      request.log.warn({ err: error, messageId: message.id }, 'Unable to finalize in-app Comms reply');
      return reply.code(503).send({ error: 'RyanAI is still processing this message. Please check again shortly.' });
    }
  });

  fastify.post<{ Body: CommsBody }>('/api/comms/send', async (request, reply) => {
    const authenticatedUser = request.authUser;
    if (!authenticatedUser || !authenticatedUser.isOwner || !authenticatedUser.id) {
      return reply.code(403).send({ success: false, error: 'Owner access is required for outbound communications.' });
    }
    const ownerUserId = authenticatedUser.id;
    if (!isCommunicationsEnabled()) return reply.code(503).send({ success: false, error: 'Outbound communications are disabled by configuration. Comms history and workspace access remain available.' });
    if (!isCommunicationsTestAuthorized()) return reply.code(503).send({ success: false, error: 'Outbound provider dispatch is disabled until an owner explicitly authorizes a communications test.' });
    const { channel, recipient, message, subject, contentSid, contentVariables, idempotencyKey, attachmentIds = [] } = request.body ?? {};
    const requestedAgentRunId = typeof request.body?.agentRunId === 'string' ? request.body.agentRunId.trim() : '';
    if (requestedAgentRunId) {
      const ownedRun = await fastify.prisma.agentRun.findFirst({
        where: { id: requestedAgentRunId, userId: ownerUserId },
        select: { id: true },
      });
      if (!ownedRun) {
        return reply.code(404).send({ success: false, error: 'The linked AgentRun was not found for this owner.' });
      }
    }
    if (attachmentIds.length && !areCommunicationAttachmentsEnabled()) return reply.code(503).send({ success: false, error: 'Communication attachments are disabled.' });
    if (!channel || !['whatsapp', 'sms', 'voice', 'email'].includes(channel)) return reply.code(400).send({ success: false, error: 'Unsupported communication channel.' });
    if (!Array.isArray(attachmentIds) || attachmentIds.length > 8 || new Set(attachmentIds).size !== attachmentIds.length) return reply.code(400).send({ success: false, error: 'At most 8 unique attachment IDs are supported.' });
    if (attachmentIds.length && (channel === 'voice' || (channel === 'whatsapp' && Boolean(contentSid || process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim())))) return reply.code(400).send({ success: false, error: 'Voice and approved WhatsApp template sends cannot include attachments.' });
    const targetValue = recipient || (channel === 'email' ? process.env.RYANAI_OWNER_EMAIL : process.env.RYANAI_OWNER_PHONE);
    const target = typeof targetValue === 'string' ? (channel === 'email' ? emailAddress(targetValue) : targetValue.trim()) : '';
    const messageBody = typeof message === 'string' ? message.trim() : '';
    const key = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
    const isOwnerRecipient = channel === 'email'
      ? Boolean(target && process.env.RYANAI_OWNER_EMAIL && target === emailAddress(process.env.RYANAI_OWNER_EMAIL))
      : Boolean(target && process.env.RYANAI_OWNER_PHONE && normalizePhone(target) === normalizePhone(process.env.RYANAI_OWNER_PHONE));
    const deliveryBody = isOwnerRecipient ? addressOwnerMessage(messageBody) : messageBody;
    const emailSubject = typeof subject === 'string' && subject.trim() ? subject.trim() : 'RyanAI notification';
    const approvedTemplateSid = typeof contentSid === 'string' ? contentSid.trim() || process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim() : process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim();
    if (!key || key.length < 16 || key.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(key)) return reply.code(400).send({ success: false, error: 'A valid 16–128 character idempotency key is required.' });
    if (!target || ((!messageBody) && !(channel === 'whatsapp' && approvedTemplateSid)) || messageBody.length > MAX_MESSAGE_LENGTH) return reply.code(400).send({ success: false, error: 'channel, recipient and a message of at most 4,000 characters are required.' });
    if (channel === 'email'
      ? !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(target)
      : !E164.test(target)) return reply.code(400).send({ success: false, error: 'Recipient address is invalid.' });
    const smsProvider = process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() || 'twilio';
    const smsAdapter: SmsProvider | null = channel === 'sms'
      ? smsProvider === 'httpsms' ? new HttpSmsProvider() : new TwilioSmsProvider()
      : null;
    const httpSms = smsAdapter instanceof HttpSmsProvider ? smsAdapter : null;
    const client = channel === 'email' ? null : twilioClient();
    if (channel === 'email') {
      if (!process.env.RESEND_API_KEY?.trim() || !process.env.RESEND_FROM_EMAIL?.trim() || !process.env.RESEND_WEBHOOK_SECRET?.trim()) {
        return reply.code(503).send({ success: false, error: 'Resend outbound email requires an API key, verified sender address and signed delivery webhook secret. No provider request was sent.' });
      }
    } else if (channel === 'sms') {
      if (!smsAdapter?.isConfigured()) return reply.code(503).send({ success: false, error: `${smsProvider === 'httpsms' ? 'httpSMS' : 'Twilio'} is not configured.` });
    } else if (!client) {
      return reply.code(503).send({ success: false, error: 'Twilio is not configured.' });
    }
    const statusCallbackUrl = process.env.TWILIO_STATUS_CALLBACK_URL?.trim();
    const statusWebhookUrl = process.env.TWILIO_STATUS_WEBHOOK_URL?.trim();
    if (channel !== 'email' && (channel !== 'sms' || smsProvider !== 'httpsms')) {
      let callbackIsSecure: boolean;
      try { callbackIsSecure = Boolean(statusCallbackUrl && new URL(statusCallbackUrl).protocol === 'https:'); } catch { callbackIsSecure = false; }
      if (!callbackIsSecure || statusCallbackUrl !== statusWebhookUrl) {
        return reply.code(503).send({ success: false, error: 'A matching HTTPS Twilio delivery-status callback and signature-verification URL are required. No provider request was sent.' });
      }
    }
    let from = '';
    if (channel === 'email') from = process.env.RESEND_FROM_EMAIL?.trim() || '';
    else if (channel === 'whatsapp') from = process.env.TWILIO_WHATSAPP_NUMBER?.trim() || '';
    else if (channel === 'sms') from = smsProvider === 'httpsms' ? (process.env.HTTPSMS_PHONE_NUMBER?.trim() || '') : (process.env.TWILIO_PHONE_NUMBER?.trim() || '');
    else if (channel === 'voice') from = process.env.TWILIO_PHONE_NUMBER?.trim() || '';
    if (!from) return reply.code(503).send({ success: false, error: channel === 'email' ? 'Resend email sender is not configured.' : `${channel === 'sms' && smsProvider === 'httpsms' ? 'httpSMS' : 'Twilio'} ${channel} sender is not configured.` });
    if (channel === 'voice' && !process.env.TWILIO_VOICE_ACTION_URL?.trim()) return reply.code(503).send({ success: false, error: 'Twilio voice action URL is not configured.' });
    const outboundBody = deliveryBody || '[WhatsApp approved template]';
    const approvalId = typeof request.body?.approvalId === 'string' ? request.body.approvalId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) return reply.code(400).send({ success: false, error: 'A valid owner approval ID is required.' });
    // Reject unsupported httpSMS attachments before creating reservations or
    // consuming the one-time owner approval. A capability error must be side-effect free.
    if (channel === 'sms' && smsProvider === 'httpsms' && attachmentIds.length) {
      return reply.code(400).send({ success: false, error: 'httpSMS SMS sends do not support RyanAI attachment URLs.' });
    }
    const actionPayload = buildCommsActionPayload({
      channel, recipient: target, body: outboundBody, subject: emailSubject,
      contentSid: approvedTemplateSid || null,
      contentVariables: typeof contentVariables === 'string' ? contentVariables : null,
      idempotencyKey: key, attachmentIds,
    });
    try {
      await assertCommsActionAuthorized(fastify.prisma, ownerUserId, approvalId, actionPayload);
    } catch (error) {
      return reply.code(409).send({ success: false, error: error instanceof Error ? error.message : 'A current owner approval is required.' });
    }
    let attachmentUrls: string[] = [];
    let emailAttachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    if (attachmentIds.length) {
      try {
        const states = await getCommsAttachmentStatuses(fastify.prisma, ownerUserId, attachmentIds);
        if (states.length !== attachmentIds.length || states.some(item => item.status !== 'clean')) return reply.code(409).send({ success: false, error: 'Attachments are not ready. All malware scans must be clean before sending.' });
        if (channel === 'email') {
          emailAttachments = await downloadCleanCommsAttachments(fastify.prisma, ownerUserId, attachmentIds);
        } else {
          attachmentUrls = [...(await cleanCommsAttachmentUrls(fastify.prisma, ownerUserId, attachmentIds, 900)).values()];
        }
      } catch (error) {
        request.log.warn({ err: error }, 'Attachment validation blocked outbound send');
        return reply.code(409).send({ success: false, error: error instanceof Error ? error.message : 'Attachments are not ready.' });
      }
    }
    let reservation;
    let dispatch;
    let dispatchClaim;
    try {
      // Reserve the message, bind the dispatch to this approval, claim the
      // dispatch, and consume the one-time approval in one PostgreSQL transaction.
      // Provider I/O deliberately starts only after this transaction commits.
      const governed = await fastify.prisma.$transaction(async (tx) => {
        const messageReservation = await beginOutboundCommunication(tx, {
          channel,
          externalAddress: target,
          body: outboundBody,
          idempotencyKey: key,
          ownerUserId: ownerUserId,
        });
        const dispatchReservation = await reserveOutboundCommsDispatch(tx, {
          communicationMessageId: messageReservation.id,
          agentRunId: typeof request.body?.agentRunId === 'string' ? request.body.agentRunId.trim() || null : null,
          approvalId,
          channel,
          recipient: target,
          idempotencyKey: key,
          provider: channel === 'email' ? 'resend' : channel === 'sms' && smsProvider === 'httpsms' ? 'httpsms' : 'twilio',
        });

        // A previously completed/in-flight/uncertain dispatch is a replay, not
        // permission to claim the approval again or issue another provider call.
        if (dispatchReservation.replayed && dispatchReservation.state !== 'reserved') {
          return { reservation: messageReservation, dispatch: dispatchReservation, dispatchClaim: null };
        }

        const claim = await claimOutboundCommsDispatch(tx, dispatchReservation.id);
        if (claim.state !== 'dispatching' || claim.replayed) {
          return { reservation: messageReservation, dispatch: dispatchReservation, dispatchClaim: claim };
        }

        // This conditional UPDATE is the one-winner owner-approval boundary.
        // Any failure rolls back both new reservations and the dispatch claim.
        await claimCommsAction(tx, ownerUserId, approvalId, actionPayload);
        return { reservation: messageReservation, dispatch: dispatchReservation, dispatchClaim: claim };
      });
      reservation = governed.reservation;
      dispatch = governed.dispatch;
      dispatchClaim = governed.dispatchClaim;
    } catch (error) {
      if (error instanceof OutboundIdempotencyConflictError) {
        return reply.code(409).send({ success: false, error: error.message });
      }
      const message = error instanceof Error ? error.message : 'The owner approval could not be claimed.';
      if (/approval|authorized|verified destination|policy denied|already bound/i.test(message)) {
        return reply.code(409).send({ success: false, error: message });
      }
      request.log.error({ err: error, channel }, 'Unable to atomically reserve governed outbound communication');
      return reply.code(503).send({ success: false, error: 'The communication and owner approval could not be safely reserved. No provider request was sent.' });
    }
    if (dispatch.replayed && dispatch.state === 'uncertain') {
      await reconcileReplayApproval(fastify.prisma, approvalId, dispatch.state, dispatch.providerMessageId);
      return reply.code(409).send({
        success: false,
        channel,
        status: 'uncertain',
        dispatchId: dispatch.id,
        error: 'The previous provider outcome is uncertain. Explicit provider/operator reconciliation is required; the message will not be resent automatically.',
      });
    }
    if (dispatch.replayed && dispatch.state !== 'reserved') {
      if (['accepted', 'delivered', 'failed', 'reconciled'].includes(dispatch.state)) {
        await reconcileReplayApproval(fastify.prisma, approvalId, dispatch.state, dispatch.providerMessageId);
      }
      return reply.code(202).send({
        success: true,
        channel,
        providerId: dispatch.providerMessageId,
        status: dispatch.state,
        dispatchId: dispatch.id,
        replayed: true,
      });
    }
    if (!dispatchClaim) {
      return reply.code(202).send({
        success: true,
        channel,
        providerId: dispatch.providerMessageId,
        status: dispatch.state,
        dispatchId: dispatch.id,
        replayed: true,
      });
    }
    if (dispatchClaim.state === 'uncertain') {
      await reconcileReplayApproval(fastify.prisma, approvalId, dispatchClaim.state, dispatch.providerMessageId);
      return reply.code(409).send({
        success: false,
        channel,
        status: 'uncertain',
        dispatchId: dispatch.id,
        error: 'The dispatch became stale before provider confirmation. It will not be resent automatically.',
      });
    }
    if (dispatchClaim.replayed && dispatchClaim.state === 'dispatching') {
      return reply.code(202).send({
        success: true,
        channel,
        status: 'dispatching',
        dispatchId: dispatch.id,
        replayed: true,
      });
    }
    if (dispatchClaim.replayed && dispatchClaim.state !== 'dispatching') {
      if (['accepted', 'delivered', 'failed', 'reconciled'].includes(dispatchClaim.state)) {
        await reconcileReplayApproval(fastify.prisma, approvalId, dispatchClaim.state, dispatch.providerMessageId);
      }
      return reply.code(202).send({
        success: true,
        channel,
        providerId: dispatch.providerMessageId,
        status: dispatchClaim.state,
        dispatchId: dispatch.id,
        replayed: true,
      });
    }
    try {
      if (channel === 'email') {
        const resend = new Resend(process.env.RESEND_API_KEY!.trim());
        const sent = await resend.emails.send({
          from,
          to: [target],
          subject: emailSubject,
          text: deliveryBody,
          ...(emailAttachments.length ? { attachments: emailAttachments } : {}),
          tags: [
            { name: 'ryanai_dispatch_id', value: dispatch.id },
            { name: 'ryanai_message_id', value: reservation.id },
          ],
        }, { idempotencyKey: key });
        if (sent.error || !sent.data?.id) throw new Error(sent.error?.message || 'Resend did not return a provider email ID.');
        await completeOutboundCommunication(fastify.prisma, { id: reservation.id, providerMessageId: sent.data.id, status: 'sent' });
        await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: dispatch.id, providerMessageId: sent.data.id });
        await finishCommsAction(fastify.prisma, approvalId, { status: 'accepted', providerMessageId: sent.data.id, providerStatus: 'sent' });
        return reply.code(202).send({ success: true, channel, provider: 'resend', providerId: sent.data.id, status: 'accepted_by_provider', dispatchId: dispatch.id, replayed: false });
      }
      if (channel === 'sms' && smsProvider === 'httpsms') {
        const sent = await httpSms!.send({
          from,
          to: target,
          body: deliveryBody,
          requestId: key,
        });
        await completeOutboundCommunication(fastify.prisma, { id: reservation.id, providerMessageId: sent.providerMessageId, status: sent.providerStatus });
        await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: dispatch.id, providerMessageId: sent.providerMessageId });
        await finishCommsAction(fastify.prisma, approvalId, { status: 'accepted', providerMessageId: sent.providerMessageId, providerStatus: sent.providerStatus });
        return reply.code(202).send({ success: true, channel, provider: httpSms!.providerId, providerId: sent.providerMessageId, status: sent.providerStatus, replayed: false });
      }
      if (channel === 'whatsapp' || channel === 'sms') {
        const sent = await client!.messages.create({
          from: channel === 'whatsapp' && !from.startsWith('whatsapp:') ? `whatsapp:${from}` : from,
          to: channel === 'whatsapp' ? `whatsapp:${target}` : target,
          ...(channel === 'whatsapp' && approvedTemplateSid
            ? { contentSid: approvedTemplateSid, ...(typeof contentVariables === 'string' ? { contentVariables } : {}) }
            : { body: deliveryBody }),
          ...(attachmentUrls.length ? { mediaUrl: attachmentUrls } : {}),
          statusCallback: statusCallbackUrl!,
        });
        await completeOutboundCommunication(fastify.prisma, { id: reservation.id, providerMessageId: sent.sid, status: sent.status });
        await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: dispatch.id, providerMessageId: sent.sid });
        await finishCommsAction(fastify.prisma, approvalId, { status: 'accepted', providerMessageId: sent.sid, providerStatus: sent.status });
        return reply.code(202).send({ success: true, channel, providerId: sent.sid, status: sent.status, replayed: false });
      }
      const call = await client!.calls.create({
        to: target, from, twiml: twimlSay(deliveryBody),
        statusCallback: statusCallbackUrl!,
      });
      await completeOutboundCommunication(fastify.prisma, { id: reservation.id, providerMessageId: call.sid, status: call.status });
      await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: dispatch.id, providerMessageId: call.sid });
      await finishCommsAction(fastify.prisma, approvalId, { status: 'accepted', providerMessageId: call.sid, providerStatus: call.status });
      return reply.code(202).send({ success: true, channel, providerId: call.sid, status: call.status, replayed: false });
    } catch (error) {
      try { await finishCommsAction(fastify.prisma, approvalId, { status: 'unknown' }); }
      catch (approvalPersistenceError) { request.log.error({ err: approvalPersistenceError, channel }, 'Unable to mark communications approval outcome as unknown'); }
      try { await markOutboundCommsDispatchUncertain(fastify.prisma, dispatch.id, 'provider_request_or_acceptance_persistence_failed'); }
      catch (persistenceError) { request.log.error({ err: persistenceError, channel }, 'Unable to mark outbound communication outcome as unknown'); }
      request.log.error({ err: error, channel }, 'Communication provider request or result persistence failed');
      return reply.code(502).send({ success: false, error: 'Communication outcome is unknown. The idempotency key remains reserved to prevent duplicate dispatch.' });
    }
  });

  fastify.get<{ Params: { id: string } }>('/api/comms/conversations/:id/provider-report', async (request, reply) => {
    const user = request.authUser;
    if (!user?.isOwner || !user.id) return reply.code(403).send({ error: 'Owner access is required.' });

    const conversation = await fastify.prisma.communicationConversation.findFirst({
      where: { id: request.params.id, ownerUserId: user.id },
      select: {
        id: true,
        messages: {
          where: { agentRunId: { not: null } },
          select: { agentRunId: true },
        },
      },
    });
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found.' });

    const runIds = [...new Set(conversation.messages.flatMap((message) =>
      typeof message.agentRunId === 'string' && message.agentRunId.trim() ? [message.agentRunId] : [],
    ))];
    if (runIds.length === 0) {
      return {
        conversationId: conversation.id,
        runs: [],
        summary: { runs: 0, providerAttempts: 0, succeeded: 0, failedOrBlocked: 0, degradedRuns: 0, fallbackEvents: 0 },
        note: 'No AgentRun is linked to this conversation yet.',
      };
    }

    const runs = await fastify.prisma.agentRun.findMany({
      where: { id: { in: runIds }, userId: user.id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, status: true, approvalStatus: true, createdAt: true },
    });
    const ownedRunIds = runs.map((run) => run.id);
    if (ownedRunIds.length === 0) {
      return {
        conversationId: conversation.id,
        runs: [],
        summary: { runs: 0, providerAttempts: 0, succeeded: 0, failedOrBlocked: 0, degradedRuns: 0, fallbackEvents: 0 },
        note: 'No owner-authorized AgentRun evidence is available for this conversation.',
      };
    }

    const events = await fastify.prisma.agentRunEvidence.findMany({
      where: {
        runId: { in: ownedRunIds },
        eventType: { in: ['provider.attempt.completed', 'provider.attempt.failed', 'reasoning.degraded'] },
      },
      orderBy: [{ runId: 'asc' }, { sequence: 'asc' }],
      select: { runId: true, sequence: true, eventType: true, payload: true, createdAt: true },
    });

    const reports = runs.map((run) => {
      const runEvents = events.filter((event) => event.runId === run.id);
      const attempts = runEvents.filter((event) => event.eventType !== 'reasoning.degraded');
      const degradedEvents = runEvents.filter((event) => event.eventType === 'reasoning.degraded');
      const isFallback = (event: (typeof runEvents)[number]) => {
        const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
          ? event.payload as Record<string, unknown> : {};
        return event.eventType === 'reasoning.degraded'
          ? payload.fallbackStrategy !== 'verification_failed'
          : payload.fallback === true || typeof payload.fallbackFrom === 'string' || typeof payload.fallbackTo === 'string';
      };
      const fallbackEvents = runEvents.filter(isFallback);
      return {
        run: { id: run.id, executionStatus: run.status, approvalStatus: run.approvalStatus, createdAt: run.createdAt },
        attempts,
        degradedEvents,
        fallbackEvents,
        summary: {
          total: attempts.length,
          succeeded: attempts.filter((event) => event.eventType === 'provider.attempt.completed').length,
          failedOrBlocked: attempts.filter((event) => event.eventType === 'provider.attempt.failed').length,
          degradedRuns: degradedEvents.length > 0 ? 1 : 0,
          fallbackEvents: fallbackEvents.length,
        },
      };
    });

    return {
      conversationId: conversation.id,
      runs: reports,
      summary: {
        runs: reports.length,
        providerAttempts: reports.reduce((total, report) => total + report.summary.total, 0),
        succeeded: reports.reduce((total, report) => total + report.summary.succeeded, 0),
        failedOrBlocked: reports.reduce((total, report) => total + report.summary.failedOrBlocked, 0),
        degradedRuns: reports.reduce((total, report) => total + report.summary.degradedRuns, 0),
        fallbackEvents: reports.reduce((total, report) => total + report.summary.fallbackEvents, 0),
      },
      executionStatusSource: 'AgentRun',
      note: 'Provider attempts and reasoning degradation are append-only evidence. AgentRun execution status remains authoritative; provider delivery receipts are separate.',
    };
  });

  fastify.get('/api/comms/conversations', async (request, reply) => {
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    const rawLimit = Number((request.query as { limit?: string })?.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
    const ownerUserId = request.authUser.id;
    const conversations = await fastify.prisma.communicationConversation.findMany({
      where: { ownerUserId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true, channel: true, externalAddress: true, updatedAt: true,
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 30,
          select: {
            id: true, direction: true, body: true, status: true,
            providerMessageId: true, metadata: true, createdAt: true,
            outboundDispatch: {
              select: {
                state: true,
                receipts: {
                  orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
                  take: 1,
                  select: { providerStatus: true, deliveryState: true, occurredAt: true },
                },
              },
            },
            attachments: { select: { id: true, fileName: true, mimeType: true, size: true, objectName: true } },
          },
        },
      },
    });
    const allAttachments = conversations.flatMap(item => item.messages.flatMap(message => message.attachments));
    let states: Record<string, string> = {};
    if (allAttachments.length) {
      try { states = await getCommsAttachmentScanStates(createCommsStorageAdmin(), allAttachments.map(item => ({ id: item.id, objectName: item.objectName }))); }
      catch (error) { request.log.warn({ err: error }, 'Unable to read attachment scan states'); }
    }
    return {
      status: 'history',
      conversations: conversations.map((conversation) => ({
        ...conversation,
        externalAddress: conversation.channel === 'in_app' ? 'RyanAI private chat' : conversation.externalAddress,
        messages: [...conversation.messages].reverse().map(message => ({
          ...message,
          // Dispatch state is the monotonic projection; receipts remain append-only evidence.
          deliveryStatus: message.outboundDispatch?.state ?? null,
          deliveryProviderStatus: message.outboundDispatch?.receipts?.[0]?.providerStatus ?? null,
          deliveryOccurredAt: message.outboundDispatch?.receipts?.[0]?.occurredAt ?? null,
          attachments: message.attachments.map(attachment => ({
            id: attachment.id, name: attachment.fileName, mimeType: attachment.mimeType,
            size: Number(attachment.size), status: states[attachment.id] || 'unavailable',
          })),
        })),
      })),
      pagination: { limit, returned: conversations.length },
    };
  });

  fastify.get('/api/comms/status', async () => ({
    status: 'configuration_snapshot',
    enabled: isCommunicationsEnabled(),
    channels: {
      whatsapp: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_NUMBER && process.env.TWILIO_WHATSAPP_WEBHOOK_URL && process.env.RYANAI_OWNER_PHONE),
      sms: process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() === 'httpsms'
        ? Boolean(process.env.HTTPSMS_API_KEY && process.env.HTTPSMS_WEBHOOK_SIGNING_KEY && process.env.HTTPSMS_PHONE_NUMBER && process.env.HTTPSMS_WEBHOOK_URL && process.env.RYANAI_OWNER_PHONE)
        : Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER && process.env.TWILIO_SMS_WEBHOOK_URL && process.env.RYANAI_OWNER_PHONE),
      voice: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER && process.env.TWILIO_VOICE_WEBHOOK_URL && process.env.TWILIO_VOICE_ACTION_URL),
      email: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim() && process.env.RESEND_WEBHOOK_SECRET?.trim()),
      inboundEmail: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_WEBHOOK_SECRET?.trim() && process.env.RYANAI_OWNER_EMAIL?.trim() && getOwnerInboundUserId()),
      attachments: areCommunicationAttachmentsEnabled() && Boolean(process.env.SUPABASE_URL && getSupabaseAdminKey()),
    },
    ai: {
      openai: {
        status: process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_BASE_URL?.trim()
          ? 'configured_unverified'
          : 'missing_credentials',
      },
    },
    note: 'Configuration presence only; this endpoint does not claim live provider connectivity or successful model authentication.',
  }));

  fastify.post('/api/webhooks/twilio/voice', { preHandler: webhookAuth('TWILIO_VOICE_WEBHOOK_URL') }, async (request, reply) => {
    const body = request.body as { From?: string; CallSid?: string };
    const sender = body.From ? normalizePhone(body.From) : '';
    const owner = process.env.RYANAI_OWNER_PHONE?.trim();
    if (!owner) return reply.code(503).send({ error: 'RyanAI owner contact is not configured.' });
    if (sender !== normalizePhone(owner)) return reply.code(403).send({ error: 'This voice assistant is privately configured.' });
    if (!isCommunicationsTestAuthorized()) { reply.type('text/xml'); return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>'; }
    if (body.CallSid) await recordCommunication(fastify.prisma, {
      channel: 'voice', externalAddress: sender, direction: 'inbound',
      body: 'Incoming voice call started', providerMessageId: body.CallSid, status: 'in_progress', ownerUserId: process.env.RYANAI_OWNER_AUTH_USER_ID,
    });
    reply.type('text/xml');
    return twimlSay(getOwnerGreeting());
  });

  fastify.post('/api/webhooks/twilio/voice/respond', { preHandler: webhookAuth('TWILIO_VOICE_ACTION_URL') }, async (request, reply) => {
    const body = request.body as { SpeechResult?: string; CallSid?: string; From?: string; To?: string };
    const owner = process.env.RYANAI_OWNER_PHONE?.trim();
    if (!owner) return reply.code(503).send({ error: 'RyanAI owner contact is not configured.' });
    const ownerPhone = normalizePhone(owner);
    const fromPhone = body.From ? normalizePhone(body.From) : '';
    const toPhone = body.To ? normalizePhone(body.To) : '';
    const sender = fromPhone === ownerPhone ? fromPhone : toPhone === ownerPhone ? toPhone : '';
    const speech = body.SpeechResult?.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!sender) return reply.code(403).send({ error: 'This voice assistant is privately configured.' });
    const outboundReplyAllowed = isCommunicationsTestAuthorized();
    reply.type('text/xml');
    if (!speech) return twimlSay('I did not catch that. Please try again.', true);
    const callSid = body.CallSid?.trim();
    const turnId = typeof request.query === 'object' && request.query !== null && 'turnId' in request.query
      ? String((request.query as { turnId?: unknown }).turnId || '') : '';
    if (!callSid || !/^[A-Za-z0-9_-]{1,80}$/.test(callSid) || !turnId || !/^[0-9a-f-]{36}$/i.test(turnId)) {
      return reply.code(400).send({ error: 'A valid call ID and signed voice turn ID are required.' });
    }
    // Inbound PA responses may be persisted as evidence even while outbound
    // communications tests are disabled. Ordinary voice work remains gated below.
    const ownerUserId = getOwnerInboundUserId();
    if (!ownerUserId) return reply.code(503).send({ error: 'Inbound voice processing requires the verified owner Supabase user ID.' });
    const providerTurnId = `voice:${callSid}:${turnId}`;
    try {
      const claim = await claimInboundCommunication(fastify.prisma, {
        channel: 'voice', externalAddress: sender, direction: 'inbound', body: speech,
        providerMessageId: providerTurnId, status: 'processing', metadata: { callSid, turnId }, ownerUserId,
      });
      if (claim.claimed && claim.messageId) {
        const gateResponse = await captureHumanGateInboundResponse(fastify.prisma, {
          ownerUserId, messageId: claim.messageId, channel: 'voice',
          providerMessageId: providerTurnId, text: speech,
        });
        if (gateResponse.matched) {
          reply.type('text/xml');
          if (!outboundReplyAllowed) return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
          return twimlSay('Your response has been recorded for owner review. It is not an approval and no PA action has been executed. Please use the authenticated RyanAI Human Approval Desk.', true);
        }
      }
      if (!outboundReplyAllowed) return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
      if (!claim.claimed && claim.existing) {
        const metadata = claim.existing.metadata && typeof claim.existing.metadata === 'object' && !Array.isArray(claim.existing.metadata)
          ? claim.existing.metadata as Record<string, unknown> : {};
        if (metadata.humanGateResponse) return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
        if (typeof metadata.reply === 'string' && metadata.reply) {
          return outboundReplyAllowed ? twimlSay(metadata.reply, true) : '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
        }
        if (claim.existing.agentRunId) {
          const resumed = await waitForInboundCommunicationRun(claim.existing.agentRunId, ownerUserId);
          if (resumed.completed && outboundReplyAllowed) {
            const answer = addressOwnerResponse(resumed.answer);
            await fastify.prisma.communicationMessage.update({
              where: { id: claim.existing.messageId },
              data: { status: 'replied', metadata: { ...metadata, reply: answer, agentRunId: claim.existing.agentRunId } },
            });
            return twimlSay(answer.slice(0, MAX_MESSAGE_LENGTH), true);
          }
        }
        return outboundReplyAllowed
          ? twimlSay('I am still processing your previous request. Please hold for a moment.', true)
          : '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
      }
      if (!claim.messageId) throw new Error('Voice message claim did not return a persisted message ID.');
      const queued = await enqueueInboundCommunicationRun({ messageId: claim.messageId, ownerUserId, providerMessageId: providerTurnId });
      const completed = await waitForInboundCommunicationRun(queued.runId, ownerUserId, 2_500);
      if (!completed.completed) return twimlSay('I am still processing that. Please give me a moment and try again.', true);
      if (!outboundReplyAllowed) return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
      const answer = addressOwnerResponse(completed.answer);
      await fastify.prisma.communicationMessage.update({
        where: { id: claim.messageId },
        data: { status: 'replied', metadata: { callSid, turnId, reply: answer, agentRunId: queued.runId } },
      });
      await recordCommunication(fastify.prisma, {
        channel: 'voice', externalAddress: sender, direction: 'outbound',
        body: answer, providerMessageId: `voice-reply:${callSid}:${turnId}`,
        status: 'response_generated', metadata: { callSid, turnId, agentRunId: queued.runId }, ownerUserId,
      });
      return twimlSay(answer.slice(0, MAX_MESSAGE_LENGTH), true);
    } catch (error) {
      request.log.error({ err: error }, 'RyanAI durable voice turn failed');
      return twimlSay('I am temporarily unable to process that request. Please try again later.', false);
    }
  });

  fastify.post('/api/webhooks/twilio/sms', async (request, reply) => {
    const smsProvider = new TwilioSmsProvider();
    if (!smsProvider.isConfigured()) return reply.code(503).send({ error: 'Twilio SMS webhook is not configured.' });
    let event;
    try {
      event = parseSmsProviderWebhook(smsProvider, {
        url: request.url,
        headers: Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])) as Record<string, string | undefined>,
        body: request.body,
      }, 'message.received');
    } catch (error) {
      request.log.warn({ err: error }, 'Rejected Twilio SMS webhook by provider adapter');
      return reply.code(401).send({ error: 'Invalid Twilio SMS webhook.' });
    }
    const body = event.data as Record<string, string | undefined>;
    const sender = body.From ? normalizePhone(body.From) : '';
    const text = body.Body?.trim().slice(0, MAX_MESSAGE_LENGTH) || '';
    const owner = process.env.RYANAI_OWNER_PHONE?.trim();
    let media: ReturnType<typeof parseTwilioMedia>;
    try { media = parseTwilioMedia(body); }
    catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid Twilio media payload.' }); }
    if (!sender || !body.MessageSid || (!text && media.length === 0)) return reply.code(400).send({ error: 'Invalid SMS webhook payload.' });
    if (!owner) return reply.code(503).send({ error: 'RyanAI owner contact is not configured.' });
    if (sender !== normalizePhone(owner)) return reply.code(403).send({ error: 'This assistant is privately configured.' });
    const outboundReplyAllowed = isCommunicationsTestAuthorized();
    const ownerUserId = getOwnerInboundUserId();
    if (!ownerUserId) return reply.code(503).send({ error: 'Inbound SMS processing requires the verified owner Supabase user ID.' });
    let mediaStorageFailed = false;
    try {
      const claim = await claimInboundCommunication(fastify.prisma, {
        channel: 'sms',
        externalAddress: sender,
        body: text || `[${media.length} media attachment(s)]`,
        providerMessageId: body.MessageSid,
        status: 'processing',
        ownerUserId,
        ...(media.length ? { metadata: { mediaCount: media.length } } : {}),
      });
      if (claim.claimed && claim.messageId) {
        const gateResponse = await captureHumanGateInboundResponse(fastify.prisma, {
          ownerUserId, messageId: claim.messageId, channel: 'sms',
          providerMessageId: body.MessageSid, text,
        });
        if (gateResponse.matched) {
          reply.type('text/xml');
          if (!outboundReplyAllowed) return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
          return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml('Your response has been recorded for owner review. It is not an approval and no PA action has been executed. Please use the authenticated RyanAI Human Approval Desk.')}</Message></Response>`;
        }
      }
      if (!claim.claimed) {
        const priorMetadata = claim.existing?.metadata && typeof claim.existing.metadata === 'object' && !Array.isArray(claim.existing.metadata)
          ? claim.existing.metadata as Record<string, unknown> : {};
        if (priorMetadata.humanGateResponse) {
          reply.type('text/xml');
          return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
        }
        const previousReply = claim.existing?.metadata && typeof claim.existing.metadata === 'object'
          && !Array.isArray(claim.existing.metadata)
          ? (claim.existing.metadata as { reply?: unknown }).reply : undefined;
        reply.type('text/xml');
        if (typeof previousReply === 'string' && previousReply.length && outboundReplyAllowed && claim.existing?.status !== 'replying') {
          // The original TwiML response may already have sent this reply.
          // Replaying the same <Message> would create a second SMS, so retries
          // acknowledge without issuing another provider send.
          return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
        }
        if (claim.existing?.status === 'replying') {
          // Recovery is strictly read/reconcile-only. The existing dispatch and
          // append-only receipts are the sole evidence; never resume the AgentRun
          // or create/send another outbound message from this webhook replay.
          const replyKey = `twilio-inbound-reply:${body.MessageSid}`;
          const dispatch = await fastify.prisma.outboundCommsDispatch.findUnique({
            where: { idempotencyKey: replyKey },
            select: { id: true, state: true, providerMessageId: true, communicationMessageId: true },
          });
          const metadata = claim.existing.metadata && typeof claim.existing.metadata === 'object' && !Array.isArray(claim.existing.metadata)
            ? claim.existing.metadata as Record<string, unknown> : {};
          if (!dispatch) {
            await fastify.prisma.communicationMessage.update({
              where: { id: claim.existing.messageId },
              data: { status: 'reply_dispatch_recovery_required', metadata: {
                ...metadata, replyRecovery: { state: 'missing_dispatch', idempotencyKey: replyKey, reconciledAt: new Date().toISOString() },
                reconciliationRequired: true,
              } },
            });
            reply.type('text/xml');
            return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
          }
          const reconciled = await reconcileOutboundCommsDispatchFromReceipts(fastify.prisma, dispatch.id);
          const terminalDelivered = reconciled.state === 'delivered';
          const accepted = reconciled.receiptCount > 0
            && ['accepted', 'delivered', 'reconciled'].includes(reconciled.state)
            && Boolean(reconciled.providerMessageId);
          const failed = reconciled.state === 'failed';
          const awaitingEvidence = reconciled.receiptCount === 0 && ['accepted', 'reserved', 'dispatching'].includes(reconciled.state);
          const status = terminalDelivered ? 'replied'
            : failed ? 'reply_dispatch_failed'
              : reconciled.state === 'uncertain' ? 'reply_dispatch_unknown'
                : awaitingEvidence ? 'reply_dispatch_awaiting_evidence'
                  : accepted ? 'reply_accepted'
                    : 'reply_dispatch_recovery_required';
          await fastify.prisma.communicationMessage.update({
            where: { id: claim.existing.messageId },
            data: { status, metadata: {
              ...metadata,
              provider: 'twilio',
              ...(reconciled.providerMessageId ? { responseProviderMessageId: reconciled.providerMessageId } : {}),
              replyDispatchId: dispatch.id,
              replyRecovery: {
                state: reconciled.state,
                receiptCount: reconciled.receiptCount,
                providerMessageId: reconciled.providerMessageId,
                reconciledAt: new Date().toISOString(),
                reconciliationRequired: !accepted || failed,
              },
              reconciliationRequired: !accepted || failed,
            } },
          });
          reply.type('text/xml');
          return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
        }
        if (claim.existing?.agentRunId) {
          const resumed = await waitForInboundCommunicationRun(claim.existing.agentRunId, ownerUserId);
          if (!resumed.completed) {
            request.log.info({ runId: claim.existing.agentRunId, providerMessageId: body.MessageSid }, 'SMS replay is waiting for its existing durable AgentRun; provider retry remains safe');
            reply.type('application/json');
            return reply.code(503).send({ error: 'The existing inbound SMS run is still processing; the provider may retry this webhook.', retryable: true });
          }
          if (outboundReplyAllowed) {
            const answer = addressOwnerResponse(resumed.answer || 'I could not prepare a response.');
            const replyClaimed = await claimInboundCommunicationReply(fastify.prisma, claim.existing.messageId);
            if (!replyClaimed) {
              reply.type('application/json');
              return reply.code(503).send({ error: 'The inbound SMS reply is already being finalized; no duplicate reply was sent.', retryable: true });
            }
            await fastify.prisma.communicationMessage.update({
              where: { id: claim.existing.messageId },
              data: { status: 'replied', metadata: { reply: answer, mediaCount: media.length, agentRunId: claim.existing.agentRunId } },
            });
            await recordCommunication(fastify.prisma, {
              channel: 'sms', externalAddress: sender, direction: 'outbound', body: answer,
              providerMessageId: `sms-reply:${body.MessageSid}`,
              status: 'response_generated', metadata: { inReplyTo: body.MessageSid }, ownerUserId,
            });
            return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(answer.slice(0, 1600))}</Message></Response>`;
          }
        }
        if (claim.existing?.status === 'processing') {
          request.log.info({ providerMessageId: body.MessageSid }, 'SMS replay has no linked AgentRun yet; provider retry remains safe');
          reply.type('application/json');
          return reply.code(503).send({ error: 'The inbound SMS is still being prepared; the provider may retry this webhook.', retryable: true });
        }
        reply.type('text/xml');
        return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
      }
      if (media.length) {
        try { await storeTwilioMediaForCommunication(fastify.prisma, body.MessageSid, media); }
        catch (error) { mediaStorageFailed = true; throw error; }
      }
      const queued = await enqueueInboundCommunicationRun({
        messageId: claim.messageId!,
        ownerUserId,
        providerMessageId: body.MessageSid,
      });
      const completed = await waitForInboundCommunicationRun(queued.runId, ownerUserId);
      if (!completed.completed) {
        request.log.info({ runId: queued.runId, providerMessageId: body.MessageSid }, 'SMS agent run remains queued or running; requesting a safe provider retry');
        return reply.code(503).send({ error: 'The inbound SMS is still processing; the provider may retry this webhook.', retryable: true });
      }
      if (!outboundReplyAllowed) {
        await fastify.prisma.communicationMessage.update({
          where: { providerMessageId: body.MessageSid },
          data: { status: 'received', metadata: { mediaCount: media.length, replySuppressed: true, agentRunId: queued.runId } },
        });
        reply.type('text/xml');
        return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
      }
      const answer = addressOwnerResponse(completed.answer || 'I could not prepare a response.');
      const statusCallbackUrl = process.env.TWILIO_STATUS_WEBHOOK_URL?.trim() || '';
      if (!E164.test(process.env.TWILIO_PHONE_NUMBER?.trim() || '') || !statusCallbackUrl.startsWith('https://')) {
        return reply.code(503).send({ error: 'Twilio outbound sender and HTTPS status callback must be configured before replying. No provider request was sent.', retryable: true });
      }
      const replyClaimed = await claimInboundCommunicationReply(fastify.prisma, claim.messageId!);
      if (!replyClaimed) {
        reply.type('application/json');
        return reply.code(503).send({ error: 'The inbound SMS reply is already being finalized; reconcile its durable dispatch before retrying.', retryable: false });
      }
      const replyKey = `twilio-inbound-reply:${body.MessageSid}`;
      const replyReservation = await beginOutboundCommunication(fastify.prisma, {
        channel: 'sms', externalAddress: sender, body: answer.slice(0, 1600),
        idempotencyKey: replyKey, ownerUserId,
      });
      const replyDispatch = await reserveOutboundCommsDispatch(fastify.prisma, {
        communicationMessageId: replyReservation.id, agentRunId: queued.runId,
        channel: 'sms', recipient: sender, idempotencyKey: replyKey, provider: 'twilio',
        metadata: { inReplyTo: body.MessageSid },
      });
      const replyClaim = await claimOutboundCommsDispatch(fastify.prisma, replyDispatch.id);
      if (replyClaim.state === 'uncertain') {
        await markOutboundCommunicationUnknown(fastify.prisma, replyReservation.id);
        return reply.code(503).send({ error: 'The Twilio SMS reply dispatch is uncertain and requires reconciliation; it will not be resent.', retryable: false });
      }
      if (replyClaim.replayed && replyClaim.state !== 'dispatching') {
        return { received: true, replied: ['accepted', 'delivered', 'reconciled'].includes(replyClaim.state), providerMessageId: replyDispatch.providerMessageId, dispatchState: replyClaim.state, replayed: true };
      }
      try {
        const provider = new TwilioSmsProvider();
        const sent = await provider.send({
          from: process.env.TWILIO_PHONE_NUMBER?.trim() || '',
          to: sender,
          body: answer.slice(0, 1600),
          requestId: replyKey,
        });
        await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: replyDispatch.id, providerMessageId: sent.providerMessageId });
        await completeOutboundCommunication(fastify.prisma, { id: replyReservation.id, providerMessageId: sent.providerMessageId, status: sent.providerStatus });
        await recordCommunication(fastify.prisma, {
          channel: 'sms', externalAddress: sender, direction: 'outbound', body: answer,
          providerMessageId: sent.providerMessageId, status: 'response_generated',
          metadata: { inReplyTo: body.MessageSid, provider: 'twilio', agentRunId: queued.runId }, ownerUserId,
        });
        await fastify.prisma.communicationMessage.update({
          where: { id: claim.messageId! },
          data: { status: 'replied', metadata: { reply: answer, mediaCount: media.length, agentRunId: queued.runId, provider: 'twilio', responseProviderMessageId: sent.providerMessageId } },
        });
        reply.type('text/xml');
        return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
      } catch (sendError) {
        const currentDispatch = await fastify.prisma.outboundCommsDispatch.findUnique({
          where: { id: replyDispatch.id },
          select: { state: true },
        }).catch((persistError) => {
          request.log.error({ err: persistError, dispatchId: replyDispatch.id }, 'Unable to inspect inbound SMS dispatch after provider error');
          return null;
        });
        // A provider acceptance may already be durable even if a later
        // communication-history write failed. Never downgrade that evidence.
        if (currentDispatch?.state === 'dispatching') {
          await markOutboundCommsDispatchUncertain(fastify.prisma, replyDispatch.id, 'twilio_inbound_sms_send_outcome_ambiguous').catch((persistError) => {
            request.log.error({ err: persistError, dispatchId: replyDispatch.id }, 'Unable to persist uncertain inbound SMS dispatch');
          });
          await markOutboundCommunicationUnknown(fastify.prisma, replyReservation.id).catch((persistError) => {
            request.log.error({ err: persistError, communicationMessageId: replyReservation.id }, 'Unable to persist unknown outbound SMS state');
          });
        }
        throw sendError;
      }
    } catch (error) {
      if (mediaStorageFailed) {
        reply.type('application/json');
        await fastify.prisma.communicationMessage.updateMany({
          where: { providerMessageId: body.MessageSid, status: 'processing' },
          data: { status: 'attachment_failed' },
        }).catch((persistenceError) => request.log.error({ err: persistenceError }, 'Unable to persist inbound media retry state'));
        request.log.error({ err: error }, 'Inbound SMS media storage failed');
        return reply.code(503).send({ error: 'Inbound media is temporarily unavailable; the provider may retry this webhook.' });
      }
      request.log.error({ err: error }, 'RyanAI SMS conversation failed');
      reply.type('application/json');
      return reply.code(503).send({ error: 'Inbound SMS processing is temporarily unavailable; the provider may retry this webhook.', retryable: true });
    }
  });

  fastify.post('/api/webhooks/httpsms', async (request, reply) => {
    const provider = new HttpSmsProvider();
    // Webhook authentication is independent of outbound API access: a gateway
    // heartbeat must still be accepted when outbound sending is disabled.
    if (!provider.isWebhookConfigured()) return reply.code(503).send({ error: 'httpSMS webhook signing is not configured.' });

    let event;
    try {
      event = parseSmsProviderWebhook(
        provider,
        {
          url: request.url,
          headers: Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])) as Record<string, string | undefined>,
          body: request.body,
        },
        typeof request.headers['x-event-type'] === 'string' ? request.headers['x-event-type'] : undefined,
      );
    } catch (error) {
      request.log.warn({ err: error }, 'Rejected httpSMS webhook');
      return reply.code(401).send({ error: 'Invalid httpSMS webhook.' });
    }

    if (HttpSmsProvider.isHeartbeatEvent(event.type)) {
      const heartbeat = HttpSmsProvider.recordHeartbeat(event);
      request.log.info({
        provider: 'httpsms',
        gatewayState: heartbeat.state,
        phoneId: heartbeat.phoneId,
        monitorId: heartbeat.monitorId,
        observedAt: heartbeat.observedAt,
      }, 'httpSMS gateway heartbeat received');
      return { received: true, eventType: event.type, gateway: heartbeat };
    }

    const data = event.data as Record<string, unknown>;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      request.log.warn({ eventType: event.type }, 'Rejected httpSMS webhook without event data');
      return reply.code(400).send({ error: 'Invalid httpSMS webhook data.' });
    }

    const providerMessageId = typeof data.message_id === 'string' ? data.message_id.trim() : '';
    const ownerPhone = normalizePhone(process.env.HTTPSMS_PHONE_NUMBER?.trim() || '');
    const contact = normalizePhone(typeof data.contact === 'string' ? data.contact : '');
    const configuredOwner = normalizePhone(process.env.RYANAI_OWNER_PHONE?.trim() || '');
    if (!ownerPhone || !configuredOwner) return reply.code(503).send({ error: 'RyanAI httpSMS owner routing is not configured.' });

    const deliveryState = HttpSmsProvider.mapDeliveryState(event.type);
    if (deliveryState && providerMessageId) {
      const dispatch = await fastify.prisma.outboundCommsDispatch.findFirst({
        where: { providerMessageId, provider: 'httpsms' },
        select: { id: true, communicationMessageId: true },
      });
      if (!dispatch) {
        request.log.warn({ providerMessageId, eventType: event.type }, 'httpSMS delivery event has no known outbound dispatch');
        return { received: true, ignored: true };
      }
      await appendCommsDeliveryReceiptIdempotent(fastify.prisma, {
        dispatchId: dispatch.id,
        communicationMessageId: dispatch.communicationMessageId,
        providerMessageId,
        providerStatus: HttpSmsProvider.providerStatus(event.type, data),
        deliveryState,
        metadata: { httpSmsEventId: event.id, eventType: event.type },
        ...(event.time ? { occurredAt: new Date(event.time) } : {}),
      });
      await advanceOutboundCommsDispatchFromReceipt(fastify.prisma, {
        dispatchId: dispatch.id,
        deliveryState,
      });
      return { received: true, eventType: event.type, providerMessageId };
    }

    if (event.type !== 'message.phone.received') {
      return { received: true, ignored: true, eventType: event.type };
    }

    const inboundMessageId = providerMessageId || event.id;
    const text = typeof data.content === 'string' ? data.content.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
    if (!text || !contact || contact !== configuredOwner || normalizePhone(typeof data.owner === 'string' ? data.owner : '') !== ownerPhone) {
      request.log.warn({ eventType: event.type, contact }, 'Rejected non-owner httpSMS inbound message');
      return reply.code(403).send({ error: 'This assistant is privately configured.' });
    }

    const outboundReplyAllowed = isCommunicationsTestAuthorized();
    const ownerUserId = getOwnerInboundUserId();
    if (!ownerUserId) return reply.code(503).send({ error: 'Inbound SMS processing requires the verified owner Supabase user ID.' });

    try {
      const claim = await claimInboundCommunication(fastify.prisma, {
        channel: 'sms',
        externalAddress: contact,
        body: text,
        providerMessageId: inboundMessageId,
        status: 'processing',
        metadata: { httpSmsEventId: event.id, httpSmsEventType: event.type },
        ownerUserId,
      });
      if (claim.claimed && claim.messageId) {
        const gateResponse = await captureHumanGateInboundResponse(fastify.prisma, {
          ownerUserId, messageId: claim.messageId, channel: 'sms',
          providerMessageId: inboundMessageId, text,
        });
        if (gateResponse.matched) {
          return { received: true, status: 'human_gate_response_received', gateId: gateResponse.gateId, decisionApplied: false };
        }
      }

      if (!claim.claimed) {
        const priorMetadata = claim.existing?.metadata && typeof claim.existing.metadata === 'object' && !Array.isArray(claim.existing.metadata)
          ? claim.existing.metadata as Record<string, unknown> : {};
        if (priorMetadata.humanGateResponse) {
          return { received: true, duplicate: true, status: 'human_gate_response_received', decisionApplied: false };
        }
        // A replayed inbound webhook must never issue a second provider request.
        // Recover only the persisted dispatch outcome for the original AgentRun.
        if (claim.existing?.agentRunId) {
          const resumed = await waitForInboundCommunicationRun(claim.existing.agentRunId, ownerUserId);
          if (resumed.completed && outboundReplyAllowed) {
            const existingReply = await fastify.prisma.outboundCommsDispatch.findFirst({
              where: { agentRunId: claim.existing.agentRunId, provider: 'httpsms', channel: 'sms' },
              orderBy: { createdAt: 'desc' },
              select: { id: true, state: true, providerMessageId: true, communicationMessageId: true },
            });
            if (existingReply) {
              const providerAccepted = ['accepted', 'delivered', 'reconciled'].includes(existingReply.state)
                && Boolean(existingReply.providerMessageId);
              if (providerAccepted && existingReply.providerMessageId) {
                // Reconcile only durable provider-accepted outcomes. This path
                // repairs history after a crash; it never calls the provider.
                const reservation = await fastify.prisma.communicationMessage.findUnique({
                  where: { id: existingReply.communicationMessageId },
                  select: { id: true, body: true, providerMessageId: true, status: true },
                });
                if (!reservation) throw new Error('Accepted httpSMS dispatch has no communication reservation.');
                if (reservation.providerMessageId && reservation.providerMessageId !== existingReply.providerMessageId) {
                  throw new Error('Accepted httpSMS dispatch conflicts with its communication reservation provider ID.');
                }
                const reservationStatusNeedsRecovery = ['dispatching', 'dispatch_unknown', 'reserved'].includes(reservation.status);
                const recoveredStatus = reservation.providerMessageId && !reservationStatusNeedsRecovery
                  ? reservation.status
                  : existingReply.state === 'delivered' ? 'delivered' : 'accepted_by_provider';
                if (!reservation.providerMessageId || reservationStatusNeedsRecovery) {
                  const repaired = await fastify.prisma.communicationMessage.updateMany({
                    where: {
                      id: reservation.id,
                      providerMessageId: reservation.providerMessageId,
                      status: reservation.status,
                    },
                    data: {
                      providerMessageId: existingReply.providerMessageId,
                      status: recoveredStatus,
                    },
                  });
                  if (repaired.count !== 1) {
                    // A delivery callback may have updated the row after our
                    // read. Re-read rather than overwriting its newer status.
                    const latest = await fastify.prisma.communicationMessage.findUnique({
                      where: { id: reservation.id },
                      select: { id: true, body: true, providerMessageId: true, status: true },
                    });
                    if (!latest || latest.providerMessageId !== existingReply.providerMessageId) {
                      throw new Error('Accepted httpSMS reservation changed during replay reconciliation.');
                    }
                  }
                }
                // The dispatch already points to this outbound reservation.
                // Do not call recordCommunication here: it would perform a
                // second unconditional status write and could regress a
                // delivery callback that races with replay reconciliation.
                const previousMetadata = claim.existing.metadata && typeof claim.existing.metadata === 'object'
                  && !Array.isArray(claim.existing.metadata)
                  ? claim.existing.metadata as Record<string, unknown>
                  : {};
                await fastify.prisma.communicationMessage.update({
                  where: { id: claim.existing.messageId },
                  data: {
                    status: 'replied',
                    metadata: {
                      ...previousMetadata,
                      reply: reservation.body,
                      agentRunId: claim.existing.agentRunId,
                      provider: 'httpsms',
                      responseProviderMessageId: existingReply.providerMessageId,
                    },
                  },
                });
              }
              return {
                received: true,
                duplicate: true,
                replied: providerAccepted,
                providerMessageId: existingReply.providerMessageId,
                dispatchState: existingReply.state,
              };
            }
          }
        }
        return { received: true, duplicate: true, status: claim.existing?.status ?? 'unknown' };
      }

      if (!claim.messageId) throw new Error('httpSMS inbound claim did not return a persisted message ID.');
      const queued = await enqueueInboundCommunicationRun({
        messageId: claim.messageId,
        ownerUserId,
        providerMessageId: inboundMessageId,
      });
      const completed = await waitForInboundCommunicationRun(queued.runId, ownerUserId);
      if (!completed.completed) {
        return reply.code(503).send({ error: 'The inbound SMS is still processing; httpSMS may retry this webhook.', retryable: true });
      }

      if (!outboundReplyAllowed) {
        await fastify.prisma.communicationMessage.update({
          where: { id: claim.messageId },
          data: { status: 'received', metadata: { replySuppressed: true, agentRunId: queued.runId, provider: 'httpsms' } },
        });
        return { received: true, replied: false, replySuppressed: true };
      }

      const answer = addressOwnerResponse(completed.answer || 'I could not prepare a response.');
      const replyKey = `httpsms-reply:${inboundMessageId}`;
      const replyReservation = await beginOutboundCommunication(fastify.prisma, {
        channel: 'sms',
        externalAddress: contact,
        body: answer.slice(0, 1600),
        idempotencyKey: replyKey,
        ownerUserId,
      });
      const replyDispatch = await reserveOutboundCommsDispatch(fastify.prisma, {
        communicationMessageId: replyReservation.id,
        agentRunId: queued.runId,
        channel: 'sms',
        recipient: contact,
        idempotencyKey: replyKey,
        provider: 'httpsms',
        metadata: { inReplyTo: inboundMessageId },
      });
      const replyClaim = await claimOutboundCommsDispatch(fastify.prisma, replyDispatch.id);
      if (replyClaim.state === 'uncertain') {
        return reply.code(503).send({ error: 'The httpSMS response dispatch is uncertain and will not be resent automatically.', retryable: false });
      }
      if (replyClaim.replayed && replyClaim.state !== 'dispatching') {
        return { received: true, replied: true, providerMessageId: replyDispatch.providerMessageId, replayed: true };
      }

      const sent = await provider.send({ from: ownerPhone, to: contact, body: answer.slice(0, 1600), requestId: replyKey });
      await markOutboundCommsDispatchAccepted(fastify.prisma, {
        dispatchId: replyDispatch.id,
        providerMessageId: sent.providerMessageId,
      });
      await completeOutboundCommunication(fastify.prisma, {
        id: replyReservation.id,
        providerMessageId: sent.providerMessageId,
        status: sent.providerStatus,
      });
      await recordCommunication(fastify.prisma, {
        channel: 'sms', externalAddress: contact, direction: 'outbound', body: answer,
        providerMessageId: sent.providerMessageId, status: 'response_generated',
        metadata: { inReplyTo: inboundMessageId, provider: 'httpsms', agentRunId: queued.runId }, ownerUserId,
      });
      await fastify.prisma.communicationMessage.update({
        where: { id: claim.messageId },
        data: { status: 'replied', metadata: { reply: answer, agentRunId: queued.runId, provider: 'httpsms', responseProviderMessageId: sent.providerMessageId } },
      });
      return { received: true, replied: true, providerMessageId: sent.providerMessageId };
    } catch (error) {
      request.log.error({ err: error, eventId: event.id }, 'RyanAI httpSMS inbound processing failed');
      return reply.code(503).send({ error: 'Inbound SMS processing is temporarily unavailable; httpSMS may retry this webhook.', retryable: true });
    }
  });

  fastify.get('/api/comms/sms/health', async (request, reply) => {
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    const providerId = process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() || 'twilio';
    const provider: SmsProvider = providerId === 'httpsms' ? new HttpSmsProvider() : new TwilioSmsProvider();
    const health = await provider.healthCheck();
    return reply.send({ provider: provider.providerId, ...health });
  });

  fastify.get('/api/comms/httpsms/health', async (request, reply) => {
    if (!request.authUser?.isOwner) return reply.code(403).send({ error: 'Owner access is required.' });
    const configured = new HttpSmsProvider().isConfigured();
    const snapshot = HttpSmsProvider.gatewayHealthSnapshot();
    const heartbeat = snapshot.heartbeat;
    return reply.send({
      provider: 'httpsms',
      configured,
      gateway: {
        state: snapshot.state,
        freshnessMs: snapshot.freshnessMs,
        ...(heartbeat
          ? {
              phoneId: heartbeat.phoneId,
              monitorId: heartbeat.monitorId,
              lastHeartbeatAt: heartbeat.lastHeartbeatAt,
              observedAt: heartbeat.observedAt,
              eventId: heartbeat.eventId,
            }
          : {}),
      },
    });
  });

  // Twilio delivery callbacks are served by twilioStatusCallbackPlugin
  // (src/server/comms/twilioStatusCallback.ts), registered separately in the
  // launcher. Do not register /api/webhooks/twilio/status here: Fastify rejects
  // the second POST registration for the same path.
  fastify.post('/api/webhooks/resend/inbound', {
    config: { rawBody: true },
  }, async (request, reply) => {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    const ownerEmail = process.env.RYANAI_OWNER_EMAIL?.trim().toLowerCase();
    if (!apiKey || !secret) {
      return reply.code(503).send({ error: 'Resend webhook verification is not configured.' });
    }
    const resend = new Resend(apiKey);
    let claimedEmailId: string | undefined;
    let inboundAttachmentStorageFailed = false;
    try {
      const event = resend.webhooks.verify({
        payload: typeof request.rawBody === 'string' ? request.rawBody : request.rawBody?.toString('utf8') ?? '',
        headers: {
          id: String(request.headers['svix-id'] ?? ''),
          timestamp: String(request.headers['svix-timestamp'] ?? ''),
          signature: String(request.headers['svix-signature'] ?? ''),
        },
        webhookSecret: secret,
      }) as {
        type?: string;
        data?: {
          email_id?: string;
          id?: string;
          from?: string;
          created_at?: string;
          tags?: Array<{ name?: string; value?: string }>;
        };
      };
      const eventType = event.type || '';
      if (eventType.startsWith('email.') && eventType !== 'email.received') {
        const emailId = event.data?.email_id || event.data?.id || '';
        const deliveryState = resendDeliveryState(eventType);
        if (!emailId || !deliveryState) return { received: true, ignored: true };
        const dispatchIdTag = event.data?.tags?.find((tag) => tag.name === 'ryanai_dispatch_id')?.value;
        let dispatch = dispatchIdTag
          ? await fastify.prisma.outboundCommsDispatch.findUnique({
              where: { id: dispatchIdTag },
              select: { id: true, communicationMessageId: true, approvalId: true, channel: true, provider: true, providerMessageId: true, state: true },
            })
          : null;
        if (!dispatch) {
          dispatch = await fastify.prisma.outboundCommsDispatch.findFirst({
            where: { provider: 'resend', channel: 'email', providerMessageId: emailId },
            select: { id: true, communicationMessageId: true, approvalId: true, channel: true, provider: true, providerMessageId: true, state: true },
          });
        }
        if (!dispatch || dispatch.provider !== 'resend' || dispatch.channel !== 'email') {
          return { received: true, ignored: true, reason: 'no_matching_outbound_email_dispatch' };
        }
        if (dispatch.providerMessageId && dispatch.providerMessageId !== emailId) {
          return reply.code(409).send({ received: false, error: 'Resend email ID does not match the reserved dispatch.' });
        }
        if (!dispatch.providerMessageId) {
          await fastify.prisma.outboundCommsDispatch.updateMany({
            where: { id: dispatch.id, providerMessageId: null },
            data: { providerMessageId: emailId },
          });
        }
        await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: dispatch.id, providerMessageId: emailId });
        const occurredAt = typeof event.data?.created_at === 'string' && Number.isFinite(Date.parse(event.data.created_at))
          ? new Date(event.data.created_at)
          : undefined;
        const receipt = await appendCommsDeliveryReceiptIdempotent(fastify.prisma, {
          dispatchId: dispatch.id,
          communicationMessageId: dispatch.communicationMessageId,
          providerMessageId: emailId,
          providerStatus: eventType,
          deliveryState,
          metadata: { provider: 'resend', eventType, webhookEventId: String(request.headers['svix-id'] ?? '') },
          ...(occurredAt ? { occurredAt } : {}),
        });
        await advanceOutboundCommsDispatchFromReceipt(fastify.prisma, { dispatchId: dispatch.id, deliveryState });
        if (dispatch.approvalId && deliveryState !== 'queued') {
          await finishCommsAction(fastify.prisma, dispatch.approvalId, {
            status: deliveryState === 'failed' ? 'failed' : 'accepted',
            providerMessageId: emailId,
            providerStatus: eventType,
          });
        }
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
                      jsonb_build_object('channel', 'email', 'state', $5::text, 'receiptId', $1::text),
                      'queued', NOW() + INTERVAL '7 days'
                 FROM public.phonelink_devices d
                WHERE d.user_id = $6::uuid
                  AND d.status = 'paired'
                  AND d.capabilities @> '["comms.receive"]'::jsonb
               ON CONFLICT (id) DO NOTHING`,
              receipt.receiptId,
              'comms.delivery.updated',
              'RyanAI email delivery update',
              `EMAIL delivery status: ${deliveryState}`,
              deliveryState,
              ownerUserId,
            );
          }
        } catch (inboxError) {
          request.log.warn({ err: inboxError, dispatchId: dispatch.id }, 'Resend delivery receipt persisted but PhoneLink inbox mirroring failed');
        }
        return { received: true, updated: true, deliveryState, replayed: receipt.replayed };
      }
      if (eventType !== 'email.received' || !event.data?.email_id) {
        return { received: true, ignored: true };
      }
      if (!ownerEmail) return reply.code(503).send({ error: 'Inbound email owner identity is not configured.' });
      const received = await resend.emails.receiving.get(event.data.email_id);
      if (received.error || !received.data) {
        request.log.error({ error: received.error }, 'Could not retrieve inbound email content');
        return reply.code(502).send({ error: 'Could not retrieve inbound email content.' });
      }
      const email = received.data as { id: string; from: string; subject?: string; text?: string | null; html?: string | null };
      const sender = emailAddress(email.from);
      if (sender !== ownerEmail) {
        request.log.warn({ sender }, 'Rejected inbound email from non-owner sender');
        return reply.code(403).send({ error: 'This email assistant is privately configured.' });
      }
      const bodyText = (email.text || email.html?.replace(/<[^>]*>/g, ' ') || '').trim().slice(0, MAX_MESSAGE_LENGTH);
      const listed = await resend.emails.receiving.attachments.list({ emailId: email.id });
      if (listed.error || !listed.data) {
        request.log.error({ error: listed.error }, 'Could not list inbound email attachments');
        return reply.code(502).send({ error: 'Could not list inbound email attachments.' });
      }
      const inboundAttachments = listed.data.data ?? [];
      if (inboundAttachments.length > 8 || listed.data.has_more) return reply.code(413).send({ error: 'Inbound email exceeds the eight-attachment limit.' });
      if (!bodyText && inboundAttachments.length === 0) return reply.code(400).send({ error: 'Inbound email has no readable text body or supported attachments.' });
      const ownerUserId = getOwnerInboundUserId();
      if (!ownerUserId) return reply.code(503).send({ error: 'Inbound email processing requires the verified owner Supabase user ID.' });
      const claim = await claimInboundCommunication(fastify.prisma, {
        channel: 'email',
        externalAddress: sender,
        body: bodyText || `[${inboundAttachments.length} email attachment(s)]`,
        providerMessageId: email.id,
        status: 'processing',
        metadata: { subject: email.subject || '', attachmentCount: inboundAttachments.length },
        ...(ownerUserId ? { ownerUserId } : {}),
      });
      if (!claim.claimed && (!claim.existing?.agentRunId || ['replied', 'reply_dispatch_unknown'].includes(claim.existing.status))) {
        return { received: true, duplicate: true, status: claim.existing?.status ?? 'unknown' };
      }
      claimedEmailId = email.id;
      if (claim.claimed && inboundAttachments.length) {
        try {
          const storedMessage = await fastify.prisma.communicationMessage.findUnique({
          where: { id: claim.messageId },
          select: { id: true, conversationId: true },
        });
        if (!storedMessage) throw new Error('Inbound email attachments lack a persisted communication message.');
        for (const attachment of inboundAttachments) {
          if (!attachment.download_url || !attachment.content_type) throw new Error('Resend attachment metadata is incomplete.');
          const bytes = await downloadResendMedia(attachment.download_url);
          await storeInboundCommsAttachment(fastify.prisma, {
            ownerUserId,
            messageId: storedMessage.id,
            conversationId: storedMessage.conversationId,
            fileName: attachment.filename || `resend-attachment-${attachment.id}`,
            mimeType: attachment.content_type,
            bytes,
            source: 'inbound_resend',
            providerMediaId: attachment.id,
          });
          }
        } catch (attachmentError) {
          inboundAttachmentStorageFailed = true;
          throw attachmentError;
        }
      }
      const queued = await enqueueInboundCommunicationRun({
        messageId: claim.messageId ?? claim.existing!.messageId,
        ownerUserId,
        providerMessageId: email.id,
      });
      const completed = await waitForInboundCommunicationRun(queued.runId, ownerUserId);
      if (!completed.completed) {
        request.log.info({ runId: queued.runId, providerMessageId: email.id }, 'Inbound email agent run remains queued or running');
        return reply.code(503).send({ received: true, processing: true, retryable: true, runId: queued.runId });
      }
      const answer = addressOwnerResponse(completed.answer || 'I could not prepare a response.');
      await fastify.prisma.communicationMessage.update({
        where: { providerMessageId: email.id },
        data: { status: 'reply_prepared', metadata: { subject: email.subject || '', reply: answer, agentRunId: queued.runId } },
      });
      if (!isCommunicationsTestAuthorized()) {
        await fastify.prisma.communicationMessage.update({
          where: { providerMessageId: email.id },
          data: { status: 'reply_suppressed', metadata: { subject: email.subject || '', reply: answer, agentRunId: queued.runId, dispatchSuppressed: 'owner_test_authorization_required' } },
        });
        return { received: true, replied: false, replyPrepared: true, dispatchSuppressed: true };
      }
      const resendFrom = process.env.RESEND_FROM_EMAIL?.trim();
      if (!resendFrom) {
        await fastify.prisma.communicationMessage.update({
          where: { providerMessageId: email.id },
          data: { status: 'reply_not_sent', metadata: { subject: email.subject || '', reply: answer, agentRunId: queued.runId } },
        });
        return reply.code(503).send({ error: 'Resend sender is not configured; inbound message and agent run were saved.' });
      }
      const outbound = await beginOutboundCommunication(fastify.prisma, {
        channel: 'email',
        externalAddress: sender,
        body: answer,
        idempotencyKey: `resend-inbound-reply:${email.id}`,
        ownerUserId,
        metadata: { inReplyTo: email.id, subject: `Re: ${email.subject || 'Message to RyanAI'}`, agentRunId: queued.runId },
      });
      const dispatch = await reserveOutboundCommsDispatch(fastify.prisma, {
        communicationMessageId: outbound.id,
        agentRunId: queued.runId,
        channel: 'email',
        recipient: sender,
        idempotencyKey: `resend-inbound-reply:${email.id}`,
        provider: 'resend',
        metadata: { inReplyTo: email.id, subject: `Re: ${email.subject || 'Message to RyanAI'}` },
      });
      if (dispatch.state === 'uncertain') {
        return { received: true, replied: false, dispatchPending: true, reconciliationRequired: true };
      }
      if (outbound.replayed && !dispatch.replayed) {
        if (outbound.status === 'accepted' && outbound.providerMessageId) {
          await markOutboundCommsDispatchAccepted(fastify.prisma, {
            dispatchId: dispatch.id,
            providerMessageId: outbound.providerMessageId,
          });
          return { received: true, replied: true, providerAccepted: true, reconciledFromLegacyReservation: true };
        }
        await markOutboundCommsDispatchUncertain(
          fastify.prisma,
          dispatch.id,
          'legacy_outbound_reservation_without_governed_dispatch',
        );
        return { received: true, replied: false, dispatchPending: true, reconciliationRequired: true };
      }
      if (dispatch.replayed && dispatch.state !== 'reserved') {
        const alreadyAccepted = ['accepted', 'delivered', 'reconciled'].includes(dispatch.state) && Boolean(dispatch.providerMessageId);
        await fastify.prisma.communicationMessage.update({
          where: { providerMessageId: email.id },
          data: { status: alreadyAccepted ? 'reply_accepted' : 'reply_dispatch_pending',
            metadata: { subject: email.subject || '', reply: answer, agentRunId: queued.runId, outboundMessageId: outbound.id, providerMessageId: dispatch.providerMessageId } },
        });
        return { received: true, replied: alreadyAccepted, dispatchPending: !alreadyAccepted };
      }
      const dispatchClaim = await claimOutboundCommsDispatch(fastify.prisma, dispatch.id);
      if (dispatchClaim.state === 'uncertain') {
        return { received: true, replied: false, dispatchPending: true, reconciliationRequired: true };
      }
      if (dispatchClaim.replayed && dispatchClaim.state !== 'dispatching') {
        const alreadyAccepted = ['accepted', 'delivered', 'reconciled'].includes(dispatchClaim.state) && Boolean(dispatch.providerMessageId);
        return { received: true, replied: alreadyAccepted, providerAccepted: alreadyAccepted, dispatchPending: !alreadyAccepted };
      }
      try {
        const sent = await resend.emails.send({
          from: resendFrom,
          to: [sender],
          subject: `Re: ${email.subject || 'Message to RyanAI'}`,
          text: answer,
          tags: [
            { name: 'ryanai_dispatch_id', value: dispatch.id },
            { name: 'ryanai_message_id', value: outbound.id },
          ],
        }, { idempotencyKey: `resend-inbound-reply:${email.id}` });
        if (sent.error || !sent.data?.id) throw new Error(sent.error?.message || 'Resend did not return a provider email ID.');
        await completeOutboundCommunication(fastify.prisma, {
          id: outbound.id, providerMessageId: sent.data.id, status: 'sent',
        });
        await markOutboundCommsDispatchAccepted(fastify.prisma, { dispatchId: dispatch.id, providerMessageId: sent.data.id });
        await fastify.prisma.communicationMessage.update({
          where: { providerMessageId: email.id },
          data: { status: 'reply_accepted', metadata: { subject: email.subject || '', reply: answer, agentRunId: queued.runId, outboundMessageId: outbound.id, providerMessageId: sent.data.id } },
        });
        return { received: true, replied: true, providerAccepted: true, providerMessageId: sent.data.id };
      } catch (sendError) {
        await markOutboundCommsDispatchUncertain(fastify.prisma, dispatch.id, 'smtp_send_outcome_unknown').catch((persistError) => {
          request.log.error({ err: persistError, outboundDispatchId: dispatch.id }, 'Unable to persist ambiguous SMTP dispatch state');
        });
        await fastify.prisma.communicationMessage.update({
          where: { providerMessageId: email.id },
          data: { status: 'reply_dispatch_unknown', metadata: { subject: email.subject || '', reply: answer, agentRunId: queued.runId, outboundMessageId: outbound.id } },
        }).catch((persistError) => request.log.error({ err: persistError }, 'Unable to persist inbound email reply state'));
        throw sendError;
      }
    } catch (error) {
      if (inboundAttachmentStorageFailed && claimedEmailId) {
        await fastify.prisma.communicationMessage.updateMany({
          where: { providerMessageId: claimedEmailId, status: 'processing' },
          data: { status: 'attachment_failed' },
        }).catch((persistenceError) => request.log.error({ err: persistenceError }, 'Unable to persist inbound email attachment retry state'));
      }
      request.log.error({ err: error }, 'Resend inbound email webhook failed');
      return reply.code(502).send({ error: 'Inbound email processing failed.' });
    }
  });
};
