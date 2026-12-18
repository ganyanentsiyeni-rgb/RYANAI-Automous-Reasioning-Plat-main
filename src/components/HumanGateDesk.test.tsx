// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HumanGateDesk from './HumanGateDesk';

const api = vi.hoisted(() => ({ authenticatedFetch: vi.fn() }));
vi.mock('@/lib/authenticatedFetch', () => ({ authenticatedFetch: api.authenticatedFetch }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const pending = {
  id: 'gate-0001',
  scope: 'comms',
  action: 'comms.outbound.send',
  status: 'pending_review',
  binding: { kind: 'comms', channel: 'whatsapp', recipient: '+27110000000', payload_hash: 'a'.repeat(64), agent_run_id: 'run-0001' },
  bindingHash: 'b'.repeat(64),
  createdAt: '2026-12-18T10:00:00.000Z',
  expiresAt: '2027-01-18T10:00:00.000Z',
  requesterKind: 'agent',
  requesterAgentRunId: 'run-0001',
  reviews: [],
  approvals: [],
  events: [],
};

function response(body: unknown, ok = true) {
  return { ok, json: async () => body };
}
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  api.authenticatedFetch.mockResolvedValue(response({ gates: [pending] }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => root.render(<HumanGateDesk userId="owner-1" />));
  await act(async () => vi.waitFor(() => expect(container.textContent).toContain('comms.outbound.send')));
}

describe('Human Approval desk', () => {
  it('loads owner-scoped requests and keeps review separate from approval', async () => {
    await render();
    expect(container.textContent).toContain('Accept for approval');
    expect(container.textContent).not.toContain('Approve</button>');
    api.authenticatedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/review')) {
        expect(JSON.parse(String(init?.body))).toEqual({ decision: 'accept' });
        return response({ gate: { ...pending, status: 'reviewed' } });
      }
      return response({ gates: [{ ...pending, status: 'reviewed', reviews: [{ decision: 'accept', createdAt: pending.createdAt }] }] });
    });
    const accept = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Accept for approval'));
    expect(accept).toBeTruthy();
    await act(async () => accept?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('Approve')));
    expect(api.authenticatedFetch).toHaveBeenCalledWith('/api/human-gates/gate-0001/review', expect.objectContaining({ method: 'POST' }));
  });

  it('does not display success or mutate the queue when the server rejects a decision', async () => {
    await render();
    api.authenticatedFetch.mockResolvedValue(response({ error: 'HumanGate is expired.' }, false));
    const accept = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Accept for approval'));
    await act(async () => accept?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(container.textContent).toContain('HumanGate is expired.');
    expect(container.textContent).not.toContain('Review accepted.');
    expect(container.textContent).toContain('pending review');
  });

  it('does not show decision controls for expired requests', async () => {
    api.authenticatedFetch.mockResolvedValue(response({ gates: [{ ...pending, expiresAt: '2020-01-01T00:00:00.000Z' }] }));
    await render();
    expect(container.textContent).toContain('Expired request');
    expect(container.textContent).not.toContain('Accept for approval');
  });
});
