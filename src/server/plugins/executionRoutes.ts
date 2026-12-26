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
  capabilityId: 'events.read' | 'events.write' | 'messages.read' | 'messages.draft' | 'messages.send'
    | 'pull_requests.write' | 'messages.post' | 'tasks.write' | 'issues.write' | 'pages.write';
type ProviderId = 'google-calendar' | 'microsoft-365-calendar' | 'gmail' | 'github' | 'slack' | 'asana' | 'linear' | 'notion';
type CapabilityId = 'events.read' | 'events.write' | 'messages.read' | 'messages.draft' | 'messages.send' | 'pull_requests.write' | 'messages.post' | 'tasks.write' | 'issues.write' | 'pages.write';

interface ExecutePluginBody {
  providerId: ProviderId;
  capabilityId: CapabilityId;
  connectionRef: string;
  input: Record<string, unknown>;
  humanApproval?: { approvalId: string; payloadHash: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WRITE_CAPABILITIES = new Set([
  'events.write', 'messages.draft', 'messages.send', 'pull_requests.write',
  'messages.post', 'tasks.write', 'issues.write', 'pages.write',
]);

function capabilityMatchesProvider(providerId: ExecutePluginBody['providerId'], capabilityId: ExecutePluginBody['capabilityId']): boolean {
  if (providerId === 'gmail') return ['messages.read', 'messages.draft', 'messages.send'].includes(capabilityId);
  if (providerId === 'github') return capabilityId === 'pull_requests.write';
  if (providerId === 'slack') return capabilityId === 'messages.post';
  if (providerId === 'asana') return capabilityId === 'tasks.write';
  if (providerId === 'linear') return capabilityId === 'issues.write';
  if (providerId === 'notion') return capabilityId === 'pages.write';
  return capabilityId === 'events.read' || capabilityId === 'events.write';
}
const WRITE_CAPABILITIES = new Set<CapabilityId>([
  'events.write', 'messages.draft', 'messages.send', 'pull_requests.write',
  'messages.post', 'tasks.write', 'issues.write', 'pages.write',
]);
const CAPABILITIES: Record<ProviderId, readonly CapabilityId[]> = {
  'google-calendar': ['events.read', 'events.write'],
  'microsoft-365-calendar': ['events.read', 'events.write'],
  gmail: ['messages.read', 'messages.draft', 'messages.send'],
  github: ['pull_requests.write'],
  slack: ['messages.post'],
  asana: ['tasks.write'],
  linear: ['issues.write'],
  notion: ['pages.write'],
};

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
          providerId: {
            type: 'string',
            enum: ['google-calendar', 'microsoft-365-calendar', 'gmail', 'github', 'slack', 'asana', 'linear', 'notion'],
          },
          capabilityId: {
            type: 'string',
            enum: ['events.read', 'events.write', 'messages.read', 'messages.draft', 'messages.send',
              'pull_requests.write', 'messages.post', 'tasks.write', 'issues.write', 'pages.write'],
          },
          providerId: { type: 'string', enum: Object.keys(CAPABILITIES) },
          capabilityId: { type: 'string', enum: [...new Set(Object.values(CAPABILITIES).flat())] },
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
    const body = request.body;
    if (!UUID.test(body.connectionRef)) {
      return reply.code(400).send({ error: 'A valid provider connection reference is required.' });
    }
    if (!capabilityMatchesProvider(request.body.providerId, request.body.capabilityId)) {
      return reply.code(400).send({ error: 'The requested capability does not belong to this provider.' });
    }

    if (WRITE_CAPABILITIES.has(request.body.capabilityId)) {
    if (!CAPABILITIES[body.providerId]?.includes(body.capabilityId)) {
      return reply.code(400).send({ error: 'The requested capability does not belong to this provider.' });
    }

    if (WRITE_CAPABILITIES.has(body.capabilityId)) {
      try {
        validateProviderWriteInput(body.providerId, body.capabilityId, body.input);
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : 'Provider write payload is invalid.',
        });
      }
      // New PR creation is intentionally paused; updates to existing PRs remain governed.
      if (request.body.providerId === 'github'
        && (request.body.input as Record<string, unknown>).operation === 'create') {
        return reply.code(409).send({
          error: 'Creating new GitHub pull requests is paused by the current repository instruction.',
        });
      }
    }

    // Settings retains this public catalogue alias while OAuth uses the canonical provider ID.
    const preferenceId = request.body.providerId === 'microsoft-365-calendar'
      ? 'microsoft-calendar' : request.body.providerId;
      // The repository owner has explicitly paused creation of additional PRs.
      if (body.providerId === 'github' && body.input.operation === 'create') {
        return reply.code(409).send({ error: 'Creating new GitHub pull requests is paused by the current repository instruction.' });
      }
    }

    const preferenceId = body.providerId === 'microsoft-365-calendar'
      ? 'microsoft-calendar' : body.providerId;
    const preferenceEnabled = actor.pluginPreferences?.[preferenceId]?.enabled === true;
    if (!preferenceEnabled) {
      return reply.code(403).send({ error: 'Enable this integration in Settings before executing it.' });
    }

    // Establish the owner/provider binding before asserting ownerAuthorized to Gen-X.
    // The adapter credential vault repeats this check and validates expiry and scopes.
    const ownedConnection = await fastify.prisma.pluginProviderConnection.findFirst({
      where: {
        id: body.connectionRef,
        ownerUserId: actor.id,
        providerId: body.providerId,
        status: 'connected',
        revokedAt: null,
      },
      select: { id: true },
    });
    if (!ownedConnection) return reply.code(404).send({ error: 'Provider connection not found.' });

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
      const result = await executePluginCapability(
        pluginRegistry,
        async (authorization) => {
          const isWrite = WRITE_CAPABILITIES.has(authorization.capabilityId);
          const operation = authorization.payload && typeof authorization.payload === 'object'
            ? (authorization.payload as Record<string, unknown>).operation : undefined;
          const isWrite = WRITE_CAPABILITIES.has(authorization.capabilityId as CapabilityId);
          const action = isWrite
            ? (authorization.payload && typeof authorization.payload === 'object'
              && (authorization.payload as Record<string, unknown>).operation === 'update' ? 'UPDATE' : 'CREATE')
            : 'NETWORK';
          const policy = evaluateGenXSecurityEvent({
            agentId: 'ryanai-api',
            principal: actor.id,
            toolName: isWrite ? 'plugin_provider_write' : 'plugin_provider_read',
            action: isWrite ? (operation === 'update' ? 'UPDATE' : 'CREATE') : 'NETWORK',
            target: 'plugin-provider:' + authorization.providerId + ':' + authorization.capabilityId,
            action,
            target: `plugin-provider:${authorization.providerId}:${authorization.capabilityId}`,
            environment,
            actorType: actor.actorType,
            ownerAuthorized: true,
          });
          if (policy.decision === 'ALLOW') return { allowed: true };
          request.log.warn({
            ruleId: policy.ruleId,
            providerId: authorization.providerId,
            capabilityId: authorization.capabilityId,
          }, 'Gen-X denied generic plugin execution');
          }, 'Gen-X denied plugin execution');
          return {
            allowed: false,
            reason: isWrite ? 'Gen-X denied this provider write request.' : 'Gen-X denied this provider read request.',
          };
        },
        {
          providerId: body.providerId,
          request: { capabilityId: body.capabilityId, input: body.input },
          actorId: actor.id,
          connectionRef: body.connectionRef,
          requestId,
          providerPreferenceEnabled: preferenceEnabled,
          ...(body.humanApproval ? { humanApproval: body.humanApproval } : {}),
          signal: AbortSignal.timeout(20_000),
        },
        trackingVerifier,
      );

      if (consumedApprovalId) {
        await fastify.prisma.$transaction((tx) => finishPluginHumanGateExecution(
          tx, actor.id, consumedApprovalId!, 'completed',
        ));
        consumedApprovalId = null;
      }
      return {
        success: true,
        requestId,
        providerId: request.body.providerId,
        capabilityId: request.body.capabilityId,
        providerId: body.providerId,
        capabilityId: body.capabilityId,
        result,
      };
    } catch (error) {
      if (consumedApprovalId) {
        await fastify.prisma.$transaction((tx) => finishPluginHumanGateExecution(
          tx, actor.id, consumedApprovalId!, 'failed',
        ));
        consumedApprovalId = null;
      }
      const message = error instanceof Error ? error.message : 'Plugin execution failed.';
      const status = /rate limit/i.test(message) ? 429
        : /temporarily unavailable/i.test(message) ? 503
          : /Gen-X denied|not enabled|not found|not active|missing a required OAuth scope|expired|authorization/.test(message)
            ? 403
            : /limit|range|input|unsupported|capability|requires|must be|is required|exactly one|valid Gmail recipient|valid channel|valid branch|draft flag is invalid|due date|GID|UUID|recipient addresses/.test(message)
              ? 400 : 502;
      request.log.warn({
        requestId,
        providerId: request.body.providerId,
        capabilityId: request.body.capabilityId,
          : /Gen-X denied|not enabled|not found|not active|missing a required OAuth scope|expired|authorization/i.test(message)
            ? 403
            : /limit|range|input|unsupported|capability|requires|must be|is required|exactly one|valid Gmail recipient|valid channel|valid branch|draft flag is invalid|due date|GID|UUID|recipient addresses/i.test(message)
              ? 400 : 502;
      request.log.warn({
        requestId,
        providerId: body.providerId,
        capabilityId: body.capabilityId,
      }, 'Governed plugin execution failed');
      return reply.code(status).send({ success: false, requestId, error: message });
    }
  });
};
