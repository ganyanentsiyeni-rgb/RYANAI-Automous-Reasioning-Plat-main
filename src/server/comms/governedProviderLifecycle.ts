import { completeOutboundCommunication } from './history.js';
import {
  markOutboundCommsDispatchAccepted,
  markOutboundCommsDispatchUncertain,
} from './outboundDispatch.js';
import { finishCommsAction } from './authorization.js';

type ProviderResult = {
  providerMessageId: string;
  providerStatus: string;
};

type DispatchPersistence = {
  communicationMessageId: string;
  dispatchId: string;
  approvalId: string;
};

type ProviderLifecycleDatabase = {
  communicationMessage: {
    update(args: unknown): Promise<unknown>;
  };
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  outboundCommsDispatch: {
    updateMany(args: unknown): Promise<unknown>;
  };
};

export type GovernedProviderLifecycleResult =
  | { status: 'accepted'; providerMessageId: string; providerStatus: string }
  | { status: 'uncertain' };

/**
 * Executes provider I/O only after the caller has committed the governed
 * reservation/approval transaction. Any error after entering the adapter is
 * treated as ambiguous and parked; callers must never auto-retry it.
 */
export async function executeGovernedProviderLifecycle(
  db: ProviderLifecycleDatabase,
  persistence: DispatchPersistence,
  send: () => Promise<ProviderResult>,
): Promise<GovernedProviderLifecycleResult> {
  try {
    const result = await send();
    if (!result.providerMessageId) throw new Error('provider_message_id_missing');

    // Persist dispatch acceptance first: receipts may race the response and
    // are monotonic; the accepted transition must not overwrite a later receipt.
    await markOutboundCommsDispatchAccepted(db as never, {
      dispatchId: persistence.dispatchId,
      providerMessageId: result.providerMessageId,
    });
    await completeOutboundCommunication(db as never, {
      id: persistence.communicationMessageId,
      providerMessageId: result.providerMessageId,
      status: result.providerStatus,
    });
    await finishCommsAction(db, persistence.approvalId, {
      status: 'accepted',
      providerMessageId: result.providerMessageId,
      providerStatus: result.providerStatus,
    });
    return {
      status: 'accepted',
      providerMessageId: result.providerMessageId,
      providerStatus: result.providerStatus,
    };
  } catch (error) {
    // Once provider invocation starts, even a timeout or persistence failure
    // can mean the provider accepted the message. Never schedule a blind retry.
    await finishCommsAction(db, persistence.approvalId, { status: 'unknown' }).catch(() => undefined);
    await markOutboundCommsDispatchUncertain(
      db as never, persistence.dispatchId, 'provider_request_or_acceptance_persistence_failed',
    ).catch(() => undefined);
    throw error;
  }
}
