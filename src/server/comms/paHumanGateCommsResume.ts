import type { Prisma } from '@prisma/client';
import { reserveGovernedCommsDispatch, type GovernedCommsProvider } from './governedDispatch.js';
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
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export type PaHumanGateCommsResumeDependencies = {
  db: Db;
  assertLease: () => Promise<boolean>;
  /** The provider adapter must not decide or infer approval. */
  sendProvider?: (input: {
    channel: string;
    recipient: string;
    payload: CommsActionPayload;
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

  let action: Awaited<ReturnType<typeof revalidateApprovedPaCommsContinuation>>;
  let attachments: PreparedAttachments | undefined;
  let provider: 'twilio' | 'httpsms' | 'resend';
  let provider: GovernedCommsProvider;
  try {
    action = await revalidateApprovedPaCommsContinuation(dependencies.db, continuation);
    if (!await dependencies.assertLease()) {
      throw new Error('human_gate_continuation_lease_lost');
    }

    // Preparation happens before reservation/approval consumption. Pending scans
    // retry with bounded backoff; deterministic authorization/binding failures
    // are blocked here, before a dispatch row or provider request can exist.
    attachments = await prepareApprovedAttachments(
      dependencies.db, action.ownerUserId, action.payload,
    );
    if (!await dependencies.assertLease()) {
      throw new Error('human_gate_continuation_lease_lost');
    }

    provider = action.payload.channel === 'email'
      ? 'resend'
      : action.payload.channel === 'sms'
        && process.env.RYANAI_SMS_PROVIDER?.trim().toLowerCase() === 'httpsms'
        ? 'httpsms'
        : 'twilio';
    if (attachments && provider === 'httpsms') {
      throw new Error('human_gate_comms_httpsms_attachments_unsupported');
    }
  } catch (error) {
    if (error instanceof RetryableHumanGateContinuationError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    if (reason === 'human_gate_continuation_lease_lost') throw error;
    // These errors are emitted only by persisted HumanGate/Comms authorization
    // and attachment-policy checks. They occur before reservation/provider I/O,
    // so record a definite block rather than a false provider uncertainty.
    const definitePreDispatchBlocks = new Set([
      'comms_approval_payload_invalid',
      'human_gate_decision_not_approved',
      'human_gate_not_found_for_owner',
      'human_gate_binding_mismatch',
      'human_gate_binding_hash_mismatch',
      'human_gate_owner_run_or_delegation_mismatch',
      'human_gate_expired_or_invalidated',
      'comms_approval_not_approved_or_expired',
      'comms_approval_payload_hash_mismatch',
      'comms_destination_not_verified',
      'human_gate_comms_voice_attachments_unsupported',
      'human_gate_comms_whatsapp_template_attachments_unsupported',
      'human_gate_comms_attachment_owner_or_binding_mismatch',
      'human_gate_comms_clean_attachment_url_missing',
      'human_gate_comms_httpsms_attachments_unsupported',
    ]);
    if (definitePreDispatchBlocks.has(reason)) return 'blocked';
    throw error;
  }

  const governed = await reserveGovernedCommsDispatch(dependencies.db, {
    ownerUserId: action.ownerUserId,
    agentRunId: action.agentRunId,
    approvalId: action.approvalId,
    payload: action.payload,
    provider,
    humanGateAuthorization: {
      humanGateId: continuation.humanGateId,
      bindingHash: continuation.bindingHash,
      continuationId: continuation.id,
      leaseToken: continuation.leaseToken,
    },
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
    payload: CommsActionPayload;
    communicationMessageId: string;
    dispatchId: string;
    attachments?: PreparedAttachments;
  }) => sendGovernedCommsProvider({
    payload: input.payload,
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
