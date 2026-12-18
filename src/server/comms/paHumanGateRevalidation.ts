import { createHash } from 'node:crypto';
import {
  buildCommsActionPayload,
  hashCommsActionPayload,
  normalizeCommsRecipient,
  type CommsActionPayload,
} from './authorization.js';
import type { ClaimedHumanGateContinuation } from './paHumanGateContinuationWorker.js';

type QueryDatabase = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
};

type PersistedBinding = {
  kind?: unknown;
  comms_approval_id?: unknown;
  payload_hash?: unknown;
  agent_run_id?: unknown;
};

type PersistedApprovalPayload = {
  channel?: unknown;
  recipient?: unknown;
  body?: unknown;
  subject?: unknown;
  contentSid?: unknown;
  contentVariables?: unknown;
  idempotencyKey?: unknown;
  attachmentIds?: unknown;
};

type RevalidationRow = {
  gate_id: string;
  gate_owner_user_id: string;
  gate_scope: string;
  gate_status: string;
  gate_binding: unknown;
  gate_binding_hash: string;
  gate_expires_at: Date;
  gate_invalidated_at: Date | null;
  requester_kind: string;
  requester_agent_run_id: string | null;
  run_id: string | null;
  run_owner_user_id: string | null;
  delegation_id: string | null;
  delegation_owner_user_id: string | null;
  delegation_agent_run_id: string | null;
  delegation_status: string | null;
  approval_id: string | null;
  approval_owner_user_id: string | null;
  approval_channel: string | null;
  approval_recipient: string | null;
  approval_payload_hash: string | null;
  approval_payload: unknown;
  approval_status: string | null;
  approval_expires_at: Date | null;
};

export type RevalidatedPaCommsAction = {
  ownerUserId: string;
  agentRunId: string;
  delegationId: string;
  approvalId: string;
  payloadHash: string;
  payload: CommsActionPayload;
};

/** Match the canonical JSON digest used by HumanGate creation. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function parseActionPayload(value: unknown): CommsActionPayload {
  if (!isRecord(value)) throw new Error('comms_approval_payload_invalid');
  const p = value as PersistedApprovalPayload;
  if (!['whatsapp', 'sms', 'voice', 'email'].includes(String(p.channel))
    || typeof p.recipient !== 'string' || typeof p.body !== 'string'
    || typeof p.subject !== 'string' || typeof p.idempotencyKey !== 'string'
    || !Array.isArray(p.attachmentIds)
    || !p.attachmentIds.every((id) => typeof id === 'string')
    || !(p.contentSid === null || typeof p.contentSid === 'string')
    || !(p.contentVariables === null || typeof p.contentVariables === 'string')) {
    throw new Error('comms_approval_payload_invalid');
  }
  return buildCommsActionPayload({
    channel: p.channel as CommsActionPayload['channel'],
    recipient: p.recipient,
    body: p.body,
    subject: p.subject,
    contentSid: p.contentSid,
    contentVariables: p.contentVariables,
    idempotencyKey: p.idempotencyKey,
    attachmentIds: p.attachmentIds as string[],
  });
}

/**
 * Reload every authorization edge from PostgreSQL immediately before dispatch.
 * This function does not consume approval or call a provider; the shared Comms
 * dispatch service must still atomically reserve and claim the one-time approval.
 */
export async function revalidateApprovedPaCommsContinuation(
  db: QueryDatabase,
  continuation: ClaimedHumanGateContinuation,
  now = new Date(),
): Promise<RevalidatedPaCommsAction> {
  if (continuation.decision !== 'approve') throw new Error('human_gate_decision_not_approved');
  const rows = await db.$queryRawUnsafe<RevalidationRow[]>(
    `SELECT
       g.id AS gate_id, g.owner_user_id AS gate_owner_user_id, g.scope AS gate_scope,
       g.status AS gate_status, g.binding AS gate_binding, g.binding_hash AS gate_binding_hash,
       g.expires_at AS gate_expires_at, g.invalidated_at AS gate_invalidated_at,
       g.requester_kind, g.requester_agent_run_id,
       r.id AS run_id, r.user_id AS run_owner_user_id,
       d.id AS delegation_id, d.owner_user_id AS delegation_owner_user_id,
       d.agent_run_id AS delegation_agent_run_id, d.status AS delegation_status,
       a.id::text AS approval_id, a.owner_user_id::text AS approval_owner_user_id,
       a.channel AS approval_channel, a.recipient AS approval_recipient,
       a.payload_hash AS approval_payload_hash, a.payload AS approval_payload,
       a.status AS approval_status, a.expires_at AS approval_expires_at
     FROM public.human_gates g
     LEFT JOIN public.agent_runs r ON r.id = $3 AND r.user_id = g.owner_user_id
     LEFT JOIN public.pa_delegations d ON d.id = $4::uuid
       AND d.owner_user_id = g.owner_user_id AND d.agent_run_id = r.id
     LEFT JOIN public.comms_send_approvals a ON a.id = $5::uuid
       AND a.owner_user_id = g.owner_user_id
     WHERE g.id = $1 AND g.owner_user_id = $2
     LIMIT 1`,
    continuation.humanGateId,
    continuation.ownerUserId,
    continuation.agentRunId,
    continuation.delegationId,
    // Approval ID is read from the persisted gate binding below, never supplied
    // by the NOTIFY payload or an untrusted worker message.
    await (async () => {
      const bindingRows = await db.$queryRawUnsafe<Array<{ binding: unknown }>>(
        'SELECT binding FROM public.human_gates WHERE id = $1 AND owner_user_id = $2 LIMIT 1',
        continuation.humanGateId, continuation.ownerUserId,
      );
      const binding = bindingRows[0]?.binding;
      if (!isRecord(binding) || typeof binding.comms_approval_id !== 'string') {
        throw new Error('human_gate_comms_approval_binding_missing');
      }
      return binding.comms_approval_id;
    })(),
  );
  const row = rows[0];
  if (!row) throw new Error('human_gate_not_found_for_owner');

  const binding = row.gate_binding as PersistedBinding;
  if (!isRecord(binding) || binding.kind !== 'comms'
    || binding.comms_approval_id !== row.approval_id
    || binding.agent_run_id !== continuation.agentRunId
    || typeof binding.payload_hash !== 'string'
    || !/^[0-9a-f]{64}$/i.test(binding.payload_hash)) {
    throw new Error('human_gate_binding_mismatch');
  }
  if (digest(canonical(binding)) !== row.gate_binding_hash
    || row.gate_binding_hash !== continuation.bindingHash) {
    throw new Error('human_gate_binding_hash_mismatch');
  }
  if (row.gate_owner_user_id !== continuation.ownerUserId
    || row.gate_scope !== 'comms' || row.gate_status !== 'approved'
    || row.requester_kind !== 'agent'
    || row.requester_agent_run_id !== continuation.agentRunId
    || row.run_id !== continuation.agentRunId
    || row.run_owner_user_id !== continuation.ownerUserId
    || row.delegation_id !== continuation.delegationId
    || row.delegation_owner_user_id !== continuation.ownerUserId
    || row.delegation_agent_run_id !== continuation.agentRunId
    || row.delegation_status !== 'approved') {
    throw new Error('human_gate_owner_run_or_delegation_mismatch');
  }
  if (row.gate_invalidated_at || row.gate_expires_at <= now) throw new Error('human_gate_expired_or_invalidated');
  if (!row.approval_id || row.approval_owner_user_id !== continuation.ownerUserId
    || row.approval_status !== 'approved' || !row.approval_expires_at || row.approval_expires_at <= now
    || row.approval_payload_hash !== binding.payload_hash) {
    throw new Error('comms_approval_not_approved_or_expired');
  }

  const payload = parseActionPayload(row.approval_payload);
  if (payload.channel !== row.approval_channel
    || normalizeCommsRecipient(payload.channel, payload.recipient)
      !== normalizeCommsRecipient(payload.channel, row.approval_recipient ?? '')
    || hashCommsActionPayload(payload) !== row.approval_payload_hash) {
    throw new Error('comms_approval_payload_hash_mismatch');
  }

  const destinations = await db.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM public.comms_verified_destinations
      WHERE owner_user_id = $1
        AND channel = CASE WHEN $2 = 'email' THEN 'email' ELSE 'phone' END
        AND normalized_address = $3
        AND revoked_at IS NULL AND verified_at <= $4
      LIMIT 1`,
    continuation.ownerUserId,
    payload.channel,
    normalizeCommsRecipient(payload.channel, payload.recipient),
    now,
  );
  if (destinations.length !== 1) throw new Error('comms_destination_not_verified');
  return {
    ownerUserId: continuation.ownerUserId,
    agentRunId: continuation.agentRunId,
    delegationId: continuation.delegationId,
    approvalId: row.approval_id,
    payloadHash: row.approval_payload_hash!,
    payload,
  };
}
