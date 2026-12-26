import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  revalidate: vi.fn(),
  reserve: vi.fn(),
  lifecycle: vi.fn(),
  uncertain: vi.fn(),
  attachmentStatuses: vi.fn(),
  cleanUrls: vi.fn(),
  cleanDownloads: vi.fn(),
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
vi.mock('./attachments.js', () => ({
  getCommsAttachmentStatuses: mocks.attachmentStatuses,
  cleanCommsAttachmentUrls: mocks.cleanUrls,
  downloadCleanCommsAttachments: mocks.cleanDownloads,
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
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.stubEnv('RYANAI_SMS_PROVIDER', '');
    vi.clearAllMocks();
    dependencies.assertLease.mockResolvedValue(true);
    dependencies.sendProvider.mockResolvedValue({
      providerMessageId: 'provider-1', providerStatus: 'queued',
    });
    mocks.revalidate.mockResolvedValue(action);
    mocks.attachmentStatuses.mockResolvedValue([]);
    mocks.cleanUrls.mockResolvedValue(new Map());
    mocks.cleanDownloads.mockResolvedValue([]);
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
      ownerUserId: 'owner-1', agentRunId: 'run-1', approvalId: 'approval-1', provider: 'twilio',
      humanGateAuthorization: {
        humanGateId: 'gate-1', bindingHash: continuation.bindingHash,
        continuationId: continuation.id, leaseToken: continuation.leaseToken,
      },
    }));
    expect(mocks.lifecycle).toHaveBeenCalledOnce();
    expect(dependencies.sendProvider).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'sms', recipient: action.payload.recipient,
      communicationMessageId: 'message-1', dispatchId: 'dispatch-1',
    }));
  });

  it('waits for malware scanning before consuming approval, then sends clean media URLs', async () => {
    mocks.revalidate.mockResolvedValue({
      ...action,
      payload: { ...action.payload, attachmentIds: ['attachment-1'] },
    });
    mocks.attachmentStatuses.mockResolvedValue([{ id: 'attachment-1', status: 'clean' }]);
    mocks.cleanUrls.mockResolvedValue(new Map([['attachment-1', 'https://private.example/short-lived']]));
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('dispatched');
    expect(mocks.attachmentStatuses).toHaveBeenCalledWith(db, 'owner-1', ['attachment-1']);
    expect(mocks.cleanUrls).toHaveBeenCalledWith(db, 'owner-1', ['attachment-1'], 900);
    expect(dependencies.sendProvider).toHaveBeenCalledWith(expect.objectContaining({
      attachments: { mediaUrls: ['https://private.example/short-lived'] },
    }));
  });

  it('returns a definite block when persisted HumanGate revalidation fails before reservation', async () => {
    mocks.revalidate.mockRejectedValue(new Error('human_gate_expired_or_invalidated'));
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('blocked');
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.lifecycle).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('rethrows unexpected Comms-prefixed failures instead of classifying them as definite blocks', async () => {
    mocks.revalidate.mockRejectedValue(new Error('comms_database_unavailable'));
    await expect(resumeApprovedPaHumanGateComms(continuation, dependencies))
      .rejects.toThrow('comms_database_unavailable');
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.lifecycle).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('returns a definite block for unsupported attachment policy before reservation', async () => {
    mocks.revalidate.mockResolvedValue({
      ...action,
      payload: { ...action.payload, channel: 'voice', attachmentIds: ['attachment-1'] },
    });
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('blocked');
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('does not reserve or consume approval while an attachment scan is pending', async () => {
    mocks.revalidate.mockResolvedValue({
      ...action,
      payload: { ...action.payload, attachmentIds: ['attachment-1'] },
    });
    mocks.attachmentStatuses.mockResolvedValue([{ id: 'attachment-1', status: 'uploaded_pending_scan' }]);
    await expect(resumeApprovedPaHumanGateComms(continuation, dependencies))
      .rejects.toThrow('human_gate_comms_attachments_pending_clean_scan');
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });

  it('downloads email bytes only after the owner-bound attachment scan is clean', async () => {
    mocks.revalidate.mockResolvedValue({
      ...action,
      payload: { ...action.payload, channel: 'email', attachmentIds: ['attachment-1'] },
    });
    const cleanFile = { filename: 'report.pdf', content: Buffer.from('clean'), contentType: 'application/pdf' };
    mocks.attachmentStatuses.mockResolvedValue([{ id: 'attachment-1', status: 'clean' }]);
    mocks.cleanDownloads.mockResolvedValue([cleanFile]);
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('dispatched');
    expect(mocks.cleanDownloads).toHaveBeenCalledWith(db, 'owner-1', ['attachment-1']);
    expect(dependencies.sendProvider).toHaveBeenCalledWith(expect.objectContaining({
      attachments: { emailAttachments: [cleanFile] },
    }));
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
    // The bridge checks the lease before revalidated preparation (1), after attachment
    // preparation (2) and immediately before provider invocation (3). Only (3) may fail here.
    dependencies.assertLease.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('uncertain');
    expect(mocks.uncertain).toHaveBeenCalledWith(db, 'dispatch-1', 'continuation_lease_lost_before_provider_call');
    expect(dependencies.sendProvider).not.toHaveBeenCalled();
  });
  it('selects HTTPSMS only when explicitly configured for SMS', async () => {
    vi.stubEnv('RYANAI_SMS_PROVIDER', 'httpsms');
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('dispatched');
    expect(mocks.reserve).toHaveBeenCalledWith(db, expect.objectContaining({ provider: 'httpsms' }));
  });

  it('selects Resend for email regardless of the SMS provider setting', async () => {
    vi.stubEnv('RYANAI_SMS_PROVIDER', 'httpsms');
    mocks.revalidate.mockResolvedValue({
      ...action,
      payload: { ...action.payload, channel: 'email' },
    });
    const result = await resumeApprovedPaHumanGateComms(continuation, dependencies);
    expect(result).toBe('dispatched');
    expect(mocks.reserve).toHaveBeenCalledWith(db, expect.objectContaining({ provider: 'resend' }));
  });

});
