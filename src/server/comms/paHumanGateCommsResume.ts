import { reserveGovernedCommsDispatch } from './governedDispatch.js';
import { sendGovernedCommsProvider } from './governedProviderAdapters.js';
import type { CommsActionPayload } from './authorization.js';
import { executeGovernedProviderLifecycle } from './governedProviderLifecycle.js';
import { revalidateApprovedPaCommsContinuation } from './paHumanGateRevalidation.js';
import { markOutboundCommsDispatchUncertain } from './outboundDispatch.js';
import {
  processOnePaHumanGateContinuation,
  type ClaimedHumanGateContinuation,
  type HumanGateContinuationResult,
} from './paHumanGateContinuationWorker.js';

type ProviderResult = { providerMessageId: string; providerStatus: string };
type Db = Parameters<typeof revalidateApprovedPaCommsContinuation>[0] & {
  $transaction<T>(work: (tx: any) => Promise<T>): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export type PaHumanGateCommsResumeDependencies = {
  db: Db;
  assertLease: () => Promise<boolean>;
  /** Provider adapter must implement the approved channel and prepare/scan
   * attachments before invocation. It must not decide or infer approval. */
  sendProvider?: (input: {
  sendProvider: (input: {
    channel: string;
    recipient: string;
    payload: unknown;
    communicationMessageId: string;
    dispatchId: string;
  }) => Promise<ProviderResult>;
};

/** Revalidate durable authority, atomically reserve/consume approval, then
 * invoke provider and persist acceptance through the shared lifecycle. */
export async function resumeApprovedPaHumanGateComms(
  continuation: ClaimedHumanGateContinuation,
  dependencies: PaHumanGateCommsResumeDependencies,
): Promise<'dispatched' | 'replayed' | 'uncertain' | 'blocked'> {
  if (continuation.decision !== 'approve') return 'blocked';
  const action = await revalidateApprovedPaCommsContinuation(dependencies.db, continuation);
  // Until the worker has the same malware-scan and clean-download pipeline as
  // the HTTP route, attachment-bearing actions must fail closed before the
  // approval is consumed or any dispatch reservation is created.
  if (action.payload.attachmentIds.length > 0) {
    throw new Error('human_gate_comms_attachments_not_supported_by_worker');
  }
  if (!await dependencies.assertLease()) throw new Error('human_gate_continuation_lease_lost');

  const provider = action.payload.channel === 'email'
    ? 'resend'
    : action.payload.channel === 'sms' && process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() === 'httpsms'
      ? 'httpsms'
      : 'twilio';

  const governed = await reserveGovernedCommsDispatch(dependencies.db, {
    ownerUserId: action.ownerUserId,
    agentRunId: action.agentRunId,
    approvalId: action.approvalId,
    payload: action.payload,
    provider,
  });
  if (governed.dispatch.replayed) {
    return governed.dispatch.state === 'uncertain' ? 'uncertain' : 'replayed';
  }
  if (!governed.dispatchClaim || governed.dispatchClaim.state !== 'dispatching'
    || governed.dispatchClaim.replayed) return 'replayed';

  if (!await dependencies.assertLease()) {
    await markOutboundCommsDispatchUncertain(
      dependencies.db as never, governed.dispatch.id,
      'continuation_lease_lost_before_provider_call',
    );
    return 'uncertain';
  }

  const sendProvider = dependencies.sendProvider ?? ((input: { channel: string; recipient: string; payload: unknown; communicationMessageId: string; dispatchId: string }) =>
    sendGovernedCommsProvider({
      payload: input.payload as CommsActionPayload,
      dispatchId: input.dispatchId,
      communicationMessageId: input.communicationMessageId,
    }));
  const result = await executeGovernedProviderLifecycle(dependencies.db as never, {
    communicationMessageId: governed.reservation.id,
    dispatchId: governed.dispatch.id,
    approvalId: action.approvalId,
  }, () => sendProvider({
  }, () => dependencies.sendProvider({
    channel: action.payload.channel,
    recipient: action.payload.recipient,
    payload: action.payload,
    communicationMessageId: governed.reservation.id,
    dispatchId: governed.dispatch.id,
  }));
  return result.status === 'accepted' ? 'dispatched' : 'uncertain';
}

/** One bounded worker invocation; safe for a Netlify Background Function or
 * another explicitly invoked runtime. Durable polling remains authoritative;
 * PostgreSQL NOTIFY is only a wake-up optimization. */
export async function processOnePaHumanGateCommsContinuation(input: {
  db: Db;
  sendProvider?: PaHumanGateCommsResumeDependencies['sendProvider'];
  sendProvider: PaHumanGateCommsResumeDependencies['sendProvider'];
  leaseMs?: number;
  maxAttempts?: number;
}): Promise<HumanGateContinuationResult> {
  return processOnePaHumanGateContinuation({
    db: input.db as never,
    leaseMs: input.leaseMs,
    maxAttempts: input.maxAttempts,
    resumeApprovedAction: (continuation, assertLease) =>
      resumeApprovedPaHumanGateComms(continuation, {
        db: input.db,
        assertLease,
        sendProvider: input.sendProvider,
      }),
  });
}
