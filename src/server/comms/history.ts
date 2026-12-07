import type { Prisma, PrismaClient } from '@prisma/client';

export type CommunicationChannel = 'in_app' | 'whatsapp' | 'sms' | 'voice' | 'email';
export type CommunicationDirection = 'inbound' | 'outbound';

export interface RecordCommunicationInput {
  channel: CommunicationChannel;
  externalAddress: string;
  direction: CommunicationDirection;
  body: string;
  providerMessageId?: string;
  status?: string;
  metadata?: Prisma.InputJsonObject;
  ownerUserId?: string;
}

/** Persist every channel event in one durable, provider-neutral conversation history. */
export async function recordCommunication(
  prisma: PrismaClient,
  input: RecordCommunicationInput,
): Promise<void> {
  const conversation = await prisma.communicationConversation.upsert({
    where: {
      channel_externalAddress: {
        channel: input.channel,
        externalAddress: input.externalAddress,
      },
    },
    create: {
      channel: input.channel,
      externalAddress: input.externalAddress,
      ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
    },
    // Never transfer an existing channel/address conversation to a new owner
    // as a side effect of an inbound webhook.
    update: { updatedAt: new Date() },
    select: { id: true, ownerUserId: true },
  });

  // This helper records events; it must not claim or transfer conversation
  // ownership. Inbound claiming owns that transition and fences other owners.
  if (input.ownerUserId && conversation.ownerUserId !== input.ownerUserId) {
    throw new OutboundIdempotencyConflictError();
  }

  if (input.providerMessageId) {
    const existing = await prisma.communicationMessage.findUnique({
      where: { providerMessageId: input.providerMessageId },
      select: {
        id: true,
        direction: true,
        body: true,
        conversation: { select: { id: true, channel: true, externalAddress: true, ownerUserId: true } },
      },
    });
    if (existing) {
      const sameIdentity = existing.direction === input.direction
        && existing.body === input.body
        && existing.conversation.id === conversation.id
        && existing.conversation.channel === input.channel
        && existing.conversation.externalAddress === input.externalAddress
        && (existing.conversation.ownerUserId ?? null) === (input.ownerUserId ?? null);
      if (!sameIdentity) {
        throw new OutboundIdempotencyConflictError();
      }
      await prisma.communicationMessage.update({
        where: { id: existing.id },
        data: {
          status: input.status ?? 'accepted',
          ...(input.metadata ? { metadata: input.metadata } : {}),
        },
      });
      return;
    }
    try {
      await prisma.communicationMessage.create({
        data: {
          conversationId: conversation.id,
          direction: input.direction,
          body: input.body,
          providerMessageId: input.providerMessageId,
          status: input.status ?? 'accepted',
          ...(input.metadata ? { metadata: input.metadata } : {}),
        },
      });
    } catch (error) {
      // A concurrent finalizer may win the unique provider-ID insert. Re-read
      // and validate its immutable identity before treating that race as replay.
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2002') {
        throw error;
      }
      const raced = await prisma.communicationMessage.findUnique({
        where: { providerMessageId: input.providerMessageId },
        select: {
          id: true,
          direction: true,
          body: true,
          conversation: { select: { id: true, channel: true, externalAddress: true, ownerUserId: true } },
        },
      });
      if (!raced
        || raced.direction !== input.direction
        || raced.body !== input.body
        || raced.conversation.id !== conversation.id
        || raced.conversation.channel !== input.channel
        || raced.conversation.externalAddress !== input.externalAddress
        || (raced.conversation.ownerUserId ?? null) !== (input.ownerUserId ?? null)) {
        throw new OutboundIdempotencyConflictError();
      }
      await prisma.communicationMessage.update({
        where: { id: raced.id },
        data: {
          status: input.status ?? 'accepted',
          ...(input.metadata ? { metadata: input.metadata } : {}),
        },
      });
    }
    return;
  }

  await prisma.communicationMessage.create({
    data: {
      conversationId: conversation.id,
      direction: input.direction,
      body: input.body,
      status: input.status ?? 'received',
      ...(input.metadata ? { metadata: input.metadata } : {}),
    },
  });
}

export async function updateCommunicationStatus(
  prisma: PrismaClient,
  providerMessageId: string,
  status: string,
  metadata?: Prisma.InputJsonObject,
): Promise<void> {
  await prisma.communicationMessage.updateMany({
    where: { providerMessageId },
    data: {
      status,
      ...(metadata ? { metadata } : {}),
    },
  });
}


export class OutboundIdempotencyConflictError extends Error {
  constructor() {
    super('This idempotency key was already used for a different communication request.');
    this.name = 'OutboundIdempotencyConflictError';
  }
}
export interface BeginOutboundCommunicationInput {
  channel: CommunicationChannel;
  externalAddress: string;
  body: string;
  idempotencyKey: string;
  metadata?: Prisma.InputJsonObject;
  ownerUserId?: string;
}
export interface BeginOutboundCommunicationResult {
  id: string;
  status: string;
  providerMessageId: string | null;
  replayed: boolean;
}
/** Reserve an outbound communication before contacting a provider. */
export async function beginOutboundCommunication(
  prisma: PrismaClient,
  input: BeginOutboundCommunicationInput,
): Promise<BeginOutboundCommunicationResult> {
  const conversation = await prisma.communicationConversation.upsert({
    where: { channel_externalAddress: { channel: input.channel, externalAddress: input.externalAddress } },
    create: { channel: input.channel, externalAddress: input.externalAddress, ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}) },
    // Do not mutate ownership during the conversation lookup. Ownership is claimed
    // only by the conditional update below, which fences already-owned rows.
    update: { updatedAt: new Date() },
    select: { id: true },
  });
  try {
    const created = await prisma.communicationMessage.create({
      data: {
        conversationId: conversation.id,
        direction: 'outbound',
        body: input.body,
        idempotencyKey: input.idempotencyKey,
        status: 'dispatching',
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
      select: { id: true, status: true, providerMessageId: true },
    });
    return { id: created.id, status: created.status, providerMessageId: created.providerMessageId, replayed: false };
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: unknown }).code : undefined;
    if (code !== 'P2002') throw error;
    const existing = await prisma.communicationMessage.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, conversationId: true, direction: true, body: true, status: true, providerMessageId: true },
    });
    if (!existing) throw error;
    if (existing.conversationId !== conversation.id || existing.direction !== 'outbound' || existing.body !== input.body) {
      throw new OutboundIdempotencyConflictError();
    }
    if (existing.status === 'awaiting_attachments') {
      const claimed = await prisma.communicationMessage.updateMany({
        where: { id: existing.id, status: 'awaiting_attachments' },
        data: { status: 'dispatching' },
      });
      if (claimed.count === 1) return { id: existing.id, status: 'dispatching', providerMessageId: existing.providerMessageId, replayed: false };
    }
    return { id: existing.id, status: existing.status, providerMessageId: existing.providerMessageId, replayed: true };
  }
}


export interface PrepareOutboundCommunicationInput {
  channel: CommunicationChannel;
  externalAddress: string;
  body: string;
  idempotencyKey: string;
  ownerUserId: string;
  metadata?: Prisma.InputJsonObject;
}

/** Creates the owner-bound message reservation before any upload token is issued. */
export async function prepareOutboundCommunication(prisma: PrismaClient, input: PrepareOutboundCommunicationInput) {
  const conversation = await prisma.communicationConversation.upsert({
    where: { channel_externalAddress: { channel: input.channel, externalAddress: input.externalAddress } },
    create: { channel: input.channel, externalAddress: input.externalAddress, ownerUserId: input.ownerUserId },
    update: { ownerUserId: input.ownerUserId, updatedAt: new Date() },
    select: { id: true, ownerUserId: true },
  });
  if (conversation.ownerUserId && conversation.ownerUserId !== input.ownerUserId) throw new OutboundIdempotencyConflictError();
  try {
    const message = await prisma.communicationMessage.create({
      data: { conversationId: conversation.id, direction: 'outbound', body: input.body,
        idempotencyKey: input.idempotencyKey, status: 'awaiting_attachments',
        ...(input.metadata ? { metadata: input.metadata } : {}) },
      select: { id: true },
    });
    return { id: message.id, conversationId: conversation.id, replayed: false };
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined;
    if (code !== 'P2002') throw error;
    const existing = await prisma.communicationMessage.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, conversationId: true, direction: true, body: true, status: true },
    });
    if (!existing || existing.conversationId !== conversation.id || existing.direction !== 'outbound'
      || existing.body !== input.body || existing.status !== 'awaiting_attachments') throw new OutboundIdempotencyConflictError();
    return { id: existing.id, conversationId: existing.conversationId, replayed: true };
  }
}

/** Attach provider acceptance to the pre-existing outbound reservation. */
export async function completeOutboundCommunication(
  prisma: PrismaClient,
  input: { id: string; providerMessageId: string; status: string },
): Promise<void> {
  await prisma.communicationMessage.update({
    where: { id: input.id },
    data: { providerMessageId: input.providerMessageId, status: input.status },
  });
}
/** Keep ambiguous outcomes reserved instead of risking a duplicate dispatch. */
export async function markOutboundCommunicationUnknown(prisma: PrismaClient, id: string): Promise<void> {
  await prisma.communicationMessage.update({ where: { id }, data: { status: 'dispatch_unknown' } });
}


const INBOUND_PROCESSING_LEASE_MS = 5 * 60 * 1000;

export interface InboundCommunicationClaim {
  claimed: boolean;
  messageId?: string;
  existing?: {
    messageId: string;
    status: string;
    metadata: Prisma.JsonValue | null;
    agentRunId?: string | null;
    body?: string;
    channel?: string;
    ownerUserId?: string | null;
  };
}

/**
 * Atomically claim a provider webhook event before invoking the agent.
 * Provider IDs are globally unique; the database unique constraint is the
 * concurrency boundary that prevents Twilio/Resend retries from running the
 * same inbound message twice.
 */
export async function claimInboundCommunication(
  prisma: PrismaClient,
  input: Omit<RecordCommunicationInput, 'direction'> & { direction?: 'inbound' },
): Promise<InboundCommunicationClaim> {
  if (!input.providerMessageId) {
    throw new Error('Inbound provider message ID is required for idempotency.');
  }

  const conversation = await prisma.communicationConversation.upsert({
    where: {
      channel_externalAddress: {
        channel: input.channel,
        externalAddress: input.externalAddress,
      },
    },
    create: {
      channel: input.channel,
      externalAddress: input.externalAddress,
      ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
    },
    // Ownership is claimed below with a conditional update; never transfer it in upsert.
    update: { updatedAt: new Date() },
    select: { id: true },
  });

  if (input.ownerUserId) {
    // Claim an unowned legacy conversation once, but never transfer a
    // conversation already assigned to a different owner.
    const ownership = await prisma.communicationConversation.updateMany({
      where: {
        id: conversation.id,
        OR: [{ ownerUserId: null }, { ownerUserId: input.ownerUserId }],
      },
      data: { ownerUserId: input.ownerUserId },
    });
    if (ownership.count !== 1) {
      throw new Error('Inbound conversation is already assigned to a different owner.');
    }
  }

  try {
    const created = await prisma.communicationMessage.create({
      data: {
        conversationId: conversation.id,
        direction: 'inbound',
        body: input.body,
        providerMessageId: input.providerMessageId,
        status: input.status ?? 'processing',
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
      select: { id: true },
    });
    return { claimed: true, messageId: created.id };
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
    if (code !== 'P2002') throw error;

    const existing = await prisma.communicationMessage.findUnique({
      where: { providerMessageId: input.providerMessageId },
      select: { id: true, status: true, metadata: true, createdAt: true, agentRunId: true, body: true, conversation: { select: { channel: true, ownerUserId: true } } },
    });
    if (!existing) throw error;

    // Provider IDs are globally unique in the message table. A collision must
    // never be treated as a replay across owners, channels, or different content.
    const existingOwnerId = existing.conversation?.ownerUserId ?? null;
    const requestedOwnerId = input.ownerUserId ?? null;
    if (existing.conversation?.channel !== input.channel
      || existingOwnerId !== requestedOwnerId
      || existing.body !== input.body) {
      throw new Error('Inbound provider event ID is already bound to a different owner, channel, or message.', { cause: error });
    }

    // A process can die after claiming a webhook but before completing it.
    // Permit a provider retry to reclaim only an expired processing lease.
    // The conditional update is atomic, so concurrent retries still have one winner.
    const leaseExpired = existing.status === 'processing'
      && !existing.agentRunId
      && existing.createdAt instanceof Date
      && Date.now() - existing.createdAt.getTime() >= INBOUND_PROCESSING_LEASE_MS;
    const attachmentRetryable = existing.status === 'attachment_failed' && !existing.agentRunId;
    if (leaseExpired || attachmentRetryable) {
      const reclaimed = await prisma.communicationMessage.updateMany({
        where: {
          id: existing.id,
          status: existing.status,
          agentRunId: null,
          ...(leaseExpired ? { createdAt: { lte: new Date(Date.now() - INBOUND_PROCESSING_LEASE_MS) } } : {}),
        },
        data: {
          status: input.status ?? 'processing',
          body: input.body,
          ...(input.metadata ? { metadata: input.metadata } : {}),
        },
      });
      if (reclaimed.count === 1) return { claimed: true, messageId: existing.id };
    }

    return {
      claimed: false,
      existing: {
        messageId: existing.id,
        status: existing.status,
        metadata: existing.metadata,
        agentRunId: existing.agentRunId,
        body: existing.body ?? input.body,
        channel: existing.conversation?.channel ?? input.channel,
        ownerUserId: existing.conversation?.ownerUserId ?? input.ownerUserId ?? null,
      },
    };
  }
}


/**
 * Claims the one-time reply-finalization slot for an inbound message.
 * A webhook retry or concurrent delivery cannot produce a second TwiML reply.
 * If the process dies after this claim, the state remains "replying" and must
 * be reconciled rather than automatically sending again.
 */
export async function claimInboundCommunicationReply(
  prisma: PrismaClient,
  messageId: string,
): Promise<boolean> {
  const claimed = await prisma.communicationMessage.updateMany({
    where: { id: messageId, direction: 'inbound', status: 'processing' },
    data: { status: 'replying' },
  });
  return claimed.count === 1;
}
