import type { Prisma } from '@prisma/client';
import { beginOutboundCommunication } from './history.js';
import { reserveOutboundCommsDispatch, claimOutboundCommsDispatch } from './outboundDispatch.js';
import { claimCommsAction, type CommsActionPayload } from './authorization.js';

type TransactionalCommsDatabase = Pick<Prisma.TransactionClient, never> & {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
};

export type GovernedCommsDispatchInput = {
  ownerUserId: string;
  agentRunId: string | null;
  approvalId: string;
  payload: CommsActionPayload;
  provider: 'twilio' | 'httpsms' | 'resend';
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
