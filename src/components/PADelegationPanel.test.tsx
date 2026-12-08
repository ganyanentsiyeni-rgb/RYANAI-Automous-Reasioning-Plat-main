// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PADelegationPanel from './PADelegationPanel';

const api = vi.hoisted(() => ({ authenticatedFetch: vi.fn() }));
const operations = vi.hoisted(() => ({ createPADelegation: vi.fn() }));
vi.mock('@/lib/authenticatedFetch', () => ({ authenticatedFetch: api.authenticatedFetch }));
vi.mock('@/hooks/useRyanOperations', () => ({ useRyanOperations: () => operations }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;
const response = (delegations: Array<{ id: string; objective: string; status: string; requestedCapabilities: string[]; createdAt: string }>) => ({
  ok: true, json: async () => ({ delegations }),
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};
const item = (id: string, objective: string) => ({
  id, objective, status: 'queued', requestedCapabilities: ['repository.inspect'], createdAt: '2026-11-29T10:00:00.000Z',
});

beforeEach(() => {
  vi.clearAllMocks();
  api.authenticatedFetch.mockResolvedValue(response([]));
  operations.createPADelegation.mockResolvedValue({ success: true, delegationId: 'd1', taskId: 't1', status: 'pending_approval' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('PA capability availability', () => {
  it('disables capabilities without a worker handler or approved deployment path', async () => {
    await act(async () => root.render(<PADelegationPanel mode="shared" />));
    const pendingLabels = [...container.querySelectorAll('label')].filter(label =>
      /Worker handler pending|Isolated runner pending|Netlify-specific release integration/.test(label.textContent || ''));
    expect(pendingLabels).toHaveLength(4);
    for (const label of pendingLabels) expect(label.querySelector('input')?.disabled).toBe(true);
    expect(container.textContent).not.toContain('Render, Railway and Vercel');
  });
});

describe('PA delegation refresh lifecycle', () => {
  it('aborts the active history request when the panel unmounts', async () => {
    const pending = deferred<Awaited<ReturnType<typeof response>>>();
    api.authenticatedFetch.mockReturnValue(pending.promise);
    await act(async () => root.render(<PADelegationPanel mode="shared" />));
    const signal = api.authenticatedFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => root.unmount());
    expect(signal.aborted).toBe(true);
    pending.resolve(response([]));
  });

  it('ignores an older refresh response after a newer refresh has started', async () => {
    const first = deferred<Awaited<ReturnType<typeof response>>>();
    const second = deferred<Awaited<ReturnType<typeof response>>>();
    api.authenticatedFetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await act(async () => root.render(<PADelegationPanel mode="shared" />));
    const refresh = [...container.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === 'Refresh PA Agent handoffs');
    if (!refresh) throw new Error('Refresh control not found');
    await act(async () => refresh.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => second.resolve(response([item('newer', 'Newest confirmed handoff')])));
    expect(container.textContent).toContain('Newest confirmed handoff');
    await act(async () => first.resolve(response([item('older', 'Stale handoff response')])));
    expect(container.textContent).toContain('Newest confirmed handoff');
    expect(container.textContent).not.toContain('Stale handoff response');
  });
});
