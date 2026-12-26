import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  begin: vi.fn(),
  reserve: vi.fn(),
  claimDispatch: vi.fn(),
  claimApproval: vi.fn(),
}));
vi.mock('./history.js', () => ({ beginOutboundCommunication: mocks.begin }));
vi.mock('./outboundDispatch.js', () => ({
  reserveOutboundCommsDispatch: mocks.reserve,
  claimOutboundCommsDispatch: mocks.claimDispatch,
}));
vi.mock('./authorization.js', () => ({ claimCommsAction: mocks.claimApproval }));

import { reserveGovernedCommsDispatch } from './governedDispatch.js';

const input = {
  ownerUserId: 'owner-1',
  agentRunId: 'run-1',
  approvalId: '11111111-1111-4111-8111-111111111111',
  provider: 'twilio' as const,
  payload: {
    channel: 'sms' as const, recipient: '+27123456789', body: 'Approved',
    subject: 'RyanAI', contentSid: null, contentVariables: null,
    idempotencyKey: 'human-gate-idempotency-001', attachmentIds: [],
  },
};

function prisma() {
  const tx = { transactionClient: true, $queryRawUnsafe: vi.fn().mockResolvedValue([{ id: 'gate-1' }]) };
  return {
    tx,
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  };
}

describe('shared governed Comms dispatch reservation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.begin.mockResolvedValue({ id: 'message-1' });
    mocks.reserve.mockResolvedValue({ id: 'dispatch-1', state: 'reserved', replayed: false });
    mocks.claimDispatch.mockResolvedValue({ state: 'dispatching', replayed: false });
    mocks.claimApproval.mockResolvedValue(undefined);
  });

  it('reserves message, dispatch and one-time approval in the same transaction', async () => {
    const db = prisma();
    const result = await reserveGovernedCommsDispatch(db, { ...input, humanGateAuthorization: { humanGateId: 'gate-1', bindingHash: 'a'.repeat(64), continuationId: 'continuation-1', leaseToken: 'lease-1' } });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    const authorizationSql = db.tx.$queryRawUnsafe.mock.calls[0][0] as string;
    expect(authorizationSql).toContain('g.id = $1::text');
    expect(authorizationSql).toContain('c.id = $4::text');
    expect(authorizationSql).not.toMatch(/g\.id\s*=\s*\$1::uuid|c\.id\s*=\s*\$4::uuid/i);
    expect(authorizationSql).toContain("g.invalidated_at IS NULL");
    expect(authorizationSql).toContain("g.expires_at > clock_timestamp()");
    expect(authorizationSql).toContain("c.lease_expires_at > clock_timestamp()");
    expect(db.tx.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining("g.invalidated_at IS NULL"),
      'gate-1', 'owner-1', 'a'.repeat(64), 'continuation-1', 'lease-1',
    );
    expect(mocks.begin).toHaveBeenCalledWith(db.tx, expect.objectContaining({
      ownerUserId: 'owner-1', externalAddress: input.payload.recipient,
    }));
    expect(mocks.reserve).toHaveBeenCalledWith(db.tx, expect.objectContaining({
      communicationMessageId: 'message-1', agentRunId: 'run-1',
      approvalId: input.approvalId, idempotencyKey: input.payload.idempotencyKey,
    }));
    expect(mocks.claimDispatch).toHaveBeenCalledWith(db.tx, 'dispatch-1');
    expect(mocks.claimApproval).toHaveBeenCalledWith(
      db.tx, 'owner-1', input.approvalId, input.payload,
    );
    expect(result.dispatchClaim.state).toBe('dispatching');
  });

  it('aborts before creating reservations when the gate is expired, invalidated or lease is stale', async () => {
    const db = prisma();
    db.tx.$queryRawUnsafe.mockResolvedValue([]);
    await expect(reserveGovernedCommsDispatch(db, {
      ...input,
      humanGateAuthorization: { humanGateId: 'gate-1', bindingHash: 'a'.repeat(64), continuationId: 'continuation-1', leaseToken: 'lease-1' },
    })).rejects.toThrow('human_gate_expired_or_invalidated');
    expect(mocks.begin).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.claimApproval).not.toHaveBeenCalled();
  });

  it('does not claim approval or create a provider-ready claim for a replay', async () => {
    mocks.reserve.mockResolvedValue({ id: 'dispatch-1', state: 'accepted', replayed: true });
    const result = await reserveGovernedCommsDispatch(prisma(), input);
    expect(result.dispatchClaim).toBeNull();
    expect(mocks.claimDispatch).not.toHaveBeenCalled();
    expect(mocks.claimApproval).not.toHaveBeenCalled();
  });

  it('does not consume approval if the dispatch claim is not a fresh dispatching claim', async () => {
    mocks.claimDispatch.mockResolvedValue({ state: 'dispatching', replayed: true });
    const result = await reserveGovernedCommsDispatch(prisma(), input);
    expect(result.dispatchClaim.replayed).toBe(true);
    expect(mocks.claimApproval).not.toHaveBeenCalled();
  });

  it('propagates approval claim failure so the transaction rolls back reservations', async () => {
    mocks.claimApproval.mockRejectedValue(new Error('approval already claimed'));
    await expect(reserveGovernedCommsDispatch(prisma(), input)).rejects.toThrow('approval already claimed');
  });
});
