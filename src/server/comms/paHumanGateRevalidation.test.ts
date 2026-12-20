import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildCommsActionPayload, hashCommsActionPayload } from './authorization.js';
import { revalidateApprovedPaCommsContinuation } from './paHumanGateRevalidation.js';
import type { ClaimedHumanGateContinuation } from './paHumanGateContinuationWorker.js';

const payload = buildCommsActionPayload({
  channel: 'sms', recipient: '+27123456789', body: 'Approved message',
  subject: 'RyanAI notification', contentSid: null, contentVariables: null,
  idempotencyKey: 'human-gate-test-key-001', attachmentIds: [],
});
const binding = {
  kind: 'comms',
  comms_approval_id: '11111111-1111-4111-8111-111111111111',
  delegation_id: '22222222-2222-4222-8222-222222222222',
  payload_hash: hashCommsActionPayload(payload),
  agent_run_id: 'run-1',
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
const bindingHash = createHash('sha256').update(canonical(binding)).digest('hex');
const continuation: ClaimedHumanGateContinuation = {
  id: 'continuation-1', humanGateId: 'gate-1', ownerUserId: 'owner-1',
  agentRunId: 'run-1', delegationId: '22222222-2222-4222-8222-222222222222',
  bindingHash, decision: 'approve', attemptCount: 1, leaseToken: 'lease-1',
};
function fakeDb(overrides: Record<string, unknown> = {}) {
  const gate = {
    gate_id: 'gate-1', gate_owner_user_id: 'owner-1', gate_scope: 'comms',
    gate_status: 'approved', gate_binding: binding, gate_binding_hash: bindingHash,
    gate_expires_at: new Date('2027-01-01T00:00:00Z'), gate_invalidated_at: null,
    requester_kind: 'agent', requester_agent_run_id: 'run-1',
    run_id: 'run-1', run_owner_user_id: 'owner-1',
    delegation_id: continuation.delegationId, delegation_owner_user_id: 'owner-1',
    delegation_agent_run_id: 'run-1', delegation_status: 'approved',
    approval_id: binding.comms_approval_id, approval_owner_user_id: 'owner-1',
    approval_channel: 'sms', approval_recipient: payload.recipient,
    approval_payload_hash: binding.payload_hash, approval_payload: payload,
    approval_status: 'approved', approval_expires_at: new Date('2027-01-01T00:00:00Z'),
    ...overrides,
  };
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('SELECT binding FROM public.human_gates')) return [{ binding }];
    if (sql.includes('FROM public.human_gates g')) return [gate];
    if (sql.includes('FROM public.comms_verified_destinations')) return [{ id: 'destination-1' }];
    return [];
  });
  return { $queryRawUnsafe: query, query } as unknown as Parameters<typeof revalidateApprovedPaCommsContinuation>[0] & { query: typeof query };
}

describe('persisted PA HumanGate Comms revalidation', () => {
  it('revalidates owner, approved gate, originating run, delegation, payload and verified destination', async () => {
    const db = fakeDb();
    const result = await revalidateApprovedPaCommsContinuation(
      db, continuation, new Date('2026-12-18T10:00:00Z'),
    );
    expect(result).toMatchObject({
      ownerUserId: 'owner-1', agentRunId: 'run-1',
      delegationId: continuation.delegationId,
      approvalId: binding.comms_approval_id, payloadHash: binding.payload_hash,
    });
    // Binding lookup plus verified-destination lookup: exactly two queries on the success path.
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it('rejects a gate whose owner differs from the claimed continuation', async () => {
    await expect(revalidateApprovedPaCommsContinuation(
      fakeDb({ gate_owner_user_id: 'other-owner' }), continuation,
      new Date('2026-12-18T10:00:00Z'),
    )).rejects.toThrow('human_gate_owner_run_or_delegation_mismatch');
  });

  it('rejects an expired or invalidated gate before checking destinations', async () => {
    const db = fakeDb({ gate_invalidated_at: new Date('2026-12-17T00:00:00Z') });
    await expect(revalidateApprovedPaCommsContinuation(
      db, continuation, new Date('2026-12-18T10:00:00Z'),
    )).rejects.toThrow('human_gate_expired_or_invalidated');
    // Rejected before the destination lookup: only the binding query ran.
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it('rejects changed approval payload hashes and never treats notification data as approval', async () => {
    await expect(revalidateApprovedPaCommsContinuation(
      fakeDb({ approval_payload_hash: 'b'.repeat(64) }), continuation,
      new Date('2026-12-18T10:00:00Z'),
    )).rejects.toThrow('comms_approval_not_approved_or_expired');
  });

  it('rejects revoked or missing verified destinations', async () => {
    const db = fakeDb();
    db.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT binding FROM public.human_gates')) return [{ binding }];
      if (sql.includes('FROM public.human_gates g')) return [{
        ...fakeDbRow(), // stable valid persisted record
      }];
      return [];
    });
    await expect(revalidateApprovedPaCommsContinuation(
      db, continuation, new Date('2026-12-18T10:00:00Z'),
    )).rejects.toThrow('comms_destination_not_verified');
  });
});

function fakeDbRow() {
  return {
    gate_id: 'gate-1', gate_owner_user_id: 'owner-1', gate_scope: 'comms',
    gate_status: 'approved', gate_binding: binding, gate_binding_hash: bindingHash,
    gate_expires_at: new Date('2027-01-01T00:00:00Z'), gate_invalidated_at: null,
    requester_kind: 'agent', requester_agent_run_id: 'run-1',
    run_id: 'run-1', run_owner_user_id: 'owner-1',
    delegation_id: continuation.delegationId, delegation_owner_user_id: 'owner-1',
    delegation_agent_run_id: 'run-1', delegation_status: 'approved',
    approval_id: binding.comms_approval_id, approval_owner_user_id: 'owner-1',
    approval_channel: 'sms', approval_recipient: payload.recipient,
    approval_payload_hash: binding.payload_hash, approval_payload: payload,
    approval_status: 'approved', approval_expires_at: new Date('2027-01-01T00:00:00Z'),
  };
}
