import { describe, expect, it, vi } from 'vitest';
import { createPluginRegistry, type PluginAdapter, type PluginManifest } from './pluginRegistry.js';
import { executePluginCapability } from './pluginExecutor.js';

const manifest: PluginManifest = {
  id: 'github',
  displayName: 'GitHub',
  version: '1.0.0',
  categories: ['engineering', 'workflows'],
  description: 'Repository and engineering workflow integration.',
  capabilities: [
    { id: 'repositories.read', risk: 'read', requiresHumanApproval: false },
    { id: 'pull_requests.write', risk: 'write', requiresHumanApproval: true },
  ],
  dataClassifications: ['user_content', 'repository_metadata'],
};

const adapter: PluginAdapter = {
  providerId: 'github',
  adapterVersion: '1.0.0',
  capabilities: ['repositories.read', 'pull_requests.write'],
  execute: vi.fn(async (request, context) => ({
    status: 'completed' as const,
    output: { capability: request.capabilityId, actorId: context.actorId, connectionRef: context.connectionRef },
  })),
};

describe('plugin execution boundary', () => {
  it('requires a registered adapter and authorization before execution', async () => {
    const registry = createPluginRegistry([manifest]);
    const authorizer = vi.fn(async () => ({ allowed: true }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'repositories.read', input: { repo: 'example' } },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      signal: new AbortController().signal,
    })).rejects.toThrow('adapter_required');
    expect(authorizer).not.toHaveBeenCalled();
  });

  it('executes only after authorization and passes an opaque connection reference', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const authorizer = vi.fn(async () => ({ allowed: true }));
    const result = await executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'repositories.read', input: { repo: 'example' } },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      signal: new AbortController().signal,
    });
    expect(authorizer).toHaveBeenCalledWith({
      providerId: 'github',
      capabilityId: 'repositories.read',
      actorId: 'user-1',
      requestId: 'req-1',
      connectionRef: 'conn-1',
      payload: { repo: 'example' },
    });
    expect(adapter.execute).toHaveBeenCalledOnce();
    expect(result.output).toEqual({ capability: 'repositories.read', actorId: 'user-1', connectionRef: 'conn-1' });
  });

  it('rejects an unimplemented capability before authorization or HumanGate consumption', async () => {
    const partialAdapter: PluginAdapter = {
      ...adapter,
      capabilities: ['repositories.read'],
    };
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(partialAdapter);
    const authorizer = vi.fn(async () => ({ allowed: true }));
    const humanApprovalVerifier = vi.fn(async () => ({
      approvalId: 'approval-1',
      payloadHash: 'a'.repeat(64),
      providerId: 'github',
      capabilityId: 'pull_requests.write',
      connectionId: 'conn-1',
    }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'pull_requests.write', input: { number: 7 } },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      humanApproval: { approvalId: 'approval-1', payloadHash: 'a'.repeat(64) },
      signal: new AbortController().signal,
    }, humanApprovalVerifier)).rejects.toThrow('does not implement capability pull_requests.write');
    expect(authorizer).not.toHaveBeenCalled();
    expect(humanApprovalVerifier).not.toHaveBeenCalled();
    expect(partialAdapter.execute).not.toHaveBeenCalled();
  });

  it('fails closed when authorization denies execution', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const authorizer = vi.fn(async () => ({ allowed: false, reason: 'Gen-X denied capability.' }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'repositories.read', input: {} },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      signal: new AbortController().signal,
    })).rejects.toThrow('Gen-X denied capability');
    expect(adapter.execute).not.toHaveBeenCalled();
  });

  it('requires explicit human approval for outbound/write capabilities', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const authorizer = vi.fn(async () => ({ allowed: true, reason: 'policy-allowed' }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'pull_requests.write', input: {} },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      signal: new AbortController().signal,
    })).rejects.toThrow('Human approval is required');
    expect(adapter.execute).not.toHaveBeenCalled();
  });

  it('fails closed when no authoritative HumanGate verifier is configured for a mutating action', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const humanApproval = { approvalId: '33333333-3333-4333-8333-333333333333', payloadHash: 'a'.repeat(64) };
    const authorizer = vi.fn(async () => ({ allowed: true }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'pull_requests.write', input: { number: 1 } },
      actorId: 'user-1',
      connectionRef: '44444444-4444-4444-8444-444444444444',
      requestId: 'req-1',
      humanApproval,
      signal: new AbortController().signal,
    })).rejects.toThrow('Plugin HumanGate verifier is not configured');
    expect(adapter.execute).not.toHaveBeenCalled();
  });

  it('does not treat an authorization reason string as proof of human approval', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const authorizer = vi.fn(async () => ({ allowed: true, reason: 'human-approved: PR review recorded' }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'pull_requests.write', input: { number: 1 } },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      signal: new AbortController().signal,
    })).rejects.toThrow('Human approval is required');
    expect(adapter.execute).not.toHaveBeenCalled();
  });

  it('accepts only the approval record bound to the exact request payload', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const humanApproval = { approvalId: 'approval-123', payloadHash: 'sha256:payload-abc' };
    const authorizer = vi.fn(async () => ({ allowed: true }));
    const humanApprovalVerifier = vi.fn(async () => ({
      approvalId: humanApproval.approvalId,
      payloadHash: humanApproval.payloadHash,
      providerId: 'github',
      capabilityId: 'pull_requests.write',
      connectionId: 'conn-1',
    }));
    await executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'pull_requests.write', input: { number: 1 } },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      humanApproval,
      signal: new AbortController().signal,
    }, humanApprovalVerifier);
    expect(authorizer).toHaveBeenCalledWith(expect.objectContaining({ humanApproval }));
    expect(humanApprovalVerifier).toHaveBeenCalledWith({
      ownerUserId: 'user-1',
      providerId: 'github',
      capabilityId: 'pull_requests.write',
      connectionId: 'conn-1',
      payload: { number: 1 },
      approvalId: humanApproval.approvalId,
      payloadHash: humanApproval.payloadHash,
    });
    expect(adapter.execute).toHaveBeenCalledOnce();
  });

  it('rejects an approval record whose payload hash does not match the requested action', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const humanApproval = { approvalId: 'approval-123', payloadHash: 'sha256:approved-other-payload' };
    const authorizer = vi.fn(async () => ({ allowed: true }));
    const humanApprovalVerifier = vi.fn(async () => ({
      approvalId: humanApproval.approvalId,
      payloadHash: 'sha256:payload-abc',
      providerId: 'github',
      capabilityId: 'pull_requests.write',
      connectionId: 'conn-1',
    }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'pull_requests.write', input: { number: 1 } },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      humanApproval,
      signal: new AbortController().signal,
    }, humanApprovalVerifier)).rejects.toThrow('different action or connection');
    expect(adapter.execute).not.toHaveBeenCalled();
  });

  it('never executes when the request is already cancelled', async () => {
    const registry = createPluginRegistry([manifest]);
    registry.registerAdapter(adapter);
    const controller = new AbortController();
    controller.abort();
    const authorizer = vi.fn(async () => ({ allowed: true }));
    await expect(executePluginCapability(registry, authorizer, {
      providerId: 'github',
      request: { capabilityId: 'repositories.read', input: {} },
      actorId: 'user-1',
      connectionRef: 'conn-1',
      requestId: 'req-1',
      signal: controller.signal,
    })).rejects.toThrow('cancelled');
    expect(authorizer).not.toHaveBeenCalled();
    expect(adapter.execute).not.toHaveBeenCalled();
  });
});
