import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

type InboundChannel = 'whatsapp' | 'sms' | 'voice';

type InboundResponseResult =
  | { matched: false }
  | { matched: true; gateId: string; status: string };

const RESPONSE = /^PA\s+RESPONSE\s+([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\s+([\s\S]{1,3800})$/i;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * Link an inbound owner-channel response to a PA HumanGate as evidence only.
 * This deliberately never writes HumanGate status, review, approval, or AgentRun.
 */
export async function captureHumanGateInboundResponse(
  prisma: Pick<PrismaClient, '$transaction'>,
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

  const result = await prisma.$transaction(async (tx) => {
    const gate = await tx.humanGate.findFirst({
      where: {
        id: gateId,
        ownerUserId: input.ownerUserId,
        scope: 'comms',
        status: { in: ['pending_review', 'reviewed', 'pending_approval', 'approved'] },
        expiresAt: { gt: new Date() },
      },
      select: { id: true, status: true },
    });
    if (!gate) return null;

    const previous = await tx.humanGateEvent.findFirst({
      where: { humanGateId: gate.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { hash: true },
    });
    const createdAt = new Date();
    const payload = {
      channel: input.channel,
      providerMessageId: input.providerMessageId,
      response: responseText,
      authenticatedOwnerDecision: false,
      decisionApplied: false,
      requiresAuthenticatedHumanGateDesk: true,
    };
    const envelope = {
      gateId: gate.id,
      actorUserId: null,
      eventType: 'inbound_response_received',
      payload,
      previousHash: previous?.hash ?? null,
      createdAt: createdAt.toISOString(),
    };
    await tx.humanGateEvent.create({
      data: {
        humanGateId: gate.id,
        actorUserId: null,
        eventType: 'inbound_response_received',
        payload: payload as Prisma.InputJsonValue,
        previousHash: previous?.hash ?? null,
        hash: digest(canonical(envelope)),
        createdAt,
      },
    });
    await tx.communicationMessage.update({
      where: { id: input.messageId },
      data: {
        status: 'human_gate_response_received',
        metadata: {
          humanGateResponse: {
            gateId: gate.id,
            ...payload,
            receivedAt: createdAt.toISOString(),
          },
        },
      },
    });
    return { gateId: gate.id, status: gate.status };
  });

  return result ? { matched: true, ...result } : { matched: false };
}
