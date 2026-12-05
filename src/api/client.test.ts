// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RyanAIClient } from './client';

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;
  readyState = MockWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  });

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  open() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  }

  static instances: MockWebSocket[] = [];
}

describe('RyanAIClient transport continuity', () => {
  const clients: RyanAIClient[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    // Reconnect delay includes jitter; keep timer assertions deterministic.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  afterEach(() => {
    // Always remove browser listeners, including when an assertion fails.
    for (const client of clients.splice(0)) client.destroy();
    vi.clearAllTimers();
    vi.restoreAllMocks();
    for (const client of clients.splice(0)) client.destroy();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('restores live subscriptions after a reconnect without replaying requests', async () => {
    const client = new RyanAIClient({
      url: 'ws://example.test/ws',
      reconnectInterval: 250,
      maxReconnectAttempts: 2,
      maxReconnectDelay: 250,
    });
    clients.push(client);

    clients.push(client);
    const handler = vi.fn();
    client.on('metrics', handler);

    const firstConnect = client.connect();
    const first = MockWebSocket.instances[0];
    first.open();
    await firstConnect;

    expect(client.connectionState.value).toBe('connected');
    expect(first.send).toHaveBeenCalledWith(expect.stringContaining('"channel":"subscribe"'));

    first.receive({
      id: 'event-1',
      type: 'event',
      channel: 'metrics',
      data: { cpu: 10 },
      timestamp: Date.now(),
    });
    expect(handler).toHaveBeenCalledWith({ cpu: 10 });

    // Keep a real request in flight across the disconnect. It must not be
    // replayed on the new socket because the server may already have committed it.
    const pendingRequest = client.send('reasoning.start', { prompt: 'do not replay' });
    const requestTimeout = expect(pendingRequest).rejects.toThrow('Request timeout');
    expect(first.send).toHaveBeenCalledWith(expect.stringContaining('"channel":"reasoning.start"'));

    first.close();
    expect(client.connectionState.value).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(250);
    const second = MockWebSocket.instances[1];
    expect(second).toBeDefined();
    second.open();

    expect(client.connectionState.value).toBe('connected');
    expect(second.send).toHaveBeenCalledWith(expect.stringContaining('"channel":"subscribe"'));
    expect(second.send.mock.calls.some((call) => {
      const message = JSON.parse(String(call[0]));
      return message.channel === 'reasoning.start';
    })).toBe(false);

    // The original request expires normally; it is not silently replayed or
    // resolved by the replacement transport.
    await vi.advanceTimersByTimeAsync(30_000);
    await requestTimeout;

    client.destroy();
  });

  it('pages durable replay and resumes reconnects from the last accepted channel sequence', async () => {
    localStorage.removeItem('ryanai:event-cursor:replay-pagination-test');
    localStorage.removeItem('ryanai:event-seen:replay-pagination-test');
    const client = new RyanAIClient({
      url: 'ws://example.test/ws',
      reconnectInterval: 250,
      maxReconnectAttempts: 2,
      maxReconnectDelay: 250,
      eventCursorNamespace: 'replay-pagination-test',
    });
    clients.push(client);
    const handler = vi.fn();
    client.on('tasks.updates', handler);

    const connection = client.connect();
    const first = MockWebSocket.instances[0];
    first.open();
    await connection;

    const firstRequest = JSON.parse(String(first.send.mock.calls[0][0]));
    expect(firstRequest).toMatchObject({
      channel: 'subscribe',
      data: { channel: 'tasks.updates', afterSequence: '0' },
    });
    first.receive({
      id: 'durable-event-10',
      type: 'event',
      channel: 'tasks.updates',
      data: { sequence: '10', eventType: 'task.updated', payload: { taskId: 'task-10' } },
      timestamp: Date.now(),
    });
    first.receive({
      id: firstRequest.id,
      type: 'response',
      channel: 'subscribe',
      data: { subscribed: 'tasks.updates', replayed: 1, hasMore: true, nextCursor: '50' },
      timestamp: Date.now(),
    });
    await Promise.resolve();
    await Promise.resolve();

    const secondRequest = JSON.parse(String(first.send.mock.calls[1][0]));
    expect(secondRequest).toMatchObject({
      channel: 'subscribe',
      data: { channel: 'tasks.updates', afterSequence: '50' },
    });
    first.receive({
      id: 'durable-event-51',
      type: 'event',
      channel: 'tasks.updates',
      data: { sequence: '51', eventType: 'task.updated', payload: { taskId: 'task-51' } },
      timestamp: Date.now(),
    });
    first.receive({
      id: secondRequest.id,
      type: 'response',
      channel: 'subscribe',
      data: { subscribed: 'tasks.updates', replayed: 1, hasMore: false, nextCursor: '51' },
      timestamp: Date.now(),
    });
    await Promise.resolve();

    expect(handler).toHaveBeenCalledTimes(2);
    first.close();
    await vi.advanceTimersByTimeAsync(250);
    const second = MockWebSocket.instances[1];
    second.open();
    const resumed = JSON.parse(String(second.send.mock.calls[0][0]));
    expect(resumed).toMatchObject({
      channel: 'subscribe',
      data: { channel: 'tasks.updates', afterSequence: '51' },
    });
    client.destroy();
  });

  it('moves to offline state and waits for browser connectivity before reconnecting', async () => {
    const client = new RyanAIClient({
      url: 'ws://example.test/ws',
      reconnectInterval: 250,
      maxReconnectAttempts: 2,
    });
    clients.push(client);

    clients.push(client);
    const connection = client.connect();
    const first = MockWebSocket.instances[0];
    first.open();
    await connection;

    // Closing while online schedules a retry. Going offline must cancel it.
    first.close();
    expect(client.connectionState.value).toBe('reconnecting');
    window.dispatchEvent(new Event('offline'));
    expect(client.connectionState.value).toBe('offline');

    await vi.advanceTimersByTimeAsync(500);
    expect(MockWebSocket.instances).toHaveLength(1);

    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    expect(MockWebSocket.instances).toHaveLength(2);

    client.destroy();
  });

  it('does not reconnect after an explicit disconnect', async () => {
    const client = new RyanAIClient({
      url: 'ws://example.test/ws',
      reconnectInterval: 250,
      maxReconnectAttempts: 2,
    });
    clients.push(client);

    clients.push(client);
    const connection = client.connect();
    const first = MockWebSocket.instances[0];
    first.open();
    await connection;

    client.disconnect();
    await vi.advanceTimersByTimeAsync(500);

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(client.connectionState.value).toBe('disconnected');

    client.destroy();
  });
});
