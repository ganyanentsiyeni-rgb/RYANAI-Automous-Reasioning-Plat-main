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
  ownerUserId: 'owner-1',
  reviewerUserId: 'reviewer-1',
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
  // Keep expiry assertions deterministic across runner clocks and time zones.
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-24T12:00:00.000Z'));
  api.authenticatedFetch.mockResolvedValue(response({ gates: [pending] }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function render(userId = 'owner-1') {
  await act(async () => root.render(<HumanGateDesk userId={userId} />));
  await act(async () => vi.waitFor(() => expect(container.textContent).toContain('comms.outbound.send')));
}

describe('Human Approval desk', () => {
  it('allows only the assigned reviewer to submit the review decision', async () => {
    await render('reviewer-1');
    expect(container.textContent).toContain('Accept for approval');
    expect(container.textContent).not.toContain('Approve</button>');
    api.authenticatedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/review')) {
        expect(JSON.parse(String(init?.body))).toEqual({ decision: 'accept' });
        return response({ gate: { ...pending, status: 'reviewed' } });
      }
      return response({ gates: [{ ...pending, status: 'reviewed', reviews: [{ decision: 'accept_for_approval', createdAt: pending.createdAt }] }] });
    });
    const accept = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Accept for approval'));
    expect(accept).toBeTruthy();
    await act(async () => accept?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('Review accepted.')));
    expect(container.textContent).not.toContain('Approve</button>');
    expect(api.authenticatedFetch).toHaveBeenCalledWith('/api/human-gates/gate-0001/review', expect.objectContaining({ method: 'POST' }));
  });

  it('explains that an approved plugin gate is consumed by the server gateway, not dispatched by the desk', async () => {
    const pluginGate = {
      ...pending,
      scope: 'plugin',
      action: 'plugin.execute',
      status: 'approved',
      binding: {
        kind: 'plugin',
        provider_id: 'google-calendar',
        capability_id: 'events.write',
        connection_id: 'connection-0001',
        payload_hash: 'a'.repeat(64),
      },
      reviews: [{ decision: 'accept_for_approval', createdAt: pending.createdAt }],
      approvals: [{ decision: 'approve', createdAt: pending.createdAt }],
    };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [pluginGate] }));
    await act(async () => root.render(<HumanGateDesk userId="owner-1" />));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('plugin.execute')));
    expect(container.querySelector('[data-plugin-human-gate="true"]')?.textContent).toContain('Approval does not execute the plugin');
    expect(container.textContent).toContain('Approved · awaiting the separately authorized plugin execution request.');
    expect(container.textContent).not.toContain('Dispatch through Comms');
  });

  it('does not display success or mutate the queue when the server rejects a decision', async () => {
    await render('reviewer-1');
    api.authenticatedFetch.mockResolvedValue(response({ error: 'HumanGate is expired.' }, false));
    const accept = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Accept for approval'));
    await act(async () => accept?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(container.textContent).toContain('HumanGate is expired.');
    expect(container.textContent).not.toContain('Review accepted.');
    expect(container.textContent).toContain('pending review');
  });

  it('lets the owner assign a separate reviewer but does not let the owner review', async () => {
    const unassigned = { ...pending, reviewerUserId: null };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [unassigned] }));
    await render('owner-1');
    expect(container.textContent).toContain('Independent reviewer email');
    expect(container.textContent).not.toContain('Accept for approval');
    api.authenticatedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/reviewer')) {
        expect(JSON.parse(String(init?.body))).toEqual({ reviewerEmail: 'reviewer@example.com' });
        return response({ gate: { ...unassigned, reviewerUserId: 'reviewer-1' } });
      }
      return response({ gates: [{ ...pending }] });
    });
    const email = container.querySelector('input[type="email"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(email, 'reviewer@example.com');
      email.dispatchEvent(new Event('input', { bubbles: true }));
      email.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const assign = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Assign reviewer'));
    expect(assign).toBeTruthy();
    await act(async () => assign?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('Independent reviewer assigned')));
    expect(api.authenticatedFetch).toHaveBeenCalledWith('/api/human-gates/gate-0001/reviewer', expect.objectContaining({ method: 'POST' }));
  });

  it('shows approval controls to the owner after a separate reviewer accepts', async () => {
    const reviewed = { ...pending, status: 'reviewed', reviews: [{ decision: 'accept_for_approval', createdAt: pending.createdAt }] };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [reviewed] }));
    await render('owner-1');
    expect(container.textContent).toContain('Approve');
    expect(container.textContent).not.toContain('Accept for approval');
  });

  it('does not show decision controls for expired requests', async () => {
    api.authenticatedFetch.mockResolvedValue(response({ gates: [{ ...pending, expiresAt: '2020-01-01T00:00:00.000Z' }] }));
    await render();
    expect(container.textContent).toContain('Expired request');
    expect(container.textContent).not.toContain('Accept for approval');
  });

  it('dispatches an approved Comms gate only through the authenticated Comms route', async () => {
    const approved = {
      ...pending,
      requesterKind: 'human',
      requesterAgentRunId: null,
      status: 'approved',
      binding: {
        ...pending.binding,
        comms_approval_id: 'approval-0001',
        message: 'Owner-approved message',
        idempotency_key: 'human-gate-dispatch-0001',
        attachment_ids: [],
      },
      approvals: [{ decision: 'approve', createdAt: pending.createdAt }],
    };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [approved] }));
    await render();
    expect(container.textContent).toContain('Dispatch through Comms');
    api.authenticatedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/comms/send') {
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({
          channel: 'whatsapp',
          recipient: '+27110000000',
          message: 'Owner-approved message',
          approvalId: 'approval-0001',
          agentRunId: 'run-0001',
          idempotencyKey: 'human-gate-dispatch-0001',
        });
        return response({ success: true, status: 'accepted_by_provider' });
      }
      return response({ gates: [approved] });
    });
    const dispatch = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Dispatch through Comms'));
    expect(dispatch).toBeTruthy();
    await act(async () => dispatch?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('Comms dispatch accepted')));
    expect(api.authenticatedFetch).toHaveBeenCalledWith('/api/comms/send', expect.objectContaining({ method: 'POST' }));
  });

  it('keeps the owner dispatch action available for an approved PA Agent Comms request', async () => {
    const approved = {
      ...pending,
      status: 'approved',
      binding: {
        ...pending.binding,
        comms_approval_id: 'approval-0001',
        message: 'Owner-approved message',
        idempotency_key: 'pa-human-gate-dispatch-0001',
        attachment_ids: [],
      },
    };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [approved] }));
    await render();
    expect(container.textContent).toContain('Dispatch through Comms');
  });

  it('does not claim a Comms dispatch succeeded when the Comms route rejects it', async () => {
    const approved = {
      ...pending,
      requesterKind: 'human',
      requesterAgentRunId: null,
      status: 'approved',
      binding: {
        ...pending.binding,
        comms_approval_id: 'approval-0001',
        message: 'Owner-approved message',
        idempotency_key: 'human-gate-dispatch-0001',
        attachment_ids: [],
      },
    };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [approved] }));
    await render();
    api.authenticatedFetch.mockResolvedValue(response({ success: false, error: 'Verified destination revoked.' }, false));
    const dispatch = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Dispatch through Comms'));
    await act(async () => dispatch?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(container.textContent).toContain('Verified destination revoked.');
    expect(container.textContent).not.toContain('Comms dispatch accepted');
  });

  it('filters the queue by scope and searchable AgentRun identity', async () => {
    const engineering = { ...pending, id: 'gate-engineering', scope: 'engineering', action: 'engineering.merge' };
    api.authenticatedFetch.mockResolvedValue(response({ gates: [pending, engineering] }));
    await act(async () => root.render(<HumanGateDesk userId="owner-1" />));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('engineering.merge')));
    const scope = container.querySelector('#human-gate-scope') as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(scope, 'engineering');
      scope.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('engineering.merge');
    expect(container.textContent).not.toContain('comms.outbound.send');
    const all = container.querySelector('#human-gate-scope') as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(all, 'all');
      all.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const search = container.querySelector('#human-gate-search') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(search, 'run-0001');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      search.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('comms.outbound.send');
    expect(container.textContent).not.toContain('engineering.merge');
  });

  it('submits optional decision rationale and renders the audit timeline', async () => {
    await render('reviewer-1');
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(textarea, 'Reviewed payload and destination evidence.');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    api.authenticatedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/review')) {
        expect(JSON.parse(String(init?.body))).toEqual({
          decision: 'accept',
          note: 'Reviewed payload and destination evidence.',
        });
        return response({ gate: { ...pending, status: 'reviewed' } });
      }
      return response({ gates: [{
        ...pending,
        status: 'reviewed',
        reviews: [{ decision: 'accept_for_approval', note: 'Reviewed payload and destination evidence.', createdAt: pending.createdAt }],
        events: [{ eventType: 'review_decided', createdAt: pending.createdAt }],
      }] });
    });
    const accept = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Accept for approval'));
    await act(async () => accept?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain('Review accepted.')));
    expect(container.textContent).toContain('Reviewed payload and destination evidence.');
    expect(container.textContent).toContain('Full audit timeline (1 events)');
  });

});
