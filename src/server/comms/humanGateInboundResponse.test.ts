import { describe, expect, it, vi } from 'vitest';
import { captureHumanGateInboundResponse } from './humanGateInboundResponse.js';

const gateId = '11111111-1111-4111-8111-111111111111';

function fixture(status = 'pending_approval') {
  const humanGate = { findFirst: vi.fn().mockResolvedValue({ id: gateId, status }) };
  const communicationMessage = { update: vi.fn().mockResolvedValue({}) };
  return { humanGate, communicationMessage };
}

describe('captureHumanGateInboundResponse', () => {
  it('links an explicit owner-channel response to the matching live owner HumanGate as evidence only', async () => {
    const prisma = fixture();
    const result = await captureHumanGateInboundResponse(prisma as never, {
      ownerUserId: 'owner-1',
      messageId: 'message-1',
      channel: 'whatsapp',
      providerMessageId: 'SM-provider-1',
      text: `PA RESPONSE ${gateId} I have reviewed the requested details.`,
    });

    expect(result).toEqual({ matched: true, gateId, status: 'pending_approval' });
    expect(prisma.humanGate.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: gateId,
        ownerUserId: 'owner-1',
        scope: 'comms',
        status: { in: ['pending_review', 'reviewed', 'pending_approval', 'approved'] },
      }),
    }));
    expect(prisma.communicationMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'message-1' },
      data: expect.objectContaining({
        status: 'human_gate_response_received',
        metadata: expect.objectContaining({
          humanGateResponse: expect.objectContaining({
            gateId,
            channel: 'whatsapp',
            providerMessageId: 'SM-provider-1',
            response: 'I have reviewed the requested details.',
            authenticatedOwnerDecision: false,
            decisionApplied: false,
            requiresAuthenticatedHumanGateDesk: true,
          }),
        }),
      }),
    }));
    // The helper has no HumanGate update/approval delegate and cannot decide or execute.
    expect(prisma.humanGate).not.toHaveProperty('update');
    expect(prisma.humanGate).not.toHaveProperty('approval');
  });

  it('does not link malformed or ordinary conversational messages', async () => {
    const prisma = fixture();
    const result = await captureHumanGateInboundResponse(prisma as never, {
      ownerUserId: 'owner-1', messageId: 'message-2', channel: 'sms',
      providerMessageId: 'SM-provider-2', text: 'Please check my system.',
    });
    expect(result).toEqual({ matched: false });
    expect(prisma.humanGate.findFirst).not.toHaveBeenCalled();
    expect(prisma.communicationMessage.update).not.toHaveBeenCalled();
  });

  it('does not link a gate belonging to another owner, expired, or unavailable', async () => {
    const prisma = fixture();
    prisma.humanGate.findFirst.mockResolvedValueOnce(null);
    const result = await captureHumanGateInboundResponse(prisma as never, {
      ownerUserId: 'owner-2', messageId: 'message-3', channel: 'voice',
      providerMessageId: 'voice:CA1:turn-1', text: `PA RESPONSE ${gateId} Noted.`,
    });
    expect(result).toEqual({ matched: false });
    expect(prisma.communicationMessage.update).not.toHaveBeenCalled();
  });
});
