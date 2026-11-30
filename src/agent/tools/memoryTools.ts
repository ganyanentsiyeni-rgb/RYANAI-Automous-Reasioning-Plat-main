import { tool } from '@langchain/core/tools';
import { evaluateGenXSecurityEvent } from '../../security/genxPolicy.js';
import { z } from 'zod';
import { requireUserId } from './toolContext.js';

function authorizeAgentMemoryMutation(
  userId: string,
  action: 'CREATE' | 'UPDATE' | 'DELETE',
  config: { configurable?: Record<string, unknown> } | undefined,
): void {
  const configurable = config?.configurable ?? {};
  const approval = configurable.ryanaiMemoryApproval;
  const trustedApproval = approval && typeof approval === 'object' && !Array.isArray(approval)
    ? approval as Record<string, unknown>
    : {};
  const policy = evaluateGenXSecurityEvent({
    agentId: 'ryanai-agent-worker',
    principal: userId,
    toolName: 'ryanai_agent_memory',
    action,
    target: 'self',
    actorType: 'agent',
    approvedAgentRun: trustedApproval.approvedAgentRun === true,
    ownerConfirmed: trustedApproval.ownerConfirmed === true,
  });
  if (policy.decision !== 'ALLOW') {
    throw new Error('Gen-X denied agent Memory Vault mutation (' + policy.ruleId + '): ' + policy.reason);
  }
}
import {
  forgetUserFactForPrincipal,
  recallUserFactsForPrincipal,
  rememberUserFactForPrincipal,
} from '../../server/memory/memoryService.js';

export const rememberFactTool = tool(
  async ({ key, value, category }, config) => {
    const userId = requireUserId(config);
    authorizeAgentMemoryMutation(userId, 'CREATE', config);
    return JSON.stringify(await rememberUserFactForPrincipal(userId, key, value, category));
  },
  {
    name: 'remember_fact',
    description: 'Saves a fact or preference through the API-owned, account-scoped memory service. Saving an existing key replaces its value. Gen-X requires a live approved AgentRun and separate request-specific owner confirmation.',
    schema: z.object({
      key: z.string().min(1).max(100).describe('Short label, for example "preferred_language"'),
      value: z.string().min(1).max(2000).describe('The fact to remember'),
      category: z.string().min(1).max(50).default('preference').describe('Group name, for example "project" or "preference"'),
    }),
  },
);

export const recallMemoryTool = tool(
  async ({ query }, config) => {
    const userId = requireUserId(config);
    return JSON.stringify(await recallUserFactsForPrincipal(userId, query));
  },
  {
    name: 'recall_memory',
    description: 'Searches the facts and preferences that were saved for the authenticated user through the API-owned memory service.',
    schema: z.object({
      query: z.string().min(1).max(200).describe('Text to find in saved keys and values'),
    }),
  },
);

export const forgetMemoryTool = tool(
  async ({ key }, config) => {
    const userId = requireUserId(config);
    authorizeAgentMemoryMutation(userId, 'DELETE', config);
    return JSON.stringify(await forgetUserFactForPrincipal(userId, key));
  },
  {
    name: 'forget_memory',
    description: 'Requests deletion of one saved fact by exact key. Agent deletion is fail-closed by Gen-X and requires a separate human-controlled path.',
    schema: z.object({
      key: z.string().min(1).max(100).describe('Exact key of the fact to delete'),
    }),
  },
);

export const memoryTools = [rememberFactTool, recallMemoryTool, forgetMemoryTool];
