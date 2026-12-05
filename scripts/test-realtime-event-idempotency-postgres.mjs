import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { appendRealtimeEvent } from '../src/server/realtime/eventStore.ts';

const prisma = new PrismaClient();
const audienceId = `realtime-idempotency-ci-${randomUUID()}`;
const channel = 'tasks.updates';
const idempotencyKey = `postgres-race:${randomUUID()}`;
const scope = { audienceType: 'user', audienceId, channel };

try {
  const input = {
    audience: { type: 'user', id: audienceId },
    channel,
    eventType: 'task.running',
    idempotencyKey,
    payload: { taskId: audienceId, status: 'running', attempt: 1 },
  };

  // Both calls race through independent Prisma transactions against the
  // disposable PostgreSQL service. The partial unique index is the arbiter.
  const [first, retry] = await Promise.all([
    appendRealtimeEvent(prisma, input),
    appendRealtimeEvent(prisma, input),
  ]);

  assert.equal(first.id, retry.id, 'concurrent retries must return the same durable event');
  assert.equal(first.sequence, retry.sequence, 'concurrent retries must return the same sequence');

  const persisted = await prisma.realtimeEvent.findMany({ where: scope });
  assert.equal(persisted.length, 1, 'exactly one event row must persist for the scoped idempotency key');
  assert.equal(persisted[0].id, first.id);
  assert.equal(persisted[0].sequence, 1n, 'losing transaction sequence allocation must roll back');

  const counterAfterRace = await prisma.realtimeChannelSequence.findUnique({
    where: { audienceType_audienceId_channel: scope },
  });
  assert.equal(counterAfterRace?.nextSequence, 1n, 'the counter must advance only once for concurrent retries');

  const distinct = await appendRealtimeEvent(prisma, {
    ...input,
    eventType: 'task.completed',
    idempotencyKey: `postgres-race-distinct:${randomUUID()}`,
    payload: { taskId: audienceId, status: 'completed', attempt: 1 },
  });
  assert.equal(distinct.sequence, 2n, 'a distinct event must receive the next sequence');

  const counterAfterDistinct = await prisma.realtimeChannelSequence.findUnique({
    where: { audienceType_audienceId_channel: scope },
  });
  assert.equal(counterAfterDistinct?.nextSequence, 2n);
  console.log('PASS: concurrent PostgreSQL retries persist one event and roll back the losing sequence allocation.');
} finally {
  await prisma.realtimeEvent.deleteMany({ where: scope });
  await prisma.realtimeChannelSequence.deleteMany({ where: scope });
  await prisma.$disconnect();
}
