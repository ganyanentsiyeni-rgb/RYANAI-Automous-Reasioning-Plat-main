import { beforeEach, describe, expect, it, vi } from 'vitest';

// The production helpers are async and the lifecycle awaits them, including in
// the catch path (`finishCommsAction(...).catch(...)`). Mocks must therefore
// return Promises; a bare vi.fn() returns undefined and masks the real error.
const mocks = vi.hoisted(() => ({
  complete: vi.fn().mockResolvedValue(undefined),
  accepted: vi.fn().mockResolvedValue(undefined),
  uncertain: vi.fn().mockResolvedValue(undefined),
  finish: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./history.js', () => ({ completeOutboundCommunication: mocks.complete }));
vi.mock('./outboundDispatch.js', () => ({
  markOutboundCommsDispatchAccepted: mocks.accepted,
  markOutboundCommsDispatchUncertain: mocks.uncertain,
}));
vi.mock('./authorization.js', () => ({ finishCommsAction: mocks.finish }));

import { executeGovernedProviderLifecycle } from './governedProviderLifecycle.js';

const db = {
  communicationMessage: { update: vi.fn() },
  $executeRawUnsafe: vi.fn(),
  outboundCommsDispatch: { updateMany: vi.fn() },
};
const persistence = {
  communicationMessageId: 'message-1',
  dispatchId: 'dispatch-1',
  approvalId: 'approval-1',
};

describe('governed Comms provider lifecycle', () => {
  beforeEach(() => vi.clearAllMocks());

  it('persists provider acceptance, message status and approval outcome', async () => {
    const send = vi.fn().mockResolvedValue({
      providerMessageId: 'provider-1', providerStatus: 'queued',
    });
    const result = await executeGovernedProviderLifecycle(db, persistence, send);
    expect(send).toHaveBeenCalledOnce();
    expect(mocks.accepted).toHaveBeenCalledWith(db, {
      dispatchId: 'dispatch-1', providerMessageId: 'provider-1',
    });
    expect(mocks.complete).toHaveBeenCalledWith(db, {
      id: 'message-1', providerMessageId: 'provider-1', status: 'queued',
    });
    expect(mocks.finish).toHaveBeenCalledWith(db, 'approval-1', {
      status: 'accepted', providerMessageId: 'provider-1', providerStatus: 'queued',
    });
    expect(result).toEqual({
      status: 'accepted', providerMessageId: 'provider-1', providerStatus: 'queued',
    });
  });

  it('parks provider timeouts as uncertain and never retries the adapter', async () => {
    const send = vi.fn().mockRejectedValue(new Error('timeout'));
    await expect(executeGovernedProviderLifecycle(db, persistence, send)).rejects.toThrow('timeout');
    expect(send).toHaveBeenCalledOnce();
    expect(mocks.finish).toHaveBeenCalledWith(db, 'approval-1', { status: 'unknown' });
    expect(mocks.uncertain).toHaveBeenCalledWith(
      db, 'dispatch-1', 'provider_request_or_acceptance_persistence_failed',
    );
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('marks outcome uncertain if provider accepted but persistence fails', async () => {
    mocks.accepted.mockRejectedValueOnce(new Error('database unavailable'));
    const send = vi.fn().mockResolvedValue({
      providerMessageId: 'provider-2', providerStatus: 'sent',
    });
    await expect(executeGovernedProviderLifecycle(db, persistence, send)).rejects.toThrow('database unavailable');
    expect(send).toHaveBeenCalledOnce();
    expect(mocks.uncertain).toHaveBeenCalledOnce();
    expect(mocks.finish).toHaveBeenCalledWith(db, 'approval-1', { status: 'unknown' });
  });

  it('rejects an empty provider ID and records an uncertain outcome', async () => {
    const send = vi.fn().mockResolvedValue({ providerMessageId: '', providerStatus: 'sent' });
    await expect(executeGovernedProviderLifecycle(db, persistence, send)).rejects.toThrow('provider_message_id_missing');
    expect(mocks.uncertain).toHaveBeenCalledOnce();
  });
});
