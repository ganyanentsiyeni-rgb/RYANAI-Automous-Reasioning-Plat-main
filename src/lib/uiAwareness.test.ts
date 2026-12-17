// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getRyanAiCollaborationEvents, getRyanAiUiContext, getRyanAiUiPlatform,
  installRyanAiUiObserver, publishRyanAiCollaborationEvent, publishRyanAiUiContext,
  scanRyanAiUiControls, subscribeRyanAiUiContext, getRyanAiReasoningUiContext,
} from './uiAwareness';

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('RyanAI shared UI awareness', () => {
  it('distinguishes Web, Desktop and Android WebView shells', () => {
    expect(getRyanAiUiPlatform('Mozilla/5.0 Chrome/120 Safari/537.36')).toBe('web');
    expect(getRyanAiUiPlatform('Mozilla/5.0 (Windows NT 10.0)')).toBe('web');
    expect(getRyanAiUiPlatform('Mozilla/5.0 (Linux; Android 14; Pixel; wv) AppleWebKit/537.36')).toBe('android');
    expect(getRyanAiUiPlatform('Mozilla/5.0', true)).toBe('desktop');
  });
  it('maps accessible controls without reading typed or selected values', () => {
    document.body.innerHTML = '<button aria-label="Refresh status">Refresh</button><a href="#/comms?tab=messages">Open Comms</a><label for="recipient">Recipient</label><input id="recipient" value="private@example.com" /><select aria-label="Workspace"><option selected>Comms</option></select><button hidden>Hidden action</button>';
    const controls = scanRyanAiUiControls();
    expect(controls).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'button', label: 'Refresh status' }),
      expect.objectContaining({ kind: 'link', label: 'Open Comms', destination: '/#/comms' }),
      expect.objectContaining({ kind: 'input', label: 'Recipient' }),
      expect.objectContaining({ kind: 'select', label: 'Workspace' }),
    ]));
    expect(JSON.stringify(controls)).not.toContain('private@example.com');
    expect(JSON.stringify(controls)).not.toContain('Hidden action');
  });
  it('publishes route context and observes interactions without collecting form values', () => {
    document.body.innerHTML = '<button aria-label="Run diagnostics">Run</button><input aria-label="Search" value="secret query" />';
    const stop = installRyanAiUiObserver();
    const received = vi.fn();
    const unsubscribe = subscribeRyanAiUiContext(received);
    publishRyanAiUiContext({ id: 'operations', label: 'Operations', path: '/operations' }, 'web');
    document.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const context = getRyanAiUiContext();
    expect(context.routeId).toBe('operations');
    expect(context.lastInteraction).toMatchObject({ kind: 'activate', controlKind: 'button', label: 'Run diagnostics' });
    expect(JSON.stringify(context)).not.toContain('secret query');
    expect(received).toHaveBeenCalled();
    unsubscribe(); stop();
  });
  it('shares normalized collaboration events and clamps confidence', () => {
    const event = publishRyanAiCollaborationEvent({ collaborator: 'pa-agent', phase: 'verification', summary: '  Verified task receipt  ', confidence: 1.4, id: 'event-test' });
    expect(event).toMatchObject({ id: 'event-test', summary: 'Verified task receipt', confidence: 1 });
    expect(getRyanAiCollaborationEvents().at(-1)).toEqual(event);
  });
});

describe('reasoning UI context snapshot', () => {
  it('limits the control inventory and includes labels but no user-entered values', () => {
    document.body.innerHTML = Array.from({ length: 45 }, (_, index) =>
      `<button aria-label="Action ${index}">Run</button>`,
    ).join('') + '<input aria-label="Private search" value="do not transmit" />';
    publishRyanAiUiContext({ id: 'workspace', label: 'Workspace', path: '/workspace' }, 'desktop');
    const snapshot = getRyanAiReasoningUiContext();
    expect(snapshot.controls).toHaveLength(40);
    expect(snapshot.controls[0]).toMatchObject({ kind: 'button', label: 'Action 0' });
    expect(JSON.stringify(snapshot)).not.toContain('do not transmit');
  });
});
