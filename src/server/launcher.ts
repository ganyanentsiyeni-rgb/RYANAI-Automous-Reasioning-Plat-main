// Load local configuration before tracing and application imports.
import '../loadEnv.js';

// Tracing must precede application imports.
import '../instrument.js';
import { shutdownTelemetry } from '../telemetry.js';
import { finishHttpBoundarySpan, startHttpBoundarySpan, type HttpBoundarySpan } from '../telemetry/httpBoundary.js';
import { incrementMetric, observeMetricDuration, startRuntimeMetricsSampler } from '../telemetry/runtimeMetrics.js';

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import Fastify, { FastifyReply, FastifyRequest } from 'fastify';
import { parseCorsOrigins } from './corsOrigins.js';
import fastifyWebsocket from '@fastify/websocket';
import fastifyRedis from '@fastify/redis';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyCors from '@fastify/cors';
import pg from 'pg';
import { getAudiobookPrismaClient, inspectAudiobookStore, type AudiobookStoreReadiness } from './audiobookPrisma.js';
import { connectRedis, getRedisLastErrorCode, isRedisReady } from './connectRedis.js';
import { PostgresRuntimeStateStore, createPostgresRateLimitStore } from './runtimeStateStore.js';
import { assessRedisCredentialConsistency, describeRedisCredentialConsistency } from './redisCredentialConsistency.js';
import { registerRedisDiagnosticProbe } from '../agent/diagnosticsRuntime.js';
import { createMongoRuntimeClient, inspectMongoRuntime, type MongoRuntimeClient } from './mongoRuntime.js';
import { getDatabaseStore, resolveDatabaseEnvironment } from '../config/databaseConfig.js';
import { prisma } from '../lib/prisma.js';
import { databaseFailureDiagnostic, safeDatabaseTargetSummary } from './startupDiagnostics.js';
import { assertProductionDependencies, resolveConnectionUrls } from './startupConfig.js';
import { startupSummary } from './startupDiagnostics.js';
import { areThreeDatabaseStoresReady, evaluateStudioWorkerHeartbeats, inspectReadiness, isAgentWorkerReady, withRuntimeStateStoreBackend } from './readiness.js';

import { API_ROUTES } from '../config/core.js';
import { normalizeResponsePreferences } from '../shared/responsePreferences.js';
import { evaluateGenXSecurityEvent } from '../security/genxPolicy.js';

import { invokeReasoningAgent } from '../agent/invoke.js';
import type { RyanAiReasoningUiContext } from '../lib/uiAwarenessTypes.js';
import { startScheduler } from '../scheduler/runner.js';
import { startAlerts } from '../alerts/runner.js';
import { registerWebSocketRoutes } from '../api/websocket.js';
import { authPlugin, installAuthentication } from './routes/auth.js';
import authSigninRoute from '../api/auth/signin.js';
import { commsPlugin } from './comms/index.js';
import { twilioStatusCallbackPlugin } from './comms/twilioStatusCallback.js';
import { ryanAIEventReceiverPlugin } from './selfPatch/ryanAIEventReceiver.js';
import { ryanAIPaEventBridge } from './selfPatch/ryanAIPaEventBridge.js';
import { commsAuthorizationRoutes } from './comms/authorization.js';
import { githubIntegrationRoutes } from './routes/githubIntegration.js';
import { approvalRoutes } from './routes/approvalRoutes.js';
import { humanGateRoutes } from './routes/humanGates.js';
import { paHumanGateRoutes } from './routes/paHumanGateRoutes.js';
import { engineeringEvidenceRoutes } from './routes/engineeringEvidenceRoutes.js';
import { slackInteractionsPlugin } from './routes/slackInteractions.js';
import { twilioWebhookPlugin } from './routes/twilioWebhook.js';
import { metricsRoutes } from './routes/metrics.js';
import { adminAuditRoutes } from './routes/adminAudit.js';
import { adminUsersRoutes } from './routes/adminUsers.js';
import { langGraphCheckpointerSetupRoutes } from './routes/langgraphCheckpointerSetup.js';
import { adminAccountLifecycleRoutes } from './routes/adminAccountLifecycle.js';
import { releaseApprovalRoutes } from './routes/releaseApprovals.js';
import { quantRoutes } from './routes/quantRoutes.js';
import { quantPortfolioOptimizationRoutes } from './routes/quantPortfolioOptimizationRoutes.js';
import { quantReconciliationRoutes } from './routes/quantReconciliationRoutes.js';
import { quantStreamingRoutes } from './routes/quantStreamingRoutes.js';
import { quantPaperSafetyRoutes } from './routes/quantPaperSafetyRoutes.js';
import { tasksRoutes } from './routes/tasks.js';
import { pendingActionsRoutes } from './routes/pendingActions.js';
import { jarvisRoutes } from './routes/jarvisRoutes.js';
import { internalJarvisRoutes } from './routes/internalJarvisRoutes.js';
import { mcpDelegationRoutes } from './routes/mcpDelegation.js';
import { providerGatewayRoutes } from './routes/providerGateway.js';
import { registerPatchRoutes } from './routes/patchRoutes.js';
import { adminResilienceRoutes } from './routes/adminResilience.js';
import { resolveRequestCorrelationId } from './requestCorrelation.js';
import { inspectDatabaseSchema } from './databaseSchema.js';
import { agentOperationsRoutes } from './routes/agentOperations.js';
import { memoryRoutes } from './routes/memory.js';
import { realtimeVoiceRoutes } from './routes/realtimeVoice.js';
import { audioIntelligenceRoutes } from './routes/audioIntelligence.js';
import { audiobookProjectRoutes } from './routes/audiobookProjects.js';
import { getAgentTaskWorkerStatus, startAgentTaskWorker, startBrainHealthMonitor, type AgentRunProgressEvent } from '../agent/operations.js';
import { AgentPAScript, setAgentPAObserver } from '../skills/agentPAScript.js';
import { startAttachmentScanner } from './attachments/scanner.js';
import { startAttachmentOrphanCleanup } from './attachments/orphanCleanup.js';
import {
  pluginRegistryRoutes,
  providerAuthorizationRoutes,
  providerHealthRoutes,
  pluginExecutionRoutes,
  registerProviderAdapters,
} from './plugins/index.js';
import { phoneLinkRoutes } from './routes/phoneLink.js';
import { eventIngestionRoutes } from './routes/eventIngestionRoutes.js';
import { adminEventQueueRoutes } from './routes/adminEventQueue.js';
import { aerialRoutes } from './aerial/routes.js';
import { intelligenceEventHandlers } from '../events/eventHandlers.js';
import { resolveRyanAIRuntimeRole } from './runtimeRole.js';
import { startIntelligenceEventWorker } from '../events/eventWorker.js';

const { Pool } = pg;
const isNetlifyServerRuntime = process.env.RYANAI_NETLIFY_SERVER === 'true';
const netlifySpaHtml = isNetlifyServerRuntime
  ? readFileSync(process.env.RYANAI_NETLIFY_SPA_FILE || new URL('../../index.html', import.meta.url))
  : undefined;

console.log('🚀 RyanAI Platform Initialization');
console.log('==================================\n');

// Configuration
const nodeEnv = process.env.NODE_ENV || 'production';
const databaseEnvironment = resolveDatabaseEnvironment(nodeEnv, process.env.RYANAI_DATABASE_ENVIRONMENT);
const threeDatabaseStoresRequired = process.env.RYANAI_REQUIRE_THREE_DATABASES === 'true'
  || (getDatabaseStore(databaseEnvironment, 'audiobook').required === true
    && getDatabaseStore(databaseEnvironment, 'documents').required === true);
const runtimeRole = resolveRyanAIRuntimeRole(process.env.RYANAI_SERVICE_ROLE);
const connectionUrls = resolveConnectionUrls(
  nodeEnv,
  process.env.DATABASE_URL,
  process.env.REDIS_URL,
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SESSION_POOLER_HOST,
  process.env.SUPABASE_SSL_ROOT_CERT_PATH,
  process.env.RYANAI_LOCAL_COMPOSE === 'true',
  process.env.RYANAI_DISPOSABLE_SUPABASE === '1',
);
const config = {
  port: parseInt(
    process.env.PORT ||
      (nodeEnv === 'development' ? '3001' : '3000'),
    10,
  ),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv,
  database: { url: connectionUrls.databaseUrl },
  redis: { url: connectionUrls.redisUrl },
};

console.log(`📋 Configuration:`);
console.log(`    - Node Env: ${config.nodeEnv}`);
console.log(`    - Host: ${config.host}:${config.port}`);
console.log(
  `    - Database: ${process.env.DATABASE_URL ? 'URL supplied' : 'Local development/test default'} (connection not yet checked)`,
);
console.log(
  `    - Redis: ${process.env.REDIS_URL ? 'URL supplied' : 'Local development/test default'} (connection not yet checked)`,
);
console.log(
  `    - ${describeRedisCredentialConsistency(assessRedisCredentialConsistency(config.redis.url, process.env.REDIS_PASSWORD))}\n`,
);

// Pretty logging is reserved for local development. Staging and production
// use structured JSON so the runtime does not depend on dev-only pino-pretty.
const isDevelopment = config.nodeEnv === 'development';

// Initialize Fastify instance with trustProxy and telemetry-aware logger
const httpBoundarySpans = new WeakMap<object, HttpBoundarySpan>();
const httpRequestStarts = new WeakMap<object, number>();

const fastify = Fastify({
  trustProxy: true,
  // Keep request correlation server-controlled while accepting a bounded upstream ID.
  // Fastify's default numeric IDs are useful locally but are not stable across services.
  requestIdHeader: false,
  genReqId: (rawRequest) => resolveRequestCorrelationId(rawRequest.headers),
  logger: {
    level: process.env.LOG_LEVEL || (isDevelopment ? 'debug' : 'info'),
    ...(isDevelopment && {
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
        },
      },
    }),
  },
});

// Expose the same bounded correlation ID to downstream callers. This is an
// observability header only; it carries no authentication or authorization data.
fastify.addHook('onSend', async (request, reply) => {
  reply.header('X-Request-ID', request.id);
});

// Start one privacy-safe HTTP boundary span per request. Route templates are used instead of
// raw URLs, and no headers, query values, bodies, auth data or response content are recorded.
fastify.addHook('onRequest', async (request) => {
  httpBoundarySpans.set(request, startHttpBoundarySpan(request));
  httpRequestStarts.set(request, Date.now());
});
fastify.addHook('onResponse', async (request, reply) => {
  const boundary = httpBoundarySpans.get(request);
  if (boundary) finishHttpBoundarySpan(boundary, reply);
  const startedAt = httpRequestStarts.get(request);
  if (startedAt !== undefined) {
    const outcome = reply.statusCode >= 500 ? 'error' : reply.statusCode >= 400 ? 'rejected' : 'success';
    incrementMetric('http.request', outcome);
    observeMetricDuration('http.request.duration', Date.now() - startedAt, outcome);
  }
});

// Initialize the core platform Prisma client and the separate required Neon audiobook client.
fastify.decorate('prisma', prisma);
const audiobookPrisma = getAudiobookPrismaClient(databaseEnvironment);
fastify.decorate('audiobookPrisma', audiobookPrisma);
if (!audiobookPrisma) {
  fastify.log.warn('Required Neon audiobook store is not configured; audiobook routes remain disabled and readiness will fail closed.');
}

// Register CORS with an explicit origin allowlist. Reflecting every Origin while
// allowing credentials would let arbitrary websites make authenticated API calls.
const allowedCorsOrigins = parseCorsOrigins(
  process.env.CORS_ORIGINS,
  process.env.CORS_ORIGINS_EXTRA,
  process.env.FRONTEND_URL,
  process.env.PUBLIC_APP_URL,
);

if (nodeEnv !== 'production') {
  [
    'http://localhost:1420',
    'http://127.0.0.1:1420',
    'http://localhost:9090',
    'http://127.0.0.1:9090',
  ].forEach((origin) => allowedCorsOrigins.add(origin));
}

await fastify.register(fastifyCors, {
  origin: (origin, callback) => {
    if (!origin || allowedCorsOrigins.has(origin)) {
      callback(null, true);
      return;
    }

    callback(null, false);
  },
  credentials: true,
});

installAuthentication(fastify);

// Database pool
let dbPool: pg.Pool;

// Service health status
const serviceStatus = {
  database: false,
  communications: false,
  redis: false,
  runtimeStateStore: false,
  agentQueueBackgroundConfigured: false,
  studioWorkerBackgroundConfigured: false,
  agentCheckpointer: false,
  agentQueueContract: false,
  paRuntime: false,
  approvalThreadBinding: false,
  studioArtifactIdempotency: false,
  releaseControlPlane: false,
  api: false,
};

// In degraded startup mode Fastify owns no Redis plugin, so close the reconnecting
// ioredis client explicitly during graceful shutdown.
let redisClient: Awaited<ReturnType<typeof connectRedis>> | undefined;
let redisClientManagedByFastify = false;
let mongoClient: MongoRuntimeClient | null = null;
let mongoSchemaReady = false;
let mongoConnected = false;
let mongoStructureReady = false;
let audiobookReady = false;

async function inspectAudiobookRuntime(timeoutMs = 5000): Promise<AudiobookStoreReadiness> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const failedStatus: AudiobookStoreReadiness = {
    configured: Boolean(audiobookPrisma),
    connected: false,
    schemaReady: false,
    missingTables: [],
    schemaCheckFailed: false,
  };
  try {
    const audiobookStatus = await Promise.race([
      inspectAudiobookStore(audiobookPrisma, databaseEnvironment),
      new Promise<AudiobookStoreReadiness>((resolve) => {
        timeout = setTimeout(() => resolve(failedStatus), timeoutMs);
      }),
    ]);
    audiobookReady = audiobookStatus.connected && audiobookStatus.schemaReady;
    return audiobookStatus;
  } catch {
    audiobookReady = failedStatus.connected && failedStatus.schemaReady;
    return failedStatus;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

// ============================================================================
// API ROUTES REGISTRATION
// ============================================================================

function registerCoreRoutes() {
  const healthCheck = async (_request: FastifyRequest, reply: FastifyReply) => {
    if (runtimeRole === 'comms') {
      const [database, runtimeStateStore] = await Promise.all([
        (async () => {
          if (!dbPool || !serviceStatus.database || !serviceStatus.communications) throw new Error('Comms database schema is unavailable');
          await dbPool.query('SELECT 1');
          return true;
        })().then(() => true, () => false),
        (async () => {
          if (!fastify.hasDecorator('runtimeStateStore') || !serviceStatus.runtimeStateStore) {
            throw new Error('Comms runtime-state store is unavailable');
          }
          await fastify.runtimeStateStore.ping();
          return true;
        })().then(() => true, () => false),
      ]);
      const ready = database && runtimeStateStore;
      reply.code(ready ? 200 : 503);
      return {
        status: ready ? 'ready' : 'degraded',
        service: 'ryanai-comms',
        timestamp: new Date().toISOString(),
        services: { database, runtimeStateStore },
      };
    }

    const readiness = await inspectReadiness({
      database: async () => {
        if (!dbPool) throw new Error('PostgreSQL pool is unavailable');
        await dbPool.query('SELECT 1');
      },
      runtimeStateStore: async () => {
        if (!fastify.hasDecorator('runtimeStateStore')) throw new Error('Runtime-state store is unavailable');
        await fastify.runtimeStateStore.ping();
      },
      agentCheckpointerInitialized: serviceStatus.agentCheckpointer,
      apiListening: serviceStatus.api,
      agentQueueListenerReady: isAgentWorkerReady(getAgentTaskWorkerStatus()),
      agentQueueListenerRequired: !isNetlifyServerRuntime,
      agentQueueBackgroundRequired: isNetlifyServerRuntime,
      agentQueueBackgroundConfigured: serviceStatus.agentQueueBackgroundConfigured,
      studioWorkerBackgroundRequired: isNetlifyServerRuntime,
      studioWorkerBackgroundConfigured: serviceStatus.studioWorkerBackgroundConfigured,
    });
    const mongoConfigured = Boolean(mongoClient);
    if (mongoClient) {
      const mongoInspection = await inspectMongoRuntime(mongoClient);
      mongoConnected = mongoInspection.connected;
      mongoStructureReady = mongoInspection.structureReady;
      mongoSchemaReady = mongoConnected && mongoInspection.schemaReady;
    } else {
      mongoConnected = false;
      mongoStructureReady = false;
      mongoSchemaReady = false;
    }
    const audiobookStatus = await inspectAudiobookRuntime();
    const threeDatabaseStoresReady = areThreeDatabaseStoresReady({
      primaryConfigured: Boolean(config.database.url),
      primaryConnected: readiness.services.database,
      primarySchemaReady: serviceStatus.database,
      audiobookConfigured: audiobookStatus.configured,
      audiobookConnected: audiobookStatus.connected,
      audiobookSchemaReady: audiobookStatus.schemaReady,
      documentsConfigured: mongoConfigured,
      documentsConnected: mongoConnected,
    });
    const fullyReady = readiness.ready
      && serviceStatus.agentQueueContract
      && serviceStatus.paRuntime
      && (!threeDatabaseStoresRequired || threeDatabaseStoresReady);
    reply.code(fullyReady ? 200 : 503);
    return {
      databaseEnvironment,
      databases: {
        primary: {
          configured: Boolean(config.database.url),
          connected: readiness.services.database,
          schemaReady: serviceStatus.database,
        },
        audiobook: audiobookStatus,
        documents: {
          configured: mongoConfigured,
          connected: mongoConnected,
          structureReady: mongoStructureReady,
          schemaManaged: false,
          schemaReady: mongoSchemaReady,
        },
      },
      optionalStores: {
        audiobook: audiobookStatus,
        documents: { configured: mongoConfigured, connected: mongoConnected, structureReady: mongoStructureReady, schemaManaged: false, schemaReady: mongoSchemaReady },
      },
      databaseStores: {
        required: threeDatabaseStoresRequired,
        ready: threeDatabaseStoresReady,
      },
      status: fullyReady ? 'online' : 'degraded',
      service: 'ryanai-api-gateway',
      timestamp: new Date().toISOString(),
      services: {
        ...withRuntimeStateStoreBackend(readiness.services, isNetlifyServerRuntime ? 'postgres' : 'redis'),
        agentQueueContract: serviceStatus.agentQueueContract,
        paRuntime: serviceStatus.paRuntime,
        approvalThreadBinding: serviceStatus.approvalThreadBinding,
        studioArtifactIdempotency: serviceStatus.studioArtifactIdempotency,
        releaseControlPlane: serviceStatus.releaseControlPlane,
      },
      agentQueue: (() => {
        const worker = getAgentTaskWorkerStatus();
        return {
          state: worker.state,
          recoveryIntervalMs: worker.recoveryIntervalMs,
          listener: worker.listener ? {
            state: worker.listener.state,
            connected: worker.listener.connected,
            subscribed: worker.listener.subscribed,
            reconnectAttempts: worker.listener.reconnectAttempts,
            backoffMs: worker.listener.backoffMs,
            lastConnectedAt: worker.listener.lastConnectedAt,
            lastErrorCode: worker.listener.lastErrorCode,
          } : null,
          lastNotificationAt: worker.lastNotificationAt,
          lastRecoverySweepAt: worker.lastRecoverySweepAt,
          queueClaimState: worker.queueClaimState,
          lastClaimAttemptAt: worker.lastClaimAttemptAt,
          lastSuccessfulClaimAt: worker.lastSuccessfulClaimAt,
          lastClaimError: worker.lastClaimError,
          lastClaimErrorCode: worker.lastClaimErrorCode,
        };
      })(),
      engine: 'LangGraph ReAct',
      architect: 'RyanAI',
      cudaActive: false,
      activeGraph: 'reasoning-agent',
    };
  };

  // Liveness is deliberately independent of dependency readiness. The hosting
  // platform and Docker probe /health; keep it 200 while the process is alive so dependency
  // outages do not cause restart loops that prevent PA from reporting recovery.
  const livenessCheck = async () => ({
    status: 'alive',
    service: 'ryanai-api-gateway',
    timestamp: new Date().toISOString(),
    services: {
      api: fastify.server.listening,
      database: serviceStatus.database,
      runtimeStateStore: serviceStatus.runtimeStateStore,
      agentCheckpointer: serviceStatus.agentCheckpointer,
      agentQueueContract: serviceStatus.agentQueueContract,
      paRuntime: serviceStatus.paRuntime,
      approvalThreadBinding: serviceStatus.approvalThreadBinding,
      studioArtifactIdempotency: serviceStatus.studioArtifactIdempotency,
      releaseControlPlane: serviceStatus.releaseControlPlane,
      mongo: mongoConnected,
    },
  });
  fastify.get('/livez', livenessCheck);
  fastify.get('/health', livenessCheck);

  // Readiness probes live PostgreSQL and durable runtime-state connections on every request.
  fastify.get('/readyz', healthCheck);

  // Studio runs as an independent process; its liveness must not change API liveness.
  fastify.get('/studio-worker/readyz', async (_request: FastifyRequest, reply: FastifyReply) => {
    if (isNetlifyServerRuntime) {
      const configured = serviceStatus.studioWorkerBackgroundConfigured
        && serviceStatus.database
        && serviceStatus.runtimeStateStore;
      reply.code(configured ? 200 : 503);
      return {
        status: configured ? 'configured' : 'degraded',
        service: 'studio-worker',
        timestamp: new Date().toISOString(),
        worker: {
          ready: configured,
          state: configured ? 'background_configured' : 'disabled',
          mode: 'event-driven',
          configurationOnly: true,
        },
      };
    }
    try {
      const heartbeats = await prisma.studioWorkerHeartbeat.findMany({
        orderBy: { lastSeenAt: 'desc' },
        take: 50,
        select: { workerId: true, status: true, lastSeenAt: true },
      });
      const worker = evaluateStudioWorkerHeartbeats(heartbeats);
      reply.code(worker.ready ? 200 : 503);
      return {
        status: worker.ready ? 'healthy' : 'degraded',
        service: 'studio-worker',
        timestamp: new Date().toISOString(),
        worker: {
          ready: worker.ready,
          state: worker.state,
          lastSeenAt: worker.lastSeenAt,
          ageMs: worker.ageMs,
        },
        staleAfterMs: 30_000,
      };
    } catch {
      reply.code(503);
      return {
        status: 'degraded',
        service: 'studio-worker',
        timestamp: new Date().toISOString(),
        worker: { ready: false, state: 'unavailable' },
      };
    }
  });
  if ((API_ROUTES.healthPath as string) !== '/health') {
    fastify.get(API_ROUTES.healthPath, healthCheck);
  }
  if ((API_ROUTES.healthPath as string) !== '/api/health') {
    fastify.get('/api/health', healthCheck);
  }

  // Sentry integration test route is development/test-only. Never expose a
  // deliberate exception endpoint from a staging or production API.
  if (config.nodeEnv === 'development' || config.nodeEnv === 'test') {
    fastify.get('/debug-sentry', async () => {
      throw new Error('RyanAI Sentry Integration Test Exception!');
    });
  }

  // Root
  fastify.get('/', async () => {
    return {
      status: 'online',
      service: 'RyanAI API Gateway',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
    };
  });

  // Anonymous public survey submissions. Optional Beta contact data is stored separately.
  fastify.post<{
    Body: {
      role?: string;
      aiExperience?: string;
      discovery?: string;
      currentUse?: string;
      features?: string[];
      useCases?: string[];
      usefulness?: string;
      topPriority?: string;
      biggestBarrier?: string;
      trustPriority?: string;
      accessPreference?: string;
      betaInterest?: string;
      feedback?: string;
      privacyConsent?: boolean;
    };
  }>('/api/community-feedback', {
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const body = request.body ?? {};
    if (body.privacyConsent !== true) {
      return reply.code(400).send({
        success: false,
        error: 'Privacy acknowledgement is required before submitting survey feedback.',
      });
    }
    const required = [
      body.role, body.aiExperience, body.discovery, body.currentUse,
      body.usefulness, body.topPriority, body.biggestBarrier,
      body.trustPriority, body.accessPreference, body.betaInterest,
    ];
    if (required.some((value) => typeof value !== 'string' || !value.trim())) {
      return reply.code(400).send({ success: false, error: 'Please complete all required survey questions.' });
    }

    const answers = {
      privacyConsent: true,
      privacyConsentAt: new Date().toISOString(),
      role: body.role!.trim().slice(0, 100),
      aiExperience: body.aiExperience!.trim().slice(0, 100),
      discovery: body.discovery!.trim().slice(0, 100),
      currentUse: body.currentUse!.trim().slice(0, 100),
      features: Array.isArray(body.features)
        ? body.features.filter((item): item is string => typeof item === 'string').slice(0, 20)
        : [],
      useCases: Array.isArray(body.useCases)
        ? body.useCases.filter((item): item is string => typeof item === 'string').slice(0, 20)
        : [],
      usefulness: body.usefulness!.trim().slice(0, 100),
      topPriority: body.topPriority!.trim().slice(0, 1200),
      biggestBarrier: body.biggestBarrier!.trim().slice(0, 150),
      trustPriority: body.trustPriority!.trim().slice(0, 150),
      accessPreference: body.accessPreference!.trim().slice(0, 150),
      betaInterest: body.betaInterest!.trim().slice(0, 150),
      feedback: typeof body.feedback === 'string' ? body.feedback.trim().slice(0, 2000) : '',
    };

    try {
      await prisma.$executeRaw`INSERT INTO public.community_feedback_submissions (answers)
        VALUES (${JSON.stringify(answers)}::jsonb)`;
    } catch (err) {
      fastify.log.error({ err }, 'Community feedback submission failed');
      return reply.code(503).send({
        success: false,
        error: 'Survey submissions are temporarily unavailable. Please try again later.',
      });
    }

    // Notify the owner only after the anonymous response is durably stored.
    // SMTP acceptance is not proof of final mailbox delivery.
    const ownerEmail = process.env.RYANAI_OWNER_EMAIL?.trim();
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS;
    let notificationStatus: 'accepted' | 'not_configured' | 'failed' = 'not_configured';

    if (ownerEmail && smtpUser && smtpPass) {
      try {
        const { default: nodemailer } = await import('nodemailer');
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST || 'smtp.gmail.com',
          port: Number(process.env.SMTP_PORT) || 587,
          secure: Number(process.env.SMTP_PORT) === 465,
          auth: { user: smtpUser, pass: smtpPass },
        });
        await transporter.sendMail({
          from: process.env.SMTP_FROM || smtpUser,
          to: ownerEmail,
          subject: 'New RyanAI Community Survey response',
          text: [
            'A new anonymous RyanAI Community Survey response was received.',
            '',
            'The response contains survey answers only; it does not contain respondent account or contact identity.',
            '',
            JSON.stringify(answers, null, 2),
          ].join('\n'),
        });
        notificationStatus = 'accepted';
      } catch (notificationError) {
        notificationStatus = 'failed';
        fastify.log.error({ err: notificationError }, 'Community survey owner email notification failed');
      }
    } else {
      fastify.log.warn(
        'Community survey saved, but owner email notification is not configured (owner address or SMTP credentials missing).',
      );
    }

    return reply.code(201).send({
      success: true,
      notificationStatus,
      message: 'Thank you. Your feedback has been received.',
    });
  });

  // Beta contact details are kept separate from anonymous survey answers.
  fastify.post<{ Body: { name?: string; email?: string; consent?: boolean } }>(
    '/api/community-beta-interest',
    { config: { rateLimit: { max: 3, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const name = typeof request.body?.name === 'string'
        ? request.body.name.trim().slice(0, 100)
        : '';
      const email = typeof request.body?.email === 'string'
        ? request.body.email.trim().slice(0, 254)
        : '';

      if (request.body?.consent !== true) {
        return reply.code(400).send({ success: false, error: 'Consent is required to register Beta interest.' });
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply.code(400).send({ success: false, error: 'Please provide a valid email address.' });
      }

      try {
        await prisma.$executeRaw`INSERT INTO public.community_beta_interest (name, email, consent)
          VALUES (${name || null}, ${email}, true)`;
        return reply.code(201).send({ success: true, message: 'Your Beta interest has been recorded.' });
      } catch (err) {
        fastify.log.error({ err }, 'Community Beta interest registration failed');
        return reply.code(503).send({
          success: false,
          error: 'Beta registration is temporarily unavailable. Please try again later.',
        });
      }
    },
  );

  function contentToText(content: unknown): string {
    if (typeof content === 'string') return content;
    return JSON.stringify(content) ?? String(content);
  }

  function authorizeUserReasoning(principal: string) {
    const environment = config.nodeEnv === 'production' ? 'production'
      : config.nodeEnv === 'staging' ? 'staging' : 'development';
    const policy = evaluateGenXSecurityEvent({
      agentId: 'ryanai-api',
      principal,
      toolName: 'api_reasoning_request',
      action: 'NETWORK',
      target: 'configured-approved-provider',
      environment,
      actorType: 'human',
    });
    if (policy.decision !== 'ALLOW') {
      fastify.log.warn({ ruleId: policy.ruleId, principal }, 'Gen-X denied user reasoning request');
    }
    return policy;
  }

  async function runReasoning(
    prompt: string,
    model?: string,
    user?: FastifyRequest['authUser'],
    language?: string,
    responsePreferences?: unknown,
    uiContext?: unknown,
    onProgress?: (event: AgentRunProgressEvent) => void,
  ) {
    const result = await invokeReasoningAgent({ prompt, model, user, language, responsePreferences, ...(uiContext ? { uiContext: uiContext as RyanAiReasoningUiContext } : {}), onProgress });
    const reasoningTrace = result.messages.map(
      (message: { content: unknown }) => contentToText(message.content),
    );
    const output = reasoningTrace.at(-1) ?? '';

    return {
      success: true,
      objective: prompt,
      output,
      reasoningTrace,
      engine: result.engine ?? 'RyanAI Three-Brain Orchestrator',
      response: output,
      trace: reasoningTrace,
      runId: result.runId,
      handoffs: result.handoffs,
      timestamp: new Date().toISOString(),
    };
  }

  const reasoningBodySchema = {
    body: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: 20000 },
        model: { type: 'string', maxLength: 100 },
        sessionId: { type: 'string', maxLength: 200 },
        language: { type: 'string', maxLength: 16 },
        uiContext: {
          type: 'object',
          additionalProperties: false,
          required: ['routeId', 'routeLabel', 'routePath', 'platform', 'viewport', 'controls'],
          properties: {
            routeId: { type: 'string', maxLength: 64 },
            routeLabel: { type: 'string', maxLength: 100 },
            routePath: { type: 'string', maxLength: 180 },
            platform: { type: 'string', enum: ['web', 'desktop', 'android'] },
            viewport: { type: 'string', enum: ['compact', 'regular', 'wide'] },
            controls: {
              type: 'array',
              maxItems: 40,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['kind', 'label', 'disabled'],
                properties: {
                  kind: { type: 'string', enum: ['button', 'link', 'tab', 'input', 'select', 'textarea', 'form'] },
                  label: { type: 'string', maxLength: 80 },
                  disabled: { type: 'boolean' },
                  destination: { type: 'string', maxLength: 180 },
                },
              },
            },
            lastInteraction: {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'controlKind', 'label'],
              properties: {
                kind: { type: 'string', enum: ['activate', 'change', 'submit'] },
                controlKind: { type: 'string', enum: ['button', 'link', 'tab', 'input', 'select', 'textarea', 'form'] },
                label: { type: 'string', maxLength: 80 },
              },
            },
          },
        },
        responsePreferences: {
          type: 'object',
          additionalProperties: false,
          properties: {
            personality: { type: 'string', maxLength: 24 },
            responseStyle: { type: 'string', maxLength: 24 },
            initiative: { type: 'string', maxLength: 24 },
            collaboration: { type: 'string', maxLength: 24 },
          },
        },
      },
    },
  };

  const handleReasoningRequest = async (
    request: FastifyRequest<{ Body: { prompt?: string; model?: string; language?: string; responsePreferences?: unknown; uiContext?: unknown } }>,
    reply: FastifyReply,
  ) => {
    const authUser = request.authUser;
    if (!authUser?.id) {
      return reply.code(401).send({
        success: false,
        error: 'Sign in to use traceable three-brain reasoning.',
      });
    }
    const prompt = request.body?.prompt?.trim();
    if (!prompt) {
      return reply
        .code(400)
        .send({ success: false, error: 'A non-empty prompt is required' });
    }
    if (authorizeUserReasoning(authUser.id).decision !== 'ALLOW') {
      return reply.code(403).send({ success: false, error: 'Gen-X denied this reasoning request.' });
    }

    try {
      const responsePreferences = normalizeResponsePreferences(
        request.body?.responsePreferences ?? authUser.responsePreferences,
      );
      return await runReasoning(
        prompt,
        request.body?.model,
        authUser,
        request.body?.language,
        responsePreferences,
        request.body?.uiContext,
      );
    } catch (err) {
      fastify.log.error({ err }, 'Reasoning request failed');
      return reply.code(502).send({
        success: false,
        error: 'Reasoning provider request failed. Please try again later.',
      });
    }
  };

  // Collision-free reasoning endpoint registrations
  fastify.post<{ Body: { prompt?: string; model?: string; language?: string; responsePreferences?: unknown } }>(
    API_ROUTES.reasonPath,
    { schema: reasoningBodySchema },
    handleReasoningRequest,
  );
  if (API_ROUTES.reasonPath !== '/api/reason') {
    fastify.post<{ Body: { prompt?: string; model?: string; language?: string; responsePreferences?: unknown } }>(
      '/api/reason',
      { schema: reasoningBodySchema },
      handleReasoningRequest,
    );
  }

  // Reasoning stream endpoint
  fastify.post<{
    Body: { prompt?: string; sessionId?: string; model?: string; language?: string; responsePreferences?: unknown; uiContext?: unknown };
  }>(API_ROUTES.streamPath, { schema: reasoningBodySchema }, async (request, reply) => {
    const authUser = request.authUser;
    if (!authUser?.id) {
      return reply.code(401).send({
        success: false,
        error: 'Sign in to use traceable three-brain reasoning.',
      });
    }
    const prompt = request.body?.prompt?.trim();
    const { sessionId } = request.body || {};
    if (!prompt) {
      return reply
        .code(400)
        .send({ success: false, error: 'A non-empty prompt is required' });
    }
    if (authorizeUserReasoning(authUser.id).decision !== 'ALLOW') {
      return reply.code(403).send({ success: false, error: 'Gen-X denied this reasoning request.' });
    }

    reply.hijack();
    const { raw } = reply;

    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) raw.setHeader(name, value);
    }
    raw.setHeader('Content-Type', 'text/event-stream');
    raw.setHeader('Cache-Control', 'no-cache, no-transform');
    raw.setHeader('Connection', 'keep-alive');
    raw.setHeader('X-Accel-Buffering', 'no');

    let isDisconnected = false;
    raw.on('close', () => {
      isDisconnected = true;
    });

    const sendEvent = (data: Record<string, unknown>) => {
      if (!isDisconnected && !raw.writableEnded) {
        raw.write(`data: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      sendEvent({
        status: 'processing',
        message: `Running reasoning for ${sessionId || 'default'}...`,
      });
      const result = await runReasoning(
        prompt,
        request.body?.model,
        authUser,
        request.body?.language,
        normalizeResponsePreferences(request.body?.responsePreferences ?? authUser.responsePreferences),
        request.body?.uiContext,
        (progress: AgentRunProgressEvent) => sendEvent({
          status: 'processing',
          message: 'Persisted brain handoff state changed.',
          runId: progress.runId,
          runStatus: progress.status,
          handoffs: progress.handoffs.map(({ fromAgent, toAgent, status, startedAt, completedAt, error }) => ({
            fromAgent, toAgent, status, startedAt, completedAt, error,
          })),
        }),
      );
      sendEvent({
        status: 'complete',
        result: result.output,
        reasoningTrace: result.reasoningTrace,
        runId: result.runId,
        handoffs: result.handoffs,
      });
    } catch (err: unknown) {
      fastify.log.error({ err }, 'Streaming reasoning request failed');
      sendEvent({
        error: 'Reasoning provider request failed. Please try again later.',
      });
    } finally {
      if (!raw.writableEnded) {
        raw.end();
      }
    }
  });

  // This legacy route previously echoed a requested tool/action and returned
  // success without executing anything. Fail explicitly instead of reporting a
  // false success; real MCP calls belong on the dedicated Streamable HTTP server.
  fastify.post<{
    Body: { action?: string; tool?: string; payload?: Record<string, unknown> };
  }>('/api/mcp', async (request, reply) => {
    const { action, tool } = request.body || {};

    if (!action && !tool) {
      return reply
        .code(400)
        .send({ success: false, error: 'Missing action or tool parameter' });
    }

    return reply.code(501).send({
      success: false,
      error: 'MCP tool execution is not available through this legacy API route. Use the dedicated Streamable HTTP MCP service at /mcp.',
    });
  });

  // System info
  fastify.get('/api/system', async () => {
    return {
      platform: process.platform,
      nodeVersion: process.version,
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      env: config.nodeEnv,
    };
  });
}

// ============================================================================
// INITIALIZATION FUNCTIONS
// ============================================================================

async function initializeDatabase() {
  console.log('📡 Initializing Database...');
  try {
    const result = await dbPool.query('SELECT NOW()');
    const databaseIdentity = await dbPool.query(`
      SELECT
        current_database() AS database_name,
        current_schema() AS current_schema,
        current_setting('search_path') AS search_path,
        to_regclass('public.agent_runs') IS NOT NULL AS public_agent_runs_present,
        to_regclass('agent_runs') IS NOT NULL AS search_path_agent_runs_present
    `);
    console.info('[database-target] ' + JSON.stringify({
      configured: safeDatabaseTargetSummary(config.database.url, process.env.SUPABASE_URL),
      connected: databaseIdentity.rows[0] ?? null,
    }));
    const schema = await inspectDatabaseSchema((sql) => dbPool!.query(sql));

    if (!schema.requiredTables || (isNetlifyServerRuntime && !schema.runtimeStateStore)) {
      throw new Error(
        'Required application database tables are missing or incompatible, including the durable runtime-state tables required by Netlify. Validate the reviewed versioned migration only after environment-specific approval.',
      );
    }

    console.log(`✓ Database connected: ${result.rows[0].now}`);
    serviceStatus.database = true;
    serviceStatus.communications = schema.communications;
    serviceStatus.runtimeStateStore = schema.runtimeStateStore;
    serviceStatus.agentCheckpointer = schema.agentCheckpointer;
    serviceStatus.agentQueueContract = schema.agentQueueContract;
    serviceStatus.paRuntime = schema.paRuntime;
    serviceStatus.approvalThreadBinding = schema.approvalThreadBinding;
    serviceStatus.studioArtifactIdempotency = schema.studioArtifactIdempotency;
    serviceStatus.releaseControlPlane = schema.releaseControlPlane;

    if (!schema.approvalThreadBinding) {
      console.warn('Approval-thread binding is unavailable until its schema contract is applied.');
    }
    if (!schema.studioArtifactIdempotency) {
      console.warn('Studio artifact idempotency is unavailable until its schema contract is applied.');
    }
    if (!schema.releaseControlPlane) {
      console.warn('Release-control features are unavailable until their schema tables are applied.');
    }

    if (!schema.agentQueueContract) {
      console.warn('AgentRun queue is disabled until approval_status defaults to pending.');
    }
    if (!schema.paRuntime) {
      console.warn('PA runtime schema is incomplete; API liveness continues while PA/AgentRun workers remain disabled.');
    }

    if (!schema.agentCheckpointer) {
      console.warn(
        '⚠️ Agent checkpointer schema is not prepared. Run npm run db:migrate before enabling agent execution.',
      );
    }

    return true;
  } catch (err) {
    console.error(
      `✗ Database connection failed:`,
      databaseFailureDiagnostic(err),
    );
    return false;
  }
}

async function initializeMongo() {
  try {
    mongoClient = createMongoRuntimeClient(databaseEnvironment);
    if (!mongoClient) {
      mongoConnected = false;
      mongoStructureReady = false;
      mongoSchemaReady = false;
      fastify.log.warn('Required MongoDB Atlas documents store is not configured; API liveness remains available but readiness will fail closed.');
      return false;
    }
    const inspection = await inspectMongoRuntime(mongoClient, 5000);
    mongoConnected = inspection.connected;
    mongoStructureReady = inspection.structureReady;
    mongoSchemaReady = mongoConnected && inspection.schemaReady;
    if (!inspection.connected) {
      fastify.log.warn('Required MongoDB Atlas documents store is configured but unreachable; readiness remains degraded.');
    } else if (!inspection.structureReady) {
      fastify.log.warn({
        missingCollections: inspection.missingCollections,
        missingIndexes: inspection.missingIndexes,
        coverage: inspection.coverage,
      }, 'MongoDB declared collection/index inventory is incomplete; no collections or indexes were created.');
    } else {
      fastify.log.warn({
        coverage: inspection.coverage,
      }, 'MongoDB declared structure is present, but application CRUD remains disabled until the document contract is verified; AgentRun uses only the read-only connectivity probe.');
    }
    return mongoConnected;
  } catch {
    mongoConnected = false;
    mongoStructureReady = false;
    mongoSchemaReady = false;
    fastify.log.warn('Required MongoDB Atlas documents-store initialization failed; URI and credentials are omitted. Readiness remains degraded.');
    return false;
  }
}

async function initializeAudiobook() {
  const audiobookStatus = await inspectAudiobookRuntime(5000);
  if (audiobookReady) fastify.log.info('Neon audiobook database connection and schema verified (read-only probe).');
  else fastify.log.warn(
    audiobookStatus.configured
      ? 'Required Neon audiobook database is unavailable or its schema is incomplete; worker admission remains disabled.'
      : 'Required Neon audiobook database is not configured; audiobook routes remain disabled and readiness will fail closed.',
  );
  return audiobookReady;
}

// Redis may still be completing its reconnect loop after the bounded initial
// connection attempt. Retry the actual PING rather than treating "reconnecting"
// as a permanent failure; the production dependency gate still blocks startup
// if the store cannot prove readiness within this bounded window.
async function pingWithStartupRetry(
  ping: () => Promise<string>,
  timeoutMs = 15_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  do {
    try {
      return await ping();
    } catch (error) {
      lastError = error;
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } while (Date.now() < deadline);
  throw lastError ?? new Error('Runtime-state store did not become ready before the startup deadline.');
}

async function verifyRuntimeStateStore() {
  const backend = isNetlifyServerRuntime ? 'PostgreSQL' : 'Redis';
  console.log('⚡ Initializing durable runtime-state storage...');
  try {
    if (!fastify.hasDecorator('runtimeStateStore')) throw new Error('Runtime-state store is unavailable');
    const pong = await pingWithStartupRetry(() => fastify.runtimeStateStore.ping());
    console.log(`✓ Runtime-state store connected: ${pong}`);
    serviceStatus.runtimeStateStore = true;
    return true;
  } catch (error) {
    const code = getRedisLastErrorCode(redisClient) ?? (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined);
    console.error(`✗ Runtime-state store connection failed (${backend}):`, code ? `The durable runtime-state probe failed after bounded retries (${code}).` : 'The durable runtime-state probe failed after bounded retries; no safe error code was available. Raw connection details are omitted.');
    return false;
  }
}

async function verifyRedis() {
  if (isNetlifyServerRuntime) {
    serviceStatus.redis = false;
    return false;
  }
  console.log('⚡ Initializing Redis...');
  try {
    if (!fastify.hasDecorator('redis')) throw new Error('Redis client is unavailable');
    const pong = await pingWithStartupRetry(() => fastify.redis.ping());
    console.log(`✓ Redis connected: ${pong}`);
    serviceStatus.redis = true;
    return true;
  } catch (error) {
    const code = getRedisLastErrorCode(redisClient) ?? (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined);
    console.error('✗ Redis connection failed:', code ? `Redis health probe failed after bounded retries (${code}).` : 'Redis health probe failed after bounded retries; no safe error code was available. Raw error details are omitted.');
    return false;
  }
}

// ============================================================================
// MIDDLEWARE & PLUGINS INITIALIZATION
// ============================================================================

async function registerPlugins() {
  // Register liveness/readiness routes before optional infrastructure plugins.
  registerCoreRoutes();
  await fastify.register(fastifyWebsocket);

  if (isNetlifyServerRuntime) {
    if (!dbPool) throw new Error('Primary PostgreSQL pool must be initialized before Netlify route registration.');
    fastify.decorate('runtimeStateStore', new PostgresRuntimeStateStore(dbPool));
    await fastify.register(fastifyRateLimit, {
      max: 100,
      timeWindow: '1 minute',
      store: createPostgresRateLimitStore(dbPool),
      skipOnError: false,
    });
  } else {
    const redis = await connectRedis(config.redis.url, 5000, true);
    redisClient = redis;
    registerRedisDiagnosticProbe(() => redis.ping());
    const redisReadyAtStartup = isRedisReady(redis);

    if (redisReadyAtStartup) {
      await fastify.register(fastifyRedis, { client: redis, closeClient: true });
      redisClientManagedByFastify = true;
      fastify.decorate('runtimeStateStore', fastify.redis as never);
    } else {
      fastify.decorate('redis', redis as never);
      fastify.decorate('runtimeStateStore', redis as never);
      fastify.log.warn(
        { redisStatus: redis.status },
        'Redis is not ready at startup; continuing in degraded mode while the client reconnects.',
      );
    }

    await fastify.register(fastifyRateLimit, {
      max: 100,
      timeWindow: '1 minute',
      ...(redisReadyAtStartup ? { redis: fastify.redis } : {}),
    });
    if (!redisReadyAtStartup) {
      fastify.log.warn('Redis-backed features remain unavailable until the local Redis client reconnects.');
    }
  }

  // 2. Register the shared authentication layer before any protected routes.
  await fastify.register(authPlugin);

  // A dedicated Comms process serves the existing RyanAI Comms plugins only.
  // AgentRun execution, PA observation, schedulers and background workers remain
  // owned by the API runtime; Comms persists/enqueues work through shared storage.
  if (runtimeRole === 'comms') {
    await fastify.register(commsPlugin);
    await fastify.register(twilioStatusCallbackPlugin);
    await fastify.register(commsAuthorizationRoutes);
    await fastify.register(slackInteractionsPlugin);
    await fastify.register(twilioWebhookPlugin);
    return;
  }

  // 3. Register API WebSocket and application routes.
  await registerWebSocketRoutes(fastify);
  await fastify.register(authSigninRoute);
  await fastify.register(githubIntegrationRoutes);
  registerProviderAdapters(prisma);
  await fastify.register(pluginRegistryRoutes);
  await fastify.register(pluginExecutionRoutes);
  await fastify.register(providerAuthorizationRoutes);
  await fastify.register(providerHealthRoutes);
  await fastify.register(phoneLinkRoutes);
  await fastify.register(eventIngestionRoutes);
  await fastify.register(adminEventQueueRoutes);
  await fastify.register(aerialRoutes);
  await fastify.register(commsPlugin);
  await fastify.register(twilioStatusCallbackPlugin);
  await fastify.register(ryanAIEventReceiverPlugin);
  await fastify.register(commsAuthorizationRoutes);
  await fastify.register(approvalRoutes);
  await fastify.register(humanGateRoutes);
  await fastify.register(paHumanGateRoutes);
  await fastify.register(engineeringEvidenceRoutes);
  await fastify.register(slackInteractionsPlugin);
  await fastify.register(twilioWebhookPlugin);
  await fastify.register(metricsRoutes);
  await fastify.register(adminAuditRoutes);
  await fastify.register(adminUsersRoutes);
  await fastify.register(langGraphCheckpointerSetupRoutes);
  await fastify.register(adminAccountLifecycleRoutes);
  await fastify.register(releaseApprovalRoutes);
  await fastify.register(quantRoutes);
  await fastify.register(quantPortfolioOptimizationRoutes);
  await fastify.register(quantStreamingRoutes);
  await fastify.register(quantReconciliationRoutes);
  await fastify.register(quantPaperSafetyRoutes);
  await fastify.register(tasksRoutes);
  await fastify.register(agentOperationsRoutes);
  await fastify.register(memoryRoutes);
  await fastify.register(realtimeVoiceRoutes);
  await fastify.register(audioIntelligenceRoutes);
  await fastify.register(audiobookProjectRoutes);
  await fastify.register(pendingActionsRoutes);
  await fastify.register(jarvisRoutes);
  await fastify.register(internalJarvisRoutes);
  await fastify.register(mcpDelegationRoutes);
  await fastify.register(providerGatewayRoutes);
  await fastify.register(registerPatchRoutes);
  await fastify.register(adminResilienceRoutes);
}

// ============================================================================
// SERVER STARTUP
// ============================================================================

async function start() {
  try {
    console.log('\n🔧 Registering plugins and health routes...\n');
    serviceStatus.agentQueueBackgroundConfigured = isNetlifyServerRuntime
      && process.env.RYANAI_NETLIFY_WORKERS_ENABLED === 'true'
      && Boolean(process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim())
      && Boolean(process.env.URL?.trim() || process.env.DEPLOY_PRIME_URL?.trim());
    serviceStatus.studioWorkerBackgroundConfigured = isNetlifyServerRuntime
      && process.env.RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED === 'true'
      && Boolean(process.env.RYANAI_NETLIFY_WORKER_TOKEN?.trim())
      && Boolean(process.env.URL?.trim() || process.env.DEPLOY_PRIME_URL?.trim());
    dbPool = new Pool({
      connectionString: config.database.url,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });
    try {
      await registerPlugins();
      if (netlifySpaHtml) {
        fastify.setNotFoundHandler(async (request, reply) => {
          const pathname = new URL(request.url, 'http://localhost').pathname;
          const isApiPath = pathname === '/api' || pathname.startsWith('/api/');
          const isRuntimePath = ['/livez', '/health', '/readyz', '/studio-worker/readyz', '/ws'].includes(pathname);
          const isAssetPath = Boolean(extname(pathname));
          if ((request.method === 'GET' || request.method === 'HEAD')
            && !isApiPath && !isRuntimePath && !isAssetPath) {
            return reply.type('text/html; charset=utf-8').send(netlifySpaHtml);
          }
          return reply.code(404).send({
            statusCode: 404,
            error: 'Not Found',
            message: 'Route not found',
          });
        });
      }
    } catch {
      // Core liveness routes are registered before Redis setup. Keep the HTTP
      // process available for diagnostics even if an optional plugin fails.
      fastify.log.error(
        'Redis/plugin initialization failed. Raw connection details are omitted to protect credentials.',
      );
    }

    // Production/staging startup is fail-closed: perform required dependency
    // probes before binding the HTTP listener. Local development retains the
    // existing degraded-start behavior.
    // Probe every dependency concurrently, but retain each independent outcome.
    // A single unexpected rejection must not hide the status of the other stores.
    const startupResults = await Promise.allSettled([
      initializeDatabase(),
      verifyRuntimeStateStore(),
      verifyRedis(),
      initializeMongo(),
      initializeAudiobook(),
    ]);
    const [databaseResult, runtimeStateResult, redisResult, mongoResult, audiobookResult] = startupResults;
    const databaseReady = databaseResult.status === 'fulfilled' && databaseResult.value;
    const runtimeStateReady = runtimeStateResult.status === 'fulfilled' && runtimeStateResult.value;
    serviceStatus.database = databaseReady;
    serviceStatus.runtimeStateStore = runtimeStateReady;
    serviceStatus.redis = redisResult.status === 'fulfilled' && redisResult.value;
    if (mongoResult.status === 'rejected') {
      mongoConnected = false;
      mongoStructureReady = false;
      mongoSchemaReady = false;
    }
    if (audiobookResult.status === 'rejected') audiobookReady = false;

    const startupDependencies = [
      ['primary PostgreSQL', databaseResult],
      ['durable runtime-state store', runtimeStateResult],
      ['Redis', redisResult],
      ['MongoDB documents store', mongoResult],
      ['Neon audiobook store', audiobookResult],
    ] as const;
    for (const [dependency, result] of startupDependencies) {
      if (result.status === 'rejected') {
        fastify.log.error(
          { dependency, error: result.reason instanceof Error ? result.reason.message : 'Unexpected initialization rejection' },
          'Startup dependency initialization rejected unexpectedly.',
        );
      }
    }

    assertProductionDependencies(config.nodeEnv, {
      database: databaseReady,
      runtimeStateStore: runtimeStateReady,
      agentCheckpointer: serviceStatus.agentCheckpointer,
    });

    console.log('\n🚀 Starting Fastify Server...\n');
    await fastify.listen({ port: config.port, host: config.host });
    serviceStatus.api = true;
    if (!isNetlifyServerRuntime) stopRuntimeTrend = startRuntimeMetricsSampler();

    console.log('\n✓ RyanAI API Gateway is running!');
    console.log('\n📍 Endpoints:');
    console.log('    - Root: http://' + config.host + ':' + config.port + '/');
    console.log('    - Health: http://' + config.host + ':' + config.port + '/health');
    console.log('    - Readiness: http://' + config.host + ':' + config.port + '/readyz');
    console.log('    - System: http://' + config.host + ':' + config.port + '/api/system');
    console.log('    - Signin: http://' + config.host + ':' + config.port + '/signin');

    fastify.log.info(startupSummary(serviceStatus));
    fastify.log.info({ startupSummary: startupSummary(serviceStatus) }, 'RyanAI startup dependency summary');

    if (runtimeRole === 'api') {
    const syncAgentWorker = (databaseHealthy: boolean) => {
      // Health probes can overlap. Serialize lifecycle transitions so recovery
      // cannot start a replacement worker while the previous worker is draining.
      agentWorkerSyncPromise = agentWorkerSyncPromise
        .catch((error) => {
          fastify.log.error({ err: error }, 'Previous AgentRun lifecycle transition failed.');
        })
        .then(async () => {
          // Provider probes depend on primary PostgreSQL/checkpointer readiness,
          // not Redis. Keep them running after transient database recovery.
          const canMonitorBrains = !isNetlifyServerRuntime && databaseHealthy && serviceStatus.agentCheckpointer;
          if (canMonitorBrains && !stopBrainMonitor) {
            stopBrainMonitor = startBrainHealthMonitor();
            fastify.log.info('Brain health monitor started after database/checkpointer readiness.');
          } else if (!canMonitorBrains && stopBrainMonitor) {
            stopBrainMonitor();
            stopBrainMonitor = undefined;
            fastify.log.warn('Brain health monitor stopped because database/checkpointer readiness was lost.');
          }

          // AgentRun is a PostgreSQL queue: LISTEN/NOTIFY is its wake-up path and
          // the recovery sweep is authoritative. Redis is not a queue dependency.
          const canRun = canMonitorBrains
            && serviceStatus.agentQueueContract
            && serviceStatus.paRuntime
            && audiobookReady
            && Boolean(audiobookPrisma)
            && mongoConnected
            && Boolean(mongoClient);
          if (canRun && !stopAgentWorker) {
            stopAgentWorker = startAgentTaskWorker({
              connectionString: config.database.url,
              databaseStores: {
                primary: prisma,
                audiobook: audiobookPrisma!,
                documents: mongoClient!,
              },
            });
            fastify.log.info('Durable agent task worker started after dependency recovery.');
          } else if (!canRun && stopAgentWorker) {
            const workerToStop = stopAgentWorker;
            await workerToStop();
            if (stopAgentWorker === workerToStop) stopAgentWorker = undefined;
            fastify.log.warn('Durable agent task worker stopped after required dependency loss and completed its drain.');
          }
        });
      return agentWorkerSyncPromise;
    };
    syncAgentWorker(databaseReady);

    if (!isNetlifyServerRuntime && process.env.INTELLIGENCE_EVENT_WORKER_ENABLED === 'true' && databaseReady) {
      stopIntelligenceEventWorker = startIntelligenceEventWorker(prisma, intelligenceEventHandlers, {
        onError: (error) => fastify.log.error({ err: error }, 'Intelligence event worker iteration failed.'),
      }) ?? undefined;
      if (stopIntelligenceEventWorker) fastify.log.info({ handlers: intelligenceEventHandlers.supportedEventTypes() }, 'Intelligence event worker started.');
      else fastify.log.warn('Intelligence event worker requested but remains inactive: no trusted event handlers are registered.');
    }
    if (!isNetlifyServerRuntime) {
    const paObserver = new AgentPAScript({
      fastifyPort: config.port,
      heartbeatIntervalMs: Number(process.env.PA_HEARTBEAT_INTERVAL_MS ?? 15000),
      healthCheck: async () => {
        const mcpHealthUrl = process.env.RYANAI_MCP_HEALTH_URL?.trim();
        const probeMcp = async (): Promise<boolean | null> => {
          if (!mcpHealthUrl) return null;
          try {
            const url = new URL(mcpHealthUrl);
            const localHost = ['localhost', '127.0.0.1', '::1', '[::1]', 'mcp-server'].includes(url.hostname.toLowerCase());
            if (url.pathname !== '/health' || !['http:', 'https:'].includes(url.protocol)
              || url.username || url.password || url.search || url.hash
              || (url.protocol !== 'https:' && !localHost)) return false;
            const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
            return response.ok;
          } catch {
            return false;
          }
        };
        const probeNeon = async (): Promise<boolean | null> => {
          if (!audiobookPrisma) {
            audiobookReady = false;
            return null;
          }
          await inspectAudiobookRuntime();
          return audiobookReady;
        };
        const [database, runtimeState, mcp, neon] = await Promise.allSettled([
          (async () => {
            if (!dbPool) throw new Error('PostgreSQL pool is unavailable');
            await dbPool.query('SELECT 1');
            const schema = await inspectDatabaseSchema((sql) => dbPool!.query(sql));
            serviceStatus.database = schema.requiredTables;
            serviceStatus.communications = schema.communications;
            serviceStatus.agentCheckpointer = schema.agentCheckpointer;
            serviceStatus.agentQueueContract = schema.agentQueueContract;
            serviceStatus.paRuntime = schema.paRuntime;
            serviceStatus.approvalThreadBinding = schema.approvalThreadBinding;
            serviceStatus.studioArtifactIdempotency = schema.studioArtifactIdempotency;
            serviceStatus.releaseControlPlane = schema.releaseControlPlane;
            if (!schema.requiredTables) {
              throw new Error(
                'Primary database schema is incomplete or incompatible with the RyanAI runtime contract.',
              );
            }
          })(),
          (async () => {
            if (!fastify.hasDecorator('runtimeStateStore')) throw new Error('Runtime-state store is unavailable');
            return fastify.runtimeStateStore.ping();
          })(),
          probeMcp(),
          probeNeon(),
        ]);
        const worker = getAgentTaskWorkerStatus();
        const snapshot = {
          api: fastify.server.listening,
          database: database.status === 'fulfilled',
          runtimeStateStore: runtimeState.status === 'fulfilled' && runtimeState.value === 'PONG',
          redis: !isNetlifyServerRuntime && runtimeState.status === 'fulfilled' && runtimeState.value === 'PONG',
          agentCheckpointer: serviceStatus.agentCheckpointer,
          agentQueueContract: serviceStatus.agentQueueContract,
          paRuntime: serviceStatus.paRuntime,
          approvalThreadBinding: serviceStatus.approvalThreadBinding,
          studioArtifactIdempotency: serviceStatus.studioArtifactIdempotency,
          releaseControlPlane: serviceStatus.releaseControlPlane,
          agentWorker: isAgentWorkerReady(worker),
          mcpServer: mcp.status === 'fulfilled' ? mcp.value : false,
          neonAudiobookDatabase: audiobookPrisma
            ? neon.status === 'fulfilled' && neon.value === true
            : null,
        };
        serviceStatus.database = snapshot.database;
        serviceStatus.redis = snapshot.redis;
        serviceStatus.runtimeStateStore = snapshot.runtimeStateStore;
        serviceStatus.agentQueueContract = snapshot.agentQueueContract;
        serviceStatus.paRuntime = snapshot.paRuntime;
        serviceStatus.approvalThreadBinding = snapshot.approvalThreadBinding;
        serviceStatus.studioArtifactIdempotency = snapshot.studioArtifactIdempotency;
        serviceStatus.releaseControlPlane = snapshot.releaseControlPlane;
        if (!snapshot.database) serviceStatus.agentCheckpointer = false;
        syncAgentWorker(snapshot.database);
        return snapshot;
      },
    });
    const onRyanAIEvent = (event: import('./selfPatch/ryanAIEventContract.js').RyanAIEvent) => {
      // PA observes sanitized event metadata only. This bridge cannot dispatch tools,
      // mutate policy, trigger patches, or execute communications.
      paObserver.emit('ryanAIEvent', event);
      fastify.log.info({
        eventType: event.eventType,
        eventId: event.eventId,
        correlationId: event.correlationId,
        source: event.source,
      }, 'PA observed authenticated RyanAI event');
    };
    ryanAIPaEventBridge.on('event', onRyanAIEvent);
    paObserver.on('report', (report) => fastify.log.info({ pa: report }, 'PA observer report'));
    paObserver.on('healthCheckFailed', (report) => fastify.log.warn({ pa: report }, 'PA observer health degraded'));
    paObserver.on('transition', (transition) => fastify.log.warn({ paTransition: transition }, 'PA dependency state transition'));
    setAgentPAObserver(paObserver);
    await paObserver.start();
    stopAgentPA = () => { ryanAIPaEventBridge.off('event', onRyanAIEvent); void paObserver.stop().finally(() => setAgentPAObserver(null)); };

    } else {
      fastify.log.warn('PA observer heartbeat is disabled on the request-scaled Netlify Server; PA routes remain request-driven until a durable worker adapter is enabled.');
    }

    if (!isNetlifyServerRuntime && process.env.ATTACHMENT_SCANNER_ENABLED === 'true') {
      stopAttachmentScanner = startAttachmentScanner();
    }
    if (!isNetlifyServerRuntime && process.env.ATTACHMENT_ORPHAN_CLEANUP_ENABLED === 'true') {
      stopAttachmentOrphanCleanup = startAttachmentOrphanCleanup();
    }

    // Scheduled tasks start AI runs with no person present, and those runs cost
    // money. Turn them on with an explicit setting.
    if (process.env.SCHEDULER_ENABLED === 'true') {
      if (isNetlifyServerRuntime) {
        fastify.log.warn('Scheduler remains disabled on the request-scaled Netlify Server until its durable scheduled-function adapter is enabled.');
      } else {
        stopScheduler = startScheduler();
      }
    }

    // Alerts send messages to the owner with no person present. Turn them on
    // with an explicit setting. A setting that cannot work stops the start with
    // a clear error, so a typo never leaves you without alerts.
    if (process.env.ALERTS_ENABLED === 'true') {
      if (isNetlifyServerRuntime) {
        fastify.log.warn('Alert polling remains disabled on the request-scaled Netlify Server until its durable scheduled-function adapter is enabled.');
      } else {
        stopAlerts = startAlerts();
      }
    }
    } else {
      fastify.log.info('Dedicated Comms runtime active; API-owned AgentRun workers, PA observer, scanners, scheduler and alerts remain on the API service.');
    }
  } catch (err) {
    fastify.log.fatal(err);
    process.exit(1);
  }
}

// Graceful shutdown hooks
let stopScheduler: (() => void) | undefined;
let stopBrainMonitor: (() => void) | undefined;
let stopAgentWorker: (() => void | Promise<void>) | undefined;
let agentWorkerSyncPromise: Promise<void> = Promise.resolve();
let stopAttachmentScanner: (() => void) | undefined;
let stopAttachmentOrphanCleanup: (() => void) | undefined;
let stopAlerts: (() => void) | undefined;
let stopAgentPA: (() => void) | undefined;
let stopIntelligenceEventWorker: (() => void) | undefined;
let stopRuntimeTrend: (() => void) | undefined;
let shutdownPromise: Promise<void> | undefined;

const shutdown = (): Promise<void> => {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async () => {
    console.log('\n📴 Shutting down gracefully...');
    stopScheduler?.();
    stopBrainMonitor?.();
    // AgentRun work owns leases and shared database clients; wait for the
    // worker's claim loop, active runs, and LISTEN session before disconnecting.
    await agentWorkerSyncPromise.catch((error) => {
      console.error('[agent-worker] Lifecycle transition failed during shutdown:', error instanceof Error ? error.message : String(error));
    });
    await stopAgentWorker?.();
    stopAttachmentScanner?.();
    stopAttachmentOrphanCleanup?.();
    stopAlerts?.();
    stopAgentPA?.();
    stopIntelligenceEventWorker?.();
    stopRuntimeTrend?.();

    // Drain HTTP requests and let @fastify/websocket close upgraded sessions
    // before releasing the shared stores those requests may still be using.
    await fastify.close();

    if (redisClient && !redisClientManagedByFastify) {
      redisClient.disconnect();
    }
    if (dbPool) await dbPool.end();
    if (prisma) await prisma.$disconnect();
    if (audiobookPrisma) await audiobookPrisma.$disconnect();
    if (mongoClient) await mongoClient.close();
    await shutdownTelemetry();
  })();

  return shutdownPromise;
};

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });

export const serverStarted = start();