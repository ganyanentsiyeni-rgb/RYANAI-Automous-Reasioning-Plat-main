import { describe, expect, it, vi } from 'vitest';
import { captureHumanGateInboundResponse } from './humanGateInboundResponse.js';

const gateId = '11111111-1111-4111-8111-111111111111';

function fixture(gate: { id: string; status: string } | null = { id: gateId, status: 'pending_approval' }) {
  const tx = {
    humanGate: { findFirst: vi.fn().mockResolvedValue(gate) },
    humanGateEvent: {
      findFirst: vi.fn().mockResolvedValue({ hash: 'previous-event-hash' }),
      create: vi.fn().mockResolvedValue({}),
    },
    communicationMessage: { update: vi.fn().mockResolvedValue({}) },
  };
  const prisma = { $transaction: vi.fn(async (callback: (transactionClient: typeof tx) => Promise<unknown>) => callback(tx)) };
  return { prisma, tx };
}

describe('captureHumanGateInboundResponse', () => {
  it('appends hash-linked inbound response evidence without changing the HumanGate decision', async () => {
    const { prisma, tx } = fixture();
    const result = await captureHumanGateInboundResponse(prisma as never, {
      ownerUserId: 'owner-1',
      messageId: 'message-1',
      channel: 'whatsapp',
      providerMessageId: 'SM-provider-1',
      text: `PA RESPONSE ${gateId} I have reviewed the requested details.`,
    });

    expect(result).toEqual({ matched: true, gateId, status: 'pending_approval' });
    expect(tx.humanGate.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: gateId, ownerUserId: 'owner-1', scope: 'comms',
        status: { in: ['pending_review', 'reviewed', 'pending_approval', 'approved'] },
      }),
    }));
    expect(tx.humanGateEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        humanGateId: gateId,
        eventType: 'inbound_response_received',
        previousHash: 'previous-event-hash',
        payload: expect.objectContaining({
          response: 'I have reviewed the requested details.',
          authenticatedOwnerDecision: false,
          decisionApplied: false,
          requiresAuthenticatedHumanGateDesk: true,
        }),
      }),
    }));
    expect(tx.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'message-1' },
      data: expect.objectContaining({
        status: 'human_gate_response_received',
        metadata: expect.objectContaining({
          humanGateResponse: expect.objectContaining({ gateId, channel: 'whatsapp', providerMessageId: 'SM-provider-1' }),
        }),
      }),
    }));
    expect(tx.humanGate).not.toHaveProperty('update');
    expect(tx.humanGate).not.toHaveProperty('approval');
  });

  it('does not link malformed or ordinary conversational messages', async () => {
    const { prisma, tx } = fixture();
    const result = await captureHumanGateInboundResponse(prisma as never, {
      ownerUserId: 'owner-1', messageId: 'message-2', channel: 'sms',
      providerMessageId: 'SM-provider-2', text: 'Please check my system.',
    });
    expect(result).toEqual({ matched: false });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.humanGate.findFirst).not.toHaveBeenCalled();
  });

  it('does not link a gate belonging to another owner, expired, or unavailable', async () => {
    const { prisma, tx } = fixture(null);
    const result = await captureHumanGateInboundResponse(prisma as never, {
      ownerUserId: 'owner-2', messageId: 'message-3', channel: 'voice',
      providerMessageId: 'voice:CA1:turn-1', text: `PA RESPONSE ${gateId} Noted.`,
    });
    expect(result).toEqual({ matched: false });
    expect(tx.humanGateEvent.create).not.toHaveBeenCalled();
    expect(tx.communicationMessage.update).not.toHaveBeenCalled();
  });
});
