// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import RyanAICockpit from './RyanAICockpit';

vi.mock('@/lib/authenticatedFetch', () => ({ authenticatedFetch: vi.fn() }));
vi.mock('@/hooks/usePlatformHealth', () => ({
  usePlatformHealth: () => ({
    health: { status: 'online', services: { database: true, redis: true }, timestamp: '2026-11-08T16:00:00.000Z' },
    error: null,
    checking: false,
    refresh: vi.fn(),
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const api = vi.mocked(authenticatedFetch);
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  api.mockResolvedValue(new Response(JSON.stringify({
    brains: [], timestamp: '2026-11-08T16:00:00.000Z',
  }), { status: 200 }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('RyanAI Cockpit account boundary', () => {
  it('binds provider health requests to the authenticated account', async () => {
    await act(async () => root.render(<RyanAICockpit userId="synthetic-user-a" />));
    await vi.waitFor(() => expect(api).toHaveBeenCalledWith(
      expect.stringContaining('/api/agent/ops/brains'),
      expect.objectContaining({ method: 'GET' }),
      'synthetic-user-a',
    ));
  });

  it('lets administrators trigger live registry-provider inference and renders honest per-provider outcomes', async () => {
    api.mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/agent/ops/providers/probe')) {
        return new Response(JSON.stringify({
          providers: [
            { providerId: 'nvidia', status: 'HEALTHY', model: 'nvidia-test', latencyMs: 125, checkedAt: '2026-12-26T10:00:00.000Z', lastError: null },
            { providerId: 'qwen', status: 'UNCONFIGURED', model: null, latencyMs: null, checkedAt: '2026-12-26T10:00:00.000Z', lastError: 'Provider credentials, local endpoint, or model allowlist are not configured.' },
            { providerId: 'openai', status: 'DEGRADED', model: 'gpt-test', latencyMs: 300, checkedAt: '2026-12-26T10:00:00.000Z', lastError: 'Provider inference timed out.' },
          ],
          brainRoles: [
            { brain: 'primary', providerId: 'nvidia', model: 'runtime-nvidia-model', status: 'HEALTHY', latencyMs: 140, checkedAt: '2026-12-26T10:00:00.000Z', lastError: null },
            { brain: 'secondary', providerId: 'qwen', model: 'runtime-qwen-model', status: 'DEGRADED', latencyMs: null, checkedAt: '2026-12-26T10:00:00.000Z', lastError: 'Selected model is not allowlisted.' },
            { brain: 'logic', providerId: 'openai', model: 'runtime-logic-model', status: 'UNCONFIGURED', latencyMs: null, checkedAt: '2026-12-26T10:00:00.000Z', lastError: 'Provider credentials are missing.' },
          ],
          summary: { total: 3, healthy: 1, unconfigured: 1, degraded: 1, deferred: 0 },
          note: 'HEALTHY requires a successful challenge inference.',
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ brains: [], timestamp: '2026-12-26T10:00:00.000Z' }), { status: 200 });
    });
    await act(async () => root.render(<RyanAICockpit userId="synthetic-admin" isAdmin />));
    const button = await vi.waitFor(() => {
      const found = Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.includes('Probe providers + selected brains'));
      expect(found).toBeTruthy();
      return found as HTMLButtonElement;
    });
    await act(async () => { button.click(); });
    await vi.waitFor(() => expect(api).toHaveBeenCalledWith(
      expect.stringContaining('/api/agent/ops/providers/probe'),
      expect.objectContaining({ method: 'POST' }),
      'synthetic-admin',
    ));
    await vi.waitFor(() => expect(container.textContent).toContain('Live provider inference: 1/3 healthy'));
    expect(container.textContent).toContain('nvidia');
    expect(container.textContent).toContain('HEALTHY');
    expect(container.textContent).toContain('qwen');
    expect(container.textContent).toContain('UNCONFIGURED');
    expect(container.textContent).toContain('openai');
    expect(container.textContent).toContain('DEGRADED');
    expect(container.textContent).toContain('Provider inference timed out.');
    expect(container.textContent).toContain('Selected brain runtime · exact model probes');
    expect(container.textContent).toContain('primary · nvidia');
    expect(container.textContent).toContain('runtime-nvidia-model');
    expect(container.textContent).toContain('secondary · qwen');
    expect(container.textContent).toContain('runtime-qwen-model');
    expect(container.textContent).toContain('logic · openai');
    expect(container.textContent).toContain('runtime-logic-model');
  });

  it('renders the API-owned three-brain configuration without exposing credentials', async () => {
    api.mockImplementation(async (url: RequestInfo | URL, _options?: RequestInit, _userId?: string) => {
      if (String(url).includes('/api/agent/ops/brains/configuration')) {
        return new Response(JSON.stringify({
          roles: [
            { brain: 'primary', provider: 'nvidia', adapter: 'openai-compatible', endpoint: 'https://integrate.api.nvidia.com/v1', model: 'nvidia-test-model', credentialConfigured: true, configurationStatus: 'configured' },
            { brain: 'secondary', provider: 'qwen', adapter: 'openai-compatible', endpoint: 'https://api.together.xyz/v1', model: 'qwen-test-model', credentialConfigured: false, configurationStatus: 'incomplete' },
            { brain: 'logic', provider: 'logic', adapter: 'openai-compatible', endpoint: 'https://api.openai.com/v1', model: 'logic-test-model', credentialConfigured: true, configurationStatus: 'configured' },
          ],
          policy: { automaticFallback: false, logicIsIndependentRole: true, gigachat: 'evaluation_only' },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ brains: [], timestamp: '2026-11-08T16:00:00.000Z' }), { status: 200 });
    });
    await act(async () => root.render(<RyanAICockpit userId="synthetic-admin" isAdmin />));
    await vi.waitFor(() => expect(container.textContent).toContain('Server-resolved brain configuration'));
    expect(container.textContent).toContain('primary · nvidia');
    expect(container.textContent).toContain('secondary · qwen');
    expect(container.textContent).toContain('logic · logic');
    expect(container.textContent).toContain('https://api.together.xyz/v1');
    expect(container.textContent).toContain('Configuration incomplete · Credential missing');
    expect(container.textContent).toContain('GigaChat remains evaluation-only');
    expect(api).toHaveBeenCalledWith(
      expect.stringContaining('/api/agent/ops/brains/configuration'),
      expect.objectContaining({ method: 'GET' }),
      'synthetic-admin',
    );
  });

  it('submits proposed provider settings to the server validator and displays its decision', async () => {
    api.mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/agent/ops/brains/configuration/validate')) {
        return new Response(JSON.stringify({
          valid: false,
          activation: 'not_activated',
          credentialConfigured: false,
          readyForActivation: false,
          reasons: ['No matching runtime credential is currently configured. Add it through authorized Netlify secret management.'],
        }), { status: 200 });
      }
      if (String(url).includes('/api/agent/ops/brains/configuration')) {
        return new Response(JSON.stringify({ roles: [], policy: {} }), { status: 200 });
      }
      return new Response(JSON.stringify({ brains: [], timestamp: '2026-11-08T16:00:00.000Z' }), { status: 200 });
    });
    await act(async () => root.render(<RyanAICockpit userId="synthetic-admin" isAdmin />));
    const model = await vi.waitFor(() => {
      const found = container.querySelector('input[aria-label="Candidate model"]');
      expect(found).toBeTruthy();
      return found as HTMLInputElement;
    });
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(model, 'candidate-model');
      model.dispatchEvent(new Event('input', { bubbles: true }));
      model.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const button = container.querySelector('button') && Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.includes('Validate candidate'));
    expect(button).toBeTruthy();
    await act(async () => { (button as HTMLButtonElement).click(); });
    await vi.waitFor(() => expect(api).toHaveBeenCalledWith(
      expect.stringContaining('/api/agent/ops/brains/configuration/validate'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        body: expect.stringContaining('"model":"candidate-model"'),
      }),
      'synthetic-admin',
    ));
    await vi.waitFor(() => expect(container.textContent).toContain('Candidate rejected'));
    expect(container.textContent).toContain('authorized Netlify secret management');
    expect(container.textContent).toContain('Activation: not activated');
    expect(container.textContent).not.toContain('Save configuration');
    expect(container.textContent).not.toContain('Activate provider');
  });

  it('loads owner-scoped persisted runs and worker awareness for the live operation panel', async () => {
    await act(async () => root.render(<RyanAICockpit userId="synthetic-user-a" />));
    await vi.waitFor(() => {
      expect(api).toHaveBeenCalledWith(
        expect.stringContaining('/api/agent/ops/tasks'),
        expect.objectContaining({ method: 'GET' }),
        'synthetic-user-a',
      );
      expect(api).toHaveBeenCalledWith(
        expect.stringContaining('/api/agent/ops/awareness'),
        expect.objectContaining({ method: 'GET' }),
        'synthetic-user-a',
      );
    });
  });
});
