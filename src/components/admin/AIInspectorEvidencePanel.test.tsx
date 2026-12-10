// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AIInspectorEvidencePanel from './AIInspectorEvidencePanel';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
vi.mock('@/lib/authenticatedFetch', () => ({ authenticatedFetch: vi.fn() }));
import { useRyanOperations } from '@/hooks/useRyanOperations';
vi.mock('@/hooks/useRyanOperations', () => ({ useRyanOperations: vi.fn() }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const hook = vi.mocked(useRyanOperations);
const authenticatedFetchMock = vi.mocked(authenticatedFetch);
let root: Root; let container: HTMLDivElement;
const base = { tasks: [], loading: false, error: null, lastConfirmedAt: null, refresh: vi.fn(), refreshing: false };
const evidence = { id: 'ev-1', sequence: 3, eventType: 'pa.capability.executed', createdAt: '2026-11-26T12:00:00Z', payload: { capability: 'ai-inspector.inspect', report: 'Audit completed with a high finding.', reportSource: 'scripts/ai-inspector-audit.mjs', reportDigest: 'e586357c04f36b48fd6d7100c5ceaa9e89c3d2d7e5edcffb278e53bfc30bed74', reportDigestVerified: true, reportExitCode: 1, findings: [{ id: 'TLS-VERIFY-DISABLED', severity: 'high', message: 'TLS verification appears disabled.', evidenceFiles: ['config.ts'] }] } };
beforeEach(() => { vi.clearAllMocks(); hook.mockReturnValue(base as unknown as ReturnType<typeof useRyanOperations>); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
describe('AIInspectorEvidencePanel', () => {
 it('shows chain integrity and keeps source authenticity explicitly unverified', async () => {
    hook.mockReturnValue({ ...base, tasks: [{ id: 'r-chain', objective: 'AI Inspector audit', status: 'completed', evidence: [evidence] }] } as unknown as ReturnType<typeof useRyanOperations>);
    authenticatedFetchMock.mockResolvedValue({ ok: true, json: async () => ({
      reports: [{ evidenceId: 3, digestVerified: true, reportDigest: evidence.payload.reportDigest, reportSourceVerified: false }],
      integrity: { valid: true, complete: true, eventCount: 3, firstInvalidSequence: null, finalHash: 'abc123' },
      provenance: { sourceAuthenticityVerified: false, note: 'Digest consistency does not authenticate the source.' },
    }) } as Response);
    await act(async () => root.render(<AIInspectorEvidencePanel />));
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Verify evidence chain'));
    expect(button).toBeTruthy();
    await act(async () => { button?.click(); await Promise.resolve(); });
    expect(authenticatedFetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/agent/ops/tasks/r-chain/inspector-evidence'), expect.any(Object));
    expect(container.textContent).toContain('Valid and complete');
    expect(container.textContent).toContain('Source authenticity: not verified');
  });
 it('preserves completed-with-findings as distinct from clean', async () => { hook.mockReturnValue({ ...base, tasks: [{ id: 'r1', objective: 'AI Inspector audit', status: 'completed', evidence: [evidence] }] } as unknown as ReturnType<typeof useRyanOperations>); await act(async () => root.render(<AIInspectorEvidencePanel />)); expect(container.textContent).toContain('Completed — findings reported'); expect(container.textContent).toContain('TLS-VERIFY-DISABLED'); expect(container.textContent).toContain('Audit completed with a high finding.'); expect(container.textContent).toContain('SHA-256 verified'); expect(container.textContent).toContain('Exit code 0 is not a clean-audit certification.'); });
 it('does not certify exit code zero as a clean audit', async () => { const zero = { ...evidence, payload: { ...evidence.payload, reportExitCode: 0, findings: [] } }; hook.mockReturnValue({ ...base, tasks: [{ id: 'r2', objective: 'AI Inspector audit', status: 'completed', evidence: [zero] }] } as unknown as ReturnType<typeof useRyanOperations>); await act(async () => root.render(<AIInspectorEvidencePanel />)); expect(container.textContent).toContain('Completed — exit code 0'); expect(container.textContent).not.toContain('Audit clean'); });
 it('distinguishes missing from malformed evidence', async () => { hook.mockReturnValue({ ...base, tasks: [{ id: 'r3', objective: 'AI Inspector audit', status: 'running', evidence: [] }, { id: 'r4', objective: 'AI Inspector follow-up', status: 'completed', evidence: [{ ...evidence, payload: { capability: 'ai-inspector.inspect', report: 'partial' } }] }] } as unknown as ReturnType<typeof useRyanOperations>); await act(async () => root.render(<AIInspectorEvidencePanel />)); expect(container.textContent).toContain('No persisted Inspector report evidence'); expect(container.textContent).toContain('incomplete or malformed'); });
 it('limits absence claims to the recent AgentRun window', async () => { hook.mockReturnValue({ ...base, tasks: [{ id: 'r5', objective: 'Queue telemetry', status: 'completed' }] } as unknown as ReturnType<typeof useRyanOperations>); await act(async () => root.render(<AIInspectorEvidencePanel />)); expect(container.textContent).toContain('latest AgentRun window'); expect(container.textContent).not.toContain('No AI Inspector audit has ever run'); });
 it('offers working Markdown and JSON downloads for persisted reports', async () => {
    hook.mockReturnValue({
      ...base,
      tasks: [{ id: 'run/download-1', objective: 'AI Inspector audit', status: 'completed', evidence: [evidence] }],
    } as unknown as ReturnType<typeof useRyanOperations>);
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:ai-inspector-report');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<AIInspectorEvidencePanel />));
      const markdownButton = container.querySelector<HTMLButtonElement>('[aria-label="Download report as Markdown"]');
      const jsonButton = container.querySelector<HTMLButtonElement>('[aria-label="Download report as JSON"]');
      expect(markdownButton).toBeTruthy();
      expect(jsonButton).toBeTruthy();
      await act(async () => { markdownButton?.click(); });
      await act(async () => { jsonButton?.click(); });
      expect(createObjectURL).toHaveBeenCalledTimes(2);
      expect(createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob);
      expect(anchorClick).toHaveBeenCalledTimes(2);
    } finally {
      anchorClick.mockRestore();
      if (createDescriptor) Object.defineProperty(URL, 'createObjectURL', createDescriptor);
      else Reflect.deleteProperty(URL, 'createObjectURL');
      if (revokeDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor);
      else Reflect.deleteProperty(URL, 'revokeObjectURL');
    }
  });
 it('shows loading and API errors independently', async () => { hook.mockReturnValue({ ...base, loading: true, error: 'HTTP 403' } as unknown as ReturnType<typeof useRyanOperations>); await act(async () => root.render(<AIInspectorEvidencePanel />)); expect(container.textContent).toContain('HTTP 403'); expect(container.textContent).toContain('Loading authenticated AgentRun evidence'); });
  it('rejects malformed finding records instead of silently dropping them', async () => {
    const malformed = { ...evidence, payload: { ...evidence.payload, findings: [{ id: 'F-1', severity: 'high' }] } };
    hook.mockReturnValue({ ...base, tasks: [{ id: 'r6', objective: 'AI Inspector audit', status: 'completed', evidence: [malformed] }] } as unknown as ReturnType<typeof useRyanOperations>);
    await act(async () => root.render(<AIInspectorEvidencePanel />));
    expect(container.textContent).toContain('incomplete or malformed');
    expect(container.textContent).not.toContain('Completed — findings reported');
  });
});
