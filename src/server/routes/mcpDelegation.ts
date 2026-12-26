import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { evaluateGenXSecurityEvent, type GenXSecurityEvent } from '../../security/genxPolicy.js';
import { requireUser } from './auth.js';
import { createMongoRuntimeClient, inspectMongoRuntime } from '../mongoRuntime.js';
import { getDatabaseStore, getDatabaseUrl } from '../../config/databaseConfig.js';
import { hasValidMcpServiceToken, issueMcpDelegationToken, MCP_DELEGATED_SCOPES, verifyMcpDelegationToken } from '../security/mcpDelegation.js';

interface DelegationBody { scopes: string[]; }
interface AuthorizeBody { scope: string; }

const scopeToolNames: Record<string, string> = {
  tool_registry: 'mcp_tool_registry',
  repository_status: 'mcp_repository_status',
  platform_health: 'mcp_platform_health',
  ryanai_stack_manifest: 'mcp_stack_manifest',
  database_health: 'mcp_database_health',
  reasoning_request: 'api_reasoning_request',
  openai_web_search: 'api_openai_hosted_web_search',
};

/**
 * Database environment names come from database.yml (u2eb, staging, production).
 * Gen-X accepts only development, staging or production, so the two are resolved
 * separately: the database name selects stores, and the policy name feeds Gen-X.
 */
function resolveDatabaseEnvironment(): string {
  return process.env.RYANAI_DATABASE_ENVIRONMENT
    || (process.env.NODE_ENV === 'production' ? 'production'
      : process.env.NODE_ENV === 'staging' ? 'staging' : 'u2eb');
}

/**
 * Map a database environment onto the Gen-X policy environment. Any other name is
 * left unset. Every environment-specific Gen-X rule compares with strict equality,
 * so an unset value and an unrecognised one never match a rule: decisions are unchanged.
 */
function toPolicyEnvironment(databaseEnvironment: string): GenXSecurityEvent['environment'] {
  return databaseEnvironment === 'development' || databaseEnvironment === 'staging' || databaseEnvironment === 'production'
    ? databaseEnvironment
    : undefined;
}

async function requireMcpService(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const expected = process.env.RYANAI_MCP_SERVICE_TOKEN?.trim() ?? '';
  if (expected.length < 32) {
    reply.code(503).send({ error: 'MCP service authentication is not configured.' });
    return;
  }
  if (!hasValidMcpServiceToken(request.headers['x-ryanai-service-token'], expected)) {
    reply.code(401).send({ error: 'Unauthorized MCP service.' });
  }
}

/**
 * Keep the Fastify hook return type void. Returning FastifyReply from a hook
 * makes Fastify's overload resolution select the WebSocket route signature,
 * which then incorrectly types the HTTP request as a WebSocket.
 */
async function requireMcpDelegationAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  await requireMcpService(request, reply);
  if (reply.sent) return;
  await requireUser(request, reply);
}

export const mcpDelegationRoutes: FastifyPluginAsync = async (fastify) => {
  if (!fastify.hasRequestDecorator('authUser')) fastify.decorateRequest('authUser', null);
  fastify.post<{ Body: DelegationBody }>('/api/internal/mcp/delegation', {
    preHandler: requireMcpDelegationAuth,
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object',
        required: ['scopes'],
        additionalProperties: false,
        properties: {
          scopes: {
            type: 'array',
            minItems: 1,
            maxItems: MCP_DELEGATED_SCOPES.length,
            uniqueItems: true,
            items: { type: 'string', enum: [...MCP_DELEGATED_SCOPES] },
          },
        },
      },
    },
  }, async (request, reply) => {
    const principal = request.authUser;
    if (!principal?.id) return reply.code(401).send({ error: 'Verified user identity is required.' });

    const environment = toPolicyEnvironment(resolveDatabaseEnvironment());
    for (const scope of request.body.scopes) {
      const policy = evaluateGenXSecurityEvent({
        agentId: scope === 'reasoning_request' || scope === 'openai_web_search' ? 'ryanai-api' : 'mcp-gateway',
        principal: principal.id,
        toolName: scopeToolNames[scope],
        action: scope === 'reasoning_request' || scope === 'openai_web_search' ? 'NETWORK' : 'READ',
        target: scope === 'reasoning_request' ? 'configured-approved-provider'
          : scope === 'openai_web_search' ? 'openai-hosted:web_search:gpt-6.3-astra' : 'mcp:' + scope,
        ...(scope === 'reasoning_request' || scope === 'openai_web_search' ? { actorType: principal.actorType } : {}),
        environment,
      });
      if (policy.decision !== 'ALLOW') {
        fastify.log.warn({ ruleId: policy.ruleId, principal: principal.id, scope }, 'Gen-X denied MCP delegation scope');
        return reply.code(403).send({ error: 'Gen-X denied the requested MCP capability.', ruleId: policy.ruleId });
      }
    }

    const secret = process.env.RYANAI_MCP_DELEGATION_SECRET?.trim() ?? '';
    if (secret.length < 32) {
      return reply.code(503).send({ error: 'MCP delegation signing is not configured.' });
    }
    try {
      const issued = issueMcpDelegationToken({
        subject: principal.id,
        role: principal.role,
        actorType: principal.actorType,
        scopes: request.body.scopes,
        secret,
      });
      return {
        token: issued.token,
        tokenType: 'Bearer',
        audience: 'ryanai-mcp',
        expiresAt: new Date(issued.expiresAt * 1000).toISOString(),
        scopes: issued.claims.scope,
      };
    } catch {
      return reply.code(400).send({ error: 'Unable to issue delegated MCP identity.' });
    }
  });

  
  // Independent, bounded, read-only probes. PostgreSQL table contracts are
  // checked against database.yml; MongoDB readiness is a read-only collection/index metadata inspection.
  fastify.get('/api/internal/mcp/database-health', {
    preHandler: requireMcpService,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization || '')?.[1];
    if (!bearer) return reply.code(401).send({ error: 'Delegated user identity is required.' });
    const secret = process.env.RYANAI_MCP_DELEGATION_SECRET?.trim() ?? '';
    let claims;
    try { claims = verifyMcpDelegationToken(bearer, secret); }
    catch { return reply.code(401).send({ error: 'Delegated user identity is invalid or expired.' }); }
    if (!claims.scope.includes('database_health')) {
      return reply.code(403).send({ error: 'Delegated identity does not grant database health.' });
    }
    const databaseEnvironment = resolveDatabaseEnvironment();
    const environment = toPolicyEnvironment(databaseEnvironment);
    const policy = evaluateGenXSecurityEvent({
      agentId: 'mcp-gateway', principal: claims.sub, toolName: scopeToolNames.database_health,
      action: 'READ', target: 'mcp:database_health', environment,
    });
    if (policy.decision !== 'ALLOW') {
      return reply.code(403).send({ error: 'Gen-X denied database health access.', ruleId: policy.ruleId });
    }
    // Resolve every store from database.yml so U2EB, staging and production
    // cannot silently drift from the canonical environment contract.
    const primaryConfigured = Boolean(getDatabaseUrl(databaseEnvironment, 'primary'));
    const audiobookConfigured = Boolean(getDatabaseUrl(databaseEnvironment, 'audiobook'));
    const mongoConfigured = Boolean(getDatabaseUrl(databaseEnvironment, 'documents'));
    const primaryConfig = getDatabaseStore(databaseEnvironment, 'primary');
    const audiobookConfig = getDatabaseStore(databaseEnvironment, 'audiobook');
    const documentsConfig = getDatabaseStore(databaseEnvironment, 'documents');
    const primaryRequiredTables = [...new Set([
      ...(primaryConfig.required_tables ?? []),
      ...(primaryConfig.required_runtime_tables ?? []),
    ])];
    const audiobookRequiredTables = audiobookConfig.required_tables ?? [];
    const inspectPostgresSchema = async (
      runQuery: () => Promise<Array<{ table_name: string }>>,
      requiredTables: string[],
    ): Promise<{ reachable: boolean; missingTables: string[] }> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const rows = await Promise.race([
          runQuery(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('schema probe timeout')), 2500); }),
        ]);
        const present = new Set(rows.map((row) => row.table_name));
        return { reachable: true, missingTables: requiredTables.filter((name) => !present.has(name)) };
      } catch {
        return { reachable: false, missingTables: [] };
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    const [primarySchema, audiobookSchema] = await Promise.all([
      primaryConfigured
        ? inspectPostgresSchema(
            () => fastify.prisma.$queryRaw<Array<{ table_name: string }>>`
              SELECT table_name
              FROM information_schema.tables
              WHERE table_schema = ${primaryConfig.schema ?? 'public'}
                AND table_type = 'BASE TABLE'
                AND table_name = ANY(${primaryRequiredTables})
            `,
            primaryRequiredTables,
          )
        : Promise.resolve({ reachable: false, missingTables: [] as string[] }),
      audiobookConfigured && fastify.audiobookPrisma
        ? inspectPostgresSchema(
            () => fastify.audiobookPrisma!.$queryRaw<Array<{ table_name: string }>>`
              SELECT table_name
              FROM information_schema.tables
              WHERE table_schema = ${audiobookConfig.schema ?? 'public'}
                AND table_type = 'BASE TABLE'
                AND table_name = ANY(${audiobookRequiredTables})
            `,
            audiobookRequiredTables,
          )
        : Promise.resolve({ reachable: false, missingTables: [] as string[] }),
    ]);
    const primaryReachable = primarySchema.reachable;
    const audiobookReachable = audiobookSchema.reachable;
    // MongoDB is a required documents transport. Only perform a bounded ping until
    // at least one application collection has a verified source-backed contract.
    let mongoInspection = {
      connected: false,
      structureReady: false,
      validatorsReady: false as const,
      applicationContractReady: false as const,
      schemaReady: false as const,
      coverage: 'connectivity-only-no-verified-collections' as const,
      unverifiedCollections: [] as string[],
      missingCollections: [] as string[],
      missingIndexes: [] as string[],
    };
    let mongoClient: ReturnType<typeof createMongoRuntimeClient> = null;
    try {
      mongoClient = mongoConfigured ? createMongoRuntimeClient(databaseEnvironment) : null;
      if (mongoClient) mongoInspection = await inspectMongoRuntime(mongoClient);
    } catch {
      mongoInspection = {
        connected: false,
        structureReady: false,
        validatorsReady: false,
        applicationContractReady: false,
        schemaReady: false,
        coverage: 'connectivity-only-no-verified-collections',
        unverifiedCollections: [],
        missingCollections: [],
        missingIndexes: [],
      };
    } finally {
      if (mongoClient) await mongoClient.close().catch(() => undefined);
    }
    const mongoReachable = mongoInspection.connected;
    const stores = {
      supabase: {
        configured: primaryConfigured, reachable: primaryReachable,
        schema: primaryReachable ? (primarySchema.missingTables.length ? 'missing_tables' : 'healthy') : 'unavailable',
        missingTables: primarySchema.missingTables,
      },
      neonAudiobook: {
        configured: audiobookConfigured, required: audiobookConfig.required === true, reachable: audiobookReachable,
        schema: audiobookReachable ? (audiobookSchema.missingTables.length ? 'missing_tables' : 'healthy') : 'unavailable',
        missingTables: audiobookSchema.missingTables,
      },
      mongoAtlas: { configured: mongoConfigured, required: documentsConfig.required === true, reachable: mongoReachable, structure: 'not_applicable_no_verified_collections', schema: 'application_contract_unverified', unverifiedCollections: mongoInspection.unverifiedCollections, validatorsReady: mongoInspection.validatorsReady, applicationContractReady: mongoInspection.applicationContractReady, schemaReady: mongoInspection.schemaReady, coverage: mongoInspection.coverage, missingCollections: mongoInspection.missingCollections, missingIndexes: mongoInspection.missingIndexes },
      dockerDatabase: { applicable: false, ciContract: 'not_reported' },
    };
    const audiobookRequired = audiobookConfig.required === true;
    const documentsRequired = documentsConfig.required === true;
    const requiredStoreFailed = !primaryConfigured || !primaryReachable || primarySchema.missingTables.length > 0
      || (audiobookRequired && (!audiobookConfigured || !audiobookReachable || audiobookSchema.missingTables.length > 0))
      || (documentsRequired && (!mongoConfigured || !mongoReachable));
    const configuredOptionalStoreFailed = (!audiobookRequired && audiobookConfigured
      && (!audiobookReachable || audiobookSchema.missingTables.length > 0))
      || (!documentsRequired && mongoConfigured && !mongoReachable);
    reply.header('cache-control', 'no-store');
    return {
      status: requiredStoreFailed || configuredOptionalStoreFailed ? 'degraded' : 'healthy',
      environment: databaseEnvironment, contractVersion: '1', checkedAt: new Date().toISOString(), stores,
      note: 'MongoDB is checked for transport connectivity only. No application collections have verified producer/consumer contracts; schema readiness remains false and all MongoDB application CRUD/AgentRun capabilities stay disabled.',
    };
  });
  // MCP must present both its service identity and the short-lived user
  // delegation on every tool call. This is an execution-time Gen-X check,
  // not a cached decision made only when the delegation token was issued.
  fastify.post<{ Body: AuthorizeBody }>('/api/internal/mcp/authorize', {
    preHandler: requireMcpService,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object',
        required: ['scope'],
        additionalProperties: false,
        properties: { scope: { type: 'string', enum: [...MCP_DELEGATED_SCOPES] } },
      },
    },
  }, async (request, reply) => {
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization || '')?.[1];
    if (!bearer) return reply.code(401).send({ error: 'Delegated user identity is required.' });
    const secret = process.env.RYANAI_MCP_DELEGATION_SECRET?.trim() ?? '';
    let claims;
    try {
      claims = verifyMcpDelegationToken(bearer, secret);
    } catch {
      return reply.code(401).send({ error: 'Delegated user identity is invalid or expired.' });
    }
    const scope = request.body.scope;
    if (!claims.scope.includes(scope as (typeof MCP_DELEGATED_SCOPES)[number])) {
      return reply.code(403).send({ error: 'Delegated identity does not grant this MCP capability.' });
    }
    const environment = toPolicyEnvironment(resolveDatabaseEnvironment());
    const policy = evaluateGenXSecurityEvent({
      agentId: scope === 'reasoning_request' || scope === 'openai_web_search' ? 'ryanai-api' : 'mcp-gateway',
      principal: claims.sub,
      toolName: scopeToolNames[scope],
      action: scope === 'reasoning_request' || scope === 'openai_web_search' ? 'NETWORK' : 'READ',
      target: scope === 'reasoning_request' ? 'configured-approved-provider'
        : scope === 'openai_web_search' ? 'openai-hosted:web_search:gpt-6.3-astra' : 'mcp:' + scope,
      ...(scope === 'reasoning_request' || scope === 'openai_web_search' ? { actorType: claims.actorType } : {}),
      environment,
    });
    if (policy.decision !== 'ALLOW') {
      fastify.log.warn({ ruleId: policy.ruleId, principal: claims.sub, scope }, 'Gen-X denied MCP execution-time authorization');
      return reply.code(403).send({ allowed: false, error: 'Gen-X denied the MCP capability.', ruleId: policy.ruleId });
    }
    return { allowed: true, scope, principalId: claims.sub, decision: policy.decision, ruleId: policy.ruleId };
  });
};