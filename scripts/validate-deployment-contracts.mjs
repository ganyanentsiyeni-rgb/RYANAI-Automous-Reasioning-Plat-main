#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const render = read('render.yaml');
const safeYaml = (path) => { try { return parseYaml(read(path)) ?? {}; } catch { return {}; } };
const safeJson = (path) => { try { return JSON.parse(read(path)); } catch { return {}; } }
const renderConfig = safeYaml('render.yaml');
const stagingConfig = safeYaml('render.staging.yaml');
const u2ebStandaloneConfig = safeYaml('render.u2eb.yaml');
const u2ebStandaloneProjects = Array.isArray(u2ebStandaloneConfig.projects) ? u2ebStandaloneConfig.projects : [];
const u2ebStandaloneEnvironments = u2ebStandaloneProjects.flatMap((project) => project.environments ?? []);
const u2ebStandaloneEnvironment = u2ebStandaloneEnvironments.find((environment) => environment.name === 'U2EB');
const u2ebStandaloneServices = u2ebStandaloneEnvironment?.services ?? [];
const u2ebStandaloneNames = u2ebStandaloneServices.map((service) => service.name);
const stagingProjects = Array.isArray(stagingConfig.projects) ? stagingConfig.projects : [];
const stagingServices = stagingProjects.flatMap((project) => (project.environments ?? []).flatMap((environment) => environment.services ?? []));
const stagingApi = stagingServices.find((service) => service.name === 'ryanai-api-staging');
const stagingRedis = stagingServices.find((service) => service.name === 'ryanai-redis-staging');
const stagingServiceNames = stagingServices.map((service) => service.name);
const renderProjects = Array.isArray(renderConfig.projects) ? renderConfig.projects : [];
const productionEnvironment = renderProjects.flatMap((project) => project.environments ?? []).find((environment) => environment.name === 'Production');
const u2ebEnvironment = renderProjects.flatMap((project) => project.environments ?? []).find((environment) => environment.name === 'U2EB');
const renderServices = Array.isArray(renderConfig.services)
  ? renderConfig.services
  : (productionEnvironment?.services ?? u2ebEnvironment?.services ?? []);
const u2ebServices = u2ebEnvironment?.services ?? [];
const u2ebDatabases = u2ebEnvironment?.databases ?? [];
const u2ebApi = u2ebServices.find((service) => service.name === 'ryanai-api-u2eb');
const u2ebWeb = u2ebServices.find((service) => service.name === 'ryanai-web-u2eb');
const dockerWebConfig = safeYaml('render.docker-web.yaml');
const dockerWebServices = (dockerWebConfig.projects ?? []).flatMap((project) => project.environments ?? []).flatMap((environment) => environment.services ?? []);
const dockerApiService = dockerWebServices.find((service) => service.name === 'ryanai-api-docker-u2eb');
const dockerWebService = dockerWebServices.find((service) => service.name === 'ryanai-web-docker-u2eb');
const u2ebRedis = u2ebServices.find((service) => service.name === 'ryanai-redis-u2eb');
const u2ebMcp = u2ebServices.find((service) => service.name === 'ryanai-mcp-u2eb-u2eb');
const u2ebDatabase = u2ebDatabases.find((database) => database.name === 'ryanai_database');
const renderApi = productionEnvironment
  ? renderServices.find((service) => service.name === 'ryanai-api')
  : u2ebApi;
const renderWeb = productionEnvironment
  ? renderServices.find((service) => service.name === 'ryanai-web')
  : u2ebWeb;
const renderRedis = productionEnvironment
  ? renderServices.find((service) => service.name === 'ryanai-redis')
  : u2ebRedis;
const renderServiceNames = renderServices.map((service) => service.name);
// Keep Production/top-level names separate from the active U2EB service list
// so isolation checks never compare U2EB resources against themselves.
const productionServiceNames = productionEnvironment
  ? productionEnvironment.services.map((service) => service.name)
  : (Array.isArray(renderConfig.services) ? renderConfig.services.map((service) => service.name) : []);
const expectedRenderServiceNames = productionEnvironment
  ? ['ryanai-api', 'ryanai-web', 'ryanai-redis']
  : ['ryanai-api-u2eb', 'ryanai-web-u2eb', 'ryanai-redis-u2eb', 'ryanai-mcp-u2eb-u2eb'];
const effectiveEnvVars = (service, config) => {
  const projects = Array.isArray(config?.projects) ? config.projects : [];
  const groups = new Map(projects.flatMap((project) => (project.environments ?? []).flatMap((environment) =>
    (environment.envVarGroups ?? []).map((group) => [group.name, group.envVars ?? []]),
  )));
  const referencedGroups = (service?.envVars ?? [])
    .filter((item) => item.fromGroup)
    .flatMap((item) => groups.get(item.fromGroup) ?? []);
  return [...referencedGroups, ...(service?.envVars ?? []).filter((item) => !item.fromGroup)];
};
const hasUniqueEnvKeys = (service, config) => {
  const keys = effectiveEnvVars(service, config).map((item) => item.key);
  return keys.length === new Set(keys).size;
};
const envVar = (service, key, config = renderConfig) =>
  effectiveEnvVars(service, config).find((item) => item.key === key);
const isSyncFalse = (service, key, config = renderConfig) => envVar(service, key, config)?.sync === false;
const isFalse = (service, key, config = renderConfig) => envVar(service, key, config)?.value === 'false';

const rootDockerfile = read('Dockerfile');
const webDockerfile = read('Dockerfile.web');
const nginxTemplate = read('nginx.conf.template');
const webEntrypoint = read('docker-entrypoint.sh');
const apiDockerfile = read('Dockerfile.api');
const studioWorkerDockerfile = read('Dockerfile.studio-worker');
const mcpDockerfile = read('Dockerfile.mcp');
const databaseDockerfile = read('Dockerfile.database');
const dockerBuildWorkflow = read('.github/workflows/docker.yml');
const containerSecurityWorkflow = read('.github/workflows/container-security.yml');
const poolerAdapter = read('src/server/supabasePooler.ts');
const generatedClientCopy = read('scripts/copy-server-assets.mjs');
const packageJson = JSON.parse(read('package.json'));
const vercelConfig = safeJson('vercel.json');
const netlifyConfig = read('netlify.toml');
const canonicalTopology = read('docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md');
const frontendEnvContract = read('src/config/frontendEnv.ts');
const commsApiClient = read('src/lib/commsApi.ts');
const authenticatedFetchClient = read('src/lib/authenticatedFetch.ts');
const platformDeployWorkflow = read('.github/workflows/deploy-platforms.yml');
const u2ebDockerDeployWorkflow = read('.github/workflows/deploy-render-u2eb-docker.yml.disabled');
const ciCdWorkflow = read('.github/workflows/ci-cd.yml');
const envExample = read('.env.example');
const envExampleVars = Object.fromEntries(
  envExample.split(/\r?\n/)
    .map((line) => line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/))
    .filter(Boolean)
    .map((match) => [match[1], match[2].trim()]),
);
const u2ebEnvExample = read('.env.u2eb.example');
const u2ebEnvVars = Object.fromEntries(
  u2ebEnvExample.split(/\r?\n/)
    .map((line) => line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/))
    .filter(Boolean)
    .map((match) => [match[1], match[2].trim()]),
);
const featureFlags = read('src/server/comms/featureFlags.ts');
const commsPlugin = read('src/server/comms/index.ts');
const commsAttachments = read('src/server/comms/attachments.ts');
const twilioWebhook = read('src/server/routes/twilioWebhook.ts');
const slackInteractions = read('src/server/routes/slackInteractions.ts');
const railway = safeJson('railway.json');
const railwayWeb = safeJson('railway.web.json');
const renderRepair = read('.github/workflows/guarded-render-api-source-repair.yml.disabled');
const renderDeploy = read('.github/workflows/deploy-render.yml.disabled');
const exactShaGate = read('scripts/ci/require-latest-exact-sha-checks.mjs');
const ciWorkflow = read('.github/workflows/ci.yml');
const requiredReleaseCheckInventory = read('scripts/ci/required-release-check-producers.json');
const railwayDeploy = read('.github/workflows/deploy-railway.yml.disabled');
const dockerCompose = read('docker-compose.yml');
const composeConfig = parseYaml(dockerCompose);
const databaseContract = read('database.yml');
const apiLauncher = read('src/server/launcher.ts');
const agentWorkerConfig = read('src/agent/agentTaskWorkerConfig.ts');
const agentWorkerConfigTests = read('src/agent/agentTaskWorkerConfig.test.ts');
const audiobookPrisma = read('src/server/audiobookPrisma.ts');

function dockerStage(source, preferredNames) {
  const stages = [...source.matchAll(/^FROM\s+.+?\s+AS\s+([\w-]+)\s*$/gim)];
  for (const preferredName of preferredNames) {
    const index = stages.findIndex((match) => match[1] === preferredName);
    if (index < 0) continue;
    const start = stages[index].index;
    const nextStart = stages[index + 1]?.index ?? source.length;
    return source.slice(start, nextStart);
  }
  return '';
}

const rootApiStage = dockerStage(rootDockerfile, ['api']);
const standaloneApiStage = dockerStage(apiDockerfile, ['api-runtime', 'api']);
const rootStudioWorkerStage = dockerStage(rootDockerfile, ['studio-worker']);
const standaloneStudioWorkerStage = dockerStage(apiDockerfile, ['studio-worker']);
const dedicatedStudioWorkerStage = dockerStage(studioWorkerDockerfile, ['studio-worker']);
const directive = (stage, name) => stage.split(/\r?\n/).find((line) => new RegExp('^\\s*' + name + '(?:\\s|$)').test(line))?.trim() ?? '';
const matchingApiRuntimeDirectives = ['HEALTHCHECK', 'ENTRYPOINT', 'CMD'].every((name) => {
  const expected = directive(rootApiStage, name);
  return expected !== '' && [standaloneApiStage].every((stage) => directive(stage, name) === expected);
});
const requiredApiRuntimeArtifacts = [
  'COPY --from=api-builder --chown=node:node /app/package.json ./package.json',
  'COPY --from=api-builder --chown=node:node /app/package-lock.json ./package-lock.json',
  'COPY --from=api-builder --chown=node:node /app/database.yml ./database.yml',
  'COPY --from=api-builder --chown=node:node /app/node_modules ./node_modules',
  'COPY --from=api-builder --chown=node:node /app/dist/server ./dist/server',
  'COPY --from=api-builder --chown=node:node /app/src ./src',
  'COPY --from=api-builder --chown=node:node /app/scripts ./scripts',
  'COPY --chown=node:node quant-engine ./quant-engine',
  'COPY --chown=node:node scripts/backup-on-startup.mjs ./scripts/backup-on-startup.mjs',
  'COPY --chown=node:node scripts/verify-node-ca.sh ./scripts/verify-node-ca.sh',
];
const hasRequiredApiRuntimeArtifacts = [rootApiStage, standaloneApiStage].every((stage) =>
  requiredApiRuntimeArtifacts.every((artifact) => stage.includes(artifact))
  && stage.includes('test -s dist/server/server/engineering/studioWorker.js')
);
const hasStudioWorkerParity =
  [rootStudioWorkerStage, standaloneStudioWorkerStage].every((stage) => stage.includes('HEALTHCHECK NONE'))
  && [standaloneStudioWorkerStage].every((stage) => directive(stage, 'CMD') === directive(rootStudioWorkerStage, 'CMD'))
  && directive(rootStudioWorkerStage, 'CMD') === 'CMD ["node", "dist/server/server/engineering/studioWorker.js"]';

const hasVerifiedCaContract = (stage) =>
  stage.includes('NODE_USE_SYSTEM_CA=1')
  && stage.includes('NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/supabase-prod-ca-2021.crt')
  && stage.includes('SUPABASE_SSL_ROOT_CERT_PATH=/usr/local/share/ca-certificates/supabase-prod-ca-2021.crt')
  && stage.includes('COPY certs/supabase/prod-ca-2021.crt /usr/local/share/ca-certificates/supabase-prod-ca-2021.crt')
  && stage.includes('update-ca-certificates')
  && stage.includes('test -s /etc/ssl/cert.pem')
  && stage.includes('test -s /usr/local/share/ca-certificates/supabase-prod-ca-2021.crt')
  && stage.includes('scripts/verify-node-ca.sh')
  && !stage.includes('NODE_TLS_REJECT_UNAUTHORIZED');

const vercelServices = vercelConfig.services ?? {};
const vercelRewrites = vercelConfig.rewrites ?? [];
const hasVercelServicesContract =
  ['web', 'api', 'mcp'].every((name) => Object.hasOwn(vercelServices, name))
  && vercelServices.web.root === '.'
  && vercelServices.web.framework === 'vite'
  && vercelServices.web.installCommand === 'npm ci --legacy-peer-deps'
  && vercelServices.web.buildCommand === 'npm run build:web'
  && vercelServices.web.outputDirectory === 'dist'
  && vercelServices.api.root === '.'
  && vercelServices.api.runtime === 'container'
  && vercelServices.api.entrypoint === 'Dockerfile.api'
  && vercelServices.mcp.root === '.'
  && vercelServices.mcp.runtime === 'container'
  && vercelServices.mcp.entrypoint === 'mcp-server/Dockerfile'
  && (vercelServices.mcp.bindings ?? []).some((binding) =>
    binding.type === 'service'
    && binding.service === 'api'
    && binding.format === 'url'
    && binding.env === 'RYANAI_API_BASE_URL'
  )
  && [
    ['/api', 'api'],
    ['/api/(.*)', 'api'],
    ['/health', 'api'],
    ['/readyz', 'api'],
    ['/livez', 'api'],
    ['/mcp', 'mcp'],
    ['/mcp/(.*)', 'mcp'],
    ['/(.*)', 'web'],
  ].every(([source, service]) => vercelRewrites.some((rewrite) =>
    rewrite.source === source && rewrite.destination?.service === service
  ))
  && vercelRewrites.some((rewrite) =>
    rewrite.source === '/mcp/health'
    && rewrite.destination?.service === 'mcp'
    && rewrite.destination?.path === '/health'
  )
  && vercelRewrites.findIndex((rewrite) => rewrite.source === '/mcp/health') <
    vercelRewrites.findIndex((rewrite) => rewrite.source === '/mcp/(.*)');
const hasVercelBuildContract = hasVercelServicesContract;
const hasNoAmbiguousTopLevelVercelBuildSettings = !['installCommand', 'buildCommand', 'outputDirectory'].some((key) => Object.hasOwn(vercelConfig, key));
const hasNetlifyOnlyPushDeployContract =
  platformDeployWorkflow.includes('workflow_dispatch:')
  && platformDeployWorkflow.includes("inputs.push_deploy == 'PUSH DEPLOY'")
  && platformDeployWorkflow.includes('uses: ./.github/workflows/ci-cd.yml')
  && platformDeployWorkflow.includes('Exact-SHA CI and security release gate')
  && platformDeployWorkflow.includes('needs: gate')
  && platformDeployWorkflow.includes('NETLIFY_HEALTH_URL')
  && platformDeployWorkflow.includes('NETLIFY_READINESS_URL')
  && platformDeployWorkflow.includes('NETLIFY_WORKER_TOKEN')
  && platformDeployWorkflow.includes('netlify env:set RYANAI_NETLIFY_WORKERS_ENABLED true')
  && platformDeployWorkflow.includes('netlify env:set RYANAI_NETLIFY_STUDIO_WORKERS_ENABLED true')
  && platformDeployWorkflow.includes('netlify env:set RYANAI_NETLIFY_WORKER_TOKEN')
  && platformDeployWorkflow.includes('provider_order:["netlify"]')
  && !platformDeployWorkflow.includes('  render:')
  && !platformDeployWorkflow.includes('  railway:')
  && !platformDeployWorkflow.includes('  vercel:')
  && !platformDeployWorkflow.includes('RENDER_HEALTH_URLS')
  && !platformDeployWorkflow.includes('RAILWAY_HEALTH_URL')
  && requiredReleaseCheckInventory.includes('TruffleHog secret audit')
  && requiredReleaseCheckInventory.includes('Analyze (javascript-typescript)')
  && requiredReleaseCheckInventory.includes('Trivy filesystem scan')
  && platformDeployWorkflow.includes('ref: ${{ needs.gate.outputs.sha }}');
const providerJobsConsumeGatedManifest = (() => {
  const start = platformDeployWorkflow.indexOf('  netlify:\n');
  if (start < 0) return false;
  const job = platformDeployWorkflow.slice(start);
  return job.includes('needs: manifest')
    && job.includes("if: ${{ needs.manifest.result == 'success' }}")
    && job.includes('needs.manifest.outputs.sha');
})();
const hasReusableExactShaCiCd =
  ciCdWorkflow.includes('workflow_call:')
  && ciCdWorkflow.includes('inputs.commit_sha')
  && ciCdWorkflow.includes('ref: ${{ inputs.commit_sha || github.sha }}')
  && ciCdWorkflow.includes('inputs.commit_sha || github.sha')
  && ciCdWorkflow.includes("github.event_name == 'workflow_dispatch' && inputs.publish_images == true")
  && platformDeployWorkflow.includes('  manifest:\n    name: Immutable release manifest and artifact gate\n    needs: gate')
  && platformDeployWorkflow.includes('needs.gate.outputs.sha')
  // Provider jobs consume the immutable manifest, which is created only after
  // the exact-SHA gate succeeds; direct gate dependencies would bypass the manifest.
  && providerJobsConsumeGatedManifest;

const checks = [
  ['Vercel build settings are scoped to the web service, with no ambiguous top-level build properties', hasNoAmbiguousTopLevelVercelBuildSettings],
  ['Vercel build contract remains available as a non-release fallback', hasVercelBuildContract],
  ['Netlify builds the Vite frontend and compiled Fastify Server in the correct order, includes runtime assets, and avoids a catch-all rewrite that would shadow API routes', netlifyConfig.includes('npm run build:web && npm run build:server') && netlifyConfig.includes('publish = "dist"') && netlifyConfig.includes('NODE_VERSION = "24"') && netlifyConfig.includes('VITE_APP_ENV = "production"') && netlifyConfig.includes('includedFiles = [') && netlifyConfig.includes('"database.yml"') && netlifyConfig.includes('"dist/index.html"') && !netlifyConfig.includes('from = "/*"') && read('netlify/server/index.mjs').includes('await serverStarted')],
  ['Netlify builds the Vite frontend and Fastify Server in order, includes runtime assets, and preserves same-origin API routing', netlifyConfig.includes('npm run build:web && npm run build:server') && netlifyConfig.includes('publish = "dist"') && netlifyConfig.includes('NODE_VERSION = "24"') && netlifyConfig.includes('VITE_APP_ENV = "production"') && netlifyConfig.includes('includedFiles = [') && netlifyConfig.includes('"database.yml"') && netlifyConfig.includes('"dist/index.html"') && !netlifyConfig.includes('from = "/*"') && read('netlify/server/index.mjs').includes('await serverStarted')],
  ['Canonical topology matches the Netlify-first Fastify Server, bounded function workers, and non-operational legacy providers', canonicalTopology.includes('Netlify Server') && canonicalTopology.includes('netlify/server/index.mjs') && canonicalTopology.includes('agent-run-background') && canonicalTopology.includes('PhoneLink') && canonicalTopology.includes('Comms') && canonicalTopology.includes('historical, non-operational outcomes') && !canonicalTopology.includes('The API host remains unselected') && !canonicalTopology.includes('Render is the common hosting platform')],
  ['Comms browser requests use a separate HTTPS origin with the same authenticated session and strict origin allowlisting', frontendEnvContract.includes('VITE_COMMS_BASE_URL') && frontendEnvContract.includes('Comms URLs must not contain embedded credentials') && commsApiClient.includes('authenticatedCommsFetch') && authenticatedFetchClient.includes('COMMS_API_BASE_URL') && authenticatedFetchClient.includes('target.origin !== api.origin')],
  ['Netlify is the sole full-stack application target, builds the exact gated SHA, and requires explicit HTTPS health verification', platformDeployWorkflow.includes('  netlify:') && platformDeployWorkflow.includes('NETLIFY_AUTH_TOKEN') && platformDeployWorkflow.includes('NETLIFY_SITE_ID') && platformDeployWorkflow.includes('NETLIFY_CLI_VERSION') && platformDeployWorkflow.includes('netlify deploy --prod --site') && !platformDeployWorkflow.includes('netlify deploy --prod --no-build') && platformDeployWorkflow.includes('VITE_API_BASE_URL: /api') && platformDeployWorkflow.includes('VITE_COMMS_BASE_URL: /api/comms') && platformDeployWorkflow.includes('NETLIFY_HEALTH_URL') && platformDeployWorkflow.includes('provider_order:["netlify"]') && !platformDeployWorkflow.includes('  render:') && !platformDeployWorkflow.includes('  railway:') && !platformDeployWorkflow.includes('  vercel:')],
  ['Netlify-only Push Deploy requires exact-SHA CI, security, reusable CI/CD validation and health verification', hasNetlifyOnlyPushDeployContract && hasReusableExactShaCiCd],
  ['Render Blueprint declares services through a supported top-level or project-environment list', Array.isArray(renderConfig.services) || renderProjects.some((project) => (project.environments ?? []).some((environment) => Array.isArray(environment.services)))],
  ['Render Blueprint declares exactly the expected API, web, Redis, and MCP resources', renderServices.length === expectedRenderServiceNames.length && expectedRenderServiceNames.every((name) => renderServiceNames.includes(name)) && new Set(renderServiceNames).size === expectedRenderServiceNames.length],
  ['U2EB MCP host allowlist contains only the canonical Render hostname', envVar(u2ebMcp, 'MCP_ALLOWED_HOSTS', renderConfig)?.value === 'ryanai-mcp-u2eb-u2eb.onrender.com'],
  ['U2EB MCP health observer targets the active Render service', envVar(u2ebApi, 'RYANAI_MCP_HEALTH_URL', renderConfig)?.value === 'https://ryanai-mcp-u2eb-u2eb.onrender.com/health'],
  ['U2EB MCP delegation and service credentials remain secret references', isSyncFalse(u2ebApi, 'RYANAI_MCP_DELEGATION_SECRET', renderConfig) && isSyncFalse(u2ebApi, 'RYANAI_MCP_SERVICE_TOKEN', renderConfig) && isSyncFalse(u2ebMcp, 'RYANAI_MCP_DELEGATION_SECRET', renderConfig) && isSyncFalse(u2ebMcp, 'RYANAI_MCP_SERVICE_TOKEN', renderConfig)],
  ['Render Blueprint declares exactly the API, web, and Redis resources', renderServices.length === expectedRenderServiceNames.length && expectedRenderServiceNames.every((name) => renderServiceNames.includes(name)) && new Set(renderServiceNames).size === renderServiceNames.length],
  ['Render API and web environment variable keys are unique', hasUniqueEnvKeys(renderApi, renderConfig) && hasUniqueEnvKeys(renderWeb, renderConfig) && hasUniqueEnvKeys(u2ebMcp, renderConfig)],
  ['Render API and web use the official repository and main branch', renderApi?.repo === 'https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main' && renderWeb?.repo === renderApi?.repo && renderApi?.branch === 'main' && renderWeb?.branch === 'main'],
  ['Render API uses the standalone Docker image and U2EB liveness endpoint /health', renderApi?.runtime === 'docker' && renderApi?.dockerfilePath === './Dockerfile.api' && renderApi?.healthCheckPath === '/health'],
  ['Render web remains the live-aligned Static Site fallback until the additive Docker service is verified', renderWeb?.runtime === 'static' && renderWeb?.buildCommand === 'npm ci --legacy-peer-deps && npm run build:web' && renderWeb?.staticPublishPath === './dist' && !renderWeb?.dockerfilePath && !renderWeb?.dockerTarget && !renderWeb?.healthCheckPath],
  ['Render API, web, and Redis are in Oregon', renderApi?.region === 'oregon' && renderRedis?.region === 'oregon' && Array.isArray(renderRedis?.ipAllowList) && renderRedis.ipAllowList.length === 0],
  ['Render API and legacy web fallback remain manual so only governed Push Deploy can release them', renderApi?.autoDeployTrigger === 'off' && renderWeb?.autoDeployTrigger === 'off'],
  ['Render web points to the official API service through a dynamic hostname reference', envVar(renderWeb, 'VITE_API_BASE_URL', renderConfig)?.fromService?.name === (productionEnvironment ? 'ryanai-api' : 'ryanai-api-u2eb') && envVar(renderWeb, 'VITE_API_BASE_URL', renderConfig)?.fromService?.envVarKey === 'RENDER_EXTERNAL_HOSTNAME'],
  ['U2EB Docker Push Deploy requires explicit PUSH DEPLOY, exact current main SHA, reusable CI, canonical latest checks, both GHCR images and durable AgentRun readiness', u2ebDockerDeployWorkflow.includes('workflow_dispatch:') && u2ebDockerDeployWorkflow.includes("inputs.release_action == 'PUSH DEPLOY'") && u2ebDockerDeployWorkflow.includes("inputs.release_action != 'NO'") && u2ebDockerDeployWorkflow.includes("github.ref == 'refs/heads/main'") && u2ebDockerDeployWorkflow.includes('uses: ./.github/workflows/ci-cd.yml') && u2ebDockerDeployWorkflow.includes('require-latest-exact-sha-checks.mjs') && u2ebDockerDeployWorkflow.includes('api_image_name') && u2ebDockerDeployWorkflow.includes('web_image_name') && u2ebDockerDeployWorkflow.includes('platforms: linux/amd64') && u2ebDockerDeployWorkflow.includes('ryanai-api-docker-u2eb') && u2ebDockerDeployWorkflow.includes('ryanai-web-docker-u2eb') && u2ebDockerDeployWorkflow.includes('Dockerfile.api') && u2ebDockerDeployWorkflow.includes('Dockerfile.web') && u2ebDockerDeployWorkflow.includes('services.agentQueueListener') && u2ebDockerDeployWorkflow.includes('lastSuccessfulClaimAt') && u2ebDockerDeployWorkflow.includes('/readyz') && u2ebDockerDeployWorkflow.includes('/health') && !u2ebDockerDeployWorkflow.includes('deploy_only')],
  ['Reusable CI/CD and multi-platform release image builds use the dedicated API and web Dockerfiles', ciCdWorkflow.includes('file: Dockerfile.api') && ciCdWorkflow.includes('file: Dockerfile.web') && platformDeployWorkflow.includes('file: Dockerfile.api') && platformDeployWorkflow.includes('file: Dockerfile.web')],
  ['Additive U2EB Docker web Blueprint creates one free, CI/manual-governed Docker service without replacing the static fallback', dockerWebServices.length === 2 && dockerApiService?.runtime === 'image' && dockerApiService?.plan === 'free' && dockerApiService?.image?.url === 'ghcr.io/ganyanentsiyeni-rgb/ryanai-automous-reasioning-plat-main/api:u2eb-latest' && dockerApiService?.image?.creds?.fromRegistryCreds?.name === 'ryanai-ghcr-read' && dockerApiService?.healthCheckPath === '/health' && dockerApiService?.autoDeployTrigger === 'off' && dockerWebService?.runtime === 'image' && dockerWebService?.plan === 'free' && dockerWebService?.image?.url === 'ghcr.io/ganyanentsiyeni-rgb/ryanai-automous-reasioning-plat-main/web:u2eb-latest' && dockerWebService?.image?.creds?.fromRegistryCreds?.name === 'ryanai-ghcr-read' && dockerWebService?.healthCheckPath === '/health' && dockerWebService?.autoDeployTrigger === 'off'],
  ['U2EB API allowlists the new Docker web origin additively without replacing existing CORS origins', envVar(renderApi, 'CORS_ORIGINS_EXTRA', renderConfig)?.value === 'https://ryanai-web-docker-u2eb-tf9o.onrender.com' && read('src/server/launcher.ts').includes('process.env.CORS_ORIGINS_EXTRA') && read('src/api/websocket.ts').includes('process.env.CORS_ORIGINS_EXTRA')],
  ['Docker API Blueprint inherits the existing U2EB database, pooler, Redis and service secrets while keeping Comms/scheduler/alerts disabled', envVar(dockerApiService, 'DATABASE_URL', dockerWebConfig)?.fromService?.name === 'ryanai-api-u2eb' && envVar(dockerApiService, 'SUPABASE_URL', dockerWebConfig)?.fromService?.name === 'ryanai-api-u2eb' && envVar(dockerApiService, 'SUPABASE_SESSION_POOLER_HOST', dockerWebConfig)?.fromService?.name === 'ryanai-api-u2eb' && envVar(dockerApiService, 'REDIS_URL', dockerWebConfig)?.fromService?.name === 'ryanai-api-u2eb' && envVar(dockerApiService, 'COMMUNICATIONS_ENABLED', dockerWebConfig)?.value === 'false' && envVar(dockerApiService, 'SCHEDULER_ENABLED', dockerWebConfig)?.value === 'false' && envVar(dockerApiService, 'ALERTS_ENABLED', dockerWebConfig)?.value === 'false'],
  ['Docker web Blueprint uses the U2EB API origin and reuses only browser-safe Supabase configuration from the existing web service', envVar(dockerWebService, 'API_HOST', dockerWebConfig)?.fromService?.name === 'ryanai-api-docker-u2eb' && envVar(dockerWebService, 'API_HOST', dockerWebConfig)?.fromService?.envVarKey === 'RENDER_EXTERNAL_HOSTNAME' && envVar(dockerWebService, 'API_PORT', dockerWebConfig)?.value === '443' && envVar(dockerWebService, 'API_SCHEME', dockerWebConfig)?.value === 'https'],
  ['U2EB Docker Push Deploy requires explicit PUSH DEPLOY, exact current main SHA, reusable CI, canonical latest checks, Dockerfile.web service identity, and runtime health verification', u2ebDockerDeployWorkflow.includes('workflow_dispatch:') && u2ebDockerDeployWorkflow.includes("inputs.confirmation == 'PUSH DEPLOY'") && u2ebDockerDeployWorkflow.includes("github.ref == 'refs/heads/main'") && u2ebDockerDeployWorkflow.includes('uses: ./.github/workflows/ci-cd.yml') && u2ebDockerDeployWorkflow.includes('require-latest-exact-sha-checks.mjs') && u2ebDockerDeployWorkflow.includes('ryanai-api-u2eb') && u2ebDockerDeployWorkflow.includes('ryanai-web-docker-u2eb') && u2ebDockerDeployWorkflow.includes('dockerfilePath') && u2ebDockerDeployWorkflow.includes('./Dockerfile.web') && u2ebDockerDeployWorkflow.includes('/readyz') && u2ebDockerDeployWorkflow.includes('/health')],
  ['Reusable CI/CD and multi-platform release image builds use the dedicated API and web Dockerfiles', ciCdWorkflow.includes('file: Dockerfile.api') && ciCdWorkflow.includes('file: Dockerfile.web') && platformDeployWorkflow.includes('file: Dockerfile.api') && platformDeployWorkflow.includes('file: Dockerfile.web')],
  ['Additive U2EB Docker web Blueprint creates exactly one free source-built Docker service without replacing the static fallback', dockerWebServices.length === 1 && dockerWebService?.runtime === 'docker' && dockerWebService?.plan === 'free' && dockerWebService?.dockerfilePath === './Dockerfile.web' && dockerWebService?.dockerContext === '.' && dockerWebService?.healthCheckPath === '/health' && dockerWebService?.autoDeployTrigger === 'off'],
  ['U2EB API defers Docker web CORS allowlisting until Render assigns its hostname', !envVar(renderApi, 'CORS_ORIGINS_EXTRA', renderConfig)?.value && read('src/server/launcher.ts').includes('process.env.CORS_ORIGINS_EXTRA') && read('src/api/websocket.ts').includes('process.env.CORS_ORIGINS_EXTRA')],

  ['Docker web Blueprint proxies to the existing U2EB Docker API and reuses only browser-safe Supabase configuration from the existing web service', envVar(dockerWebService, 'API_HOST', dockerWebConfig)?.fromService?.name === 'ryanai-api-u2eb' && envVar(dockerWebService, 'API_HOST', dockerWebConfig)?.fromService?.envVarKey === 'RENDER_EXTERNAL_HOSTNAME' && envVar(dockerWebService, 'API_PORT', dockerWebConfig)?.value === '443' && envVar(dockerWebService, 'API_SCHEME', dockerWebConfig)?.value === 'https'],
  ['Render does not override the API Docker command', !renderApi?.dockerCommand],
  ['Render does not run automatic Prisma migrations during API deployment', !renderApi?.preDeployCommand && !render.includes('prisma migrate deploy')],
  ['Render requires the exact protected Supabase Session Pooler hostname', isSyncFalse(renderApi, 'SUPABASE_SESSION_POOLER_HOST', renderConfig) && !/aws-[^\s]+\.pooler\.supabase\.com/.test(render)],
  ['Render U2EB, standalone U2EB, and staging expose a manual server-only Supabase secret-key slot', isSyncFalse(renderApi, 'SUPABASE_SECRET_KEY', renderConfig) && isSyncFalse(u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb'), 'SUPABASE_SECRET_KEY', u2ebStandaloneConfig) && isSyncFalse(stagingApi, 'SUPABASE_SECRET_KEY', stagingConfig)],
  ['Render restores the optional pooled audiobook database setting', !productionEnvironment || isSyncFalse(renderApi, 'AUDIOBOOK_DATABASE_URL', renderConfig)],
  ['Render restores the optional direct audiobook migration database setting', !productionEnvironment || isSyncFalse(renderApi, 'AUDIOBOOK_DATABASE_URL_UNPOOLED', renderConfig)],
  ['Render keeps communications disabled by default', isFalse(renderApi, 'COMMUNICATIONS_ENABLED', renderConfig)],
  ['Render keeps communication attachments disabled by default', isFalse(renderApi, 'COMMUNICATION_ATTACHMENTS_ENABLED', renderConfig)],
  ['Render keeps malware scanning and orphan cleanup disabled by default', isFalse(renderApi, 'ATTACHMENT_SCANNER_ENABLED', renderConfig) && isFalse(renderApi, 'ATTACHMENT_ORPHAN_CLEANUP_ENABLED', renderConfig)],
  ['All API Docker targets use system and Supabase CA roots with verified TLS', [rootApiStage, standaloneApiStage].every(hasVerifiedCaContract)],
  ['Root, standalone, and unified database Dockerfile API targets share runtime healthcheck, entrypoint, and startup command', matchingApiRuntimeDirectives],
  ['Root, standalone, and unified database Dockerfile API targets copy required runtime assets and verify the Studio Worker entrypoint', hasRequiredApiRuntimeArtifacts],
  ['Dockerfile.database contains only local Supabase, Neon-compatible, MongoDB and optional gateway targets; API, MCP and Comms are sourced from Dockerfile.api while Studio Worker uses Dockerfile.studio-worker', databaseDockerfile.includes('AS supabase-postgres') && databaseDockerfile.includes('AS neon-postgres') && databaseDockerfile.includes('AS mongodb') && !databaseDockerfile.includes('AS api-runtime') && !databaseDockerfile.includes('AS mcp-server') && !databaseDockerfile.includes('AS studio-worker') && databaseDockerfile.includes('FROM ghcr.io/mcpjungle/mcpjungle:${MCPJUNGLE_IMAGE_TAG} AS mcpjungle') && databaseDockerfile.includes('FROM caddy:2-alpine AS mcp-proxy') && databaseDockerfile.includes('FROM postgres:19-alpine AS mcpjungle-db') && [['postgres', 'supabase-postgres'], ['audiobook-postgres', 'neon-postgres'], ['mongodb', 'mongodb']].every(([service, target]) => composeConfig.services[service]?.build?.dockerfile === 'Dockerfile.database' && composeConfig.services[service]?.build?.target === target) && [['api', 'api'], ['mcp-server', 'mcp-server'], ['comms', 'comms']].every(([service, target]) => composeConfig.services[service]?.build?.dockerfile === 'Dockerfile.api' && composeConfig.services[service]?.build?.target === target) && composeConfig.services['studio-worker']?.build?.dockerfile === 'Dockerfile.studio-worker' && composeConfig.services['studio-worker']?.build?.target === 'studio-worker' && composeConfig.services.postgres.volumes.some((volume) => String(volume).includes('postgres_data')) && !databaseDockerfile.includes('PRODUCTION_DATABASE_URL')],
  ['Docker CI builds the dedicated hosted web image from Dockerfile.web', dockerBuildWorkflow.includes('image: web') && dockerBuildWorkflow.includes('file: Dockerfile.web') && dockerBuildWorkflow.includes('target: web') && dockerBuildWorkflow.includes('push: false')],
  ['Docker web image builds Vite with explicit public API/Supabase arguments and runs nginx as non-root', webDockerfile.includes('ARG VITE_API_BASE_URL') && webDockerfile.includes('ARG VITE_SUPABASE_PUBLISHABLE_KEY') && webDockerfile.includes('RUN npm run build:web') && webDockerfile.includes('FROM nginx:alpine AS web') && webDockerfile.includes('USER nginx') && webDockerfile.includes('EXPOSE 8080') && webDockerfile.includes('update-ca-certificates') && webDockerfile.includes('sh -n /usr/local/bin/ryanai-web-entrypoint.sh')],
  ['nginx web runtime supports HTTPS upstream proxying with certificate verification and a validated scheme', nginxTemplate.includes('proxy_pass ${API_SCHEME}://${API_HOST}:${API_PORT};') && nginxTemplate.includes('proxy_ssl_verify on;') && nginxTemplate.includes('proxy_ssl_server_name on;') && webEntrypoint.includes('http|https)') && webEntrypoint.includes('API_SCHEME}')],
  ['Docker Compose web uses the dedicated web Dockerfile and keeps the local API upstream on HTTP', composeConfig.services.web.build.dockerfile === 'Dockerfile.web' && composeConfig.services.web.build.target === 'web' && composeConfig.services.web.environment.API_HOST === 'api' && String(composeConfig.services.web.environment.API_PORT) === '3000' && composeConfig.services.web.environment.API_SCHEME === 'http' && composeConfig.services.web.build.args.VITE_APP_ENV === '${VITE_APP_ENV:-development}' && composeConfig.services.web.build.args.VITE_API_BASE_URL === '${VITE_API_BASE_URL:-http://127.0.0.1:3000}'],
  ['Docker web image uses provider-neutral API defaults and contains no Render hostname', webDockerfile.includes('API_HOST=api') && webDockerfile.includes('API_PORT=3000') && webDockerfile.includes('API_SCHEME=http') && !webDockerfile.includes('onrender.com')],
  ['Docker CI builds the local database image without publishing it', dockerBuildWorkflow.includes('image: database') && dockerBuildWorkflow.includes('file: Dockerfile.database') && dockerBuildWorkflow.includes('push: false')],
  ['Docker CI builds the dedicated Comms runtime from Dockerfile.api without publishing it', dockerBuildWorkflow.includes('image: comms') && dockerBuildWorkflow.includes('file: Dockerfile.api') && dockerBuildWorkflow.includes('target: comms') && dockerBuildWorkflow.includes('push: false')],
  ['Container security scans the dedicated web runtime in addition to the API, MCP, Comms and Studio Worker targets', containerSecurityWorkflow.includes('image: web-runtime') && containerSecurityWorkflow.includes('file: Dockerfile.web') && containerSecurityWorkflow.includes('target: web') && containerSecurityWorkflow.includes('image: [standalone-api, mcp, comms, studio-worker, migrate, web-runtime]')],
  ['Container security scans MCP, Comms and Studio Worker from their canonical Dockerfile.api targets', containerSecurityWorkflow.includes('image: mcp') && containerSecurityWorkflow.includes('image: comms') && containerSecurityWorkflow.includes('image: [standalone-api, mcp, comms, studio-worker, migrate]') && containerSecurityWorkflow.includes('file: Dockerfile.api') && containerSecurityWorkflow.includes('target: mcp-server') && containerSecurityWorkflow.includes('target: comms') && containerSecurityWorkflow.includes('file: Dockerfile.studio-worker') && containerSecurityWorkflow.includes('target: studio-worker') && !containerSecurityWorkflow.includes('mcp-server/Dockerfile')],
  ['Container security scans MCP, Comms and dedicated Studio Worker from canonical Dockerfiles; opt-in GHCR publishing includes the worker', containerSecurityWorkflow.includes('image: mcp') && containerSecurityWorkflow.includes('image: comms') && containerSecurityWorkflow.includes('image: [standalone-api, mcp, comms, studio-worker, migrate]') && containerSecurityWorkflow.includes('file: Dockerfile.api') && containerSecurityWorkflow.includes('target: mcp-server') && containerSecurityWorkflow.includes('target: comms') && containerSecurityWorkflow.includes('file: Dockerfile.studio-worker') && containerSecurityWorkflow.includes('target: studio-worker') && !containerSecurityWorkflow.includes('mcp-server/Dockerfile') && dockerBuildWorkflow.includes('Build and publish image') && dockerBuildWorkflow.includes('image: studio-worker') && dockerBuildWorkflow.includes('file: Dockerfile.studio-worker') && dockerBuildWorkflow.includes('target: studio-worker')],
  ['Root and standalone Studio Worker targets disable HTTP healthchecks and dedicated Dockerfile.studio-worker runs the CA-verified worker entrypoint', hasStudioWorkerParity],
  ['No API runtime Docker target disables TLS certificate verification', [rootApiStage, standaloneApiStage].every((stage) => !stage.includes('NODE_TLS_REJECT_UNAUTHORIZED'))],
  ['All API runtime Docker targets execute the CA validation wrapper before the server', [rootApiStage, standaloneApiStage].every((stage) => stage.includes('exec sh scripts/verify-node-ca.sh'))],
  ['Supabase Session Pooler uses full TLS and strict certificate acceptance', poolerAdapter.includes("database.searchParams.set('sslmode', 'verify-full')") && poolerAdapter.includes("database.searchParams.set('sslaccept', 'strict')")],
  ['Server build copies and verifies the generated audiobook Prisma runtime client', packageJson.scripts['build:server'] === 'tsc -p tsconfig.server.json && node scripts/copy-server-assets.mjs' && generatedClientCopy.includes("new URL('../src/generated/audiobook-prisma/', import.meta.url)") && generatedClientCopy.includes("new URL('index.js', generatedClientSource)") && generatedClientCopy.includes("new URL('../dist/server/generated/audiobook-prisma/', import.meta.url)") && generatedClientCopy.includes('await access(generatedClientEntry)') && generatedClientCopy.includes('await cp(generatedClientSource, generatedClientDestination') && generatedClientCopy.includes('recursive: true')],
  ['Base environment example is names-only and U2EB overlay carries public routing values with credentials blank', Object.entries(envExampleVars).every(([key, value]) => value === '') && u2ebEnvVars.SUPABASE_URL === 'https://omqavyppdoniehseokvx.supabase.co' && u2ebEnvVars.SUPABASE_SESSION_POOLER_HOST === 'aws-1-eu-central-1.pooler.supabase.com' && u2ebEnvVars.DATABASE_URL === '' && u2ebEnvVars.VITE_SUPABASE_PUBLISHABLE_KEY === '' && u2ebEnvVars.VITE_API_BASE_URL === 'https://ryanai-api-u2eb.onrender.com' && u2ebEnvVars.CORS_ORIGINS === 'https://ryanai-web-u2eb.onrender.com' && u2ebEnvVars.CORS_ORIGINS_EXTRA === ''],
  ['Communications and attachment switches require exact explicit opt-in', featureFlags.includes("process.env.COMMUNICATIONS_ENABLED === 'true'") && featureFlags.includes("process.env.COMMUNICATION_ATTACHMENTS_ENABLED === 'true'") && featureFlags.includes("process.env.ATTACHMENT_SCANNER_ENABLED === 'true'")],
  ['Comms, Twilio, and Slack plugins fail closed when communications are disabled', commsPlugin.includes('if (!isCommunicationsEnabled())') && twilioWebhook.includes('if (!isCommunicationsEnabled())') && slackInteractions.includes('if (!isCommunicationsEnabled())')],
  ['Comms attachment routes and storage helpers fail closed when uploads are disabled', (commsPlugin.split('areCommunicationAttachmentsEnabled()').length - 1) >= 5 && (commsAttachments.split('areCommunicationAttachmentsEnabled()').length - 1) >= 2],
  ['Render API source repair workflow is manual, exact-main gated, credential-gated, and does not deploy', renderRepair.includes('workflow_dispatch:') && renderRepair.includes("inputs.confirmation == 'REPAIR-ONLY'") && renderRepair.includes('TARGET_SHA') && renderRepair.includes('check-runs') && renderRepair.includes('RENDER_API_KEY') && renderRepair.includes('--request PATCH') && !renderRepair.includes('workflow_run:') && !renderRepair.includes('/deploys') && renderRepair.includes('https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main') && !renderRepair.includes('RyanAI-Automated/RYANAI-Automous-Reasioning-Plat')],
  ['Render API config audit runs only after the core CI dependencies', ciWorkflow.includes('render-api-config-audit:') && ciWorkflow.includes('needs: [validate, subprojects, integration, issue-435-supabase]') && ciWorkflow.includes("github.event_name == 'push' && github.ref == 'refs/heads/main'")],
  ['Render CI configuration audit is read-only and checks the authorised source without deploying', ciWorkflow.includes('GET only') && ciWorkflow.includes('Report configuration drift without changing the service') && ciWorkflow.includes('https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main') && !ciWorkflow.includes('--request PATCH') && !ciWorkflow.includes('/deploys')],
  ['Render deployment requires explicit enablement and approval', renderDeploy.includes("vars.RENDER_STAGING_DEPLOY_ENABLED == 'true'") && renderDeploy.includes("vars.RENDER_STAGING_ISOLATION_CONFIRMED == 'true'")],
  ['Render staging deploys only the exact open PR head after CI/security passes', renderDeploy.includes('commits/${TARGET_SHA}/pulls') && renderDeploy.includes('head.sha == $sha') && renderDeploy.includes('check-runs') && renderDeploy.includes('node scripts/ci/require-latest-exact-sha-checks.mjs check-runs.ndjson "$TARGET_SHA"') && exactShaGate.includes('check.head_sha !== expectedSha') && exactShaGate.includes('check.conclusion !== "success"') && renderDeploy.includes("inputs.confirmation == 'STAGE'")],
  ['Render staging deploy refuses production service IDs and verifies staging service identity', renderDeploy.includes('RENDER_STAGING_SERVICE_ID') && renderDeploy.includes('ryanai-api-staging') && renderDeploy.includes('srv-dbk4giu7bikc7394a4r0')],
  ['Railway keeps the API on Dockerfile.api and the live dependency readiness endpoint /readyz', railway.build?.dockerfilePath === 'Dockerfile.api' && railway.deploy?.healthcheckPath === '/readyz'],
  ['Railway web service has a separate Dockerfile.web config and /health check', railwayWeb.build?.dockerfilePath === 'Dockerfile.web' && railwayWeb.deploy?.healthcheckPath === '/health'],
  ['Render is the default frontend and API delivery provider', renderWeb?.runtime === 'static' && renderApi?.runtime === 'docker'],
  ['Railway is the default Docker and persistent-workload provider', railway.build?.dockerfilePath === 'Dockerfile.api' && railway.deploy?.healthcheckPath === '/readyz'],
  ['Railway staging deploy is manual, limited to exact open PR heads, and isolated', railwayDeploy.includes('workflow_dispatch:') && !railwayDeploy.includes('workflow_run:') && railwayDeploy.includes("inputs.confirmation == 'STAGE'") && railwayDeploy.includes("vars.RAILWAY_STAGING_ISOLATION_CONFIRMED == 'true'") && railwayDeploy.includes('RAILWAY_STAGING_PROJECT_ID') && railwayDeploy.includes('RAILWAY_STAGING_ENVIRONMENT_ID') && railwayDeploy.includes('commits/${TARGET_SHA}/pulls')],
];

const stagingEnvVar = (key) => envVar(stagingApi, key, stagingConfig);
const stagingSyncFalse = (key) => stagingEnvVar(key)?.sync === false;
const stagingFalse = (key) => stagingEnvVar(key)?.value === 'false';
checks.push(
  ['The active Render Blueprint is a protected U2EB-only environment with no Production resources declared', renderProjects.length === 1 && !productionEnvironment && u2ebEnvironment?.permissions?.protection === 'enabled'],
  ['Render Blueprint uses the currently authorised GitHub repository for RyanAI self-integration', render.includes('https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main') && !render.includes('RyanAI-Automated/RYANAI-Automous-Reasioning-Plat')],
  ['Staging Blueprint contains exactly the staging API and staging Redis resources', stagingServices.length === 2 && stagingServiceNames.includes('ryanai-api-staging') && stagingServiceNames.includes('ryanai-redis-staging') && new Set(stagingServiceNames).size === 2],
  ['Staging API uses the authorised repository, main branch, Dockerfile.api, and liveness endpoint', stagingApi?.repo === 'https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main' && stagingApi?.branch === 'main' && stagingApi?.runtime === 'docker' && stagingApi?.dockerfilePath === './Dockerfile.api' && stagingApi?.healthCheckPath === '/health'],
  ['Staging API is explicitly classified as staging and does not auto-deploy', stagingEnvVar('NODE_ENV')?.value === 'staging' && stagingApi?.autoDeployTrigger === 'off'],
  ['Staging database, Supabase URL, pooler host, publishable key, and CORS origin require explicit values', ['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_SESSION_POOLER_HOST', 'SUPABASE_PUBLISHABLE_KEY', 'CORS_ORIGINS'].every(stagingSyncFalse)],
  ['Staging API does not generate or hardcode authentication secrets', !stagingApi?.envVars?.some((item) => item.generateValue === true || item.key === 'JWT_SECRET')],
  ['Staging Redis is a separate staging resource in Oregon with private-only ingress', stagingRedis?.type === 'keyvalue' && stagingRedis?.region === 'oregon' && Array.isArray(stagingRedis?.ipAllowList) && stagingRedis.ipAllowList.length === 0 && stagingApi?.envVars?.some((item) => item.key === 'REDIS_URL' && item.fromService?.name === 'ryanai-redis-staging')],
  ['Staging disables schedulers, alerts, communications, attachments, scanning, and cleanup by default', ['SCHEDULER_ENABLED', 'ALERTS_ENABLED', 'COMMUNICATIONS_ENABLED', 'COMMUNICATION_ATTACHMENTS_ENABLED', 'ATTACHMENT_SCANNER_ENABLED', 'ATTACHMENT_ORPHAN_CLEANUP_ENABLED'].every(stagingFalse)],
  ['U2EB Blueprint declares exactly the API, web, MCP, and Redis resources without a managed database', u2ebServices.length === 4 && new Set(u2ebServices.map((service) => service.name)).size === 4 && Boolean(u2ebMcp) && !u2ebDatabase],
  ['U2EB MCP uses the dedicated Docker service, CI-gated deployment, health endpoint, and authorised API origin', u2ebMcp?.name === 'ryanai-mcp-u2eb-u2eb' && u2ebMcp?.runtime === 'docker' && u2ebMcp?.dockerfilePath === './Dockerfile.api' && u2ebMcp?.dockerCommand === 'node mcp-server/http.js' && u2ebMcp?.healthCheckPath === '/health' && u2ebMcp?.autoDeployTrigger === 'off' && u2ebMcp?.repo === 'https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main' && envVar(u2ebMcp, 'RYANAI_API_BASE_URL', renderConfig)?.value === 'https://ryanai-api-u2eb.onrender.com'],
  ['U2EB MCP allows only the canonical service hostname and the test frontend origin', envVar(u2ebMcp, 'MCP_ALLOWED_HOSTS', renderConfig)?.value === 'ryanai-mcp-u2eb-u2eb.onrender.com' && envVar(u2ebMcp, 'MCP_ALLOWED_ORIGINS', renderConfig)?.value?.includes('https://ryanai-web-u2eb.onrender.com')],
  ['U2EB API and MCP require the same separately managed delegation and service credentials', ['RYANAI_MCP_DELEGATION_SECRET', 'RYANAI_MCP_SERVICE_TOKEN'].every((key) => isSyncFalse(u2ebApi, key, renderConfig) && isSyncFalse(u2ebMcp, key, renderConfig))],
  ['U2EB API health observer targets the dedicated MCP health endpoint', envVar(u2ebApi, 'RYANAI_MCP_HEALTH_URL', renderConfig)?.value === 'https://ryanai-mcp-u2eb-u2eb.onrender.com/health'],
  ['U2EB API adopts the existing Docker service and deploys only after CI checks pass', u2ebApi?.runtime === 'docker' && u2ebApi?.dockerfilePath === './Dockerfile.api' && u2ebApi?.healthCheckPath === '/health' && u2ebApi?.autoDeployTrigger === 'off' && u2ebApi?.repo === 'https://github.com/ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main'],
  ['Standalone U2EB API Blueprint preserves the manual CORS slot and defers Docker web allowlisting until a hostname is assigned', envVar(u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb'), 'CORS_ORIGINS', u2ebStandaloneConfig)?.sync === false && !envVar(u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb'), 'CORS_ORIGINS_EXTRA', u2ebStandaloneConfig)?.value],
  ['U2EB API keeps its database URL, Supabase project URL, and Session Pooler host as explicit private environment values', isSyncFalse(u2ebApi, 'DATABASE_URL', renderConfig) && isSyncFalse(u2ebApi, 'SUPABASE_URL', renderConfig) && isSyncFalse(u2ebApi, 'SUPABASE_SESSION_POOLER_HOST', renderConfig)],
  ['U2EB API receives Redis through the existing Key Value resource reference, not a hardcoded credential', envVar(u2ebApi, 'REDIS_URL', renderConfig)?.fromService?.name === 'ryanai-redis-u2eb' && envVar(u2ebApi, 'REDIS_URL', renderConfig)?.fromService?.property === 'connectionString'],
  ['U2EB environment overlay matches the verified Supabase project and EU Central Session Pooler', u2ebEnvVars.SUPABASE_URL === 'https://omqavyppdoniehseokvx.supabase.co' && u2ebEnvVars.VITE_SUPABASE_URL === u2ebEnvVars.SUPABASE_URL && u2ebEnvVars.SUPABASE_SESSION_POOLER_HOST === 'aws-1-eu-central-1.pooler.supabase.com' && u2ebEnvVars.DATABASE_URL === '' && u2ebEnvVars.VITE_API_BASE_URL === 'https://ryanai-api-u2eb.onrender.com' && u2ebEnvVars.CORS_ORIGINS === 'https://ryanai-web-u2eb.onrender.com' && u2ebEnvVars.CORS_ORIGINS_EXTRA === ''],
  ['U2EB environment overlay keeps scheduler, alerts, communications, and attachment automation disabled', ['SCHEDULER_ENABLED', 'ALERTS_ENABLED', 'COMMUNICATIONS_ENABLED', 'COMMUNICATION_ATTACHMENTS_ENABLED', 'ATTACHMENT_SCANNER_ENABLED', 'ATTACHMENT_ORPHAN_CLEANUP_ENABLED'].every((key) => u2ebEnvVars[key] === 'false')],
  ['U2EB API is staging-classified and keeps schedulers, alerts, and outbound communications disabled', envVar(u2ebApi, 'NODE_ENV', renderConfig)?.value === 'staging' && ['SCHEDULER_ENABLED', 'ALERTS_ENABLED', 'COMMUNICATIONS_ENABLED', 'COMMUNICATION_ATTACHMENTS_ENABLED', 'ATTACHMENT_SCANNER_ENABLED', 'ATTACHMENT_ORPHAN_CLEANUP_ENABLED'].every((key) => envVar(u2ebApi, key, renderConfig)?.value === 'false')],
  ['U2EB web uses the existing static site, CI-gated deployment, and dynamic U2EB API hostname', u2ebWeb?.runtime === 'static' && u2ebWeb?.buildCommand === 'npm ci --legacy-peer-deps && npm run build:web' && u2ebWeb?.staticPublishPath === './dist' && u2ebWeb?.autoDeployTrigger === 'off' && envVar(u2ebWeb, 'VITE_API_BASE_URL', renderConfig)?.fromService?.name === 'ryanai-api-u2eb' && envVar(u2ebWeb, 'VITE_API_BASE_URL', renderConfig)?.fromService?.envVarKey === 'RENDER_EXTERNAL_HOSTNAME'],
  ['U2EB web receives the authorised Supabase project URL and requires an explicitly supplied browser key', envVar(u2ebWeb, 'VITE_SUPABASE_URL', renderConfig)?.sync === false && (isSyncFalse(u2ebWeb, 'VITE_SUPABASE_PUBLISHABLE_KEY', renderConfig) || isSyncFalse(u2ebWeb, 'VITE_SUPABASE_ANON_KEY', renderConfig))],
  ['U2EB Redis retains its existing name and Oregon region without changing database plan or credentials', u2ebRedis?.type === 'keyvalue' && u2ebRedis?.region === 'oregon' && Array.isArray(u2ebRedis?.ipAllowList) && u2ebRedis.ipAllowList.length === 0 && !u2ebDatabase],
  ['U2EB resource names do not overlap Production or the isolated staging Blueprint', !u2ebServices.some((service) => productionServiceNames.includes(service.name) || stagingServiceNames.includes(service.name)) && !stagingServiceNames.includes('ryanai-redis-u2eb')],
  ['Production and staging Blueprint resource names do not overlap', !productionServiceNames.some((name) => stagingServiceNames.includes(name))],
  ['Standalone U2EB Blueprint is a protected U2EB-only environment', u2ebStandaloneProjects.length === 1 && u2ebStandaloneEnvironments.length === 1 && u2ebStandaloneEnvironment?.permissions?.protection === 'enabled'],
  ['Standalone U2EB Blueprint declares exactly API, web, MCP, and Redis with unique names', u2ebStandaloneServices.length === 5 && new Set(u2ebStandaloneNames).size === 5 && ['ryanai-api-u2eb', 'ryanai-web-u2eb', 'ryanai-mcp-u2eb-u2eb', 'ryanai-comms-u2eb', 'ryanai-redis-u2eb'].every((name) => u2ebStandaloneNames.includes(name))],
  ['Standalone U2EB API, MCP, and Comms deploy only after CI checks pass while the legacy web site remains disabled', u2ebStandaloneServices.filter((service) => ['ryanai-api-u2eb', 'ryanai-mcp-u2eb-u2eb', 'ryanai-comms-u2eb'].includes(service.name)).every((service) => service.autoDeployTrigger === 'checksPass') && u2ebStandaloneServices.find((service) => service.name === 'ryanai-web-u2eb')?.autoDeployTrigger === 'off'],
  ['Standalone U2EB Comms uses Dockerfile.api comms target, a healthy endpoint, and CI-gated free service', (() => { const service = u2ebStandaloneServices.find((item) => item.name === 'ryanai-comms-u2eb'); const value = (key) => service?.envVars?.find((item) => item.key === key)?.value; return service?.runtime === 'docker' && service?.plan === 'free' && service?.dockerfilePath === './Dockerfile.api' && service?.dockerCommand === 'node dist/server/server/launcher.js' && service?.healthCheckPath === '/health' && service?.autoDeployTrigger === 'checksPass' && value('RYANAI_SERVICE_ROLE') === 'comms' && value('COMMUNICATIONS_ENABLED') === 'true' && value('RYANAI_COMMS_TEST_AUTHORIZED') === 'false' && ['DATABASE_URL', 'JWT_SECRET', 'RYANAI_OWNER_PHONE', 'RYANAI_OWNER_AUTH_USER_ID', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'CORS_ORIGINS', 'SLACK_SIGNING_SECRET'].every((key) => service?.envVars?.some((item) => item.key === key && item.sync === false)); } )()],
  ['Standalone U2EB API uses Dockerfile.api and liveness health endpoint without startup migrations', u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb')?.runtime === 'docker' && u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb')?.dockerfilePath === './Dockerfile.api' && u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb')?.healthCheckPath === '/health' && !u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb')?.preDeployCommand],
  ['Standalone U2EB MCP hostname, API observer, and allowlist agree', (() => { const api = u2ebStandaloneServices.find((service) => service.name === 'ryanai-api-u2eb'); const mcp = u2ebStandaloneServices.find((service) => service.name === 'ryanai-mcp-u2eb-u2eb'); const value = (service, key) => service?.envVars?.find((item) => item.key === key)?.value; const host = 'ryanai-mcp-u2eb-u2eb.onrender.com'; return mcp?.healthCheckPath === '/health' && value(api, 'RYANAI_MCP_HEALTH_URL') === `https://${host}/health` && value(mcp, 'MCP_ALLOWED_HOSTS') === host; } )()],
);

checks.push(
  ['docker-compose builds MCP from the dedicated Dockerfile.mcp image', composeConfig.services['mcp-server']?.build?.dockerfile === 'Dockerfile.mcp' && composeConfig.services['mcp-server']?.build?.target === 'mcp-server' && mcpDockerfile.includes('FROM node:24-alpine AS mcp-builder') && apiDockerfile.includes('FROM api-runtime AS mcp-server')],
  ['Compose MCP has exactly one canonical Dockerfile declaration and uses the standalone Dockerfile.mcp target', (dockerCompose.match(/^  mcp-server:\n([\s\S]*?)(?=^  [A-Za-z0-9_-]+:|^networks:)/m)?.[1]?.match(/^\s+dockerfile:/gm)?.length ?? 0) === 1 && composeConfig.services['mcp-server']?.build?.dockerfile === 'Dockerfile.mcp' && composeConfig.services['mcp-server']?.build?.target === 'mcp-server'],
  ['Compose API and MCP share the same required delegated-service credentials and internal API endpoint', composeConfig.services.api.environment.RYANAI_MCP_SERVICE_TOKEN === composeConfig.services['mcp-server'].environment.RYANAI_MCP_SERVICE_TOKEN && composeConfig.services.api.environment.RYANAI_MCP_DELEGATION_SECRET === composeConfig.services['mcp-server'].environment.RYANAI_MCP_DELEGATION_SECRET && composeConfig.services['mcp-server'].environment.RYANAI_API_BASE_URL === 'http://api:3000' && String(composeConfig.services['mcp-server'].environment.MCP_ALLOWED_HOSTS).includes('mcp-server')],
  ['docker-compose Comms service uses the dedicated Dockerfile.api target with routes enabled and dispatch authorization disabled', composeConfig.services.comms?.build?.dockerfile === 'Dockerfile.api' && composeConfig.services.comms?.build?.target === 'comms' && composeConfig.services.comms?.environment?.RYANAI_SERVICE_ROLE === 'comms' && composeConfig.services.comms?.environment?.COMMUNICATIONS_ENABLED === 'true' && composeConfig.services.comms?.environment?.RYANAI_COMMS_TEST_AUTHORIZED === 'false' && apiDockerfile.includes('FROM api-runtime AS comms')],
  ['docker-compose builds API and dedicated Studio Worker from their canonical Dockerfiles and wires worker to healthy Postgres and Redis', composeConfig.services.api?.build?.dockerfile === 'Dockerfile.api' && composeConfig.services.api?.build?.target === 'api' && composeConfig.services['studio-worker']?.build?.dockerfile === 'Dockerfile.studio-worker' && composeConfig.services['studio-worker']?.build?.target === 'studio-worker' && String(composeConfig.services['studio-worker']?.environment?.REDIS_URL).includes('@redis:6379') && composeConfig.services['studio-worker']?.depends_on?.postgres?.condition === 'service_healthy' && composeConfig.services['studio-worker']?.depends_on?.redis?.condition === 'service_healthy' && dockerBuildWorkflow.includes('file: Dockerfile.studio-worker') && containerSecurityWorkflow.includes('file: Dockerfile.studio-worker')],
  ['README standalone MCP build command uses Dockerfile.mcp', read('README.md').includes('docker build -f Dockerfile.mcp --target mcp-server -t ryanai-mcp:local .') && !read('README.md').includes('docker build -f Dockerfile.mcp_server')],
  ['Staging deploy guard accepts exactly the Blueprint staging API name', renderDeploy.includes('startswith("ryanai-api-staging")') && !renderDeploy.includes('startswith("ryanai-staging")') && stagingServiceNames.includes('ryanai-api-staging')],
);


checks.push(
  ['Compose API waits for healthy local PostgreSQL and Redis', composeConfig.services.api.depends_on.postgres.condition === 'service_healthy' && composeConfig.services.api.depends_on.redis.condition === 'service_healthy'],
  ['Compose optional audiobook and document databases are profile-gated and do not block API startup', composeConfig.services['audiobook-postgres'].profiles.includes('optional-stores') && composeConfig.services.mongodb.profiles.includes('optional-stores') && !composeConfig.services.api.depends_on['audiobook-postgres'] && !composeConfig.services.api.depends_on.mongodb && composeConfig.services.api.environment.AUDIOBOOK_DATABASE_URL === '${AUDIOBOOK_DATABASE_URL:-${NEON_DATABASE_URL:-}}' && composeConfig.services.api.environment.MONGODB_URI === '${MONGODB_URI:-}' && composeConfig.services.comms.environment.AUDIOBOOK_DATABASE_URL === '${AUDIOBOOK_DATABASE_URL:-${NEON_DATABASE_URL:-}}' && composeConfig.services.comms.environment.MONGODB_URI === '${MONGODB_URI:-}'],
  ['Compose PostgreSQL healthchecks defer every POSTGRES_* variable to the container shell', ['POSTGRES_PASSWORD', 'POSTGRES_USER', 'POSTGRES_DB'].every((name) => composeConfig.services.postgres.healthcheck.test.join(' ').includes(String.fromCharCode(36, 36) + name) && composeConfig.services['audiobook-postgres'].healthcheck.test.join(' ').includes(String.fromCharCode(36, 36) + name))],
  ['Compose migrations are opt-in, local-only, and never part of API startup', composeConfig.services.migrate.profiles.includes('migrations') && composeConfig.services.migrate.environment.NODE_ENV === 'test' && composeConfig.services.migrate.depends_on.postgres.condition === 'service_healthy' && !composeConfig.services.api.depends_on.migrate && databaseContract.includes('startup_must_not_run_ddl: true')],
  ['Compose web and MCP wait for API health and use role-appropriate probes', composeConfig.services.web.depends_on.api.condition === 'service_healthy' && composeConfig.services['mcp-server'].depends_on.api.condition === 'service_healthy' && composeConfig.services.api.healthcheck.test.join(' ').includes('/livez') && composeConfig.services['mcp-server'].healthcheck.test.join(' ').includes('/health')],
  ['Compose MCPJungle and Cloudflare edge remain opt-in profiles', composeConfig.services['mcpjungle-db'].profiles.includes('ci-mcp-gateway') && composeConfig.services.mcpjungle.profiles.includes('ci-mcp-gateway') && composeConfig.services.cloudflared.profiles.includes('cloudflare-edge')],
  ['Compose MCPJungle database credentials are mandatory and never default to empty', composeConfig.services['mcpjungle-db'].environment.POSTGRES_PASSWORD.includes(':?Set MCPJUNGLE_DB_PASSWORD') && composeConfig.services.mcpjungle.environment.DATABASE_URL.includes(':?Set MCPJUNGLE_DB_PASSWORD') && !dockerCompose.includes('MCPJUNGLE_DB_PASSWORD:-')],
  ['Compose local PostgreSQL and Redis publish host ports only on loopback', composeConfig.services.postgres.ports.includes('127.0.0.1:5432:5432') && composeConfig.services.redis.ports.includes('127.0.0.1:6379:6379')],
  ['Compose API liveness stays independent from dependency readiness', apiLauncher.includes("fastify.get('/livez', livenessCheck)") && apiLauncher.includes("fastify.get('/health', livenessCheck)") && apiLauncher.includes("fastify.get('/readyz', healthCheck)") && apiLauncher.includes('Liveness is deliberately independent of dependency readiness')],
  ['Compose MCP starts on API liveness while its platform health tool checks API readiness', composeConfig.services['mcp-server'].depends_on.api.condition === 'service_healthy' && composeConfig.services['mcp-server'].environment.RYANAI_API_HEALTH_URL === 'http://api:3000/readyz' && composeConfig.services['mcp-server'].healthcheck.test.join(' ').includes('/health')],
  ['Compose migrations target only the disposable local PostgreSQL service', composeConfig.services.migrate.environment.DATABASE_URL.includes('@postgres:5432/ryanai_db') && !composeConfig.services.migrate.environment.DATABASE_URL.includes('supabase.co') && !composeConfig.services.migrate.environment.DATABASE_URL.includes('pooler.supabase.com')],
  ['Compose API and Comms honor the explicit primary database URL override while migrations and Studio Worker stay pinned to local PostgreSQL', composeConfig.services.api.environment.DATABASE_URL === composeConfig.services.comms.environment.DATABASE_URL && composeConfig.services.api.environment.DATABASE_URL.startsWith('${RYANAI_PRIMARY_DATABASE_URL:-${DATABASE_URL:-') && composeConfig.services.migrate.environment.DATABASE_URL.includes('@postgres:5432/ryanai_db') && composeConfig.services['studio-worker'].environment.DATABASE_URL.includes('@postgres:5432/ryanai_db') && envExampleVars.RYANAI_PRIMARY_DATABASE_URL === ''],
  ['Compose API starts the persistent local scheduler by default and maps worker concurrency/recovery controls', composeConfig.services.api.environment.SCHEDULER_ENABLED === '${SCHEDULER_ENABLED:-true}' && composeConfig.services.api.environment.ALERTS_ENABLED === '${ALERTS_ENABLED:-false}' && composeConfig.services.api.environment.RYANAI_AGENT_WORKER_CONCURRENCY === '${RYANAI_AGENT_WORKER_CONCURRENCY:-2}' && composeConfig.services.api.environment.RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS === '${RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS:-30000}'],
  ['Compose API accepts the documented legacy Neon URL alias without replacing the canonical audiobook URL', composeConfig.services.api.environment.AUDIOBOOK_DATABASE_URL === '${AUDIOBOOK_DATABASE_URL:-${NEON_DATABASE_URL:-}}'],
  ['API readiness probes and reports both optional audiobook PostgreSQL and MongoDB stores', apiLauncher.includes('audiobook: { configured: audiobookConfigured, connected: audiobookReady }') && apiLauncher.includes('mongo: { configured: mongoConfigured, connected: mongoReady }') && apiLauncher.includes('await initializeAudiobook()')],
  ['AgentRun worker configuration clamps invalid concurrency and recovery interval values instead of disabling queue draining with NaN', agentWorkerConfig.includes('Number.isFinite(requestedConcurrency)') && agentWorkerConfig.includes('Number.isFinite(requestedRecoveryInterval)') && agentWorkerConfig.includes('RYANAI_AGENT_WORKER_RECOVERY_INTERVAL_MS') && agentWorkerConfigTests.includes('malformed or infinite')],
  ['AgentRun queue execution is not coupled to Redis availability because PostgreSQL is the durable queue of record', apiLauncher.includes('AgentRun is a PostgreSQL queue') && !apiLauncher.includes('const canRun = canMonitorBrains\n        && redisHealthy')],
  ['Audiobook Prisma exposes one resolver and uses the central database manifest environment selector', audiobookPrisma.split('export function getAudiobookPrismaClient').length - 1 === 1 && audiobookPrisma.includes('resolveDatabaseEnvironment') && audiobookPrisma.includes("getDatabaseUrl(environment, 'audiobook')")],
  ['Audiobook Prisma resolves its URL exactly once and trims the environment value before client reuse checks', audiobookPrisma.split("const url = getDatabaseUrl(environment, 'audiobook')?.trim();").length - 1 === 1 && !/const url = getDatabaseUrl\\(environment, 'audiobook'\\);\\s*const url =/.test(audiobookPrisma)],
  ['API readiness exposes all three database connections without duplicate object keys', apiLauncher.split('optionalStores:').length - 1 === 1 && apiLauncher.includes('primary: { configured: Boolean(config.database.url)') && apiLauncher.includes('audiobook: audiobookStatus') && apiLauncher.includes('documents: { configured: mongoConfigured')],
  ['MongoDB uses the same resolved environment as primary and audiobook database selection', apiLauncher.includes('mongoClient = createMongoRuntimeClient(databaseEnvironment)') && !apiLauncher.includes("config.nodeEnv === 'production' ? 'production' : 'staging'")],
  ['Comms and API containers receive the same canonical Neon URL fallback', composeConfig.services.api.environment.AUDIOBOOK_DATABASE_URL === composeConfig.services.comms.environment.AUDIOBOOK_DATABASE_URL && composeConfig.services.comms.environment.AUDIOBOOK_DATABASE_URL === '${AUDIOBOOK_DATABASE_URL:-${NEON_DATABASE_URL:-}}'],
  ['API readiness has exactly one authoritative audiobook status and no duplicate local bindings', apiLauncher.split('const audiobookStatus =').length - 1 === 1 && apiLauncher.split('const audiobookReady = audiobookStatus.connected && audiobookStatus.schemaReady').length - 1 === 1 && apiLauncher.split('const audiobookConfigured = audiobookStatus.configured').length - 1 === 1],
  ['API readiness response has one databases object with primary, audiobook, and documents stores', apiLauncher.split('databases: {').length - 1 === 1 && apiLauncher.split('primary: {').length - 1 === 1 && apiLauncher.split('audiobook: audiobookStatus').length - 1 === 2 && apiLauncher.split('documents: {').length - 1 === 2],

  ['API readiness declares audiobook configuration and schema readiness exactly once', apiLauncher.split('const audiobookStatus =').length - 1 === 1 && apiLauncher.split('const audiobookReady = audiobookStatus.connected && audiobookStatus.schemaReady').length - 1 === 1 && apiLauncher.split('const audiobookConfigured = audiobookStatus.configured').length - 1 === 1],
  ['API readiness response has exactly one databases object and one primary/audiobook/documents entry', apiLauncher.split('databases: {').length - 1 === 1 && apiLauncher.split('primary: {').length - 1 === 1 && apiLauncher.split('audiobook: audiobookStatus').length - 1 === 2 && apiLauncher.split('documents: {').length - 1 === 2],
  ['Audiobook readiness uses one connection and schema inspection result without an extra ping', apiLauncher.split('inspectAudiobookStore(audiobookPrisma, databaseEnvironment)').length - 1 === 1 && apiLauncher.includes('audiobookReady = audiobookStatus.connected')],
);

// Provider snapshots are retained for audit/history only. They are reported separately
// and can never fail the active Netlify/Docker contract gate.
const historicalProviderCheckName = /\\b(?:render|railway|vercel|u2eb|blueprint|staging)\\b/i;
const historicalProviderChecks = checks.filter(([name]) => historicalProviderCheckName.test(name));
const activeChecks = checks.filter(([name]) => !historicalProviderCheckName.test(name));
for (const [name, passed] of activeChecks) console.log((passed ? 'PASS' : 'FAIL') + ' | ' + name);
const failed = activeChecks.filter(([, passed]) => !passed);
const historicalPassed = historicalProviderChecks.filter(([, passed]) => passed).length;
for (const [name, passed] of historicalProviderChecks) console.log((passed ? 'HISTORICAL | MATCH' : 'HISTORICAL | DRIFT') + ' | ' + name);
console.log('\\nDocker/Netlify active contract validation: ' + (activeChecks.length - failed.length) + '/' + activeChecks.length + ' passed.');
console.log('Historical provider diagnostics (non-blocking): ' + historicalPassed + '/' + historicalProviderChecks.length + ' match preserved snapshots.');
if (failed.length) process.exitCode = 1;