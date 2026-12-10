import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { claimInboundCommunication, claimInboundCommunicationReply, recordCommunication, beginOutboundCommunication, completeOutboundCommunication, markOutboundCommunicationUnknown, OutboundIdempotencyConflictError } from './history.js';

function prismaMock(create: ReturnType<typeof vi.fn>, findUnique = vi.fn()) {
  return {
    communicationConversation: {
      upsert: vi.fn().mockResolvedValue({ id: 'conversation-1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    communicationMessage: { create, findUnique, updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  } as unknown as PrismaClient;
}

const input = {
  channel: 'whatsapp' as const,
  externalAddress: '+27718095084',
  body: 'Hello RyanAI',
  providerMessageId: 'SM-provider-event-1',
  status: 'processing',
};

describe('claimInboundCommunication', () => {
  it('claims a new provider event before agent processing', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'message-1' });
    const prisma = prismaMock(create);

    await expect(claimInboundCommunication(prisma, input)).resolves.toEqual({ claimed: true, messageId: 'message-1' });
    expect(prisma.communicationConversation.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: { updatedAt: expect.any(Date) },
    }));
    expect(create).toHaveBeenCalledWith({
      data: {
        conversationId: 'conversation-1',
        direction: 'inbound',
        body: 'Hello RyanAI',
        providerMessageId: 'SM-provider-event-1',
        status: 'processing',
      },
      select: { id: true },
    });
  });

  it('does not transfer a conversation already assigned to another owner', async () => {
    const create = vi.fn();
    const prisma = prismaMock(create);
    vi.mocked(prisma.communicationConversation.updateMany).mockResolvedValueOnce({ count: 0 } as never);

    await expect(claimInboundCommunication(prisma, {
      ...input,
      ownerUserId: 'owner-new',
    })).rejects.toThrow('already assigned to a different owner');
    expect(create).not.toHaveBeenCalled();
  });

  it('returns the existing event after a concurrent or retried provider delivery', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-existing',
      status: 'replied',
      metadata: { reply: 'Certainly, Sir.' },
      agentRunId: 'run-existing',
      body: 'Hello RyanAI',
      conversation: { channel: 'whatsapp', ownerUserId: null },
    });
    const prisma = prismaMock(create, findUnique);

    await expect(claimInboundCommunication(prisma, input)).resolves.toEqual({
      claimed: false,
      existing: { messageId: 'message-existing', status: 'replied', metadata: { reply: 'Certainly, Sir.' }, agentRunId: 'run-existing', body: 'Hello RyanAI', channel: 'whatsapp', ownerUserId: null },
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { providerMessageId: 'SM-provider-event-1' },
      select: { id: true, status: true, metadata: true, createdAt: true, agentRunId: true, body: true, conversation: { select: { channel: true, ownerUserId: true } } },
    });
  });

  it('reclaims a processing claim whose lease expired after a worker crash', async () => {
    const stale = new Date(Date.now() - 6 * 60 * 1000);
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-stale', status: 'processing', metadata: null, createdAt: stale, agentRunId: null,
      body: input.body, conversation: { channel: 'whatsapp', ownerUserId: null },
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      communicationConversation: {
        upsert: vi.fn().mockResolvedValue({ id: 'conversation-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      communicationMessage: { create, findUnique, updateMany },
    } as unknown as PrismaClient;

    await expect(claimInboundCommunication(prisma, input)).resolves.toEqual({ claimed: true, messageId: 'message-stale' });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'message-stale', status: 'processing' }),
      data: expect.objectContaining({ status: 'processing', body: input.body }),
    }));
  });

  it('does not reclaim an old processing message once its durable AgentRun is linked', async () => {
    const stale = new Date(Date.now() - 6 * 60 * 1000);
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-linked', status: 'processing', metadata: null, createdAt: stale,
      agentRunId: 'run-active', body: input.body,
      conversation: { channel: 'whatsapp', ownerUserId: null },
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      communicationConversation: {
        upsert: vi.fn().mockResolvedValue({ id: 'conversation-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      communicationMessage: { create, findUnique, updateMany },
    } as unknown as PrismaClient;

    await expect(claimInboundCommunication(prisma, input)).resolves.toMatchObject({
      claimed: false,
      existing: { messageId: 'message-linked', status: 'processing', agentRunId: 'run-active' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('does not reclaim an attachment-failed message after an AgentRun is linked', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-attachment-linked', status: 'attachment_failed', metadata: null, createdAt: new Date(),
      agentRunId: 'run-linked', body: input.body,
      conversation: { channel: 'email', ownerUserId: null },
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      communicationConversation: {
        upsert: vi.fn().mockResolvedValue({ id: 'conversation-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      communicationMessage: { create, findUnique, updateMany },
    } as unknown as PrismaClient;

    await expect(claimInboundCommunication(prisma, { ...input, channel: 'email' }))
      .resolves.toMatchObject({
        claimed: false,
        existing: { messageId: 'message-attachment-linked', status: 'attachment_failed', agentRunId: 'run-linked' },
      });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('does not reclaim a fresh processing claim while another worker may own it', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-fresh', status: 'processing', metadata: null, createdAt: new Date(), agentRunId: null,
      body: 'Hello RyanAI', conversation: { channel: 'whatsapp', ownerUserId: null },
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      communicationConversation: {
        upsert: vi.fn().mockResolvedValue({ id: 'conversation-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      communicationMessage: { create, findUnique, updateMany },
    } as unknown as PrismaClient;

    await expect(claimInboundCommunication(prisma, input)).resolves.toEqual({
      claimed: false, existing: { messageId: 'message-fresh', status: 'processing', metadata: null, agentRunId: null, body: 'Hello RyanAI', channel: 'whatsapp', ownerUserId: null },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects a provider event ID already bound to a different owner', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-other-owner',
      status: 'replied',
      metadata: { reply: 'Private response' },
      agentRunId: 'run-other-owner',
      body: input.body,
      conversation: { channel: 'whatsapp', ownerUserId: 'owner-original' },
    });
    const prisma = prismaMock(create, findUnique);

    await expect(claimInboundCommunication(prisma, {
      ...input,
      ownerUserId: 'owner-attacker',
    })).rejects.toThrow('already bound to a different owner, channel, or message');
  });

  it('rejects a provider event ID reused with different inbound content', async () => {
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'message-existing',
      status: 'replied',
      metadata: null,
      agentRunId: 'run-existing',
      body: 'Original content',
      conversation: { channel: 'whatsapp', ownerUserId: null },
    });
    const prisma = prismaMock(create, findUnique);

    await expect(claimInboundCommunication(prisma, input))
      .rejects.toThrow('already bound to a different owner, channel, or message');
  });

  it('does not disguise database failures as duplicate deliveries', async () => {
    const failure = new Error('database unavailable');
    const create = vi.fn().mockRejectedValue(failure);
    const findUnique = vi.fn();
    const prisma = prismaMock(create, findUnique);

    await expect(claimInboundCommunication(prisma, input)).rejects.toBe(failure);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('requires a provider event ID to guarantee idempotency', async () => {
    const prisma = prismaMock(vi.fn());
    await expect(
      claimInboundCommunication(prisma, { ...input, providerMessageId: undefined }),
    ).rejects.toThrow('Inbound provider message ID is required for idempotency.');
  });
});


function outboundPrismaMock() {
  return {
    communicationConversation: {
      upsert: vi.fn().mockResolvedValue({ id: 'conversation-1' }),
    },
    communicationMessage: {
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue({ id: 'message-1', conversationId: 'conversation-1', direction: 'outbound', body: 'Hello Sir', status: 'dispatching', providerMessageId: null }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  } as unknown as PrismaClient;
}

const outboundInput = {
  channel: 'whatsapp' as const,
  externalAddress: '+27710000000',
  body: 'Hello Sir',
  idempotencyKey: 'request-key-00000001',
};

describe('outbound communication idempotency', () => {
  it('persists a dispatch reservation before contacting a provider', async () => {
    const prisma = outboundPrismaMock();

    const result = await beginOutboundCommunication(prisma, outboundInput);

    expect(result).toEqual({
      id: 'message-1', status: 'dispatching', providerMessageId: null, replayed: false,
    });
    expect(prisma.communicationMessage.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([expect.objectContaining({
        conversationId: 'conversation-1',
        direction: 'outbound',
        body: 'Hello Sir',
        idempotencyKey: outboundInput.idempotencyKey,
        status: 'dispatching',
      })]),
      skipDuplicates: true,
    }));
  });

  it('returns the existing dispatch record instead of creating a second send', async () => {
    const prisma = outboundPrismaMock();
    vi.mocked(prisma.communicationMessage.createMany).mockResolvedValue({ count: 0 });
    vi.mocked(prisma.communicationMessage.findUnique).mockResolvedValue({
      id: 'message-1',
      conversationId: 'conversation-1',
      direction: 'outbound',
      body: 'Hello Sir',
      status: 'accepted',
      providerMessageId: 'SM-provider-1',
    } as never);

    await expect(beginOutboundCommunication(prisma, outboundInput)).resolves.toMatchObject({
      id: 'message-1', status: 'accepted', providerMessageId: 'SM-provider-1', replayed: true,
    });
    expect(prisma.communicationMessage.createMany).toHaveBeenCalledTimes(1);
  });

  it('rejects reuse of a key for a different message or recipient', async () => {
    const prisma = outboundPrismaMock();
    vi.mocked(prisma.communicationMessage.createMany).mockResolvedValue({ count: 0 });
    vi.mocked(prisma.communicationMessage.findUnique).mockResolvedValue({
      id: 'message-1',
      conversationId: 'conversation-1',
      direction: 'outbound',
      body: 'Different message',
      status: 'accepted',
      providerMessageId: 'SM-provider-1',
    } as never);

    await expect(beginOutboundCommunication(prisma, outboundInput))
      .rejects.toBeInstanceOf(OutboundIdempotencyConflictError);
  });

  it('attaches provider acceptance to the pre-created message', async () => {
    const prisma = outboundPrismaMock();
    await completeOutboundCommunication(prisma, {
      id: 'message-1', providerMessageId: 'SM-provider-2', status: 'queued',
    });
    expect(prisma.communicationMessage.update).toHaveBeenCalledWith({
      where: { id: 'message-1' },
      data: { providerMessageId: 'SM-provider-2', status: 'queued' },
    });
  });

  it('keeps an ambiguous provider outcome reserved against duplicate retries', async () => {
    const prisma = outboundPrismaMock();
    await markOutboundCommunicationUnknown(prisma, 'message-1');
    expect(prisma.communicationMessage.update).toHaveBeenCalledWith({
      where: { id: 'message-1' },
      data: { status: 'dispatch_unknown' },
    });
  });
});


describe('recordCommunication provider identity integrity', () => {
  const replyInput = {
    channel: 'in_app' as const,
    externalAddress: 'owner:owner-1',
    ownerUserId: 'owner-1',
    direction: 'outbound' as const,
    body: 'First finalized answer',
    providerMessageId: 'inapp-reply:message-1',
    status: 'response_generated',
    metadata: { inReplyTo: 'message-1', agentRunId: 'run-1' },
  };

  function recordPrisma(existing: unknown = null) {
    const findUnique = vi.fn().mockResolvedValue(existing);
    const create = vi.fn().mockResolvedValue({ id: 'reply-created' });
    const update = vi.fn().mockResolvedValue({ id: 'reply-existing' });
    const conversationUpsert = vi.fn().mockResolvedValue({ id: 'conversation-in-app', ownerUserId: 'owner-1' });
    const prisma = {
      communicationConversation: { upsert: conversationUpsert },
      communicationMessage: { findUnique, create, update },
    } as unknown as PrismaClient;
    return { prisma, findUnique, create, update, conversationUpsert };
  }

  it('refuses to write into a conversation assigned to another owner', async () => {
    const mocks = recordPrisma();
    vi.mocked(mocks.conversationUpsert).mockResolvedValueOnce({
      id: 'conversation-in-app',
      ownerUserId: 'owner-2',
    } as never);
    await expect(recordCommunication(mocks.prisma, replyInput))
      .rejects.toBeInstanceOf(OutboundIdempotencyConflictError);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('creates the outbound history row when the deterministic provider ID is unused', async () => {
    const mocks = recordPrisma();
    await recordCommunication(mocks.prisma, replyInput);
    expect(mocks.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { providerMessageId: 'inapp-reply:message-1' },
    }));
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        conversationId: 'conversation-in-app',
        direction: 'outbound',
        body: 'First finalized answer',
        providerMessageId: 'inapp-reply:message-1',
      }),
    }));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('updates status/metadata only when the existing provider identity fully matches', async () => {
    const mocks = recordPrisma({
      id: 'reply-existing',
      direction: 'outbound',
      body: 'First finalized answer',
      conversation: {
        id: 'conversation-in-app',
        channel: 'in_app',
        externalAddress: 'owner:owner-1',
        ownerUserId: 'owner-1',
      },
    });
    await recordCommunication(mocks.prisma, replyInput);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'reply-existing' },
      data: {
        status: 'response_generated',
        metadata: { inReplyTo: 'message-1', agentRunId: 'run-1' },
      },
    });
  });

  it('validates the winner after a concurrent unique-provider-ID insert', async () => {
    const winner = {
      id: 'reply-concurrent',
      direction: 'outbound',
      body: 'First finalized answer',
      conversation: {
        id: 'conversation-in-app',
        channel: 'in_app',
        externalAddress: 'owner:owner-1',
        ownerUserId: 'owner-1',
      },
    };
    const findUnique = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
    const create = vi.fn().mockRejectedValue({ code: 'P2002' });
    const update = vi.fn().mockResolvedValue({});
    const prisma = {
      communicationConversation: { upsert: vi.fn().mockResolvedValue({ id: 'conversation-in-app', ownerUserId: 'owner-1' }) },
      communicationMessage: { findUnique, create, update },
    } as unknown as PrismaClient;

    await expect(recordCommunication(prisma, replyInput)).resolves.toBeUndefined();
    expect(findUnique).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'reply-concurrent' },
      data: {
        status: 'response_generated',
        metadata: { inReplyTo: 'message-1', agentRunId: 'run-1' },
      },
    });
  });

  it('fails closed instead of overwriting a provider ID owned by another message or owner', async () => {
    const mocks = recordPrisma({
      id: 'foreign-message',
      direction: 'outbound',
      body: 'First finalized answer',
      conversation: {
        id: 'conversation-in-app',
        channel: 'in_app',
        externalAddress: 'owner:owner-1',
        ownerUserId: 'owner-2',
      },
    });
    await expect(recordCommunication(mocks.prisma, replyInput))
      .rejects.toBeInstanceOf(OutboundIdempotencyConflictError);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('claimInboundCommunicationReply', () => {
  it('allows exactly one conditional winner to finalize an inbound reply', async () => {
    const updateMany = vi.fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const prisma = { communicationMessage: { updateMany } } as unknown as PrismaClient;

    await expect(claimInboundCommunicationReply(prisma, 'inbound-1')).resolves.toBe(true);
    await expect(claimInboundCommunicationReply(prisma, 'inbound-1')).resolves.toBe(false);
    expect(updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'inbound-1', direction: 'inbound', status: 'processing' },
      data: { status: 'replying' },
    });
    expect(updateMany).toHaveBeenCalledTimes(2);
  });
});
