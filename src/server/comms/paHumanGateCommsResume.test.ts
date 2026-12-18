import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  revalidate: vi.fn(),
  reserve: vi.fn(),
  lifecycle: vi.fn(),
  uncertain: vi.fn(),
}));
vi.mock('./paHumanGateRevalidation.js', () => ({
  revalidateApprovedPaCommsContinuation: mocks.revalidate,
}));
vi.mock('./governedDispatch.js', () => ({
  reserveGovernedCommsDispatch: mocks.reserve,
}));
vi.mock('./governedProviderLifecycle.js', () => ({
  executeGovernedProviderLifecycle: mocks.lifecycle,
}));
vi.mock('./outboundDispatch.js', () => ({
  markOutboundCommsDispatchUncertain: mocks.uncertain,
}));

import { resumeApprovedPaHumanGateComms } from './paHumanGateCommsResume.js';
import type { ClaimedHumanGateContinuation } from './paHumanGateContinuationWorker.js';

const continuation: ClaimedHumanGateContinuation = {
  id: 'continuation-1', humanGateId: 'gate-1', ownerUserId: 'owner-1',
  agentRunId: 'run-1', delegationId: 'delegation-1', bindingHash: 'a'.repeat(64),
  decision: 'approve', attemptCount: 1, leaseToken: 'lease-1',
};
const action = {
  ownerUserId: 'owner-1', agentRunId: 'run-1', delegationId: 'delegation-1',
  approvalId: 'approval-1', payloadHash: 'b'.repeat(64),
  payload: {
    channel: 'sms', recipient: '+27123456789', body: 'Approved',
    subject: null, contentSid: null, contentVariables: null,
    idempotencyKey: 'human-gate-idempotency', attachmentIds: [],
  },
};
const db = { $transaction: vi.fn() } as never;
const dependencies = {
  db,
  assertLease: vi.fn().mockResolvedValue(true),
  sendProvider: vi.fn().mockResolvedValue({
    providerMessageId: 'provider-1', providerStatus: 'queued',
  }),
};

describe('approved PA HumanGate Comms resume bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dependencies.assertLease.mockResolvedValue(true);
    dependencies.sendProvider.mockResolvedValue({
      providerMessageId: 'provider-1', providerStatus: 'queued',
    });
    mocks.revalidate.mockResolvedValue(action);
    mocks.reserve.mockResolvedValue({
      reservation: { id: 'message-1' },
      dispatch: { id: 'dispatch-1', state: 'reserved', replayed: false },
      dispatchClaim: { state: 'dispatching', replayed: false },
    });
    mocks.lifecycle.mockImplementation(async (_db, _persistence, send) => {
      const sent = await send();
      return { status: 'accepted', ...sent };
    });
  });

  it('revalidates and sends with the originating AgentRun bound to the reservation', async () => {
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('dispatched');
    expect(mocks.revalidate).toHaveBeenCalledWith(db, continuation);
    expect(mocks.reserve).toHaveBeenCalledWith(db, expect.objectContaining({
      ownerUserId: 'owner-1', agentRunId: 'run-1', approvalId: 'approval-1',
    }));
    expect(mocks.lifecycle).toHaveBeenCalledOnce();
    expect(dependencies.sendProvider).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'sms', recipient: action.payload.recipient,
      communicationMessageId: 'message-1', dispatchId: 'dispatch-1',
    }));
  });

  it('fails closed on attachments until the worker uses the malware-scan pipeline', async () => {
    mocks.revalidate.mockResolvedValue({
      ...action,
      payload: { ...action.payload, attachmentIds: ['attachment-1'] },
    });
    await expect(resumeApprovedPaHumanGateComms(continuation, dependencies))
      .rejects.toThrow('human_gate_comms_attachments_not_supported_by_worker');
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('does not reserve or call a provider when the worker lease is lost before reservation', async () => {
    dependencies.assertLease.mockResolvedValue(false);
    await expect(resumeApprovedPaHumanGateComms(continuation, dependencies))
      .rejects.toThrow('human_gate_continuation_lease_lost');
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('does not send a replayed or uncertain dispatch again', async () => {
    mocks.reserve.mockResolvedValue({
      reservation: { id: 'message-1' },
      dispatch: { id: 'dispatch-1', state: 'uncertain', replayed: true },
      dispatchClaim: null,
    });
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('uncertain');
    expect(mocks.lifecycle).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('parks a claimed dispatch if the lease is lost before provider invocation', async () => {
    dependencies.assertLease.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('uncertain');
    expect(mocks.uncertain).toHaveBeenCalledWith(db, 'dispatch-1', 'continuation_lease_lost_before_provider_call');
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });
});
