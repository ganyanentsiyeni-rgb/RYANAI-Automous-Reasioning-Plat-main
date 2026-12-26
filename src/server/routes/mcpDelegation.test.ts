import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

const { getUser, createContextClient, createMongoRuntimeClient, inspectMongoRuntime } = vi.hoisted(() => ({
  getUser: vi.fn(), createContextClient: vi.fn(),
  createMongoRuntimeClient: vi.fn(), inspectMongoRuntime: vi.fn(),
}));
vi.mock('../mongoRuntime.js', () => ({ createMongoRuntimeClient, inspectMongoRuntime }));
vi.mock('@supabase/server/core', () => ({ createContextClient }));

import { mcpDelegationRoutes } from './mcpDelegation.js';
import { installAuthentication } from './auth.js';
import { issueMcpDelegationToken, verifyMcpDelegationToken } from '../security/mcpDelegation.js';

const serviceToken = 'mcp-service-test-token-with-at-least-32-bytes';
const signingSecret = 'mcp-signing-test-secret-with-at-least-32-bytes';

describe('API MCP delegation endpoint', () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    vi.stubEnv('SUPABASE_URL', 'https://project.supabase.test');
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');
    vi.stubEnv('RYANAI_MCP_SERVICE_TOKEN', serviceToken);
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', signingSecret);
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('RYANAI_DATABASE_ENVIRONMENT', 'u2eb');
    vi.stubEnv('DATABASE_URL', 'postgresql://health-test.invalid/ryanai');
    vi.stubEnv('AUDIOBOOK_DATABASE_URL', 'postgresql://health-test.invalid/audiobook');
    vi.stubEnv('MONGODB_URI', '');
    createMongoRuntimeClient.mockReturnValue(null);
    inspectMongoRuntime.mockResolvedValue({ connected: false, structureReady: false, validatorsReady: false, applicationContractReady: false, schemaReady: false, coverage: 'connectivity-only-no-verified-collections', unverifiedCollections: ['comms.message_templates', 'music.music_metadata_documents', 'music.music_scan_manifests', 'ryanai.attachments'], missingCollections: [], missingIndexes: [] });
    createContextClient.mockReturnValue({ auth: { getUser, getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'verified-user-id', aal: 'aal2' } }, error: null }) } });
    getUser.mockResolvedValue({
      data: { user: { id: 'verified-user-id', email: 'member@example.test', app_metadata: {}, user_metadata: {}, is_anonymous: false } },
      error: null,
    });
    app = Fastify();
    app.decorate('prisma', { $queryRaw: vi.fn().mockResolvedValue([
      { table_name: 'users' }, { table_name: 'agent_runs' }, { table_name: 'agent_handoffs' },
      { table_name: 'agent_brain_health' }, { table_name: 'agent_run_evidence' },
      { table_name: 'coding_tasks' }, { table_name: 'communication_conversations' },
      { table_name: 'communication_messages' }, { table_name: 'checkpoints' },
      { table_name: 'checkpoint_blobs' }, { table_name: 'checkpoint_writes' },
      { table_name: 'checkpoint_migrations' }, { table_name: 'runtime_state' },
      { table_name: 'runtime_rate_limits' },
    ]) });
    app.decorate('audiobookPrisma', { $queryRaw: vi.fn().mockResolvedValue([
      { table_name: 'supabase_identities' }, { table_name: 'audiobook_projects' },
      { table_name: 'audiobook_chapters' }, { table_name: 'audiobook_render_jobs' },
    ]) });
    installAuthentication(app);
    await app.register(mcpDelegationRoutes);
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('requires MCP service authentication and a verified Supabase user', async () => {
    const noService = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['tool_registry'] },
    });
    expect(noService.statusCode).toBe(401);
    expect(getUser).not.toHaveBeenCalled();

    const noUser = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken },
      payload: { scopes: ['tool_registry'] },
    });
    expect(noUser.statusCode).toBe(401);
  });

  it('issues a verified, Gen-X-allowed, narrow-scope token', async () => {
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['tool_registry', 'platform_health'] },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    const claims = verifyMcpDelegationToken(body.token, signingSecret);
    expect(claims.sub).toBe('verified-user-id');
    expect(claims.actorType).toBe('human');
    expect(claims.scope).toEqual(['tool_registry', 'platform_health']);
    expect(body.audience).toBe('ryanai-mcp');
    expect(body.tokenType).toBe('Bearer');
  });

  it('issues a reasoning delegation only for a verified user and allowed Gen-X decision', async () => {
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['reasoning_request'] },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(verifyMcpDelegationToken(response.json().token, signingSecret).scope).toEqual(['reasoning_request']);
  });

  it('issues a distinct OpenAI web-search scope only to verified human requests', async () => {
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['reasoning_request', 'openai_web_search'] },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(verifyMcpDelegationToken(response.json().token, signingSecret).scope)
      .toEqual(['reasoning_request', 'openai_web_search']);

    for (const actorType of ['agent', 'service'] as const) {
      getUser.mockResolvedValue({
        data: { user: { id: 'verified-user-id', email: 'member@example.test', app_metadata: { actor_type: actorType }, user_metadata: {}, is_anonymous: false } },
        error: null,
      });
      const denied = await app.inject({
        method: 'POST', url: '/api/internal/mcp/delegation',
        headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
        payload: { scopes: ['reasoning_request', 'openai_web_search'] },
      });
      expect(denied.statusCode).toBe(403);
    }
  });

  it('denies reasoning delegation for explicit agent and service app-metadata actors', async () => {
    for (const actorType of ['agent', 'service'] as const) {
      getUser.mockResolvedValue({
        data: { user: { id: 'verified-user-id', email: 'member@example.test', app_metadata: { actor_type: actorType }, user_metadata: {}, is_anonymous: false } },
        error: null,
      });
      const response = await app.inject({
        method: 'POST', url: '/api/internal/mcp/delegation',
        headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
        payload: { scopes: ['reasoning_request'] },
      });
      expect(response.statusCode).toBe(403);
    }
  });

  it('rejects unapproved scopes before issuing a token', async () => {
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['shell'] },
    });
    expect(response.statusCode).toBe(400);
  });

  it('reauthorizes a delegated tool with Gen-X on every execution request', async () => {
    const issued = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['platform_health'] },
    });
    expect(issued.statusCode).toBe(200);
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/authorize',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer ' + issued.json().token },
      payload: { scope: 'platform_health' },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      allowed: true, scope: 'platform_health', principalId: 'verified-user-id', decision: 'ALLOW',
    });
  });

  it('reauthorizes OpenAI web search as a distinct human-only Gen-X capability', async () => {
    const human = issueMcpDelegationToken({
      subject: 'verified-user-id', role: 'user', actorType: 'human',
      scopes: ['reasoning_request', 'openai_web_search'], secret: signingSecret,
    });
    const allowed = await app.inject({
      method: 'POST', url: '/api/internal/mcp/authorize',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer ' + human.token },
      payload: { scope: 'openai_web_search' },
    });
    expect(allowed.statusCode, allowed.body).toBe(200);
    expect(allowed.json()).toMatchObject({ allowed: true, scope: 'openai_web_search', decision: 'ALLOW' });

    for (const actorType of ['agent', 'service'] as const) {
      const nonHuman = issueMcpDelegationToken({
        subject: actorType + '-user-id', role: 'user', actorType,
        scopes: ['reasoning_request', 'openai_web_search'], secret: signingSecret,
      });
      const denied = await app.inject({
        method: 'POST', url: '/api/internal/mcp/authorize',
        headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer ' + nonHuman.token },
        payload: { scope: 'openai_web_search' },
      });
      expect(denied.statusCode).toBe(403);
    }
  });

  it('rejects an execution scope outside the delegated token', async () => {
    const issued = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['platform_health'] },
    });
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/authorize',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer ' + issued.json().token },
      payload: { scope: 'repository_status' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('rejects missing or invalid delegated identity on execution', async () => {
    const missing = await app.inject({
      method: 'POST', url: '/api/internal/mcp/authorize',
      headers: { 'x-ryanai-service-token': serviceToken },
      payload: { scope: 'platform_health' },
    });
    expect(missing.statusCode).toBe(401);
    const invalid = await app.inject({
      method: 'POST', url: '/api/internal/mcp/authorize',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer invalid.token.value' },
      payload: { scope: 'platform_health' },
    });
    expect(invalid.statusCode).toBe(401);
  });

  it('fails closed when the signing secret is absent', async () => {
    vi.stubEnv('RYANAI_MCP_DELEGATION_SECRET', '');
    const response = await app.inject({
      method: 'POST', url: '/api/internal/mcp/delegation',
      headers: { 'x-ryanai-service-token': serviceToken, authorization: 'Bearer supabase-access-token' },
      payload: { scopes: ['tool_registry'] },
    });
    expect(response.statusCode).toBe(503);
  });
  
  it('reports independent database connectivity using the selected database.yml environment', async () => {
    const issued = issueMcpDelegationToken({
      subject: 'verified-user-id', role: 'user', actorType: 'human',
      scopes: ['database_health'], secret: signingSecret,
    });
    const response = await app.inject({
      method: 'GET', url: '/api/internal/mcp/database-health',
      headers: {
        'x-ryanai-service-token': serviceToken,
        authorization: 'Bearer ' + issued.token,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      status: 'degraded',
      environment: 'u2eb',
      stores: {
        supabase: { configured: true, reachable: true, schema: 'healthy', missingTables: [] },
        neonAudiobook: { configured: true, required: true, reachable: true, schema: 'healthy', missingTables: [] },
        mongoAtlas: { configured: false, required: true, reachable: false, schema: 'application_contract_unverified' },
        dockerDatabase: { applicable: false, ciContract: 'not_reported' },
      },
    });
    expect(JSON.stringify(response.json())).not.toContain('health-test.invalid');
  });

  it('marks database health degraded when a required Neon or MongoDB store is unconfigured', async () => {
    vi.stubEnv('AUDIOBOOK_DATABASE_URL', '');
    const issued = issueMcpDelegationToken({
      subject: 'verified-user-id', role: 'user', actorType: 'human',
      scopes: ['database_health'], secret: signingSecret,
    });
    const response = await app.inject({
      method: 'GET', url: '/api/internal/mcp/database-health',
      headers: {
        'x-ryanai-service-token': serviceToken,
        authorization: 'Bearer ' + issued.token,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().status).toBe('degraded');
    expect(response.json().stores.neonAudiobook).toMatchObject({ configured: false, required: true });
    expect(response.json().stores.mongoAtlas).toMatchObject({ configured: false, required: true });
  });

  it('reports MongoDB transport connectivity separately from the unverified application schema', async () => {
    vi.stubEnv('MONGODB_URI', 'mongodb://mongo-health.invalid:27017/ryanai');
    const close = vi.fn().mockResolvedValue(undefined);
    createMongoRuntimeClient.mockReturnValue({ close });
    inspectMongoRuntime.mockResolvedValue({
      connected: true,
      structureReady: false,
      validatorsReady: false,
      applicationContractReady: false,
      schemaReady: false,
      coverage: 'connectivity-only-no-verified-collections',
      unverifiedCollections: [
        'comms.message_templates',
        'music.music_metadata_documents',
        'music.music_scan_manifests',
        'ryanai.attachments',
      ],
      missingCollections: [],
      missingIndexes: [],
    });
    const issued = issueMcpDelegationToken({
      subject: 'verified-user-id', role: 'user', actorType: 'human',
      scopes: ['database_health'], secret: signingSecret,
    });
    const response = await app.inject({
      method: 'GET', url: '/api/internal/mcp/database-health',
      headers: {
        'x-ryanai-service-token': serviceToken,
        authorization: 'Bearer ' + issued.token,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(createMongoRuntimeClient).toHaveBeenCalledWith('u2eb');
    expect(inspectMongoRuntime).toHaveBeenCalledWith(expect.objectContaining({ close }));
    expect(close).toHaveBeenCalledOnce();
    expect(response.json().stores.mongoAtlas).toMatchObject({
      configured: true,
      required: true,
      reachable: true,
      structure: 'not_applicable_no_verified_collections',
      schema: 'application_contract_unverified',
      unverifiedCollections: [
        'comms.message_templates',
        'music.music_metadata_documents',
        'music.music_scan_manifests',
        'ryanai.attachments',
      ],
      validatorsReady: false,
      applicationContractReady: false,
      schemaReady: false,
      coverage: 'connectivity-only-no-verified-collections',
      missingCollections: [],
      missingIndexes: [],
    });
    expect(response.json().status).toBe('healthy');
  });

});
