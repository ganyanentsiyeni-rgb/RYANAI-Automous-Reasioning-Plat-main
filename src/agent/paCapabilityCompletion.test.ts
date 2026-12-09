import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertPACompletionCapabilityReceipts, assertPACapabilityEvidenceEvents, assertPARepositoryInspectionEvidence } from './paCapabilityCompletion.js';

const createHashForTest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

const scope = { paDelegationId: '123e4567-e89b-42d3-a456-426614174000', capabilities: ['repository.inspect', 'evidence.record'] };
type PassableCapability = 'repository.inspect' | 'evidence.record' | 'comms.task.create' | 'deployment.execute' | 'ai-inspector.inspect';
const passed = (capability: PassableCapability) => ({
  capability,
  status: 'passed' as const,
  evidenceReferences: ['agent-run-evidence:' + capability],
  ...(capability === 'comms.task.create' ? { childRunId: 'comms_assist_' + 'a'.repeat(64) } : {}),
  ...(capability === 'ai-inspector.inspect' ? { reportDigest: 'b'.repeat(64), reportSource: 'scripts/ai-inspector-audit.mjs' } : {}),
});

describe('PA finalization capability receipts', () => {
  it('does not allow reasoning-only completion without capability receipts', () => {
    expect(() => assertPACompletionCapabilityReceipts(scope, [])).toThrow(/missing capability receipts/);
  });
  it('requires every approved capability to have a passed evidence-backed receipt', () => {
    expect(() => assertPACompletionCapabilityReceipts(scope, [passed('repository.inspect')])).toThrow(/evidence.record/);
    expect(() => assertPACompletionCapabilityReceipts(scope, [passed('repository.inspect'), { capability: 'evidence.record', status: 'queued', evidenceReferences: ['evidence:queued'] }])).toThrow(/no passed, evidence-backed receipt/);
    expect(() => assertPACompletionCapabilityReceipts(scope, [passed('repository.inspect'), { capability: 'evidence.record', status: 'passed', evidenceReferences: [] }])).toThrow(/no passed, evidence-backed receipt/);
  });
  it('accepts exact complete capability receipts only', () => {
    expect(() => assertPACompletionCapabilityReceipts(scope, [passed('repository.inspect'), passed('evidence.record')])).not.toThrow();
    expect(() => assertPACompletionCapabilityReceipts(scope, [passed('repository.inspect'), passed('evidence.record'), passed('evidence.record')])).toThrow(/unexpected or duplicate/);
  });
  it('does not change ordinary non-PA worker completion', () => {
    expect(() => assertPACompletionCapabilityReceipts({ ordinary: true }, [])).not.toThrow();
  });
});


describe('PA capability receipt evidence binding', () => {
  it('rejects malformed partial PA scopes instead of treating them as ordinary runs', () => {
    expect(() => assertPACompletionCapabilityReceipts({ capabilities: ['repository.inspect'] }, [])).toThrow(/identity or approved capability scope is malformed/);
    expect(() => assertPACompletionCapabilityReceipts({ paDelegationId: 'bad' }, [])).toThrow(/identity or approved capability scope is malformed/);
  });

  it('rejects missing or cross-capability evidence events', () => {
    const receipt = { ...passed('comms.task.create'), evidenceReferences: ['agent-run-evidence:comms-task-create'] };
    const payload = { capability: 'comms.task.create', genxDecision: 'ALLOW', internalOnly: true, outboundDispatch: false, childRunId: receipt.childRunId };
    expect(() => assertPACapabilityEvidenceEvents([receipt], [])).toThrow(/does not match a persisted/);
    expect(() => assertPACapabilityEvidenceEvents([receipt], [{ id: 'comms-task-create', eventType: 'pa.capability.executed', payload: { ...payload, capability: 'diagnostics.run' } }])).toThrow(/does not match a persisted/);
  });

  it('binds internal Comms receipt to the persisted internal-only child task event', () => {
    const receipt = { ...passed('comms.task.create'), evidenceReferences: ['agent-run-evidence:comms-task-create'] };
    const payload = { capability: 'comms.task.create', genxDecision: 'ALLOW', internalOnly: true, outboundDispatch: false, childRunId: receipt.childRunId };
    expect(() => assertPACapabilityEvidenceEvents([receipt], [{ id: 'comms-task-create', eventType: 'pa.capability.executed', payload }])).not.toThrow();
    expect(() => assertPACapabilityEvidenceEvents([receipt], [{ id: 'comms-task-create', eventType: 'pa.capability.executed', payload: { ...payload, outboundDispatch: true } }])).toThrow(/internal-only child task event/);
  });

  it('verifies the AI Inspector report digest against the persisted report body', () => {
    const report = 'inspector report';
    const digest = createHashForTest(report);
    const receipt = { capability: 'ai-inspector.inspect' as const, status: 'passed' as const,
      evidenceReferences: ['agent-run-evidence:ai-inspector-inspect'], reportDigest: digest,
      reportSource: 'scripts/ai-inspector-audit.mjs' };
    const payload = { capability: 'ai-inspector.inspect', genxDecision: 'ALLOW', report, reportDigest: digest,
      reportSource: receipt.reportSource, readOnly: true, externalActions: 'none' };
    expect(() => assertPACapabilityEvidenceEvents([receipt], [{ id: 'ai-inspector-inspect', eventType: 'pa.capability.executed', payload }])).not.toThrow();
    expect(() => assertPACapabilityEvidenceEvents([receipt], [{ id: 'ai-inspector-inspect', eventType: 'pa.capability.executed', payload: { ...payload, report: 'tampered' } }])).toThrow(/exact persisted report and digest/);
  });
});

describe('PA repository inspection evidence linkage', () => {
  const snapshot = {
    repositoryFullName: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
    commitSha: 'a'.repeat(40),
    inspectedAt: '2026-11-19T17:00:00.000Z',
    source: 'github-oauth-read-only' as const,
  };
  const receipt = {
    capability: 'repository.inspect' as const,
    status: 'passed' as const,
    evidenceReferences: ['agent-run-evidence:evidence-1'],
    repositoryInspection: snapshot,
  };
  const event = {
    id: 'evidence-1',
    eventType: 'pa.capability.executed',
    payload: { capability: 'repository.inspect', ...snapshot, readOnly: true },
  };

  it('accepts only the exact snapshot represented by its evidence event', () => {
    expect(() => assertPARepositoryInspectionEvidence([receipt], [event])).not.toThrow();
  });
  it('rejects a missing evidence event', () => {
    expect(() => assertPARepositoryInspectionEvidence([receipt], [])).toThrow(/does not match/);
  });
  it('rejects a mismatched commit SHA even when the receipt says passed', () => {
    expect(() => assertPARepositoryInspectionEvidence(
      [{ ...receipt, repositoryInspection: { ...snapshot, commitSha: 'b'.repeat(40) } }],
      [event],
    )).toThrow(/does not match/);
  });
  it('rejects missing or malformed snapshot metadata', () => {
    expect(() => assertPARepositoryInspectionEvidence(
      [{ ...receipt, repositoryInspection: undefined }],
      [event],
    )).toThrow(/metadata or evidence reference is missing/);
  });
});


describe('PA internal Comms child-task receipts', () => {
  const commsScope = { paDelegationId: '123e4567-e89b-42d3-a456-426614174000', capabilities: ['comms.task.create'] };
  it('requires a durable child task ID for Comms task creation', () => {
    expect(() => assertPACompletionCapabilityReceipts(commsScope, [{
      capability: 'comms.task.create', status: 'passed', evidenceReferences: ['agent-run-evidence:evidence-1'],
    }])).toThrow(/durable child task reference/);
  });
  it('accepts a passed, evidence-backed internal Comms child task', () => {
    expect(() => assertPACompletionCapabilityReceipts(commsScope, [passed('comms.task.create')])).not.toThrow();
  });
});

describe('PA AI Inspector report receipts', () => {
  const inspectorScope = { paDelegationId: '123e4567-e89b-42d3-a456-426614174000', capabilities: ['ai-inspector.inspect'] };
  it('requires a report digest and known source before completion', () => {
    expect(() => assertPACompletionCapabilityReceipts(inspectorScope, [{
      capability: 'ai-inspector.inspect', status: 'passed', evidenceReferences: ['agent-run-evidence:inspector-1'],
    }])).toThrow(/verifiable report digest and source/);
  });
  it('accepts a completed read-only Inspector report with evidence', () => {
    expect(() => assertPACompletionCapabilityReceipts(inspectorScope, [passed('ai-inspector.inspect')])).not.toThrow();
  });
});

describe('PA exact-SHA Push Deploy receipts', () => {
  const deployScope = {
    paDelegationId: '123e4567-e89b-42d3-a456-426614174000',
    capabilities: ['deployment.execute', 'comms.task.create'],
  };
  const queuedDeploy = {
    capability: 'deployment.execute' as const,
    status: 'queued' as const,
    evidenceReferences: ['agent-run-evidence:deploy-1'],
    workflowId: 'deploy-platforms.yml',
    commitSha: 'a'.repeat(40),
    dispatchAccepted: true,
  };
  it('accepts dispatch acceptance as queued, not as a completed deployment', () => {
    expect(() => assertPACompletionCapabilityReceipts(deployScope, [
      queuedDeploy,
      passed('comms.task.create'),
    ])).not.toThrow();
  });
  it('rejects a queued deployment without exact SHA and dispatch evidence', () => {
    expect(() => assertPACompletionCapabilityReceipts(deployScope, [
      { ...queuedDeploy, commitSha: 'not-a-sha' },
      passed('comms.task.create'),
    ])).toThrow(/exact-SHA accepted Push Deploy/);
  });
});
