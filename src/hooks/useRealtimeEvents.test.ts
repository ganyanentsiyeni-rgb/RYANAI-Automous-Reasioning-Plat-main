import { describe, expect, it } from 'vitest';
import { canonicalCursor, cursorKey, reconnectDelay, websocketUrl } from './useRealtimeEvents';

describe('useRealtimeEvents cursor protocol', () => {
  it('accepts canonical decimal strings beyond JavaScript safe integer range', () => {
    expect(canonicalCursor('900719925474099312345')).toBe('900719925474099312345');
  });

  it('accepts safe numeric cursors and rejects unsafe or malformed values', () => {
    expect(canonicalCursor(42)).toBe('42');
    expect(canonicalCursor(Number.MAX_SAFE_INTEGER)).toBe(String(Number.MAX_SAFE_INTEGER));
    expect(canonicalCursor(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
    expect(canonicalCursor('-1')).toBeNull();
    expect(canonicalCursor('01')).toBeNull();
    expect(canonicalCursor('1.5')).toBeNull();
    expect(canonicalCursor(null)).toBeNull();
  });

  it('keeps cursor storage names channel-scoped', () => {
    expect(cursorKey('tasks.updates')).toBe('ryanai:realtime-cursor:tasks.updates');
    expect(cursorKey('comms.inbox')).not.toBe(cursorKey('tasks.updates'));
  });

  it('isolates durable replay cursors between authenticated accounts', () => {
    expect(cursorKey('tasks.updates', 'user-a')).toBe('ryanai:realtime-cursor:user-a:tasks.updates');
    expect(cursorKey('tasks.updates', 'user-b')).not.toBe(cursorKey('tasks.updates', 'user-a'));
  });
});


describe('useRealtimeEvents reconnect backoff', () => {
  it('uses bounded exponential retry delays with deterministic positive jitter', () => {
    expect(reconnectDelay(1, () => 0)).toBe(500);
    expect(reconnectDelay(2, () => 0)).toBe(1000);
    expect(reconnectDelay(3, () => 0.5)).toBe(2250);
    expect(reconnectDelay(6, () => 0)).toBe(15000);
    expect(reconnectDelay(100, () => 0.999999)).toBeLessThanOrEqual(18749);
  });

  it('normalizes invalid retry attempts and jitter values safely', () => {
    expect(reconnectDelay(0, () => -1)).toBe(500);
    expect(reconnectDelay(Number.NaN, () => 2)).toBe(624);
  });
});

describe('useRealtimeEvents WebSocket URL resolution', () => {
  it('converts configured HTTPS API origins to secure WebSocket URLs', () => {
    expect(websocketUrl('https://api.example.test')).toBe('wss://api.example.test/ws');
  });

  it('converts configured HTTP API origins to WebSocket URLs', () => {
    expect(websocketUrl('http://localhost:3001')).toBe('ws://localhost:3001/ws');
  });

  it('attaches the short-lived ticket without changing the configured WebSocket origin', () => {
    expect(websocketUrl('https://api.example.test', 'opaque-ticket')).toBe('wss://api.example.test/ws?ticket=opaque-ticket');
  });

  it('rejects missing runtime origins instead of falling back to loopback', () => {
    expect(() => websocketUrl('')).toThrow('Realtime WebSocket base URL is not available');
  });
});
