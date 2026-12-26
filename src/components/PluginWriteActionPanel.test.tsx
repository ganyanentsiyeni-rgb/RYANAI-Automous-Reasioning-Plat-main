// @vitest-environment happy-dom
import { webcrypto } from 'node:crypto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PluginWriteActionPanel from './PluginWriteActionPanel';

const api = vi.hoisted(() => ({ authenticatedFetch: vi.fn() }));
vi.mock('@/lib/authenticatedFetch', () => ({ authenticatedFetch: api.authenticatedFetch }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const CONNECTION_ID = '123e4567-e89b-42d3-a456-426614174000';
const GATE_ID = '223e4567-e89b-42d3-a456-426614174000';
let container: HTMLDivElement;
let root: Root;

async function mount(providerId = 'gmail', capabilities = [{ id: 'messages.send', risk: 'outbound' as const, requiresHumanApproval: true }]) {
  await act(async () => root.render(
    <PluginWriteActionPanel
      userId="owner-1"
      pluginId={providerId}
      providerId={providerId}
      connectionId={CONNECTION_ID}
      enabled
      capabilities={capabilities}
    />,
  ));
}

async function click(element: Element | null) {
  if (!element) throw new Error('Control not found');
  await act(async () => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));
}

async function change(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('PluginWriteActionPanel', () => {
  it('creates a payload-bound HumanGate, waits for approval, then executes once', async () => {
    let binding: Record<string, unknown> | null = null;
    let executed = false;
    api.authenticatedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/human-gates' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { scope: string; action: string; binding: Record<string, unknown> };
        binding = body.binding;
        return { ok: true, json: async () => ({ gate: { id: GATE_ID, status: 'pending_review', binding } }) };
      }
      if (url === `/api/human-gates/${GATE_ID}/reviewer`) {
        return { ok: true, json: async () => ({ gate: { id: GATE_ID } }) };
      }
      if (url === `/api/human-gates/${GATE_ID}`) {
        return { ok: true, json: async () => ({
          gate: { id: GATE_ID, status: executed ? 'completed' : 'approved', binding },
        }) };
      }
      if (url === '/api/plugins/execute') {
        executed = true;
        return { ok: true, json: async () => ({ success: true }) };
      }
      throw new Error(`Unexpected API request: ${url}`);
    });

    await mount();
    await change(container.querySelector('input[type="email"]') as HTMLInputElement, 'reviewer@example.test');
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Request independent review')) ?? null);

    await vi.waitFor(() => expect(container.textContent).toContain('Approval request created and reviewer assigned'));
    expect(binding).toMatchObject({
      kind: 'plugin', provider_id: 'gmail', capability_id: 'messages.send', connection_id: CONNECTION_ID,
    });
    expect(String(binding?.payload_hash)).toMatch(/^[a-f0-9]{64}$/);
    expect(api.authenticatedFetch).toHaveBeenCalledWith('/api/human-gates', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    }), 'owner-1');
    expect(container.querySelector('button')?.textContent).not.toContain('Execute approved action');

    await click([...container.querySelectorAll('button')].find(button => button.textContent === 'Refresh approval') ?? null);
    await vi.waitFor(() => expect(container.textContent).toContain('approved'));
    await click([...container.querySelectorAll('button')].find(button => button.textContent === 'Execute approved action') ?? null);
    await vi.waitFor(() => expect(container.textContent).toContain('HumanGate outcome: completed'));
    const execution = api.authenticatedFetch.mock.calls.find((call: unknown[]) => call[0] === '/api/plugins/execute');
    if (!execution) throw new Error('Plugin execution request was not issued.');
    const body = JSON.parse(String((execution[1] as RequestInit).body));
    expect(body).toMatchObject({
      providerId: 'gmail', capabilityId: 'messages.send', connectionRef: CONNECTION_ID,
      humanApproval: { approvalId: GATE_ID, payloadHash: binding?.payload_hash },
    });
  });

  it('preloads a valid existing-PR update example for the canonical repository', async () => {
    await mount('github', [{ id: 'pull_requests.write', risk: 'write', requiresHumanApproval: true }]);
    const payload = JSON.parse((container.querySelector('textarea') as HTMLTextAreaElement).value);
    expect(payload).toMatchObject({
      operation: 'update',
      repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
      pullNumber: expect.any(Number),
    });
    expect(payload.pullNumber).toBeGreaterThan(0);
    expect(container.textContent).toContain('Replace the sample PR number');
  });

  it('keeps GitHub pull-request creation paused while allowing existing PR updates', async () => {
    await mount('github', [{ id: 'pull_requests.write', risk: 'write', requiresHumanApproval: true }]);
    await change(container.querySelector('input[type="email"]') as HTMLInputElement, 'reviewer@example.test');
    await change(container.querySelector('textarea') as HTMLTextAreaElement, JSON.stringify({
      operation: 'create',
      repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
      head: 'fix/new-pr', base: 'main', title: 'New PR', draft: true,
    }));
    await click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('Request independent review')) ?? null);
    expect(container.textContent).toContain('Creating new pull requests is paused');
    expect(api.authenticatedFetch).not.toHaveBeenCalled();
  });
});
