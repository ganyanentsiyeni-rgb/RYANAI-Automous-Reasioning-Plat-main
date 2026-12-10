import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  buildCommsProviderEventKey,
  claimOutboundCommsDispatch,
  markOutboundCommsDispatchAccepted,
  markOutboundCommsDispatchUncertain,
  advanceOutboundCommsDispatchFromReceipt,
  reconcileOutboundCommsDispatch,
  reconcileStaleOutboundCommsDispatches,
  reconcileOutboundCommsDispatchFromReceipts,
  reserveOutboundCommsDispatch,
  releaseOutboundCommsDispatchClaim,
} from './outboundDispatch.js';
import { appendCommsDeliveryReceiptIdempotent } from './deliveryReceipts.js';

describe('outbound Comms dispatch', () => {
  it('uses a conditional state transition so a late accepted receipt cannot overwrite delivered', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const findUnique = vi.fn().mockResolvedValue({ id: 'dispatch-delivered' });
    const prisma = { outboundCommsDispatch: { findUnique, updateMany } } as unknown as PrismaClient;

    await advanceOutboundCommsDispatchFromReceipt(prisma, {
      dispatchId: 'dispatch-delivered',
      deliveryState: 'accepted',
    });

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-delivered', state: { in: ['reserved', 'dispatching', 'accepted', 'uncertain'] } },
      data: expect.objectContaining({ state: 'accepted' }),
    }));
    expect(findUnique).toHaveBeenCalledOnce();
  });

  it('allows delivered evidence to supersede failed while preventing a late failed callback from overwriting delivered', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { outboundCommsDispatch: { updateMany, findUnique: vi.fn() } } as unknown as PrismaClient;

    await advanceOutboundCommsDispatchFromReceipt(prisma, {
      dispatchId: 'dispatch-failed',
      deliveryState: 'delivered',
    });

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-failed', state: { in: ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed', 'delivered'] } },
      data: expect.objectContaining({ state: 'delivered' }),
    }));
  });

  it('deduplicates outbound idempotency reservations and binds replay to provider', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const row = {
      id: 'dispatch-1', state: 'reserved', providerMessageId: null,
      communicationMessageId: 'message-1', agentRunId: 'run-1', approvalId: 'approval-1',
      channel: 'sms', recipient: '+27710000000', provider: 'twilio',
    };
    const findUnique = vi.fn().mockResolvedValue(row);
    const prisma = {
      outboundCommsDispatch: { createMany, findUnique, updateMany: vi.fn() },
    } as unknown as PrismaClient;

    await expect(reserveOutboundCommsDispatch(prisma, {
      communicationMessageId: 'message-1', agentRunId: 'run-1', approvalId: 'approval-1', channel: 'sms',
      recipient: '+27710000000', idempotencyKey: 'outbound-key-0001', provider: 'twilio',
    })).resolves.toEqual({ id: 'dispatch-1', state: 'reserved', providerMessageId: null, replayed: false });

    createMany.mockResolvedValueOnce({ count: 0 });
    findUnique.mockResolvedValueOnce({
      id: 'dispatch-1',
      state: 'reserved',
      providerMessageId: null,
      communicationMessageId: 'message-1',
      agentRunId: 'run-1',
      approvalId: 'approval-1',
      channel: 'sms',
      recipient: '+27710000000',
      provider: 'twilio',
    });
    await expect(reserveOutboundCommsDispatch(prisma, {
      communicationMessageId: 'message-1', agentRunId: 'run-1', approvalId: 'approval-1', channel: 'sms',
      recipient: '+27710000000', idempotencyKey: 'outbound-key-0001', provider: 'twilio',
    })).resolves.toMatchObject({ id: 'dispatch-1', replayed: true });

    createMany.mockResolvedValueOnce({ count: 0 });
    findUnique.mockResolvedValueOnce({
      id: 'dispatch-1',
      state: 'reserved',
      providerMessageId: null,
      communicationMessageId: 'message-1',
      agentRunId: 'run-1',
      channel: 'sms',
      recipient: '+27710000000',
      provider: 'another-provider',
    });
    await expect(reserveOutboundCommsDispatch(prisma, {
      communicationMessageId: 'message-1',
      agentRunId: 'run-1',
      channel: 'sms',
      recipient: '+27710000000',
      idempotencyKey: 'outbound-key-0001',
      provider: 'twilio',
    })).rejects.toThrow('already bound to a different dispatch.');
  });

  it('rejects an idempotency replay bound to a different owner approval', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 0 });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'dispatch-approval-bound',
      state: 'reserved',
      providerMessageId: null,
      communicationMessageId: 'message-1',
      agentRunId: 'run-1',
      approvalId: 'approval-original',
      channel: 'sms',
      recipient: '+27710000000',
      provider: 'twilio',
    });
    const prisma = { outboundCommsDispatch: { createMany, findUnique } } as unknown as PrismaClient;

    await expect(reserveOutboundCommsDispatch(prisma, {
      communicationMessageId: 'message-1',
      agentRunId: 'run-1',
      approvalId: 'approval-replayed',
      channel: 'sms',
      recipient: '+27710000000',
      idempotencyKey: 'outbound-key-approval',
      provider: 'twilio',
    })).rejects.toThrow('already bound to a different dispatch.');
  });

  it('moves stale in-flight dispatches to uncertain instead of retrying', async () => {
    const findUnique = vi.fn().mockResolvedValue({
      id: 'dispatch-2',
      state: 'dispatching',
      updatedAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { outboundCommsDispatch: { findUnique, updateMany } } as unknown as PrismaClient;

    await expect(claimOutboundCommsDispatch(prisma, 'dispatch-2', 5 * 60 * 1000))
      .resolves.toEqual({ id: 'dispatch-2', state: 'uncertain', replayed: true });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'dispatch-2', state: 'dispatching' }),
      data: expect.objectContaining({ state: 'uncertain' }),
    }));
  });

  it('releases a dispatch claim when owner approval fails before provider invocation', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;

    await expect(releaseOutboundCommsDispatchClaim(prisma, 'dispatch-not-sent'))
      .resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'dispatch-not-sent', state: 'dispatching' },
      data: expect.objectContaining({ state: 'reserved' }),
    });
  });

  it('does not release a dispatch already advanced by a provider callback', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;

    await expect(releaseOutboundCommsDispatchClaim(prisma, 'dispatch-delivered'))
      .resolves.toBe(false);
  });

  it('does not let a late provider send response downgrade a terminal dispatch receipt', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;
    await markOutboundCommsDispatchAccepted(prisma, { dispatchId: 'dispatch-terminal', providerMessageId: 'SM' + 'a'.repeat(32) });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-terminal', state: { in: ['reserved', 'dispatching', 'uncertain', 'accepted'] } },
      data: expect.objectContaining({ state: 'accepted' }),
    }));
  });

  it('only marks a dispatch uncertain while it is still dispatching', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;
    await markOutboundCommsDispatchUncertain(prisma, 'dispatch-delivered', 'late provider error');
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-delivered', state: 'dispatching' },
      data: expect.objectContaining({ state: 'uncertain' }),
    }));
  });

  it('uses atomic state predicates so out-of-order receipts cannot downgrade delivery', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findUnique = vi.fn();
    const prisma = { outboundCommsDispatch: { updateMany, findUnique } } as unknown as PrismaClient;
    await advanceOutboundCommsDispatchFromReceipt(prisma, { dispatchId: 'dispatch-4', deliveryState: 'delivered' });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-4', state: { in: ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed', 'delivered'] } },
      data: expect.objectContaining({ state: 'delivered' }),
    }));
    expect(findUnique).not.toHaveBeenCalled();
  });

  it.each(['queued', 'unknown'])('does not promote a dispatch on a %s provider callback', async (deliveryState) => {
    const updateMany = vi.fn();
    const findUnique = vi.fn();
    const prisma = { outboundCommsDispatch: { updateMany, findUnique } } as unknown as PrismaClient;

    await advanceOutboundCommsDispatchFromReceipt(prisma, { dispatchId: 'dispatch-pending', deliveryState });

    expect(updateMany).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('advances voice call completion only to provider acceptance, never delivery', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;

    await advanceOutboundCommsDispatchFromReceipt(prisma, { dispatchId: 'voice-dispatch', deliveryState: 'accepted_by_provider' });

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'voice-dispatch', state: { in: ['reserved', 'dispatching', 'accepted', 'uncertain'] } },
      data: expect.objectContaining({ state: 'accepted' }),
    }));
    expect(updateMany.mock.calls[0][0].data.state).not.toBe('delivered');
  });

  it('requires explicit operator reconciliation before an uncertain dispatch can become resolved', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;

    await expect(reconcileOutboundCommsDispatch(prisma, {
      dispatchId: 'dispatch-3',
      operatorId: 'owner-1',
      state: 'accepted',
      providerMessageId: 'SM' + 'a'.repeat(32),
      reason: 'Provider dashboard confirmed acceptance.',
    })).resolves.toBeUndefined();

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-3', state: 'uncertain' },
    }));
  });

  it('marks stale dispatches uncertain without contacting a provider', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const prisma = { outboundCommsDispatch: { updateMany } } as unknown as PrismaClient;

    await expect(reconcileStaleOutboundCommsDispatches(prisma, 60_000)).resolves.toBe(2);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ state: 'dispatching' }),
      data: expect.objectContaining({ state: 'uncertain' }),
    }));
  });

  it('reconciles provider acceptance receipts after a dispatch crash', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findUnique = vi.fn()
      .mockResolvedValueOnce({
        id: 'dispatch-accepted',
        state: 'uncertain',
        providerMessageId: 'CA-voice-call',
      });
    const findMany = vi.fn().mockResolvedValue([{
      providerMessageId: 'CA-voice-call',
      deliveryState: 'accepted_by_provider',
      providerStatus: 'completed',
      occurredAt: new Date('2026-12-07T10:00:00.000Z'),
      createdAt: new Date('2026-12-07T10:00:01.000Z'),
    }]);
    const prisma = {
      outboundCommsDispatch: { findUnique, updateMany },
      commsDeliveryReceipt: { findMany },
    } as unknown as PrismaClient;

    await expect(reconcileOutboundCommsDispatchFromReceipts(prisma, 'dispatch-accepted'))
      .resolves.toEqual({ state: 'accepted', providerMessageId: 'CA-voice-call', receiptCount: 1 });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-accepted', state: { in: ['reserved', 'dispatching', 'accepted', 'uncertain'] } },
      data: expect.objectContaining({ state: 'accepted' }),
    }));
  });

  it('reconciles an undelivered provider receipt as a failed dispatch', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findUnique = vi.fn().mockResolvedValue({
      id: 'dispatch-undelivered',
      state: 'uncertain',
      providerMessageId: 'SM-undelivered',
    });
    const findMany = vi.fn().mockResolvedValue([{
      providerMessageId: 'SM-undelivered',
      deliveryState: 'undelivered',
      providerStatus: 'undelivered',
      occurredAt: new Date('2026-11-30T10:00:00.000Z'),
      createdAt: new Date('2026-11-30T10:00:01.000Z'),
    }]);
    const prisma = {
      outboundCommsDispatch: { findUnique, updateMany },
      commsDeliveryReceipt: { findMany },
    } as unknown as PrismaClient;

    await expect(reconcileOutboundCommsDispatchFromReceipts(prisma, 'dispatch-undelivered'))
      .resolves.toEqual({ state: 'failed', providerMessageId: 'SM-undelivered', receiptCount: 1 });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch-undelivered', state: { in: ['reserved', 'dispatching', 'accepted', 'uncertain', 'failed'] } },
      data: expect.objectContaining({ state: 'failed' }),
    }));
  });
});

describe('append-only Comms delivery receipts', () => {
  it('deduplicates the same authenticated provider callback without updating the prior receipt', async () => {
    const existing = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'receipt-1' }).mockResolvedValueOnce({ id: 'receipt-1' });
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      outboundCommsDispatch: { findUnique: vi.fn().mockResolvedValue({ communicationMessageId: 'message-1', providerMessageId: 'SM' + 'a'.repeat(32) }) },
      commsDeliveryReceipt: { findUnique: existing, createMany },
    } as unknown as PrismaClient;

    const input = {
      dispatchId: 'dispatch-1',
      communicationMessageId: 'message-1',
      providerMessageId: 'SM' + 'a'.repeat(32),
      providerStatus: 'delivered',
      deliveryState: 'delivered',
      metadata: { errorCode: null },
    };

    await expect(appendCommsDeliveryReceiptIdempotent(prisma, input))
      .resolves.toEqual({ receiptId: 'receipt-1', replayed: false });

    await expect(appendCommsDeliveryReceiptIdempotent(prisma, input))
      .resolves.toEqual({ receiptId: 'receipt-1', replayed: true });
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  it('uses a deterministic provider event key for replay protection', () => {
    const key = buildCommsProviderEventKey({
      providerMessageId: 'SM' + 'a'.repeat(32),
      providerStatus: 'delivered',
      deliveryState: 'delivered',
      metadata: { errorCode: null },
    });
    expect(key).toHaveLength(64);
    expect(key).toBe(buildCommsProviderEventKey({
      providerMessageId: 'SM' + 'a'.repeat(32),
      providerStatus: 'delivered',
      deliveryState: 'delivered',
      metadata: { callbackAttempt: 2 },
    }));
  });
});
