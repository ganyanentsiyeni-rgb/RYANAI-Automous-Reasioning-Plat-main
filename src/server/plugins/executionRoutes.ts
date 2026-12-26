import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { evaluateGenXSecurityEvent } from '../../security/genxPolicy.js';
import { requireUser } from '../routes/auth.js';
import { executePluginCapability } from './pluginExecutor.js';
import { pluginRegistry } from './pluginCatalog.js';
import { createPluginHumanGateVerifier, finishPluginHumanGateExecution } from './pluginHumanGate.js';
import { validateProviderWriteInput } from './providerReadAdapters.js';

interface ExecutePluginBody {
  providerId: 'google-calendar' | 'microsoft-365-calendar' | 'gmail' | 'github' | 'slack' | 'asana' | 'linear' | 'notion';
  capabilityId: 'events.read' | 'events.write' | 'messages.read' | 'messages.draft' | 'messages.send' | 'pull_requests.write' | 'messages.post' | 'tasks.write' | 'issues.write' | 'pages.write';
import { createPluginHumanGateVerifier } from './pluginHumanGate.js';

interface ExecutePluginBody {
  providerId: 'google-calendar' | 'microsoft-365-calendar' | 'gmail';
  capabilityId: 'events.read' | 'messages.read';
  connectionRef: string;
  input: Record<string, unknown>;
  humanApproval?: { approvalId: string; payloadHash: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const pluginExecutionRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Body: ExecutePluginBody }>('/api/plugins/execute', {
    preHandler: requireUser,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object',
        required: ['providerId', 'capabilityId', 'connectionRef', 'input'],
        additionalProperties: false,
        properties: {
          providerId: { type: 'string', enum: ['google-calendar', 'microsoft-365-calendar', 'gmail', 'github', 'slack', 'asana', 'linear', 'notion'] },
          capabilityId: { type: 'string', enum: ['events.read', 'events.write', 'messages.read', 'messages.draft', 'messages.send', 'pull_requests.write', 'messages.post', 'tasks.write', 'issues.write', 'pages.write'] },
          providerId: { type: 'string', enum: ['google-calendar', 'microsoft-365-calendar', 'gmail'] },
          capabilityId: { type: 'string', enum: ['events.read', 'messages.read'] },
          connectionRef: { type: 'string', format: 'uuid' },
          input: { type: 'object', additionalProperties: true, maxProperties: 12 },
          humanApproval: {
            type: 'object',
            required: ['approvalId', 'payloadHash'],
            additionalProperties: false,
            properties: {
              approvalId: { type: 'string', format: 'uuid' },
              payloadHash: { type: 'string', pattern: '^[a-fA-F0-9]{64}$' },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    const actor = request.authUser;
    if (!actor?.id) return reply.code(401).send({ error: 'Sign in before executing a plugin capability.' });
    if (actor.actorType !== 'human') {
      return reply.code(403).send({ error: 'Provider integrations require an authenticated human session.' });
    }
    if (!UUID.test(request.body.connectionRef)) {
      return reply.code(400).send({ error: 'A valid provider connection reference is required.' });
    }
    // Settings retains the public catalogue ID for Microsoft Calendar; the OAuth provider uses its canonical ID.
    if ((request.body.providerId === 'gmail'
        && !['messages.read', 'messages.draft', 'messages.send'].includes(request.body.capabilityId))
      || (request.body.providerId === 'github' && request.body.capabilityId !== 'pull_requests.write')
      || (request.body.providerId === 'slack' && request.body.capabilityId !== 'messages.post')
      || (request.body.providerId === 'asana' && request.body.capabilityId !== 'tasks.write')
      || (request.body.providerId === 'linear' && request.body.capabilityId !== 'issues.write')
      || (request.body.providerId === 'notion' && request.body.capabilityId !== 'pages.write')
      || (!['gmail', 'github', 'slack', 'asana', 'linear', 'notion'].includes(request.body.providerId)
        && request.body.capabilityId !== 'events.read' && request.body.capabilityId !== 'events.write')) {
      return reply.code(400).send({ error: 'The requested capability does not belong to this provider.' });
    }
    const writeCapabilities = new Set([
      'events.write', 'messages.draft', 'messages.send', 'pull_requests.write',
      'messages.post', 'tasks.write', 'issues.write', 'pages.write',
    ]);
    if (writeCapabilities.has(request.body.capabilityId)) {
      try {
        validateProviderWriteInput(request.body.providerId, request.body.capabilityId, request.body.input);
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : 'Provider write payload is invalid.',
        });
      }
      if (request.body.providerId === 'github'
        && (request.body.input as Record<string, unknown>).operation === 'create') {
        return reply.code(409).send({ error: 'Creating new GitHub pull requests is paused by the current repository instruction.' });
      }
    }
    const preferenceId = request.body.providerId === 'microsoft-365-calendar'
      ? 'microsoft-calendar' : request.body.providerId;
    const preferenceEnabled = actor.pluginPreferences?.[preferenceId]?.enabled === true;
    if (!preferenceEnabled) {
      return reply.code(403).send({ error: 'Enable this integration in Settings before executing it.' });
    }
    const preferenceEnabled = actor.pluginPreferences?.[request.body.providerId]?.enabled === true;
    if (!preferenceEnabled) {
      return reply.code(403).send({ error: 'Enable this integration in Settings before executing it.' });
    }
    if ((request.body.providerId === 'gmail' && request.body.capabilityId !== 'messages.read')
      || (request.body.providerId !== 'gmail' && request.body.capabilityId !== 'events.read')) {
      return reply.code(400).send({ error: 'The requested capability does not belong to this provider.' });
    }
    // Establish the owner/provider binding before asserting ownerAuthorized to Gen-X.
    // The adapter vault repeats this check and additionally validates expiry and scopes.
    const ownedConnection = await fastify.prisma.pluginProviderConnection.findFirst({
      where: {
        id: request.body.connectionRef,
        ownerUserId: actor.id,
        providerId: request.body.providerId,
        status: 'connected',
        revokedAt: null,
      },
      select: { id: true },
    });
    if (!ownedConnection) {
      return reply.code(404).send({ error: 'Provider connection not found.' });
    }

    const requestId = randomUUID();
    const environment = process.env.NODE_ENV === 'production' ? 'production'
      : process.env.NODE_ENV === 'staging' ? 'staging' : 'development';
    let consumedApprovalId: string | null = null;
    const baseVerifier = createPluginHumanGateVerifier(fastify.prisma);
    const trackingVerifier = async (input: Parameters<typeof baseVerifier>[0]) => {
      const verified = await baseVerifier(input);
      consumedApprovalId = verified.approvalId;
      return verified;
    };
    try {
      let result;
      try {
        result = await executePluginCapability(
    try {
      const result = await executePluginCapability(
        pluginRegistry,
        async (authorization) => {
          const policy = evaluateGenXSecurityEvent({
            agentId: 'ryanai-api',
            principal: actor.id,
            toolName: ['events.write', 'messages.draft', 'messages.send', 'pull_requests.write', 'messages.post', 'tasks.write', 'issues.write', 'pages.write'].includes(authorization.capabilityId)
              ? 'plugin_provider_write' : 'plugin_provider_read',
            action: ['events.write', 'pull_requests.write', 'tasks.write', 'issues.write', 'pages.write'].includes(authorization.capabilityId)
              ? (authorization.payload && typeof authorization.payload === 'object'
                && (authorization.payload as Record<string, unknown>).operation === 'update' ? 'UPDATE' : 'CREATE')
              : ['messages.draft', 'messages.send', 'messages.post'].includes(authorization.capabilityId) ? 'CREATE' : 'NETWORK',
            toolName: 'plugin_provider_read',
            action: 'NETWORK',
            target: `plugin-provider:${authorization.providerId}:${authorization.capabilityId}`,
            environment,
            actorType: actor.actorType,
            ownerAuthorized: true,
          });
          if (policy.decision === 'ALLOW') return { allowed: true };
          request.log.warn({ ruleId: policy.ruleId, providerId: authorization.providerId, capabilityId: authorization.capabilityId },
            'Gen-X denied generic plugin execution');
          return { allowed: false, reason: ['events.write', 'messages.draft', 'messages.send', 'pull_requests.write', 'messages.post', 'tasks.write', 'issues.write', 'pages.write'].includes(authorization.capabilityId) ? 'Gen-X denied this provider write request.' : 'Gen-X denied this provider read request.' };
          return { allowed: false, reason: 'Gen-X denied this provider read request.' };
        },
        {
          providerId: request.body.providerId,
          request: { capabilityId: request.body.capabilityId, input: request.body.input },
          actorId: actor.id,
          connectionRef: request.body.connectionRef,
          requestId,
          providerPreferenceEnabled: preferenceEnabled,
          ...(request.body.humanApproval ? { humanApproval: request.body.humanApproval } : {}),
          signal: AbortSignal.timeout(20_000),
        },
        trackingVerifier,
      );
      } catch (executionError) {
        if (consumedApprovalId) {
          await fastify.prisma.$transaction((tx) => finishPluginHumanGateExecution(
            tx, actor.id, consumedApprovalId!, 'failed',
          ));
          consumedApprovalId = null;
        }
        throw executionError;
      }
      if (consumedApprovalId) {
        await fastify.prisma.$transaction((tx) => finishPluginHumanGateExecution(
          tx, actor.id, consumedApprovalId!, 'completed',
        ));
        consumedApprovalId = null;
      }
        createPluginHumanGateVerifier(fastify.prisma),
      );
      return { success: true, requestId, providerId: request.body.providerId,
        capabilityId: request.body.capabilityId, result };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Plugin execution failed.';
      const status = /rate limit/i.test(message) ? 429
        : /temporarily unavailable/i.test(message) ? 503
          : /Gen-X denied|not enabled|not found|not active|missing a required OAuth scope|expired|authorization/.test(message)
            ? 403 : /limit|range|input|unsupported|capability|requires|must be|is required|exactly one|valid Gmail recipient|valid channel|valid branch|draft flag is invalid|due date|GID|UUID|recipient addresses/.test(message) ? 400 : 502;
      const status = /Gen-X denied|not enabled|not found|not active|missing a required OAuth scope|expired|authorization/.test(message)
        ? 403 : /limit|range|input|unsupported|capability/.test(message) ? 400 : 502;
      request.log.warn({ requestId, providerId: request.body.providerId, capabilityId: request.body.capabilityId },
        'Governed plugin execution failed');
      return reply.code(status).send({ success: false, requestId, error: message });
    }
  });
};
