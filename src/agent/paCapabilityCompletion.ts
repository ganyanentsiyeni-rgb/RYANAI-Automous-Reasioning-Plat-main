import { createHash } from 'node:crypto';
import { PA_DELEGATION_CAPABILITIES, type PADelegationCapability } from './paJarvisHandshake.js';

export interface PACapabilityReceipt {
  capability: PADelegationCapability;
  status: 'passed' | 'failed' | 'queued' | 'skipped' | 'provider_blocked';
  evidenceReferences: string[];
  childRunId?: string;
  workflowId?: string;
  commitSha?: string;
  dispatchAccepted?: boolean;
  reportDigest?: string;
  reportSource?: string;
  repositoryInspection?: {
    repositoryFullName: string;
    commitSha: string;
    inspectedAt: string;
    source: 'github-oauth-read-only';
  };
}

/** A delegated run cannot be finalized from reasoning output alone. */
export function assertPACompletionCapabilityReceipts(scopeValue: unknown, receipts: PACapabilityReceipt[]): void {
  if (!scopeValue || typeof scopeValue !== 'object' || Array.isArray(scopeValue)) return;
  const scope = scopeValue as Record<string, unknown>;
  const hasDelegationId = Object.prototype.hasOwnProperty.call(scope, 'paDelegationId');
  const hasCapabilities = Object.prototype.hasOwnProperty.call(scope, 'capabilities');
  if (!hasDelegationId && !hasCapabilities) return;
  if (!hasDelegationId || !hasCapabilities || typeof scope.paDelegationId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(scope.paDelegationId)) {
    throw new Error('PA delegation cannot be finalized: delegation identity or approved capability scope is malformed.');
  }
  if (!Array.isArray(scope.capabilities) || scope.capabilities.length === 0 ||
      scope.capabilities.some((item) => typeof item !== 'string' || !PA_DELEGATION_CAPABILITIES.includes(item as PADelegationCapability)) ||
      new Set(scope.capabilities).size !== scope.capabilities.length) {
    throw new Error('PA delegation cannot be finalized: approved capability scope is missing or invalid.');
  }
  const expected = scope.capabilities as PADelegationCapability[];
  const byCapability = new Map<PADelegationCapability, PACapabilityReceipt>();
  for (const receipt of receipts) {
    if (!expected.includes(receipt.capability) || byCapability.has(receipt.capability)) {
      throw new Error('PA delegation cannot be finalized: capability receipts contain an unexpected or duplicate capability.');
    }
    byCapability.set(receipt.capability, receipt);
  }
  const missing = expected.filter((capability) => !byCapability.has(capability));
  if (missing.length) throw new Error('PA delegation cannot be finalized: missing capability receipts: ' + missing.join(', ') + '.');
  for (const capability of expected) {
    const receipt = byCapability.get(capability)!;
    if (capability === 'comms.task.create' && (typeof receipt.childRunId !== 'string' || !receipt.childRunId.startsWith('comms_assist_'))) {
      throw new Error('PA delegation cannot be finalized: comms.task.create has no durable child task reference.');
    }
    if (capability === 'ai-inspector.inspect' &&
        (typeof receipt.reportDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(receipt.reportDigest) ||
         receipt.reportSource !== 'scripts/ai-inspector-audit.mjs')) {
      throw new Error('PA delegation cannot be finalized: ai-inspector.inspect has no verifiable report digest and source.');
    }
    if (capability === 'deployment.execute' && (receipt.status !== 'queued' || receipt.workflowId !== 'deploy-platforms.yml' || receipt.dispatchAccepted !== true || typeof receipt.commitSha !== 'string' || !/^[a-f0-9]{40}$/i.test(receipt.commitSha))) {
      throw new Error('PA delegation cannot be finalized: deployment.execute lacks an exact-SHA accepted Push Deploy workflow receipt.');
    }
    const validStatus = receipt.status === 'passed' || capability === 'deployment.execute' && receipt.status === 'queued';
    if (!validStatus || !Array.isArray(receipt.evidenceReferences) || receipt.evidenceReferences.length === 0 ||
        receipt.evidenceReferences.some((reference) => typeof reference !== 'string' || !reference.trim())) {
      throw new Error('PA delegation cannot be finalized: ' + capability + ' has no passed, evidence-backed receipt.');
    }
  }
}


/** Every capability receipt must resolve to its own durable, capability-matched evidence event. */
export function assertPACapabilityEvidenceEvents(
  receipts: PACapabilityReceipt[],
  evidenceEvents: Array<{ id: string; eventType: string; payload: unknown }>,
): void {
  for (const receipt of receipts) {
    if (receipt.evidenceReferences.length !== 1 ||
        !/^agent-run-evidence:[A-Za-z0-9_-]+$/.test(receipt.evidenceReferences[0])) {
      throw new Error('PA capability receipt must reference exactly one durable AgentRun evidence event.');
    }
    const evidenceId = receipt.evidenceReferences[0].slice('agent-run-evidence:'.length);
    const event = evidenceEvents.find((item) => item.id === evidenceId && item.eventType === 'pa.capability.executed');
    const payload = event?.payload && typeof event.payload === 'object'
      ? event.payload as Record<string, unknown>
      : null;
    if (!payload || payload.capability !== receipt.capability || payload.genxDecision !== 'ALLOW') {
      throw new Error('PA capability receipt does not match a persisted, Gen-X-authorized execution event: ' + receipt.capability + '.');
    }
    if (receipt.capability === 'diagnostics.run' &&
        (payload.readOnly !== true || payload.externalActions !== 'none' ||
         typeof receipt.reportDigest !== 'string' || payload.digest !== receipt.reportDigest ||
         !/^[a-f0-9]{64}$/i.test(receipt.reportDigest))) {
      throw new Error('PA diagnostics receipt is not bound to its read-only report digest.');
    }
    if (receipt.capability === 'ai-inspector.inspect') {
      const report = typeof payload.report === 'string' ? payload.report : '';
      const digest = createHash('sha256').update(report, 'utf8').digest('hex');
      if (payload.readOnly !== true || payload.externalActions !== 'none' ||
          payload.reportDigest !== receipt.reportDigest || digest !== receipt.reportDigest ||
          payload.reportSource !== receipt.reportSource) {
        throw new Error('PA AI Inspector receipt is not bound to the exact persisted report and digest.');
      }
    }
    if (receipt.capability === 'comms.task.create' &&
        (payload.internalOnly !== true || payload.outboundDispatch !== false ||
         payload.childRunId !== receipt.childRunId)) {
      throw new Error('PA Comms receipt is not bound to its internal-only child task event.');
    }
    if (receipt.capability === 'deployment.execute' &&
        (payload.dispatchAccepted !== true || payload.providerDeploymentComplete !== false ||
         payload.workflowId !== receipt.workflowId || payload.commitSha !== receipt.commitSha)) {
      throw new Error('PA deployment receipt is not bound to its accepted exact-SHA dispatch event.');
    }
  }
}

/** Bind the repository.inspect receipt to the exact append-only evidence event. */
export function assertPARepositoryInspectionEvidence(
  receipts: PACapabilityReceipt[],
  evidenceEvents: Array<{ id: string; eventType: string; payload: unknown }>,
): void {
  const receipt = receipts.find((item) => item.capability === 'repository.inspect');
  if (!receipt) return;
  const snapshot = receipt.repositoryInspection;
  if (!snapshot || !snapshot.repositoryFullName.trim() ||
      !/^[a-f0-9]{40}$/i.test(snapshot.commitSha) ||
      !snapshot.inspectedAt.trim() || snapshot.source !== 'github-oauth-read-only' ||
      receipt.evidenceReferences.length !== 1 ||
      !receipt.evidenceReferences[0].startsWith('agent-run-evidence:')) {
    throw new Error('PA repository inspection cannot be finalized: exact snapshot metadata or evidence reference is missing.');
  }
  const evidenceId = receipt.evidenceReferences[0].slice('agent-run-evidence:'.length);
  const evidence = evidenceEvents.find((event) => event.id === evidenceId && event.eventType === 'pa.capability.executed');
  const payload = evidence?.payload && typeof evidence.payload === 'object'
    ? evidence.payload as Record<string, unknown>
    : null;
  if (!payload || payload.capability !== 'repository.inspect' ||
      payload.repositoryFullName !== snapshot.repositoryFullName ||
      payload.commitSha !== snapshot.commitSha ||
      payload.inspectedAt !== snapshot.inspectedAt ||
      payload.source !== snapshot.source || payload.readOnly !== true) {
    throw new Error('PA repository inspection cannot be finalized: evidence event does not match the exact inspected repository snapshot.');
  }
}
