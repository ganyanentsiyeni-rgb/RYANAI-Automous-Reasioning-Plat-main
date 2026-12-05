import { EventEmitter } from 'node:events';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { broadcast, publishRealtimeEvent, registerWebSocketRoutes } from './websocket';

vi.mock('../server/routes/auth.js', () => ({ requireUser: vi.fn() }));
const { appendRealtimeEventWithStatus, replayRealtimeEvents } = vi.hoisted(() => ({ appendRealtimeEventWithStatus: vi.fn(), replayRealtimeEvents: vi.fn() }));
vi.mock('../lib/prisma.js', () => ({ prisma: {} }));
vi.mock('../server/realtime/eventStore.js', () => ({
  appendRealtimeEventWithStatus: (...args: unknown[]) => appendRealtimeEventWithStatus(...args),
  replayRealtimeEvents: (...args: unknown[]) => replayRealtimeEvents(...args),
}));
vi.mock('../shared/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), debug: vi.fn(), error: vi.fn() }),
}));

class Socket extends EventEmitter {
  OPEN = 1;
  readyState = this.OPEN;
  send = vi.fn();
  ping = vi.fn(() => this.emit('ping'));
  terminate = vi.fn(() => { this.readyState = 3; this.emit('close'); });
  close = vi.fn(() => {
    this.readyState = 3;
    this.emit('close');
  });
}

let connect: (socket: Socket, request: FastifyRequest) => Promise<void>;
let sockets: Socket[];
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  sockets = [];
  appendRealtimeEventWithStatus.mockReset();
  replayRealtimeEvents.mockReset();
  replayRealtimeEvents.mockResolvedValue({ events: [], nextCursor: 0n, hasMore: false, cursorExpired: false, resyncRequired: false });
  const app = {
    rateLimit: vi.fn(() => vi.fn()),
    redis: { set: vi.fn(), getdel: vi.fn() },
    post: vi.fn(),
    get: vi.fn((_path, _options, handler) => {
      connect = handler;
    }),
  };
  await registerWebSocketRoutes(app as unknown as FastifyInstance);
});
afterEach(() => {
  for (const socket of sockets) socket.close();
  vi.useRealTimers();
});

async function openSocket() {
  const socket = new Socket();
  sockets.push(socket);
  await connect(socket, {
    authUser: {
      id: 'verified-admin',
      email: 'admin@example.test',
      role: 'admin',
    },
    realtimeIdentity: {
      userId: 'verified-admin',
      email: 'admin@example.test',
      role: 'admin',
    },
  } as FastifyRequest);
  return socket;
}

async function request(socket: Socket, channel: string, data?: unknown) {
  socket.emit(
    'message',
    Buffer.from(
      JSON.stringify({ id: 'request-1', type: 'request', channel, data }),
    ),
  );
  await Promise.resolve();
}

describe('WebSocket session and message boundaries', () => {
  it('keeps healthy sockets alive with transport heartbeats and terminates stale sockets', async () => {
    const socket = await openSocket();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(socket.ping).toHaveBeenCalledOnce();
    socket.emit('pong');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(socket.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(socket.terminate).toHaveBeenCalledOnce();
  });

  it('requires reauthentication at exactly five minutes', async () => {
    const socket = await openSocket();
    // Keep the transport healthy so this test isolates the independent
    // five-minute reauthentication deadline rather than the stale-socket guard.
    socket.on('ping', () => socket.emit('pong'));
    await vi.advanceTimersByTimeAsync(299_999);
    expect(socket.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.close).toHaveBeenCalledExactlyOnceWith(
      1008,
      'Reauthenticate',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels expiry when the client disconnects', async () => {
    const socket = await openSocket();
    socket.close();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(socket.close).toHaveBeenCalledOnce();
  });

  it('accepts 60 messages, closes on the 61st, and ignores further messages', async () => {
    const socket = await openSocket();
    for (let index = 0; index < 60; index++)
      await request(socket, 'auth.verify');
    expect(socket.send).toHaveBeenCalledTimes(60);
    expect(socket.close).not.toHaveBeenCalled();
    await request(socket, 'auth.verify');
    expect(JSON.parse(socket.send.mock.calls.at(-1)![0])).toMatchObject({
      type: 'error',
      error: { code: 'RATE_LIMITED' },
    });
    expect(socket.close).toHaveBeenCalledExactlyOnceWith(
      1008,
      'Message rate limit exceeded',
    );
    await request(socket, 'auth.verify');
    expect(socket.send).toHaveBeenCalledTimes(61);
  });

  it('resets the budget at exactly one minute and keeps budgets independent per client', async () => {
    const first = await openSocket();
    const second = await openSocket();
    for (let index = 0; index < 60; index++)
      await request(first, 'auth.verify');
    await request(second, 'auth.verify');
    expect(second.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    await request(first, 'auth.verify');
    expect(first.close).not.toHaveBeenCalled();
    expect(JSON.parse(first.send.mock.calls.at(-1)![0])).toMatchObject({
      data: { authenticated: true, userId: 'verified-admin' },
    });
  });

  it('counts malformed messages toward the rate limit', async () => {
    const socket = await openSocket();
    for (let index = 0; index < 60; index++)
      socket.emit('message', Buffer.from('{'));
    expect(socket.send).toHaveBeenCalledTimes(60);
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({
      error: { code: 'PARSE_ERROR' },
    });
    await request(socket, 'auth.verify');
    expect(socket.close).toHaveBeenCalledWith(
      1008,
      'Message rate limit exceeded',
    );
  });

  it.each([undefined, null, 'metrics', {}, { channel: 42 }])(
    'rejects invalid subscription data (%j) without closing the connection',
    async (data) => {
      const socket = await openSocket();
      await request(socket, 'subscribe', data);
      expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({
        id: 'request-1',
        type: 'response',
        error: {
          code: 'HANDLER_ERROR',
          message: 'A subscription channel is required',
        },
      });
      broadcast('system.metrics', { cpu: 1 });
      expect(socket.send).toHaveBeenCalledOnce();
      expect(socket.close).not.toHaveBeenCalled();
    },
  );

  it('delivers broadcasts once to subscribers and removes disconnected subscriptions', async () => {
    const subscribed = await openSocket();
    const other = await openSocket();
    await request(subscribed, 'subscribe', { channel: 'system.metrics' });
    await request(subscribed, 'subscribe', { channel: 'metrics' });
    subscribed.send.mockClear();
    broadcast('system.metrics', { cpu: 0 });
    expect(subscribed.send).toHaveBeenCalledOnce();
    expect(JSON.parse(subscribed.send.mock.calls[0][0])).toMatchObject({
      type: 'event',
      channel: 'system.metrics',
      data: { cpu: 0 },
    });
    expect(other.send).not.toHaveBeenCalled();
    subscribed.close();
    // A late broadcast must not reach a removed connection, even if a stale
    // transport reference still reports OPEN.
    subscribed.readyState = subscribed.OPEN;
    broadcast('system.metrics', { cpu: 1 });
    expect(subscribed.send).toHaveBeenCalledOnce();
  });

  it('replays only the authenticated user audience and returns a string cursor', async () => {
    replayRealtimeEvents.mockResolvedValue({
      events: [{ id: 'event-1', sequence: 7n, eventType: 'task.updated', payload: { taskId: 'task-1' }, createdAt: new Date('2026-01-01T00:00:00Z') }],
      nextCursor: 7n, hasMore: false, cursorExpired: false, resyncRequired: false,
    });
    const socket = await openSocket();
    await request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '6' });
    expect(replayRealtimeEvents).toHaveBeenCalledWith({}, {
      audience: { type: 'user', id: 'verified-admin' }, channel: 'tasks.updates', afterSequence: 6n, limit: 50,
    });
    const replayed = socket.send.mock.calls.map(call => JSON.parse(call[0]));
    expect(replayed).toContainEqual(expect.objectContaining({ type: 'event', channel: 'tasks.updates', data: expect.objectContaining({ sequence: '7', eventType: 'task.updated' }) }));
    expect(replayed.at(-1)).toMatchObject({ type: 'response', data: { subscribed: 'tasks.updates', replayed: 1, nextCursor: '7' } });
  });

  it('rejects overlapping replay requests for the same scoped channel without disrupting the active replay', async () => {
    let resolveReplay!: (value: unknown) => void;
    replayRealtimeEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveReplay = resolve; }));
    const socket = await openSocket();

    const firstRequest = request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '6' });
    await Promise.resolve();
    expect(replayRealtimeEvents).toHaveBeenCalledOnce();

    await request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '6' });
    const rejected = socket.send.mock.calls.map((call) => JSON.parse(call[0])).find((message) => message.type === 'response' && message.error);
    expect(rejected).toMatchObject({
      type: 'response',
      error: { code: 'HANDLER_ERROR', message: 'A replay request for this channel is already in progress' },
    });
    expect(replayRealtimeEvents).toHaveBeenCalledOnce();

    resolveReplay({
      events: [{ id: 'event-7', sequence: 7n, eventType: 'task.updated', payload: { taskId: 'task-7' }, createdAt: new Date('2026-01-01T00:00:07Z') }],
      nextCursor: 7n, hasMore: false, cursorExpired: false, resyncRequired: false,
    });
    await firstRequest;

    const delivered = socket.send.mock.calls.map((call) => JSON.parse(call[0]));
    expect(delivered.filter((message) => message.type === 'event').map((message) => message.data.sequence)).toEqual(['7']);
    expect(delivered.filter((message) => message.type === 'response' && !message.error)).toHaveLength(1);
  });

  it('allows sequential replay pages and flushes buffered live events after the final page', async () => {
    replayRealtimeEvents
      .mockResolvedValueOnce({
        events: [{ id: 'event-7', sequence: 7n, eventType: 'task.updated', payload: { taskId: 'task-7' }, createdAt: new Date('2026-01-01T00:00:07Z') }],
        nextCursor: 7n, hasMore: true, cursorExpired: false, resyncRequired: false,
      })
      .mockResolvedValueOnce({
        events: [{ id: 'event-8', sequence: 8n, eventType: 'task.updated', payload: { taskId: 'task-8' }, createdAt: new Date('2026-01-01T00:00:08Z') }],
        nextCursor: 8n, hasMore: false, cursorExpired: false, resyncRequired: false,
      });
    const socket = await openSocket();

    await request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '6' });
    expect(JSON.parse(socket.send.mock.calls.at(-1)![0])).toMatchObject({
      type: 'response', data: { subscribed: 'tasks.updates', replayed: 1, hasMore: true, nextCursor: '7' },
    });

    appendRealtimeEventWithStatus.mockResolvedValue({ event: {
      id: 'event-9', sequence: 9n, eventType: 'task.updated', payload: { taskId: 'task-9' }, createdAt: new Date('2026-01-01T00:00:09Z'),
    }, created: true });
    await publishRealtimeEvent({ userId: 'verified-admin', channel: 'tasks.updates', eventType: 'task.updated', payload: { taskId: 'task-9' } });
    expect(socket.send.mock.calls.map((call) => JSON.parse(call[0])).filter((message) => message.type === 'event').map((message) => message.data.sequence)).toEqual(['7']);

    await request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '7' });
    expect(replayRealtimeEvents).toHaveBeenCalledTimes(2);
    expect(replayRealtimeEvents).toHaveBeenLastCalledWith({}, {
      audience: { type: 'user', id: 'verified-admin' }, channel: 'tasks.updates', afterSequence: 7n, limit: 50,
    });

    const delivered = socket.send.mock.calls.map((call) => JSON.parse(call[0])).filter((message) => message.type === 'event');
    expect(delivered.map((message) => message.data.sequence)).toEqual(['7', '8', '9']);
    expect(socket.send.mock.calls.map((call) => JSON.parse(call[0])).filter((message) => message.type === 'response' && !message.error)).toHaveLength(2);
  });

  it('persists a user event before delivering it to that user subscribers', async () => {
    const socket = await openSocket();
    await request(socket, 'subscribe', { channel: 'tasks.updates' });
    socket.send.mockClear();
    appendRealtimeEventWithStatus.mockResolvedValue({ event: {
      id: 'event-2', sequence: 1n, eventType: 'task.created', payload: { taskId: 'task-2' }, createdAt: new Date('2026-01-01T00:00:01Z'),
    }, created: true });
    const result = await publishRealtimeEvent({ userId: 'verified-admin', channel: 'tasks.updates', eventType: 'task.created', payload: { taskId: 'task-2' } });
    expect(appendRealtimeEventWithStatus).toHaveBeenCalledWith({}, {
      audience: { type: 'user', id: 'verified-admin' }, channel: 'tasks.updates', eventType: 'task.created', payload: { taskId: 'task-2' },
    });
    expect(result).toEqual({ id: 'event-2', sequence: '1' });
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ type: 'event', data: { sequence: '1', eventType: 'task.created' } });
  });

  it('does not redeliver an existing durable event when an idempotent retry wins', async () => {
    const socket = await openSocket();
    await request(socket, 'subscribe', { channel: 'tasks.updates' });
    socket.send.mockClear();
    appendRealtimeEventWithStatus.mockResolvedValue({
      event: {
        id: 'event-original', sequence: 4n, eventType: 'task.running',
        payload: { taskId: 'task-4' }, createdAt: new Date('2026-01-01T00:00:04Z'),
      },
      created: false,
    });

    const result = await publishRealtimeEvent({
      userId: 'verified-admin',
      channel: 'tasks.updates',
      eventType: 'task.running',
      idempotencyKey: 'agent-run:task-4:task.running:1',
      payload: { taskId: 'task-4' },
    });

    expect(result).toEqual({ id: 'event-original', sequence: '4' });
    expect(socket.send).not.toHaveBeenCalled();
  });

  it('requests full resynchronization when the replay cursor has expired', async () => {
    replayRealtimeEvents.mockResolvedValue({ events: [], nextCursor: 3n, hasMore: false, cursorExpired: true, resyncRequired: true });
    const socket = await openSocket();
    await request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '0' });
    expect(JSON.parse(socket.send.mock.calls.at(-1)![0])).toMatchObject({ type: 'response', data: { cursorExpired: true, resyncRequired: true, nextCursor: '3' } });
  });


  it('buffers live delivery until older replay events have been sent', async () => {
    let resolveReplay!: (value: unknown) => void;
    replayRealtimeEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveReplay = resolve; }));
    const socket = await openSocket();
    const subscribeRequest = request(socket, 'subscribe', { channel: 'tasks.updates', afterSequence: '6' });
    await Promise.resolve();

    appendRealtimeEventWithStatus.mockResolvedValue({
      event: {
        id: 'event-8', sequence: 8n, eventType: 'task.created',
        payload: { taskId: 'task-8' }, createdAt: new Date('2026-01-01T00:00:08Z'),
      },
      created: true,
    });
    await publishRealtimeEvent({ userId: 'verified-admin', channel: 'tasks.updates', eventType: 'task.created', payload: { taskId: 'task-8' } });
    expect(socket.send).not.toHaveBeenCalled();

    resolveReplay({
      events: [{ id: 'event-7', sequence: 7n, eventType: 'task.updated', payload: { taskId: 'task-7' }, createdAt: new Date('2026-01-01T00:00:07Z') }],
      nextCursor: 7n, hasMore: false, cursorExpired: false, resyncRequired: false,
    });
    await subscribeRequest;
    const delivered = socket.send.mock.calls.map((call) => JSON.parse(call[0])).filter((message) => message.type === 'event');
    expect(delivered.map((message) => message.data.sequence)).toEqual(['7', '8']);
  });
});
