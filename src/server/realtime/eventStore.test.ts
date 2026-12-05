import { describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '@prisma/client';
import { appendRealtimeEvent, appendRealtimeEventWithStatus, replayRealtimeEvents } from './eventStore.js';

describe('appendRealtimeEvent idempotency', () => {
  const input = {
    audience: { type: 'user' as const, id: 'user-1' },
    channel: 'tasks.updates',
    eventType: 'task.running',
    idempotencyKey: 'agent-run:run-1:task.running:2',
    payload: { taskId: 'run-1', status: 'running', attempt: 2 },
  };

  it('persists the stable key with the event', async () => {
    const event = { id: 'event-1', sequence: 4n, createdAt: new Date(), expiresAt: new Date() };
    const create = vi.fn().mockResolvedValue(event);
    const tx = {
      realtimeChannelSequence: { upsert: vi.fn().mockResolvedValue({ nextSequence: 4n }) },
      realtimeEvent: { create },
    };
    const db = { $transaction: vi.fn(async (callback: (value: unknown) => unknown) => callback(tx)) } as unknown as PrismaClient;

    const result = await appendRealtimeEvent(db, input);

    expect(create.mock.calls[0][0].data.idempotencyKey).toBe(input.idempotencyKey);
    expect(result.id).toBe('event-1');
  });

  it('returns the original event when a concurrent retry wins the unique index', async () => {
    const existing = { id: 'event-original', sequence: 4n, createdAt: new Date(), expiresAt: new Date() };
    const conflict = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const findFirst = vi.fn().mockResolvedValue(existing);
    const db = {
      $transaction: vi.fn().mockRejectedValue(conflict),
      realtimeEvent: { findFirst },
    } as unknown as PrismaClient;

    const result = await appendRealtimeEvent(db, input);

    expect(result).toEqual(existing);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        audienceType: 'user',
        audienceId: 'user-1',
        channel: 'tasks.updates',
        idempotencyKey: input.idempotencyKey,
      },
    });
  });

  it('reports a newly persisted event as created', async () => {
    const event = { id: 'event-created', sequence: 5n, createdAt: new Date(), expiresAt: new Date() };
    const tx = {
      realtimeChannelSequence: { upsert: vi.fn().mockResolvedValue({ nextSequence: 5n }) },
      realtimeEvent: { create: vi.fn().mockResolvedValue(event) },
    };
    const db = { $transaction: vi.fn(async (callback: (value: unknown) => unknown) => callback(tx)) } as unknown as PrismaClient;

    const result = await appendRealtimeEventWithStatus(db, input);

    expect(result).toEqual({ event, created: true });
  });

  it('reports the existing event as not created after a unique-key race', async () => {
    const existing = { id: 'event-original', sequence: 4n, createdAt: new Date(), expiresAt: new Date() };
    const conflict = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const findFirst = vi.fn().mockResolvedValue(existing);
    const db = {
      $transaction: vi.fn().mockRejectedValue(conflict),
      realtimeEvent: { findFirst },
    } as unknown as PrismaClient;

    const result = await appendRealtimeEventWithStatus(db, input);

    expect(result).toEqual({ event: existing, created: false });
  });

  it('rejects blank or oversized idempotency keys', async () => {
    const db = { $transaction: vi.fn() } as unknown as PrismaClient;
    await expect(appendRealtimeEvent(db, { ...input, idempotencyKey: ' ' })).rejects.toThrow('Invalid realtime event idempotency key');
    await expect(appendRealtimeEvent(db, { ...input, idempotencyKey: 'x'.repeat(201) })).rejects.toThrow('Invalid realtime event idempotency key');
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});


describe('replayRealtimeEvents expired cursor recovery', () => {
  it('returns the latest committed sequence as the resync cursor', async () => {
    const findFirst = vi.fn().mockResolvedValue({ sequence: 10n });
    const findUnique = vi.fn().mockResolvedValue({ nextSequence: 25n });
    const findMany = vi.fn();
    const db = {
      realtimeEvent: { findFirst, findMany },
      realtimeChannelSequence: { findUnique },
    } as unknown as PrismaClient;

    const result = await replayRealtimeEvents(db, {
      audience: { type: 'user', id: 'user-1' },
      channel: 'tasks.updates',
      afterSequence: 2n,
    });

    expect(result).toMatchObject({
      events: [],
      nextCursor: 25n,
      hasMore: false,
      cursorExpired: true,
      resyncRequired: true,
    });
    expect(findMany).not.toHaveBeenCalled();
  });
});
