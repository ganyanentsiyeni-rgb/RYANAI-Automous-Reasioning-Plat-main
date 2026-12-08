// src/routes/agentOps.ts
import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { ryanAgentApp } from "../engine/agentGraph.js";
import { HumanMessage } from "@langchain/core/messages";
import { evaluateGenXSecurityEvent } from "../security/genxPolicy.js";

interface AgentTriggerBody {
  objective: string;
}

/**
 * Register objective execution through the agent graph.
 * Missing objectives return HTTP 400; invocation failures become HTTP 500 results.
 */
export async function agentOpsRoutes(fastify: FastifyInstance) {
  fastify.post("/api/agent/evolve", async (request: FastifyRequest<{ Body: AgentTriggerBody }>, reply: FastifyReply) => {
    const { objective } = request.body;
    const principal = (request as FastifyRequest & { authUser?: { id?: string } }).authUser?.id;
    if (!principal) return reply.code(401).send({ error: "Sign in to continue." });

    if (!objective) {
      return reply.code(400).send({ error: "Missing required field: 'objective'" });
    }

    try {
      console.log(`[RyanAI Gateway] Autonomous objective received: "${objective}"`);

      // Invoke the LangGraph ReAct agent pipeline
      const policy = evaluateGenXSecurityEvent({
        agentId: "reasoning-agent", principal, toolName: "api_reasoning_request",
        action: "NETWORK", target: "configured-approved-provider", actorType: "human",
        environment: process.env.NODE_ENV === "production" ? "production" : process.env.NODE_ENV === "staging" ? "staging" : "development",
      });
      if (policy.decision !== "ALLOW") return reply.code(403).send({ error: "Gen-X denied provider inference.", ruleId: policy.ruleId });
      const finalState = await ryanAgentApp.invoke({
        messages: [new HumanMessage(objective)],
        authorization: { principal, actorType: "human" },
      });

      const lastMessage = finalState.messages[finalState.messages.length - 1];

      return reply.send({
        status: "success",
        objective,
        result: lastMessage.content,
      });
    } catch (error: unknown) {
      console.error("[RyanAI Gateway Execution Error]:", error);
      return reply.code(500).send({
        status: "failed",
        error: (error instanceof Error ? error.message : String(error)),
      });
    }
  });
}