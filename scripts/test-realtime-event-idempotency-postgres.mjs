import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { appendRealtimeEvent, replayRealtimeEvents } from '../src/server/realtime/eventStore.ts';

const prisma = new PrismaClient();
const audienceId = `realtime-idempotency-ci-${randomUUID()}`;
const otherAudienceId = `realtime-idempotency-ci-${randomUUID()}`;
const channel = 'tasks.updates';
const otherChannel = 'tasks.audit';
const idempotencyKey = `postgres-race:${randomUUID()}`;
const scope = { audienceType: 'user', audienceId, channel };
const otherAudienceScope = { audienceType: 'user', audienceId: otherAudienceId, channel };
const otherChannelScope = { audienceType: 'user', audienceId, channel: otherChannel };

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

  // The same idempotency key is valid in a different audience and channel:
  // the unique constraint must be scoped, not global.
  const sameKeyOtherAudience = await appendRealtimeEvent(prisma, {
    ...input,
    audience: { type: 'user', id: otherAudienceId },
    payload: { taskId: otherAudienceId, status: 'running', attempt: 1 },
  });
  const sameKeyOtherChannel = await appendRealtimeEvent(prisma, {
    ...input,
    channel: otherChannel,
    payload: { taskId: audienceId, status: 'running', attempt: 1 },
  });

  assert.notEqual(sameKeyOtherAudience.id, first.id, 'another audience must not collide with the original idempotency key');
  assert.notEqual(sameKeyOtherChannel.id, first.id, 'another channel must not collide with the original idempotency key');
  assert.equal(sameKeyOtherAudience.sequence, 1n, 'a separate audience must allocate its own sequence');
  assert.equal(sameKeyOtherChannel.sequence, 1n, 'a separate channel must allocate its own sequence');

  const [originalReplay, otherAudienceReplay, otherChannelReplay] = await Promise.all([
    replayRealtimeEvents(prisma, { audience: input.audience, channel, afterSequence: 0n }),
    replayRealtimeEvents(prisma, { audience: { type: 'user', id: otherAudienceId }, channel, afterSequence: 0n }),
    replayRealtimeEvents(prisma, { audience: input.audience, channel: otherChannel, afterSequence: 0n }),
  ]);
  assert.deepEqual(originalReplay.events.map((event) => event.id), [first.id, distinct.id]);
  assert.deepEqual(otherAudienceReplay.events.map((event) => event.id), [sameKeyOtherAudience.id]);
  assert.deepEqual(otherChannelReplay.events.map((event) => event.id), [sameKeyOtherChannel.id]);

  console.log('PASS: concurrent PostgreSQL retries roll back losing sequence allocation; idempotency and replay remain isolated by audience and channel.');
} finally {
  await prisma.realtimeEvent.deleteMany({ where: { OR: [scope, otherAudienceScope, otherChannelScope] } });
  await prisma.realtimeChannelSequence.deleteMany({ where: { OR: [scope, otherAudienceScope, otherChannelScope] } });
  await prisma.$disconnect();
}
