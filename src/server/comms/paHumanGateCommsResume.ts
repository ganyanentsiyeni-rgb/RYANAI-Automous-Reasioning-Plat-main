import { reserveGovernedCommsDispatch } from './governedDispatch.js';
import { sendGovernedCommsProvider } from './governedProviderAdapters.js';
import type { CommsActionPayload } from './authorization.js';
import { executeGovernedProviderLifecycle } from './governedProviderLifecycle.js';
import { revalidateApprovedPaCommsContinuation } from './paHumanGateRevalidation.js';
import { markOutboundCommsDispatchUncertain } from './outboundDispatch.js';
import {
  cleanCommsAttachmentUrls,
  downloadCleanCommsAttachments,
  getCommsAttachmentStatuses,
} from './attachments.js';
import {
  processOnePaHumanGateContinuation,
  RetryableHumanGateContinuationError,
  type ClaimedHumanGateContinuation,
  type HumanGateContinuationResult,
} from './paHumanGateContinuationWorker.js';

type ProviderResult = { providerMessageId: string; providerStatus: string };
type PreparedAttachments = {
  emailAttachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
  mediaUrls?: string[];
};
type Db = Parameters<typeof revalidateApprovedPaCommsContinuation>[0] & {
  $transaction<T>(work: (tx: any) => Promise<T>): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export type PaHumanGateCommsResumeDependencies = {
  db: Db;
  assertLease: () => Promise<boolean>;
  /** The provider adapter must not decide or infer approval. */
  sendProvider?: (input: {
    channel: string;
    recipient: string;
    payload: unknown;
    communicationMessageId: string;
    dispatchId: string;
    attachments?: PreparedAttachments;
  }) => Promise<ProviderResult>;
};

async function prepareApprovedAttachments(
  db: Db,
  ownerUserId: string,
  payload: CommsActionPayload,
): Promise<PreparedAttachments | undefined> {
  const ids = [...new Set(payload.attachmentIds ?? [])];
  if (!ids.length) return undefined;
  if (payload.channel === 'voice') {
    throw new Error('human_gate_comms_voice_attachments_unsupported');
  }
  if (payload.channel === 'whatsapp' && payload.contentSid) {
    throw new Error('human_gate_comms_whatsapp_template_attachments_unsupported');
  }
  const states = await getCommsAttachmentStatuses(db as never, ownerUserId, ids);
  if (states.length !== ids.length) {
    throw new Error('human_gate_comms_attachment_owner_or_binding_mismatch');
  }
  if (states.some(item => item.status !== 'clean')) {
    // Scanner is asynchronous. This is known to be pre-provider and safe to retry.
    throw new RetryableHumanGateContinuationError('human_gate_comms_attachments_pending_clean_scan');
  }
  if (payload.channel === 'email') {
    const emailAttachments = await downloadCleanCommsAttachments(db as never, ownerUserId, ids);
    return { emailAttachments };
  }
  // The same owner-bound clean-scan check used by the HTTP route issues
  // short-lived private URLs; no original object URL or unscanned bytes escape.
  const urls = await cleanCommsAttachmentUrls(db as never, ownerUserId, ids, 900);
  return { mediaUrls: ids.map(id => {
    const url = urls.get(id);
    if (!url) throw new Error('human_gate_comms_clean_attachment_url_missing');
    return url;
  }) };
}

/** Revalidate durable authority, prepare only clean attachments, atomically
 * reserve/consume approval, then invoke the shared provider lifecycle. */
/** Revalidate durable authority, atomically reserve/consume approval, then
 * invoke the provider and persist acceptance through the shared lifecycle. */
export async function resumeApprovedPaHumanGateComms(
  continuation: ClaimedHumanGateContinuation,
  dependencies: PaHumanGateCommsResumeDependencies,
): Promise<'dispatched' | 'replayed' | 'uncertain' | 'blocked'> {
  if (continuation.decision !== 'approve') return 'blocked';

  const action = await revalidateApprovedPaCommsContinuation(dependencies.db, continuation);
  if (!await dependencies.assertLease()) {
    throw new Error('human_gate_continuation_lease_lost');
  }

  // Preparation happens before reservation/approval consumption. Pending scans
  // retry with bounded backoff; invalid ownership/type/voice cases close safely.
  const attachments = await prepareApprovedAttachments(
    dependencies.db, action.ownerUserId, action.payload,
  );
  if (!await dependencies.assertLease()) {
    throw new Error('human_gate_continuation_lease_lost');
  }

  // Until the worker uses the same malware-scan and clean-download pipeline as
  // the HTTP route, attachment-bearing actions fail closed before reservation
  // or approval consumption.
  if (action.payload.attachmentIds.length > 0) {
    throw new Error('human_gate_comms_attachments_not_supported_by_worker');
  }
  if (!await dependencies.assertLease()) {
    throw new Error('human_gate_continuation_lease_lost');
  }

  const provider = action.payload.channel === 'email'
    ? 'resend'
    : action.payload.channel === 'sms'
      && process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() === 'httpsms'
      ? 'httpsms'
      : 'twilio';
  if (attachments && provider === 'httpsms') {
    throw new Error('human_gate_comms_httpsms_attachments_unsupported');
  }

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
  if (!governed.dispatchClaim
    || governed.dispatchClaim.state !== 'dispatching'
    || governed.dispatchClaim.replayed) {
    return 'replayed';
  }

  if (!await dependencies.assertLease()) {
    await markOutboundCommsDispatchUncertain(
      dependencies.db as never,
      governed.dispatch.id,
      'continuation_lease_lost_before_provider_call',
    );
    return 'uncertain';
  }

  const sendProvider = dependencies.sendProvider ?? ((input: {
    channel: string;
    recipient: string;
    payload: unknown;
    communicationMessageId: string;
    dispatchId: string;
    attachments?: PreparedAttachments;
  }) => sendGovernedCommsProvider({
    payload: input.payload as CommsActionPayload,
    dispatchId: input.dispatchId,
    communicationMessageId: input.communicationMessageId,
    attachments: input.attachments,
  }));

  const result = await executeGovernedProviderLifecycle(dependencies.db as never, {
    communicationMessageId: governed.reservation.id,
    dispatchId: governed.dispatch.id,
    approvalId: action.approvalId,
  }, () => sendProvider({
    channel: action.payload.channel,
    recipient: action.payload.recipient,
    payload: action.payload,
    communicationMessageId: governed.reservation.id,
    dispatchId: governed.dispatch.id,
    attachments,
  }));

  return result.status === 'accepted' ? 'dispatched' : 'uncertain';
}

/** One bounded worker invocation. Durable polling remains authoritative;
 * PostgreSQL NOTIFY is only a wake-up optimization. */
export async function processOnePaHumanGateCommsContinuation(input: {
  db: Db;
  sendProvider?: PaHumanGateCommsResumeDependencies['sendProvider'];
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
