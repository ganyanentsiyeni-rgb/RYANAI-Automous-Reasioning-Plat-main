import { describe, expect, it } from 'vitest';
import { resolveDeploymentCapabilityReplay } from './agentRunCapabilityReplay.js';

const releaseRequestId = 'delegation-1';
const executed = {
  id: 'e2',
  eventType: 'pa.capability.executed',
  payload: {
    capability: 'deployment.execute',
    releaseRequestId,
    dispatchAccepted: true,
    workflowId: 'netlify-deploy.yml',
    ref: 'main',
    commitSha: 'abc123',
    dispatchedAt: '2026-12-09T12:00:00.000Z',
  },
};
const started = {
  id: 'e1',
  eventType: 'pa.capability.started',
  payload: { capability: 'deployment.execute', releaseRequestId },
};

describe('deployment capability replay guard', () => {
  it('allows a first dispatch when no intent or receipt exists', () => {
    expect(resolveDeploymentCapabilityReplay([], releaseRequestId)).toEqual({ state: 'new' });
  });

  it('reuses the durable dispatch receipt instead of dispatching again', () => {
    expect(resolveDeploymentCapabilityReplay([started, executed], releaseRequestId)).toEqual({
      state: 'completed',
      eventId: 'e2',
      payload: executed.payload,
    });
  });

  it('blocks an ambiguous started-without-receipt dispatch', () => {
    expect(resolveDeploymentCapabilityReplay([started], releaseRequestId)).toEqual({ state: 'ambiguous' });
  });

  it('does not confuse another delegation with this dispatch', () => {
    expect(resolveDeploymentCapabilityReplay([{
      ...started,
      payload: { ...started.payload, releaseRequestId: 'another-delegation' },
    }], releaseRequestId)).toEqual({ state: 'new' });
  });

  it('fails closed when the completion receipt is incomplete', () => {
    expect(resolveDeploymentCapabilityReplay([{
      ...executed,
      payload: { ...executed.payload, workflowId: undefined },
    }], releaseRequestId)).toEqual({ state: 'ambiguous' });
  });

  it('treats a later unfinished intent as ambiguous even after an earlier receipt', () => {
    expect(resolveDeploymentCapabilityReplay([executed, { ...started, id: 'e3' }], releaseRequestId)).toEqual({ state: 'ambiguous' });
  });
});
