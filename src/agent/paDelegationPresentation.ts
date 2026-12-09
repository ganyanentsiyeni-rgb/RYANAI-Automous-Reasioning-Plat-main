export type PADelegationDisplayInput = {
  delegationStatus: string;
  requestedCapabilities: string[];
  agentRun?: {
    status: string;
    approvalStatus: string;
    result?: unknown;
  } | null;
  receipt?: {
    result?: unknown;
  } | null;
};

export type PADelegationDisplayState = {
  status: string;
  evidenceLabel: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function capabilityReceipts(input: PADelegationDisplayInput): unknown[] {
  const runResult = asRecord(input.agentRun?.result);
  const receiptResult = asRecord(input.receipt?.result);
  const source = Array.isArray(runResult?.capabilityReceipts)
    ? runResult.capabilityReceipts
    : receiptResult?.capabilityReceipts;
  return Array.isArray(source) ? source : [];
}

/**
 * Build a conservative UI projection. A recorded receipt is not represented as
 * verified: this list endpoint does not re-run the append-only evidence-chain check.
 */
export function derivePADelegationDisplayState(input: PADelegationDisplayInput): PADelegationDisplayState {
  const run = input.agentRun;
  let status: string;
  if (run?.approvalStatus === 'rejected' || input.delegationStatus === 'rejected') {
    status = 'rejected';
  } else if (input.delegationStatus === 'approving') {
    status = 'approval in progress';
  } else if (run?.approvalStatus === 'pending' && run.status === 'queued') {
    status = 'pending approval';
  } else if (run?.status === 'completed' || run?.status === 'failed' || run?.status === 'cancelled') {
    status = run.status;
  } else {
    status = input.delegationStatus.replaceAll('_', ' ');
  }

  const receipts = capabilityReceipts(input).map(asRecord);
  if (receipts.length === 0) {
    return {
      status,
      evidenceLabel: run?.status === 'completed'
        ? 'missing · verification required'
        : 'not available yet',
    };
  }

  const byCapability = new Map<string, Record<string, unknown>>();
  let malformed = false;
  for (const receipt of receipts) {
    if (!receipt || typeof receipt.capability !== 'string' || byCapability.has(receipt.capability)) {
      malformed = true;
      continue;
    }
    const refs = receipt.evidenceReferences;
    if (receipt.status !== 'passed' || !Array.isArray(refs) || refs.length !== 1 ||
        typeof refs[0] !== 'string' || !/^agent-run-evidence:[A-Za-z0-9_-]+$/.test(refs[0])) {
      malformed = true;
    }
    byCapability.set(receipt.capability, receipt);
  }

  const expected = input.requestedCapabilities;
  const complete = expected.length > 0 && expected.every((capability) => byCapability.has(capability))
    && byCapability.size === expected.length;
  if (run?.status !== 'completed') {
    return {
      status,
      evidenceLabel: malformed || !complete
        ? 'partial · not verified'
        : 'recorded · not verified',
    };
  }
  if (!complete || malformed) {
    return { status, evidenceLabel: 'incomplete · verification required' };
  }
  return { status, evidenceLabel: 'recorded · chain verification required' };
}
