// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRealtimeEvents, type DurableRealtimeEvent } from './useRealtimeEvents';

const auth = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../lib/authenticatedFetch', () => ({ authenticatedFetch: auth.fetch }));

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }
}

let root: Root;
let container: HTMLDivElement;
let state: ReturnType<typeof useRealtimeEvents>;

function Probe({ onEvent, channel = 'tasks.updates', scopeId = 'user-a' }: {
  onEvent: (event: DurableRealtimeEvent) => void;
  channel?: string;
  scopeId?: string;
}) {
  // The test captures the hook result after each React render.
  // eslint-disable-next-line react-hooks/globals
  state = useRealtimeEvents(channel, onEvent, true, 'https://api.example.test', scopeId);
  return null;
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(onEvent = vi.fn()) {
  await act(async () => root.render(<Probe onEvent={onEvent} />));
  await flushPromises();
  return onEvent;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('WebSocket', MockWebSocket);
  vi.useFakeTimers();
  MockWebSocket.instances = [];
  localStorage.clear();
  auth.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ ticket: 't'.repeat(48) }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useRealtimeEvents connection lifecycle', () => {
  it('requests a fresh authenticated ticket and subscribes with the account-scoped cursor', async () => {
    localStorage.setItem('ryanai:realtime-cursor:user-a:tasks.updates', '7');
    await mount();

    expect(auth.fetch).toHaveBeenCalledOnce();
    expect(auth.fetch).toHaveBeenCalledWith('/api/v1/realtime/events-ticket', { method: 'POST' });
    expect(MockWebSocket.instances).toHaveLength(1);
    const socket = MockWebSocket.instances[0];
    expect(socket.url).toBe('wss://api.example.test/ws?ticket=' + 't'.repeat(48));

    await act(async () => socket.onopen?.(new Event('open')));
    const subscription = JSON.parse(socket.send.mock.calls[0][0]);
    expect(subscription).toMatchObject({
      type: 'request',
      channel: 'subscribe',
      data: { channel: 'tasks.updates', afterSequence: '7' },
    });
    expect(state.connected).toBe(true);
  });

  it('delivers only newer events and persists the scoped cursor before notifying consumers', async () => {
    const onEvent = await mount();
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onopen?.(new Event('open')));

    const message = (sequence: string) => ({
      data: JSON.stringify({
        id: 'event-' + sequence,
        type: 'event',
        channel: 'tasks.updates',
        data: {
          sequence,
          eventType: 'task.running',
          payload: { taskId: 'task-1' },
          createdAt: '2026-12-05T00:00:00.000Z',
        },
      }),
    }) as MessageEvent;

    await act(async () => socket.onmessage?.(message('1')));
    await act(async () => socket.onmessage?.(message('1')));
    await act(async () => socket.onmessage?.(message('0')));

    expect(onEvent).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
      id: 'event-1',
      sequence: '1',
      eventType: 'task.running',
    }));
    expect(localStorage.getItem('ryanai:realtime-cursor:user-a:tasks.updates')).toBe('1');
    expect(state.cursor).toBe('1');
  });

  it('obtains a new one-time ticket for every reconnect and resumes from the latest cursor', async () => {
    auth.fetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ticket: 'a'.repeat(48) }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ticket: 'b'.repeat(48) }) });
    await mount();
    const first = MockWebSocket.instances[0];
    await act(async () => first.onopen?.(new Event('open')));
    await act(async () => first.onmessage?.({
      data: JSON.stringify({
        id: 'event-3',
        type: 'event',
        channel: 'tasks.updates',
        data: { sequence: '3', eventType: 'task.running', payload: {}, createdAt: '2026-12-05T00:00:00.000Z' },
      }),
    } as MessageEvent));

    await act(async () => first.onclose?.(new CloseEvent('close')));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await flushPromises();

    expect(auth.fetch).toHaveBeenCalledTimes(2);
    expect(MockWebSocket.instances).toHaveLength(2);
    const second = MockWebSocket.instances[1];
    expect(second.url).toBe('wss://api.example.test/ws?ticket=' + 'b'.repeat(48));
    await act(async () => second.onopen?.(new Event('open')));
    expect(JSON.parse(second.send.mock.calls[0][0]).data.afterSequence).toBe('3');
  });

  it('follows replay pages in sequence and persists each page cursor', async () => {
    await mount();
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onopen?.(new Event('open')));

    const replayResponse = (data: Record<string, unknown>) => ({
      data: JSON.stringify({ type: 'response', channel: 'subscribe', data }),
    }) as MessageEvent;

    await act(async () => socket.onmessage?.(replayResponse({
      replayed: 50,
      hasMore: true,
      nextCursor: '50',
    })));
    expect(state.cursor).toBe('50');
    expect(socket.send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(socket.send.mock.calls[1][0]).data.afterSequence).toBe('50');

    await act(async () => socket.onmessage?.(replayResponse({
      replayed: 13,
      hasMore: false,
      nextCursor: '63',
    })));
    expect(state.cursor).toBe('63');
    expect(localStorage.getItem('ryanai:realtime-cursor:user-a:tasks.updates')).toBe('63');
    expect(socket.send).toHaveBeenCalledTimes(2);
  });

  it('does not regress the cursor when a buffered live event precedes the final replay response', async () => {
    const onEvent = await mount();
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onopen?.(new Event('open')));

    await act(async () => socket.onmessage?.({
      data: JSON.stringify({
        id: 'event-9',
        type: 'event',
        channel: 'tasks.updates',
        data: {
          sequence: '9',
          eventType: 'task.running',
          payload: { taskId: 'task-9' },
          createdAt: '2026-12-05T00:00:00.000Z',
        },
      }),
    } as MessageEvent));

    // The server flushes buffered live events before sending the final
    // replay-page response, whose page cursor can therefore be older.
    await act(async () => socket.onmessage?.({
      data: JSON.stringify({
        type: 'response',
        channel: 'subscribe',
        data: { replayed: 1, hasMore: false, nextCursor: '8' },
      }),
    } as MessageEvent));

    expect(onEvent).toHaveBeenCalledOnce();
    expect(state.cursor).toBe('9');
    expect(localStorage.getItem('ryanai:realtime-cursor:user-a:tasks.updates')).toBe('9');
  });

  it('surfaces expired-cursor recovery and accepts a later resync after acknowledgement', async () => {
    await mount();
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onopen?.(new Event('open')));

    const expired = () => ({
      data: JSON.stringify({
        type: 'response',
        channel: 'subscribe',
        data: { cursorExpired: true, resyncRequired: true, nextCursor: '40' },
      }),
    }) as MessageEvent;

    await act(async () => socket.onmessage?.(expired()));
    expect(state.resyncRequired).toBe(true);
    expect(state.cursor).toBe('40');

    await act(async () => state.acknowledgeResync());
    expect(state.resyncRequired).toBe(false);

    await act(async () => socket.onmessage?.(expired()));
    expect(state.resyncRequired).toBe(true);
    expect(state.cursor).toBe('40');
  });

  it('preserves a pending resync signal across a successful WebSocket reconnect', async () => {
    await mount();
    const first = MockWebSocket.instances[0];
    await act(async () => first.onopen?.(new Event('open')));
    await act(async () => first.onmessage?.({
      data: JSON.stringify({
        type: 'error',
        error: { code: 'REPLAY_BACKLOG_EXCEEDED', message: 'Replay backlog exceeded.' },
      }),
    } as MessageEvent));
    expect(state.resyncRequired).toBe(true);

    await act(async () => first.onclose?.(new CloseEvent('close')));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await flushPromises();
    const second = MockWebSocket.instances[1];
    expect(second).toBeDefined();
    await act(async () => second.onopen?.(new Event('open')));

    expect(state.connected).toBe(true);
    expect(state.resyncRequired).toBe(true);
  });

  it('surfaces replay backlog exhaustion and clears it only when acknowledged', async () => {
    await mount();
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onopen?.(new Event('open')));

    await act(async () => socket.onmessage?.({
      data: JSON.stringify({
        type: 'error',
        error: { code: 'REPLAY_BACKLOG_EXCEEDED', message: 'Replay backlog exceeded.' },
      }),
    } as MessageEvent));

    expect(state.resyncRequired).toBe(true);
    await act(async () => state.acknowledgeResync());
    expect(state.resyncRequired).toBe(false);
  });

  it('keeps replay pagination, cursor monotonicity, and resync state coherent across reconnect', async () => {
    auth.fetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ticket: 'a'.repeat(48) }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ticket: 'b'.repeat(48) }) });
    const onEvent = await mount();
    const first = MockWebSocket.instances[0];
    await act(async () => first.onopen?.(new Event('open')));

    const response = (data: Record<string, unknown>) => ({
      data: JSON.stringify({ type: 'response', channel: 'subscribe', data }),
    }) as MessageEvent;

    // First replay page advances the durable cursor and requests page two.
    await act(async () => first.onmessage?.(response({
      replayed: 50,
      hasMore: true,
      nextCursor: '50',
    })));
    expect(state.cursor).toBe('50');
    expect(JSON.parse(first.send.mock.calls[1][0]).data.afterSequence).toBe('50');

    // Backlog exhaustion requires an authoritative refresh; reconnect alone
    // must not clear that requirement.
    await act(async () => first.onmessage?.({
      data: JSON.stringify({
        type: 'error',
        error: { code: 'REPLAY_BACKLOG_EXCEEDED', message: 'Replay backlog exceeded.' },
      }),
    } as MessageEvent));
    expect(state.resyncRequired).toBe(true);

    await act(async () => first.onclose?.(new CloseEvent('close')));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await flushPromises();
    const second = MockWebSocket.instances[1];
    expect(second).toBeDefined();
    await act(async () => second.onopen?.(new Event('open')));
    expect(state.resyncRequired).toBe(true);
    expect(JSON.parse(second.send.mock.calls[0][0]).data.afterSequence).toBe('50');

    // A buffered/live event may arrive before the final page response. The
    // older page cursor must never overwrite the newer durable event cursor.
    await act(async () => second.onmessage?.({
      data: JSON.stringify({
        id: 'event-51',
        type: 'event',
        channel: 'tasks.updates',
        data: {
          sequence: '51',
          eventType: 'task.running',
          payload: { taskId: 'task-51' },
          createdAt: '2026-12-05T00:00:00.000Z',
        },
      }),
    } as MessageEvent));
    await act(async () => second.onmessage?.(response({
      replayed: 1,
      hasMore: false,
      nextCursor: '50',
    })));

    expect(onEvent).toHaveBeenCalledOnce();
    expect(state.cursor).toBe('51');
    expect(localStorage.getItem('ryanai:realtime-cursor:user-a:tasks.updates')).toBe('51');
    expect(state.resyncRequired).toBe(true);

    await act(async () => state.acknowledgeResync());
    expect(state.resyncRequired).toBe(false);
  });

  it('switches cursor and resync state immediately when the account scope changes', async () => {
    localStorage.setItem('ryanai:realtime-cursor:user-a:tasks.updates', '8');
    localStorage.setItem('ryanai:realtime-cursor:user-b:tasks.updates', '22');
    const onEvent = vi.fn();
    await act(async () => root.render(<Probe onEvent={onEvent} />));
    await flushPromises();
    const first = MockWebSocket.instances[0];
    await act(async () => first.onopen?.(new Event('open')));
    await act(async () => first.onmessage?.({
      data: JSON.stringify({
        type: 'error',
        error: { code: 'REPLAY_BACKLOG_EXCEEDED', message: 'Replay backlog exceeded.' },
      }),
    } as MessageEvent));
    expect(state.cursor).toBe('8');
    expect(state.resyncRequired).toBe(true);

    await act(async () => root.render(<Probe onEvent={onEvent} scopeId="user-b" />));
    await flushPromises();

    expect(state.cursor).toBe('22');
    expect(state.resyncRequired).toBe(false);
    const second = MockWebSocket.instances[1];
    await act(async () => second.onopen?.(new Event('open')));
    expect(JSON.parse(second.send.mock.calls[0][0]).data.afterSequence).toBe('22');
  });

  it('does not open a socket when the ticket request resolves after unmount', async () => {
    let resolveTicket!: (value: { ok: boolean; json: () => Promise<{ ticket: string }> }) => void;
    auth.fetch.mockReturnValue(new Promise((resolve) => { resolveTicket = resolve; }));
    await act(async () => root.render(<Probe onEvent={vi.fn()} />));
    await act(async () => root.unmount());
    await act(async () => {
      resolveTicket({ ok: true, json: async () => ({ ticket: 'x'.repeat(48) }) });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(MockWebSocket.instances).toHaveLength(0);
  });
});
