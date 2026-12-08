import { describe, expect, it } from 'vitest';
import { assertLegacyGraphToolCallsAuthorized } from './graphToolAuthorization.js';

describe('legacy graph tool authorization', () => {
  const human = { principal: 'owner-1', actorType: 'human' as const };
  const approvedAgent = { principal: 'owner-1', actorType: 'agent' as const, approvedAgentRun: true as const };

  it('requires a trusted human or approved AgentRun before tools can execute', () => {
    expect(() => assertLegacyGraphToolCallsAuthorized(null, [{ name: 'system_diagnostics' }])).toThrow(/authenticated human or approved AgentRun/);
    expect(() => assertLegacyGraphToolCallsAuthorized({ principal: 'owner-1', actorType: 'agent' }, [{ name: 'system_diagnostics' }])).toThrow(/approved AgentRun/);
  });

  it('allows only the two declared read-only tools for an authenticated human', () => {
    expect(() => assertLegacyGraphToolCallsAuthorized(human, [
      { name: 'system_diagnostics' }, { name: 'query_stackoverflow_agents' },
    ])).not.toThrow();
  });

  it('allows the same read-only tools for a revalidated approved AgentRun', () => {
    expect(() => assertLegacyGraphToolCallsAuthorized(approvedAgent, [
      { name: 'system_diagnostics' }, { name: 'query_stackoverflow_agents' },
    ])).not.toThrow();
  });

  it('denies unknown tools and oversized tool batches', () => {
    expect(() => assertLegacyGraphToolCallsAuthorized(human, [{ name: 'execute_shell_command' }])).toThrow(/Gen-X denied/);
    expect(() => assertLegacyGraphToolCallsAuthorized(human, Array.from({ length: 9 }, () => ({ name: 'system_diagnostics' })))).toThrow(/call count/);
  });
});
