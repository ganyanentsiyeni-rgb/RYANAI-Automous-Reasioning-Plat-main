import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

export type OutboundCommsDispatchState =
  | 'reserved'
  | 'dispatching'
  | 'accepted'
  | 'delivered'
  | 'uncertain'
  | 'failed'
  | 'reconciled';

const DEFAULT_STALE_AFTER_MS = 5 * 60 * 1000;

export interface ReserveOutboundCommsDispatchInput {
  communicationMessageId: string;
  agentRunId?: string | null;
  approvalId?: string | null;
  channel: string;
  recipient: string;
  idempotencyKey: string;
  provider: string;
  metadata?: Prisma.InputJsonObject;
}

export interface OutboundCommsDispatchResult {
  id: string;
  state: string;
  providerMessageId: string | null;
  replayed: boolean;
}

/**
 * Creates the provider-dispatch state independently from AgentRun execution.
 * The AgentRun ID is attribution only; this function never changes AgentRun state.
 */
export async function reserveOutboundCommsDispatch(
  prisma: Prisma.TransactionClient,
  input: ReserveOutboundCommsDispatchInput,
): Promise<OutboundCommsDispatchResult> {
  const inserted = await prisma.outboundCommsDispatch.createMany({
    data: [{
      communicationMessageId: input.communicationMessageId,
      agentRunId: input.agentRunId ?? null,
      approvalId: input.approvalId ?? null,
      channel: input.channel,
      recipient: input.recipient,
      idempotencyKey: input.idempotencyKey,
      provider: input.provider,
      state: 'reserved',
      ...(input.metadata ? { metadata: input.metadata } : {}),
    }],
    skipDuplicates: true,
  });

  const existing = await prisma.outboundCommsDispatch.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: {
      id: true, state: true, providerMessageId: true,
      communicationMessageId: true, agentRunId: true, approvalId: true,
      channel: true, recipient: true, provider: true,
    },
  });
  if (!existing) {
    if (input.approvalId) {
      const approvalBound = await prisma.outboundCommsDispatch.findUnique({
        where: { approvalId: input.approvalId },
        select: { id: true },
      });
      if (approvalBound) throw new Error('This owner approval is already bound to another outbound dispatch.');
    }
    throw new Error('Outbound dispatch reservation could not be read after insert.');
  }

  if (
    existing.communicationMessageId !== input.communicationMessageId
    || existing.channel !== input.channel
    || existing.provider !== input.provider
    || existing.recipient !== input.recipient
    || (existing.agentRunId ?? null) !== (input.agentRunId ?? null)
    || (existing.approvalId ?? null) !== (input.approvalId ?? null)
  ) {
    throw new Error('This outbound idempotency key is already bound to a different dispatch.');
  }

  return {
    id: existing.id,
    state: existing.state,
    providerMessageId: existing.providerMessageId,
    replayed: inserted.count === 0,
  };
}

/**
 * Atomically claim a reserved dispatch. A stale in-flight dispatch is moved
 * to uncertain instead of being sent again. No automatic retry is permitted.
 */
export async function claimOutboundCommsDispatch(
  prisma: Prisma.TransactionClient,
  dispatchId: string,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
): Promise<{ id: string; state: OutboundCommsDispatchState; replayed: boolean }> {
  const current = await prisma.outboundCommsDispatch.findUnique({
    where: { id: dispatchId },
    select: { id: true, state: true, updatedAt: true },
  });
  if (!current) throw new Error('Outbound dispatch was not found.');

  if (current.state === 'dispatching') {
    const stale = Date.now() - current.updatedAt.getTime() >= staleAfterMs;
    if (stale) {
      const marked = await prisma.outboundCommsDispatch.updateMany({
        where: { id: dispatchId, state: 'dispatching', updatedAt: { lte: new Date(Date.now() - staleAfterMs) } },
        data: { state: 'uncertain', uncertainAt: new Date() },
      });
      if (marked.count === 1) return { id: dispatchId, state: 'uncertain', replayed: true };
    }
    return { id: dispatchId, state: 'dispatching', replayed: true };
  }

  if (current.state !== 'reserved') {
    return { id: dispatchId, state: current.state as OutboundCommsDispatchState, replayed: true };
  }

  const claimed = await prisma.outboundCommsDispatch.updateMany({
    where: { id: dispatchId, state: 'reserved' },
    data: {
      state: 'dispatching',
      attemptCount: { increment: 1 },
      lastAttemptAt: new Date(),
    },
  });
  if (claimed.count !== 1) {
    const reread = await prisma.outboundCommsDispatch.findUnique({
      where: { id: dispatchId },
      select: { id: true, state: true },
    });
    if (!reread) throw new Error('Outbound dispatch disappeared during claim.');
    return { id: reread.id, state: reread.state as OutboundCommsDispatchState, replayed: true };
  }

  return { id: dispatchId, state: 'dispatching', replayed: false };
}

/**
 * Release a dispatch claim when owner-approval claiming fails before any
 * provider request is issued. This is deliberately conditional: it must not
 * release a claim after another worker or a provider callback changed state.
 */
export async function releaseOutboundCommsDispatchClaim(
  prisma: PrismaClient,
  dispatchId: string,
): Promise<boolean> {
  const released = await prisma.outboundCommsDispatch.updateMany({
    where: { id: dispatchId, state: 'dispatching' },
    data: { state: 'reserved', updatedAt: new Date() },
  });
  return released.count === 1;
}

export async function markOutboundCommsDispatchAccepted(
  prisma: PrismaClient,
  input: { dispatchId: string; providerMessageId: string },
): Promise<void> {
  if (!input.providerMessageId) throw new Error('Provider message ID is required for acceptance.');
  // A fast provider callback may already have advanced this dispatch to a
  // terminal receipt state. Never let the slower send response downgrade it.
  await prisma.outboundCommsDispatch.updateMany({
    where: { id: input.dispatchId, state: { in: ['reserved', 'dispatching', 'uncertain', 'accepted'] } },
    data: {
      providerMessageId: input.providerMessageId,
      state: 'accepted',
      updatedAt: new Date(),
    },
  });
}

export async function markOutboundCommsDispatchUncertain(
  prisma: PrismaClient,
  dispatchId: string,
  reason: string,
): Promise<void> {
  // Only an in-flight request can become uncertain. A late timeout/error
  // must not overwrite an already-confirmed provider receipt.
  await prisma.outboundCommsDispatch.updateMany({
    where: { id: dispatchId, state: 'dispatching' },
    data: {
      state: 'uncertain',
      uncertainAt: new Date(),
      reconciliationReason: reason,
    },
  });
}

export async function reconcileOutboundCommsDispatch(
  prisma: PrismaClient,
  input: {
    dispatchId: string;
    operatorId: string;
    state: 'accepted' | 'failed' | 'reconciled';
    providerMessageId?: string;
    reason: string;
  },
): Promise<void> {
  if (!input.operatorId || !input.reason.trim()) {
    throw new Error('Explicit operator identity and reconciliation reason are required.');
  }
  const updated = await prisma.outboundCommsDispatch.updateMany({
    where: { id: input.dispatchId, state: 'uncertain' },
    data: {
      state: input.state,
      ...(input.providerMessageId ? { providerMessageId: input.providerMessageId } : {}),
      reconciledAt: new Date(),
      reconciledBy: input.operatorId,
      reconciliationReason: input.reason.trim(),
    },
  });
  if (updated.count !== 1) throw new Error('The outbound dispatch is not in an uncertain state or was already reconciled.');
}

/**
 * Converts stale in-flight dispatches to uncertain. This is deliberately a
 * recovery action only: it never contacts a provider and never resends.
 */
export async function reconcileStaleOutboundCommsDispatches(
  prisma: PrismaClient,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
): Promise<number> {
  const result = await prisma.outboundCommsDispatch.updateMany({
    where: {
      state: 'dispatching',
      updatedAt: { lte: new Date(Date.now() - staleAfterMs) },
    },
    data: {
      state: 'uncertain',
      uncertainAt: new Date(),
      reconciliationReason: 'stale_in_flight_without_provider_confirmation',
    },
  });
  return result.count;
}

export function buildCommsProviderEventKey(input: {
  providerMessageId: string;
  providerStatus: string;
  deliveryState: string;
  metadata?: unknown;
}): string {
  return createHash('sha256')
    .update(JSON.stringify({
      providerMessageId: input.providerMessageId,
      providerStatus: input.providerStatus,
      deliveryState: input.deliveryState,
    }))
    .digest('hex');
}


/**
 * Reconcile an existing dispatch exclusively from append-only provider receipts.
 * This function never contacts a provider, creates a dispatch, or mutates an AgentRun.
 */
export async function reconcileOutboundCommsDispatchFromReceipts(
  prisma: PrismaClient,
  dispatchId: string,
): Promise<{ state: string; providerMessageId: string | null; receiptCount: number }> {
  const dispatch = await prisma.outboundCommsDispatch.findUnique({
    where: { id: dispatchId },
    select: { id: true, state: true, providerMessageId: true },
  });
  if (!dispatch) throw new Error('Outbound dispatch was not found during receipt reconciliation.');

  const receipts = await prisma.commsDeliveryReceipt.findMany({
    where: { dispatchId },
    orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
    select: { providerMessageId: true, deliveryState: true, providerStatus: true, occurredAt: true, createdAt: true },
  });
  const matching = receipts.filter((receipt) =>
    !dispatch.providerMessageId || receipt.providerMessageId === dispatch.providerMessageId,
  );
  // Delivery is the strongest provider evidence and may supersede an earlier
  // failure receipt even when callbacks were persisted out of order. Otherwise,
  // use the latest failure/acceptance evidence without downgrading delivery.
  const latestOutcome = matching.find((receipt) => receipt.deliveryState.toLowerCase() === 'delivered')
    ?? matching.find((receipt) => ['failed', 'undelivered', 'accepted', 'accepted_by_provider', 'sent'].includes(receipt.deliveryState.toLowerCase()));
  let nextState = dispatch.state;
  if (latestOutcome) {
    const evidenceState = latestOutcome.deliveryState.toLowerCase();
    const target = evidenceState === 'delivered' ? 'delivered'
      : ['failed', 'undelivered'].includes(evidenceState) ? 'failed' : 'accepted';
    const allowed = target === 'delivered'
      ? ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed', 'delivered']
      : target === 'failed'
        ? ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed']
        : ['reserved', 'dispatching', 'accepted', 'uncertain'];
    const update = await prisma.outboundCommsDispatch.updateMany({
      where: { id: dispatchId, state: { in: allowed } },
      data: {
        state: target,
        ...(!dispatch.providerMessageId ? { providerMessageId: latestOutcome.providerMessageId } : {}),
        updatedAt: new Date(),
      },
    });
    if (update.count === 1) nextState = target;
    else {
      const current = await prisma.outboundCommsDispatch.findUnique({ where: { id: dispatchId }, select: { state: true } });
      if (!current) throw new Error('Outbound dispatch disappeared during receipt reconciliation.');
      nextState = current.state;
    }
  }
  return {
    state: nextState,
    providerMessageId: dispatch.providerMessageId ?? matching[0]?.providerMessageId ?? null,
    receiptCount: matching.length,
  };
}

export async function advanceOutboundCommsDispatchFromReceipt(
  prisma: PrismaClient,
  input: { dispatchId: string; deliveryState: string },
): Promise<void> {
  // Queueing and unknown provider events are evidence, not a delivery outcome.
  // Preserve the current dispatch lifecycle until the provider confirms acceptance,
  // delivery, or failure.
  // Queueing and unknown provider events are evidence, not delivery outcomes.
  if (input.deliveryState === 'queued' || input.deliveryState === 'unknown') return;

  const nextState: OutboundCommsDispatchState =
    input.deliveryState === 'delivered'
      ? 'delivered'
      : input.deliveryState === 'failed'
        ? 'failed'
        : 'accepted';

  // Use a conditional write as the concurrency boundary. A read followed by
  // an unconditional update lets an older callback overwrite a newer receipt.
  // Delivered may supersede failed (a later authoritative delivery receipt),
  // but no non-terminal event may overwrite delivered/failed/reconciled.
  // Apply receipt transitions atomically. A late accepted/failed callback must
  // not downgrade delivered/reconciled state; delivered evidence may supersede
  // a prior failed callback when provider events arrive out of order.
  // Conditional update is the concurrency boundary: late non-terminal events
  // cannot overwrite a terminal delivery/failure state. Delivered evidence may
  // supersede failed evidence when provider callbacks arrive out of order.
  const allowedCurrentStates = nextState === 'delivered'
    ? ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed', 'delivered']
    : nextState === 'failed'
      ? ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed']
      : ['reserved', 'dispatching', 'accepted', 'uncertain'];
  const updated = await prisma.outboundCommsDispatch.updateMany({
    where: { id: input.dispatchId, state: { in: allowedCurrentStates } },
    data: { state: nextState, updatedAt: new Date() },
  });
  if (updated.count === 1) return;

  const current = await prisma.outboundCommsDispatch.findUnique({
    where: { id: input.dispatchId },
    select: { id: true },
  });
  if (!current) throw new Error('Outbound dispatch was not found.');
}
