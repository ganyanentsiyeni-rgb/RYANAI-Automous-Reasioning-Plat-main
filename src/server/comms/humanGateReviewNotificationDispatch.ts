import type { CommsActionPayload } from './authorization.js';
import { reserveGovernedCommsDispatch, type GovernedCommsProvider } from './governedDispatch.js';
import { executeGovernedProviderLifecycle } from './governedProviderLifecycle.js';
import { sendGovernedCommsProvider } from './governedProviderAdapters.js';

export type OwnerReviewNoticeChannel = 'whatsapp' | 'sms' | 'email';

export type OwnerReviewNoticeOutcome = {
  channel: OwnerReviewNoticeChannel;
  status: 'accepted' | 'replayed' | 'uncertain' | 'failed';
};

type ReviewNoticePrisma = Parameters<typeof reserveGovernedCommsDispatch>[0];

function providerFor(channel: OwnerReviewNoticeChannel): GovernedCommsProvider {
  if (channel === 'email') return 'resend';
  if (channel === 'sms' && process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() === 'httpsms') return 'httpsms';
  return 'twilio';
}

/**
 * Send one owner review notice through the same one-winner boundary used for
 * every other Comms send. The approval row was created as pre-approved by the
 * review-notification policy rule, so this function consumes it exactly once.
 *
 * It never throws and never retries. Ambiguous provider outcomes are reported
 * as `uncertain` for reconciliation, because a blind retry could duplicate a
 * message the provider already accepted.
 */
export async function dispatchOwnerReviewNotice(
  prisma: ReviewNoticePrisma,
  input: {
    ownerUserId: string;
    agentRunId: string;
    approvalId: string;
    channel: OwnerReviewNoticeChannel;
    payload: CommsActionPayload;
  },
): Promise<OwnerReviewNoticeOutcome> {
  const { channel, payload } = input;
  let reserved: Awaited<ReturnType<typeof reserveGovernedCommsDispatch>>;
  try {
    reserved = await reserveGovernedCommsDispatch(prisma, {
      ownerUserId: input.ownerUserId,
      agentRunId: input.agentRunId,
      approvalId: input.approvalId,
      payload,
      provider: providerFor(channel),
    });
  } catch {
    return { channel, status: 'failed' };
  }

  if (reserved.dispatch.replayed) {
    return { channel, status: reserved.dispatch.state === 'uncertain' ? 'uncertain' : 'replayed' };
  }
  if (!reserved.dispatchClaim || reserved.dispatchClaim.state !== 'dispatching' || reserved.dispatchClaim.replayed) {
    return { channel, status: 'replayed' };
  }

  try {
    const result = await executeGovernedProviderLifecycle(prisma as never, {
      communicationMessageId: reserved.reservation.id,
      dispatchId: reserved.dispatch.id,
      approvalId: input.approvalId,
    }, () => sendGovernedCommsProvider({
      payload,
      dispatchId: reserved.dispatch.id,
      communicationMessageId: reserved.reservation.id,
    }));
    return { channel, status: result.status === 'accepted' ? 'accepted' : 'uncertain' };
  } catch {
    return { channel, status: 'uncertain' };
  }
}
