import { describe, expect, it } from 'vitest';
import { derivePADelegationDisplayState } from './paDelegationPresentation.js';

describe('derivePADelegationDisplayState', () => {
  it('shows a rejected approval as rejected rather than merely cancelled', () => {
    expect(derivePADelegationDisplayState({
      delegationStatus: 'rejected',
      requestedCapabilities: ['repository.inspect'],
      agentRun: { status: 'cancelled', approvalStatus: 'rejected' },
    }).status).toBe('rejected');
  });

  it('keeps a queued unapproved handoff in the pending approval state', () => {
    expect(derivePADelegationDisplayState({
      delegationStatus: 'pending_approval',
      requestedCapabilities: ['repository.inspect'],
      agentRun: { status: 'queued', approvalStatus: 'pending' },
    }).status).toBe('pending approval');
  });

  it('shows an approval handoff as in progress while the parent run remains pending', () => {
    expect(derivePADelegationDisplayState({
      delegationStatus: 'approving',
      requestedCapabilities: ['repository.inspect'],
      agentRun: { status: 'queued', approvalStatus: 'pending' },
    }).status).toBe('approval in progress');
  });

  it('does not call recorded capability receipts verified', () => {
    const state = derivePADelegationDisplayState({
      delegationStatus: 'completed',
      requestedCapabilities: ['repository.inspect', 'comms.task.create'],
      agentRun: {
        status: 'completed',
        approvalStatus: 'approved',
        result: { capabilityReceipts: [
          { capability: 'repository.inspect', status: 'passed', evidenceReferences: ['agent-run-evidence:repo-snapshot'] },
          { capability: 'comms.task.create', status: 'passed', evidenceReferences: ['agent-run-evidence:comms-child'] },
        ] },
      },
    });
    expect(state.evidenceLabel).toBe('recorded · chain verification required');
  });

  it('flags completed runs with missing or malformed capability evidence', () => {
    const state = derivePADelegationDisplayState({
      delegationStatus: 'completed',
      requestedCapabilities: ['repository.inspect', 'comms.task.create'],
      agentRun: {
        status: 'completed',
        approvalStatus: 'approved',
        result: { capabilityReceipts: [
          { capability: 'repository.inspect', status: 'passed', evidenceReferences: ['agent-run-evidence:repo-snapshot'] },
        ] },
      },
    });
    expect(state.evidenceLabel).toBe('incomplete · verification required');
  });

  it('labels evidence on failed work as partial and unverified', () => {
    const state = derivePADelegationDisplayState({
      delegationStatus: 'failed',
      requestedCapabilities: ['repository.inspect'],
      agentRun: {
        status: 'failed',
        approvalStatus: 'approved',
        result: { capabilityReceipts: [
          { capability: 'repository.inspect', status: 'passed', evidenceReferences: ['agent-run-evidence:repo-snapshot'] },
        ] },
      },
    });
    expect(state.evidenceLabel).toBe('recorded · not verified');
  });
});
