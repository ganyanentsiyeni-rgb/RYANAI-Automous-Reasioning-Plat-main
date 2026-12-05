import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../lib/apiBaseUrl';
import { authenticatedFetch } from '../lib/authenticatedFetch';

export interface DurableRealtimeEvent {
  id: string;
  channel: string;
  sequence: string;
  eventType: string;
  payload: unknown;
  createdAt: string;
}

interface ReplayResponse {
  subscribed?: string;
  replayed?: number;
  hasMore?: boolean;
  nextCursor?: string;
  cursorExpired?: boolean;
  resyncRequired?: boolean;
}

interface ServerMessage {
  id?: string;
  type?: string;
  channel?: string;
  data?: unknown;
  error?: { code?: string; message?: string };
}

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const normalizedAttempt = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1;
  const baseDelay = Math.min(15_000, 500 * 2 ** Math.min(5, normalizedAttempt - 1));
  const jitter = Math.floor(baseDelay * 0.25 * Math.min(0.999999, Math.max(0, random())));
  return baseDelay + jitter;
}

export function websocketUrl(baseUrl?: string, ticket?: string): string {
  const base = baseUrl || API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : '');
  if (!base) throw new Error('Realtime WebSocket base URL is not available in this runtime.');
  const url = new URL('/ws', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (ticket) url.searchParams.set('ticket', ticket);
  return url.toString();
}

export function canonicalCursor(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) return null;
  return value;
}

export function cursorKey(channel: string, scopeId?: string): string {
  const scope = scopeId ? `${encodeURIComponent(scopeId)}:` : '';
  return `ryanai:realtime-cursor:${scope}${channel}`;
}

export interface UseRealtimeEventsResult {
  connected: boolean;
  resyncRequired: boolean;
  cursor: string;
  acknowledgeResync: () => void;
}

export function useRealtimeEvents(
  channel: string,
  onEvent: (event: DurableRealtimeEvent) => void,
  enabled = true,
  baseUrl?: string,
  scopeId?: string,
): UseRealtimeEventsResult {
  const [connected, setConnected] = useState(false);
  const [resyncRequired, setResyncRequired] = useState(false);
  const [cursor, setCursor] = useState('0');
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const connectionStableTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stoppedRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const onEventRef = useRef(onEvent);
  const cursorRef = useRef('0');

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  const setCursorValue = useCallback((value: unknown, allowRegression = false) => {
    const next = canonicalCursor(value);
    if (next === null) return;
    const current = canonicalCursor(cursorRef.current);
    if (!allowRegression && current !== null && BigInt(next) < BigInt(current)) return;
    cursorRef.current = next;
    setCursor(next);
    try {
      localStorage.setItem(cursorKey(channel, scopeId), next);
    } catch {
      // Browser storage is optional; durable replay remains authoritative.
    }
  }, [channel, scopeId]);

  const subscribe = useCallback((socket: WebSocket, afterSequence: string) => {
    socket.send(JSON.stringify({
      id: crypto.randomUUID(),
      type: 'request',
      channel: 'subscribe',
      data: { channel, afterSequence },
    }));
  }, [channel]);

  useEffect(() => {
    if (!enabled || !channel) return;

    stoppedRef.current = false;
    let initialCursor: string;
    try {
      initialCursor = canonicalCursor(localStorage.getItem(cursorKey(channel, scopeId))) ?? '0';
    } catch {
      initialCursor = '0';
    }
    cursorRef.current = initialCursor;
    setCursor(initialCursor);
    setResyncRequired(false);

    const scheduleReconnect = () => {
      if (stoppedRef.current) return;
      reconnectAttemptRef.current += 1;
      reconnectTimerRef.current = setTimeout(() => { void connect(); }, reconnectDelay(reconnectAttemptRef.current));
    };

    const connect = async () => {
      if (stoppedRef.current) return;
      let socket: WebSocket;
      try {
        // Browser WebSocket APIs cannot attach Authorization headers. Obtain a
        // short-lived, one-time ticket over the normal authenticated HTTPS path.
        const ticketResponse = await authenticatedFetch('/api/v1/realtime/events-ticket', { method: 'POST' });
        if (!ticketResponse.ok) throw new Error(`Realtime ticket request failed (${ticketResponse.status}).`);
        const ticketPayload = await ticketResponse.json() as { ticket?: unknown };
        if (typeof ticketPayload.ticket !== 'string' || !/^[A-Za-z0-9_-]{40,}$/.test(ticketPayload.ticket)) {
          throw new Error('Realtime ticket response was invalid.');
        }
        if (stoppedRef.current) return;
        socket = new WebSocket(websocketUrl(baseUrl, ticketPayload.ticket));
        socketRef.current = socket;
      } catch {
        setConnected(false);
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        if (stoppedRef.current) {
          socket.close();
          return;
        }
        setConnected(true);
        // Reconnecting restores transport only; a pending resync remains
        // until the consumer refreshes authoritative state and acknowledges it.
        if (connectionStableTimerRef.current) clearTimeout(connectionStableTimerRef.current);
        connectionStableTimerRef.current = setTimeout(() => {
          reconnectAttemptRef.current = 0;
          connectionStableTimerRef.current = undefined;
        }, 30_000);
        subscribe(socket, cursorRef.current);
      };

      socket.onmessage = (event) => {
        if (stoppedRef.current) return;
        let message: ServerMessage;
        try {
          message = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        if (message.type === 'event' && message.channel === channel && message.data && typeof message.data === 'object') {
          const data = message.data as Record<string, unknown>;
          const sequence = canonicalCursor(data.sequence);
          if (!sequence || typeof message.id !== 'string' || typeof data.eventType !== 'string' || typeof data.createdAt !== 'string') return;
          let isNew: boolean;
          try {
            isNew = BigInt(sequence) > BigInt(cursorRef.current);
          } catch {
            isNew = false;
          }
          if (!isNew) return;
          setCursorValue(sequence);
          onEventRef.current({
            id: message.id,
            channel,
            sequence,
            eventType: data.eventType,
            payload: data.payload,
            createdAt: data.createdAt,
          });
          return;
        }

        if (message.type === 'response' && message.channel === 'subscribe' && message.data && typeof message.data === 'object') {
          const response = message.data as ReplayResponse;
          if (response.cursorExpired || response.resyncRequired) {
            setResyncRequired(true);
            // Expired-cursor recovery is the one intentional path that may
            // reset the local cursor to a server-provided resync position.
            setCursorValue(response.nextCursor ?? '0', true);
            return;
          }
          if (response.nextCursor !== undefined) setCursorValue(response.nextCursor);
          if (response.hasMore) subscribe(socket, canonicalCursor(response.nextCursor) ?? cursorRef.current);
          return;
        }

        if (message.type === 'error' && message.error?.code === 'REPLAY_BACKLOG_EXCEEDED') {
          setResyncRequired(true);
        }
      };

      socket.onerror = () => socket.close();
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        setConnected(false);
        if (connectionStableTimerRef.current) clearTimeout(connectionStableTimerRef.current);
        connectionStableTimerRef.current = undefined;
        scheduleReconnect();
      };
    };

    void connect();

    return () => {
      stoppedRef.current = true;
      setConnected(false);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = undefined;
      if (connectionStableTimerRef.current) clearTimeout(connectionStableTimerRef.current);
      connectionStableTimerRef.current = undefined;
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [baseUrl, channel, enabled, scopeId, setCursorValue, subscribe]);

  const acknowledgeResync = useCallback(() => {
    setResyncRequired(false);
  }, []);

  return { connected, resyncRequired, cursor, acknowledgeResync };
}
