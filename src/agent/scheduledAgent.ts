import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { createChatModel } from '../config/llm.js';
import { recallMemoryTool, rememberFactTool } from './tools/memoryTools.js';

const SCHEDULED_PROMPT = `You are RyanAI, running a scheduled task for the user.
No person is watching this run, so do not ask questions. If the task is unclear, say what you could not do and why.
You can read the user's notes and propose useful facts to remember. You cannot persist memory without a separate Gen-X owner-confirmation context, which unattended scheduled runs do not receive. You cannot send messages, make calls, change files, or schedule more tasks.
Reply with a short result that the user will read later.`;

let agent: ReturnType<typeof createReactAgent> | undefined;

/**
 * The agent for unattended runs. It can read notes and propose memory updates, but
 * Gen-X rejects durable memory writes without request-specific owner approval.
 * It has no tool that sends a message, writes a file, or schedules more tasks.
 */
export function getScheduledAgent() {
  agent ??= createReactAgent({
    llm: createChatModel(),
    tools: [recallMemoryTool, rememberFactTool],
    stateModifier: SCHEDULED_PROMPT,
  });
  return agent;
}
