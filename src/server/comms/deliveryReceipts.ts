import type { Prisma, PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { buildCommsProviderEventKey } from './outboundDispatch.js';
import { appendRunEvidence } from '../../agent/engineeringEvidence.js';

export interface AppendCommsDeliveryReceiptInput {
  dispatchId: string;
  communicationMessageId: string;
  providerMessageId: string;
  providerStatus: string;
  deliveryState: string;
  metadata?: Prisma.InputJsonObject;
  occurredAt?: Date;
}

/**
 * Append one immutable provider event. Duplicate callback payloads are replayed
 * by key and never update an existing receipt row.
 */
export async function appendCommsDeliveryReceipt(
  prisma: PrismaClient,
  input: AppendCommsDeliveryReceiptInput,
): Promise<{ receiptId: string; replayed: boolean }> {
  if (!input.providerMessageId || !input.providerStatus || !input.deliveryState) {
    throw new Error('Provider message ID, status, and delivery state are required.');
  }

  const dispatch = await prisma.outboundCommsDispatch.findUnique({
    where: { id: input.dispatchId },
    select: { communicationMessageId: true, providerMessageId: true, agentRunId: true },
  });
  if (!dispatch
    || dispatch.communicationMessageId !== input.communicationMessageId
    || dispatch.providerMessageId !== input.providerMessageId) {
    throw new Error('Delivery receipt does not match the accepted outbound dispatch.');
  }

  const providerEventKey = buildCommsProviderEventKey({
    providerMessageId: input.providerMessageId,
    providerStatus: input.providerStatus,
    deliveryState: input.deliveryState,
    metadata: input.metadata,
  });

  const existing = await prisma.commsDeliveryReceipt.findUnique({
    where: { providerEventKey },
    select: { id: true },
  });
  if (existing) {
    await linkReceiptToAgentRun(prisma, dispatch.agentRunId, input, existing.id);
    return { receiptId: existing.id, replayed: true };
  }

  const inserted = await prisma.commsDeliveryReceipt.createMany({
    data: [{
      dispatchId: input.dispatchId,
      communicationMessageId: input.communicationMessageId,
      providerMessageId: input.providerMessageId,
      providerStatus: input.providerStatus,
      deliveryState: input.deliveryState,
      providerEventKey,
      providerReferenceHash: createHash('sha256').update(input.providerMessageId).digest('hex'),
      ...(input.metadata ? { metadata: input.metadata } : {}),
      ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
    }],
    skipDuplicates: true,
  });
  const persisted = await prisma.commsDeliveryReceipt.findUnique({
    where: { providerEventKey },
    select: { id: true },
  });
  if (!persisted) throw new Error('Delivery receipt could not be read after insert.');
  await linkReceiptToAgentRun(prisma, dispatch.agentRunId, input, persisted.id);
  return { receiptId: persisted.id, replayed: inserted.count === 0 };
}


/**
 * Add the immutable receipt ID to the originating AgentRun's hash-chained
 * evidence. The dispatch is the trusted join: provider callbacks cannot choose
 * an AgentRun. Locking the run before checking the evidence makes retries
 * idempotent even when duplicate callbacks arrive concurrently.
 */
async function linkReceiptToAgentRun(
  prisma: PrismaClient,
  agentRunId: string | null,
  input: AppendCommsDeliveryReceiptInput,
  receiptId: string,
): Promise<void> {
  if (!agentRunId) return;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM public.agent_runs WHERE id = ${agentRunId} FOR UPDATE`;
    const prior = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM public.agent_run_evidence
       WHERE run_id = ${agentRunId}
         AND event_type = 'comms.delivery.receipt'
         AND payload->>'receiptId' = ${receiptId}
       LIMIT 1
    `;
    if (prior.length) return;
    await appendRunEvidence(tx, {
      runId: agentRunId,
      eventType: 'comms.delivery.receipt',
      payload: {
        receiptId,
        dispatchId: input.dispatchId,
        communicationMessageId: input.communicationMessageId,
        providerMessageId: input.providerMessageId,
        providerStatus: input.providerStatus,
        deliveryState: input.deliveryState,
        ...(input.occurredAt ? { occurredAt: input.occurredAt.toISOString() } : {}),
      },
    });
  });
}

/**
 * Replays are safe even when two authenticated provider callbacks race on the
 * same event key. The unique constraint is the final concurrency boundary.
 */
export async function appendCommsDeliveryReceiptIdempotent(
  prisma: PrismaClient,
  input: AppendCommsDeliveryReceiptInput,
): Promise<{ receiptId: string; replayed: boolean }> {
  // createMany(skipDuplicates) in appendCommsDeliveryReceipt is safe inside an
  // interactive transaction: a duplicate event key does not abort the transaction.
  return appendCommsDeliveryReceipt(prisma, input);
}
