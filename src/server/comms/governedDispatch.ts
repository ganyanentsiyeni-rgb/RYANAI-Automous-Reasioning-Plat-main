import type { Prisma } from '@prisma/client';
import { beginOutboundCommunication } from './history.js';
import { reserveOutboundCommsDispatch, claimOutboundCommsDispatch } from './outboundDispatch.js';
import { claimCommsAction, type CommsActionPayload } from './authorization.js';

type TransactionalCommsDatabase = {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
};

export type HumanGateDispatchAuthorization = {
  humanGateId: string;
  bindingHash: string;
  continuationId: string;
  leaseToken: string;
};

async function assertHumanGateDispatchAuthorization(
  tx: Prisma.TransactionClient,
  ownerUserId: string,
  authorization: HumanGateDispatchAuthorization,
): Promise<void> {
  // Lock both authority rows at the reservation boundary. This closes the
  // time-of-check/time-of-use gap between worker revalidation and approval
  // consumption: invalidation/expiry or lease loss wins before any reservation.
  // Both persisted IDs are TEXT in the canonical migrations; keep comparisons
  // text-typed rather than casting UUID-shaped strings to PostgreSQL UUID.
  const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT g.id
       FROM public.human_gates AS g
       JOIN public.pa_human_gate_continuations AS c
         ON c.human_gate_id = g.id
      WHERE g.id = $1::text
        AND g.owner_user_id = $2
        AND g.status = 'approved'
        AND g.invalidated_at IS NULL
        AND g.expires_at > clock_timestamp()
        AND g.binding_hash = $3
        AND c.id = $4::text
        AND c.owner_user_id = $2
        AND c.binding_hash = $3
        AND c.decision = 'approve'
        AND c.status = 'claimed'
        AND c.lease_token = $5
        AND c.lease_expires_at > clock_timestamp()
      LIMIT 1
      FOR UPDATE OF g, c`,
    authorization.humanGateId,
    ownerUserId,
    authorization.bindingHash,
    authorization.continuationId,
    authorization.leaseToken,
  );
  if (rows.length !== 1) throw new Error('human_gate_expired_or_invalidated');
}

export type GovernedCommsProvider = 'twilio' | 'httpsms' | 'resend';

export type GovernedCommsDispatchInput = {
  ownerUserId: string;
  agentRunId: string | null;
  approvalId: string;
  payload: CommsActionPayload;
  provider: GovernedCommsProvider;
  humanGateAuthorization?: HumanGateDispatchAuthorization;
};

export type GovernedCommsDispatchReservation = {
  reservation: Awaited<ReturnType<typeof beginOutboundCommunication>>;
  dispatch: Awaited<ReturnType<typeof reserveOutboundCommsDispatch>>;
  dispatchClaim: Awaited<ReturnType<typeof claimOutboundCommsDispatch>> | null;
};

/**
 * Shared one-winner reservation boundary for authenticated HTTP and PA worker
 * callers. Reservation, dispatch claim and one-time approval consumption are
 * atomic. Provider I/O MUST begin only after this function commits.
 */
export async function reserveGovernedCommsDispatch(
  prisma: TransactionalCommsDatabase,
  input: GovernedCommsDispatchInput,
): Promise<GovernedCommsDispatchReservation> {
  return prisma.$transaction(async (tx) => {
    if (input.humanGateAuthorization) {
      await assertHumanGateDispatchAuthorization(tx, input.ownerUserId, input.humanGateAuthorization);
    }
    const reservation = await beginOutboundCommunication(tx, {
      channel: input.payload.channel,
      externalAddress: input.payload.recipient,
      body: input.payload.body,
      idempotencyKey: input.payload.idempotencyKey,
      ownerUserId: input.ownerUserId,
    });
    const dispatch = await reserveOutboundCommsDispatch(tx, {
      communicationMessageId: reservation.id,
      agentRunId: input.agentRunId,
      approvalId: input.approvalId,
      channel: input.payload.channel,
      recipient: input.payload.recipient,
      idempotencyKey: input.payload.idempotencyKey,
      provider: input.provider,
    });

    // Replays project persisted state; they never consume approval again.
    if (dispatch.replayed && dispatch.state !== 'reserved') {
      return { reservation, dispatch, dispatchClaim: null };
    }
    const dispatchClaim = await claimOutboundCommsDispatch(tx, dispatch.id);
    if (dispatchClaim.state !== 'dispatching' || dispatchClaim.replayed) {
      return { reservation, dispatch, dispatchClaim };
    }

    // A failed conditional approval claim rolls back the entire reservation.
    await claimCommsAction(tx, input.ownerUserId, input.approvalId, input.payload);
    return { reservation, dispatch, dispatchClaim };
  });
}
