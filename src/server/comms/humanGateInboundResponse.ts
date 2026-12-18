import type { PrismaClient } from '@prisma/client';

type InboundChannel = 'whatsapp' | 'sms' | 'voice';

type InboundResponseResult =
  | { matched: false }
  | { matched: true; gateId: string; status: string };

const RESPONSE = /^PA\\s+RESPONSE\\s+([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\\s+([\\s\\S]{1,3800})$/i;

/**
 * Link an inbound owner-channel response to a PA HumanGate as evidence only.
 * This deliberately never writes HumanGate status, review, approval, or AgentRun.
 */
export async function captureHumanGateInboundResponse(
  prisma: Pick<PrismaClient, 'humanGate' | 'communicationMessage'>,
  input: {
    ownerUserId: string;
    messageId: string;
    channel: InboundChannel;
    providerMessageId: string;
    text: string;
  },
): Promise<InboundResponseResult> {
  const match = RESPONSE.exec(input.text.trim());
  if (!match) return { matched: false };
  const gateId = match[1].toLowerCase();
  const responseText = match[2].trim().slice(0, 3800);
  if (!responseText) return { matched: false };

  const gate = await prisma.humanGate.findFirst({
    where: {
      id: gateId,
      ownerUserId: input.ownerUserId,
      scope: 'comms',
      status: { in: ['pending_review', 'reviewed', 'pending_approval', 'approved'] },
      expiresAt: { gt: new Date() },
    },
    select: { id: true, status: true },
  });
  if (!gate) return { matched: false };

  await prisma.communicationMessage.update({
    where: { id: input.messageId },
    data: {
      status: 'human_gate_response_received',
      metadata: {
        humanGateResponse: {
          gateId: gate.id,
          channel: input.channel,
          providerMessageId: input.providerMessageId,
          response: responseText,
          receivedAt: new Date().toISOString(),
          authenticatedOwnerDecision: false,
          decisionApplied: false,
          requiresAuthenticatedHumanGateDesk: true,
        },
      },
    },
  });
  return { matched: true, gateId: gate.id, status: gate.status };
}
