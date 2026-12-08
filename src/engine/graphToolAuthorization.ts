import { evaluateGenXSecurityEvent } from "../security/genxPolicy.js";

export type GraphAuthorization = {
  principal: string;
  actorType: 'human' | 'agent';
  approvedAgentRun?: true;
};

export function assertLegacyGraphToolCallsAuthorized(
  authorization: GraphAuthorization | null | undefined,
  calls: Array<{ name: string }>,
): void {
  if (!authorization?.principal?.trim()
      || (authorization.actorType !== 'human' && authorization.actorType !== 'agent')
      || (authorization.actorType === 'agent' && authorization.approvedAgentRun !== true)) {
    throw new Error('Legacy graph tools require authenticated human or approved AgentRun authorization.');
  }
  if (!Array.isArray(calls) || calls.length < 1 || calls.length > 8) {
    throw new Error('Legacy graph tool call count is outside the allowed range.');
  }
  for (const call of calls) {
    const target = call.name === 'system_diagnostics'
      ? 'pa:runtime-diagnostics'
      : call.name === 'query_stackoverflow_agents'
        ? 'public:stackoverflow-search'
        : 'pa:unregistered-tool';
    const decision = evaluateGenXSecurityEvent({
      agentId: 'reasoning-agent',
      principal: authorization.principal,
      toolName: call.name,
      action: 'READ',
      target,
      environment: process.env.NODE_ENV === 'production' ? 'production' : process.env.NODE_ENV === 'staging' ? 'staging' : 'development',
      actorType: authorization.actorType,
      ...(authorization.approvedAgentRun ? { approvedAgentRun: true } : {}),
    });
    if (decision.decision !== 'ALLOW') {
      throw new Error('Gen-X denied legacy graph tool execution: ' + decision.ruleId);
    }
  }
}
