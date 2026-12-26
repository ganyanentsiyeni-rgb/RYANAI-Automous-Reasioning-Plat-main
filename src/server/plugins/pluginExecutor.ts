import {
  type PluginAdapterExecutionRequest,
  type PluginAdapterExecutionResult,
  type PluginRegistry,
} from './pluginRegistry.js';

export interface PluginExecutionAuthorizationInput {
  readonly providerId: string;
  readonly capabilityId: string;
  readonly actorId: string;
  readonly workspaceId?: string;
  readonly requestId: string;
  readonly connectionRef: string;
  readonly payload: unknown;
  readonly humanApproval?: { readonly approvalId: string; readonly payloadHash: string };
}

export interface PluginExecutionAuthorization {
  readonly allowed: boolean;
  readonly reason?: string;
}

export type PluginExecutionAuthorizer = (
  input: PluginExecutionAuthorizationInput,
) => Promise<PluginExecutionAuthorization>;

export interface PluginHumanApprovalVerificationInput {
  readonly ownerUserId: string;
  readonly providerId: string;
  readonly capabilityId: string;
  readonly connectionId: string;
  readonly payload: unknown;
  readonly approvalId: string;
  readonly payloadHash: string;
}

export interface PluginHumanApprovalVerification {
  readonly approvalId: string;
  readonly payloadHash: string;
  readonly providerId: string;
  readonly capabilityId: string;
  readonly connectionId: string;
}

export type PluginHumanApprovalVerifier = (
  input: PluginHumanApprovalVerificationInput,
) => Promise<PluginHumanApprovalVerification>;

export interface ExecutePluginCapabilityInput {
  readonly providerId: string;
  readonly request: PluginAdapterExecutionRequest;
  readonly actorId: string;
  readonly connectionRef: string;
  readonly requestId: string;
  readonly workspaceId?: string;
  readonly humanApproval?: { readonly approvalId: string; readonly payloadHash: string };
  readonly signal: AbortSignal;
  readonly providerPreferenceEnabled?: boolean;
}

export async function executePluginCapability(
  registry: PluginRegistry,
  authorizer: PluginExecutionAuthorizer,
  input: ExecutePluginCapabilityInput,
  humanApprovalVerifier?: PluginHumanApprovalVerifier,
): Promise<PluginAdapterExecutionResult> {
  const manifest = registry.get(input.providerId);
  if (!manifest) throw new Error(`Unknown plugin provider: ${input.providerId}.`);
  const capability = manifest.capabilities.find((item) => item.id === input.request.capabilityId);
  if (!capability) {
    throw new Error(`Unknown capability ${input.request.capabilityId} for ${input.providerId}.`);
  }
  if (!registry.hasAdapter(input.providerId)) {
    throw new Error(`Plugin ${input.providerId} is adapter_required; execution is unavailable.`);
  }
  // Preflight the exact capability before authorization or consuming a HumanGate
  // approval. A provider-level adapter flag is insufficient for partial adapters.
  if (!manifest.adapterCapabilities.includes(input.request.capabilityId)) {
    throw new Error(`Plugin ${input.providerId} adapter does not implement capability ${input.request.capabilityId}; execution is unavailable.`);
  }
  if (input.signal.aborted) throw new Error('Plugin execution was cancelled before authorization.');
  if (!input.actorId.trim() || !input.connectionRef.trim() || !input.requestId.trim()) {
    throw new Error('Plugin execution requires actorId, connectionRef and requestId.');
  }

  const authorization = await authorizer({
    providerId: input.providerId,
    capabilityId: input.request.capabilityId,
    actorId: input.actorId,
    workspaceId: input.workspaceId,
    requestId: input.requestId,
    connectionRef: input.connectionRef,
    payload: input.request.input,
    ...(input.humanApproval ? { humanApproval: input.humanApproval } : {}),
  });
  if (!authorization.allowed) {
    throw new Error(authorization.reason?.trim() || 'Plugin execution was denied by authorization policy.');
  }
  if (capability.requiresHumanApproval) {
    const requestedApproval = input.humanApproval;
    if (!requestedApproval?.approvalId.trim() || !requestedApproval.payloadHash.trim()) {
      throw new Error('Human approval is required: a verified, payload-bound approval is required for this plugin capability.');
    }
    if (!humanApprovalVerifier) {
      throw new Error('Plugin HumanGate verifier is not configured; mutating plugin execution remains blocked.');
    }
    const verified = await humanApprovalVerifier({
      ownerUserId: input.actorId,
      providerId: input.providerId,
      capabilityId: input.request.capabilityId,
      connectionId: input.connectionRef,
      payload: input.request.input,
      approvalId: requestedApproval.approvalId,
      payloadHash: requestedApproval.payloadHash,
    });
    if (
      verified.approvalId !== requestedApproval.approvalId
      || verified.payloadHash !== requestedApproval.payloadHash
      || verified.providerId !== input.providerId
      || verified.capabilityId !== input.request.capabilityId
      || verified.connectionId !== input.connectionRef
    ) {
      throw new Error('Plugin HumanGate verifier returned approval evidence for a different action or connection.');
    }
  }

  return registry.execute(input.providerId, input.request, {
    connectionRef: input.connectionRef,
    actorId: input.actorId,
    workspaceId: input.workspaceId,
    requestId: input.requestId,
    capabilityId: input.request.capabilityId,
    signal: input.signal,
    providerPreferenceEnabled: input.providerPreferenceEnabled,
  });
}
