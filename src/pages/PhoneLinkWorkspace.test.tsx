// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { DEFAULT_PHONELINK_SETTINGS } from '@/lib/settingsPreferences';
import PhoneLinkWorkspace from './PhoneLinkWorkspace';

vi.mock('@/lib/authenticatedFetch', () => ({ authenticatedFetch: vi.fn() }));
const qrFactory = vi.hoisted(() => vi.fn(() => Array.from({ length: 37 }, (_, y) => Array.from({ length: 37 }, (_, x) => (x + y) % 2 === 0))));

vi.mock('@/lib/phoneLinkQr', () => ({ createPhoneLinkQr: qrFactory }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const apiFetch = vi.mocked(authenticatedFetch);
let container: HTMLDivElement;
let root: Root;

function response(payload: unknown, ok = true) {
  return { ok, json: async () => payload } as Response;
}

async function mount(userId = 'phone-owner-a') {
  await act(async () => root.render(<PhoneLinkWorkspace userId={userId} settings={DEFAULT_PHONELINK_SETTINGS} />));
}

async function click(element: Element | null) {
  if (!element) throw new Error('Expected control was not found.');
  await act(async () => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));
}

beforeEach(() => {
  vi.clearAllMocks();
  qrFactory.mockImplementation(() => Array.from({ length: 37 }, (_, y) => Array.from({ length: 37 }, (_, x) => (x + y) % 2 === 0)));
  window.location.hash = '#/phonelink';
  apiFetch.mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === '/api/phonelink/devices') return response({ devices: [] });
    if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
    if (path === '/api/phonelink/events') return response({ events: [] });
    if (path === '/api/phonelink/pairings' && init?.method === 'POST') {
      return response({ pairingCode: 'PAIR-TEST-123', expiresAt: '2026-11-08T16:05:00.000Z' });
    }
    throw new Error('Unexpected PhoneLink request: ' + path);
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('PhoneLink account-scoped requests', () => {
  it('loads device, capability and inbox data using the signed-in account identity', async () => {
    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('No phones connected yet.'));
    expect(apiFetch).toHaveBeenCalledWith('/api/phonelink/devices', undefined, 'phone-owner-a');
    expect(apiFetch).toHaveBeenCalledWith('/api/phonelink/capabilities', undefined, 'phone-owner-a');
    expect(apiFetch).toHaveBeenCalledWith('/api/phonelink/events', undefined, 'phone-owner-a');
  });

  it('merges native device-token inbox events into the shared PhoneLink workspace and acknowledges them', async () => {
    Object.defineProperty(window, 'ReactNativeWebView', {
      configurable: true,
      value: { postMessage: () => undefined },
    });
    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('No phones connected yet.'));
    await act(async () => window.dispatchEvent(new CustomEvent('ryanai:phonelink:device-events', {
      detail: { paired: true, events: [{
        id: 'native-event-1',
        deviceId: '123e4567-e89b-42d3-a456-426614174000',
        eventType: 'comms.reviewed',
        title: 'Native inbox update',
        body: 'A reviewed RyanAI Comms update arrived through the device session.',
        createdAt: '2026-12-10T20:00:00.000Z',
      }] },
    })));
    await vi.waitFor(() => expect(container.textContent).toContain('Native inbox update'));
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Acknowledge event"]')).not.toBeNull());
    expect(container.textContent).toContain('New update');
    apiFetch.mockImplementation(async (input, init) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ events: [] });
      if (path === '/api/phonelink/devices/123e4567-e89b-42d3-a456-426614174000/events/native-event-1/ack' && init?.method === 'POST') return response({ success: true });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });
    await click(container.querySelector('button[aria-label="Acknowledge event"]'));
    await vi.waitFor(() => expect(container.textContent).toContain('Native inbox update'));
    expect(container.textContent).toContain('Acknowledged · retained in inbox history');
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/phonelink/devices/123e4567-e89b-42d3-a456-426614174000/events/native-event-1/ack',
      { method: 'POST' },
      'phone-owner-a',
    );
    delete (window as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('keeps a native inbox event that arrives while an older inbox snapshot is still in flight', async () => {
    let releaseInbox: () => void = () => undefined;
    const inboxSnapshotHeld = new Promise<void>(resolve => { releaseInbox = resolve; });
    apiFetch.mockImplementation(async (input) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') {
        await inboxSnapshotHeld;
        return response({ events: [] });
      }
      throw new Error('Unexpected PhoneLink request: ' + path);
    });
    Object.defineProperty(window, 'ReactNativeWebView', {
      configurable: true,
      value: { postMessage: () => undefined },
    });
    await mount('phone-owner-a');
    // The inbox request is deliberately held, so the empty-device state cannot render yet.
    // Wait until refresh has reached the held inbox request before injecting the native event.
    // The inbox snapshot is held, so the page stays in its loading state and "No phones connected yet." cannot
    // render until release. Wait for the held request to be issued instead.
    await vi.waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/api/phonelink/events', undefined, 'phone-owner-a'));
    await act(async () => window.dispatchEvent(new CustomEvent('ryanai:phonelink:device-events', {
      detail: { paired: true, events: [{
        id: 'native-event-2',
        deviceId: '123e4567-e89b-42d3-a456-426614174000',
        eventType: 'comms.reviewed',
        title: 'Native inbox update held in flight',
        body: 'Arrived while the inbox snapshot was still loading.',
        createdAt: '2026-12-10T20:00:00.000Z',
      }] },
    })));
    await act(async () => releaseInbox());
    await vi.waitFor(() => expect(container.textContent).toContain('Native inbox update held in flight'));
    delete (window as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('keeps expired inbox history visible without offering an invalid acknowledgement', async () => {
    apiFetch.mockImplementation(async (input) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ events: [{
        id: 'expired-event-1', deviceId: 'device-1', eventType: 'comms.delivery.updated',
        title: 'Older delivery update', body: 'This notification has expired.',
        createdAt: '2026-11-28T03:00:00.000Z', status: 'expired',
      }] });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });
    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('Older delivery update'));
    expect(container.textContent).toContain('Expired · retained in inbox history');
    expect(container.querySelector('button[aria-label="Acknowledge event"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Delete inbox event"]')).not.toBeNull();
  });

  it('shows inbox refresh failures without clearing the last known events or claiming the inbox is empty', async () => {
    apiFetch.mockImplementation(async (input) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ events: [{
        id: 'event-1',
        deviceId: 'device-1',
        eventType: 'comms',
        title: 'Dispatch update',
        body: 'A reviewed update is ready.',
        createdAt: '2026-11-28T03:00:00.000Z',
      }] });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });

    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('Dispatch update'));

    apiFetch.mockImplementation(async (input) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ error: 'Inbox service unavailable' }, false);
      throw new Error('Unexpected PhoneLink request: ' + path);
    });

    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Refresh')) ?? null);
    await vi.waitFor(() => expect(container.textContent).toContain('Inbox unavailable: Inbox service unavailable'));
    expect(container.textContent).toContain('Dispatch update');
    expect(container.textContent).not.toContain('No queued mobile updates.');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Inbox service unavailable');
  });

  it('blocks another pairing when five devices are already active and explains how to recover', async () => {
    apiFetch.mockImplementation(async (input) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: Array.from({ length: 5 }, (_, index) => ({
        id: `device-${index + 1}`, deviceName: `Phone ${index + 1}`, platform: 'android', capabilities: [], status: 'paired',
      })) });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ events: [] });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });

    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('Device limit reached (5/5).'));
    expect(container.textContent).toContain('Unlink an active device before pairing another phone.');
    expect(container.textContent).toContain('5/5 active');
    expect([...container.querySelectorAll('button')].some(button => button.textContent?.includes('Generate pairing QR'))).toBe(false);
    expect(apiFetch).not.toHaveBeenCalledWith('/api/phonelink/pairings', expect.anything(), 'phone-owner-a');
  });

  it('offers only backend-verified capabilities during device pairing', async () => {
    apiFetch.mockImplementation(async (input, init) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/events') return response({ events: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [
        { id: 'files.receive', label: 'Send files to RyanAI', state: 'storage_adapter_required', approval: 'per upload' },
        { id: 'voice.live', label: 'Live RyanAI voice session', state: 'available', approval: 'explicit start/stop per session' },
      ] });
      if (path === '/api/phonelink/pairings/claim' && init?.method === 'POST') return response({ exchangeCode: 'EXCHANGE-123' });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });

    window.location.hash = '#/phonelink/pair?code=PAIR-TEST-123';
    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('storage adapter required'));

    const unavailable = container.querySelector('[aria-label="Allow Send files to RyanAI"]') as HTMLInputElement;
    const available = container.querySelector('[aria-label="Allow Live RyanAI voice (foreground service)"]') as HTMLInputElement;
    expect(unavailable.disabled).toBe(true);
    expect(unavailable.checked).toBe(false);
    expect(available.disabled).toBe(false);
    expect(available.checked).toBe(false);

    await click(available);
    const form = container.querySelector('form');
    expect(form).not.toBeNull();
    await act(async () => form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));

    await vi.waitFor(() => expect(apiFetch).toHaveBeenCalledWith(
      '/api/phonelink/pairings/claim',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('"capabilities":["voice.live"]') }),
      'phone-owner-a',
    ));
  });

  it('announces the native bridge and requests an on-device QR scan', async () => {
    const messages: string[] = [];
    Object.defineProperty(window, 'ReactNativeWebView', {
      configurable: true,
      value: { postMessage: (message: string) => messages.push(message) },
    });
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '12345678-1234-4234-8234-123456789abc' });
    await mount();
    expect(messages.map(message => JSON.parse(message).type)).toContain('ready');
    await act(async () => window.dispatchEvent(new CustomEvent('ryanai:native-bridge-ready', { detail: { version: 1 } })));
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Scan QR with this phone')) ?? null);
    const scan = messages.map(message => JSON.parse(message)).find(message => message.type === 'phonelink.scan.request');
    expect(scan).toMatchObject({ channel: 'ryanai-native', version: 1, requestId: '12345678123442348234123456789abc' });
    await act(async () => window.dispatchEvent(new CustomEvent('ryanai:phonelink:scan-result', {
      detail: { requestId: scan.requestId, success: true, code: 'AbCdEf0123456789_-AbCd' },
    })));
    expect(window.location.hash).toContain('/p?code=AbCdEf0123456789_-AbCd');
    expect(window.location.hash).toContain('nativeRequestId=');
    expect((container.querySelector('input') as HTMLInputElement)?.value).toBe('AbCdEf0123456789_-AbCd');
    delete (window as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('hands the one-time exchange to Android and waits for secure-storage acknowledgement', async () => {
    const messages: string[] = [];
    Object.defineProperty(window, 'ReactNativeWebView', {
      configurable: true,
      value: { postMessage: (message: string) => messages.push(message) },
    });
    apiFetch.mockImplementation(async (input, init) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ events: [] });
      if (path === '/api/phonelink/pairings/claim' && init?.method === 'POST') return response({
        exchangeCode: 'AbCdEf0123456789_-AbCdEf0123456789',
        device: { id: '123e4567-e89b-42d3-a456-426614174000' },
      });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });
    window.location.hash = '#/p?code=AbCdEf0123456789_-AbCd&nativeRequestId=request_12345678';
    await mount();
    await act(async () => window.dispatchEvent(new CustomEvent('ryanai:native-bridge-ready', { detail: { version: 1 } })));
    const form = container.querySelector('form');
    await act(async () => form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(messages.map(message => JSON.parse(message).type)).toContain('phonelink.pair.complete'));
    const complete = messages.map(message => JSON.parse(message)).find(message => message.type === 'phonelink.pair.complete');
    expect(complete).toMatchObject({
      requestId: 'request_12345678',
      deviceId: '123e4567-e89b-42d3-a456-426614174000',
      exchangeCode: 'AbCdEf0123456789_-AbCdEf0123456789',
    });
    await act(async () => window.dispatchEvent(new CustomEvent('ryanai:phonelink:paired', {
      detail: { requestId: complete.requestId, deviceId: complete.deviceId, success: true },
    })));
    expect(container.textContent).toContain('securely paired');
    delete (window as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('shows a recoverable error and keeps the manual link when QR generation fails', async () => {
    qrFactory.mockImplementationOnce(() => { throw new Error('The PhoneLink pairing URL is too long for the QR payload.'); });
    await mount('phone-owner-a');
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Generate pairing QR')) ?? null);
    await vi.waitFor(() => expect(container.textContent).toContain('QR code unavailable'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('too long for the QR payload');
    expect(container.querySelector('svg[aria-label="PhoneLink pairing QR code"]')).toBeNull();
    expect(container.textContent).toContain('PAIR-TEST-123');
    expect(container.textContent).toContain('Copy pairing link');
  });

  it('renders a QR only when the encoder returns a valid 37 by 37 matrix', async () => {
    await mount('phone-owner-a');
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Generate pairing QR')) ?? null);
    await vi.waitFor(() => expect(container.querySelector('svg[aria-label="PhoneLink pairing QR code"]')).not.toBeNull());
    expect(container.querySelectorAll('svg[aria-label="PhoneLink pairing QR code"] rect').length).toBeGreaterThan(1);
  });

  it('rejects malformed QR encoder output instead of rendering a blank code', async () => {
    qrFactory.mockImplementationOnce(() => [[true, false]]);
    await mount('phone-owner-a');
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Generate pairing QR')) ?? null);
    await vi.waitFor(() => expect(container.textContent).toContain('QR code unavailable'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('invalid matrix');
    expect(container.querySelector('svg[aria-label="PhoneLink pairing QR code"]')).toBeNull();
  });

  it('scopes pairing-code creation to the same signed-in account', async () => {
    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('No phones connected yet.'));
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Generate pairing QR')) ?? null);
    await vi.waitFor(() => expect(apiFetch).toHaveBeenCalledWith(
      '/api/phonelink/pairings',
      expect.objectContaining({ method: 'POST' }),
      'phone-owner-a',
    ));
    expect(container.textContent).toContain('PAIR-TEST-123');
  });
  it('clears the previous account device and inbox snapshot before loading a new account', async () => {
    apiFetch.mockImplementation(async (input, _init, ownerId) => {
      const path = String(input);
      if (path === '/api/phonelink/devices') return response({ devices: [{ id: ownerId === 'phone-owner-a' ? 'device-a' : 'device-b', deviceName: ownerId === 'phone-owner-a' ? 'Owner A phone' : 'Owner B phone', status: 'active', platform: 'android', capabilities: [] }] });
      if (path === '/api/phonelink/capabilities') return response({ capabilities: [] });
      if (path === '/api/phonelink/events') return response({ events: [{ id: ownerId === 'phone-owner-a' ? 'event-a' : 'event-b', deviceId: ownerId === 'phone-owner-a' ? 'device-a' : 'device-b', eventType: 'comms', title: ownerId === 'phone-owner-a' ? 'Owner A private update' : 'Owner B update', body: 'Account-scoped event', createdAt: '2026-11-28T03:00:00.000Z' }] });
      throw new Error('Unexpected PhoneLink request: ' + path);
    });

    await mount('phone-owner-a');
    await vi.waitFor(() => expect(container.textContent).toContain('Owner A private update'));

    await act(async () => root.render(<PhoneLinkWorkspace userId="phone-owner-b" settings={DEFAULT_PHONELINK_SETTINGS} />));
    await vi.waitFor(() => expect(container.textContent).toContain('Owner B update'));
    expect(container.textContent).not.toContain('Owner A private update');
    expect(apiFetch).toHaveBeenCalledWith('/api/phonelink/events', undefined, 'phone-owner-b');
  });

});
