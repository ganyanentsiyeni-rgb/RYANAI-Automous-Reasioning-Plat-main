import process from 'node:process';

const SECRET_KEY = /^(?:OPENAI|LOGIC|NVIDIA|QWEN|TOGETHER|DASHSCOPE|OPENROUTER|SILICONFLOW|OLLAMA)_(?:API_KEY|AUTH_TOKEN)$/;
const VARIABLE_KEY = /^(?:(?:OPENAI|LOGIC|NVIDIA|QWEN|TOGETHER|DASHSCOPE|OPENROUTER|OLLAMA)_(?:API_ENDPOINT|BASE_URL|URL|MODEL|DEFAULT_MODEL|REASONING_MODEL|MODEL_ALLOWLIST|MODE)|(?:PRIMARY|SECONDARY|LOGIC)_REASONING_PROVIDER|RYANAI_INFERENCE_MODE)$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EXPECTED_RAILWAY_PROJECT_ID = 'df65d6c5-077a-4779-bb99-c6f520e8ee35';
const EXPECTED_RAILWAY_API_SERVICE_ID = '70b6b93a-ba13-41c9-acf9-9b440c0cb06c';
const NON_U2EB_RAILWAY_ENVIRONMENT_IDS = new Set([
  '418d4fcb-2040-4536-9faf-3c4db7dd9031', // staging
  '9e27f37e-d342-4dc9-b83c-382e4b226fb1', // production
]);

function parseObject(value, label) {
  try {
    const parsed = JSON.parse(value || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new Error(label + ' must be a JSON object.');
  }
}

function runtimeValues() {
  const variables = parseObject(process.env.RUNTIME_VARS_JSON, 'GitHub variables context');
  const selected = {};
  for (const [key, value] of Object.entries(variables)) {
    if (VARIABLE_KEY.test(key) && typeof value === 'string' && value.trim()) selected[key] = value;
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (SECRET_KEY.test(key) && typeof value === 'string' && value.trim()) selected[key] = value;
  }
  return selected;
}

async function request(url, options, provider) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  const body = await response.text();
  if (!response.ok) {
    // Never include response bodies: platform APIs may echo sensitive values.
    throw new Error(provider + ' API request failed with HTTP ' + response.status + '.');
  }
  if (!body) return null;
  try { return JSON.parse(body); } catch { throw new Error(provider + ' API returned invalid JSON.'); }
}

async function verifyHealth(url, provider) {
  if (!url || !url.startsWith('https://')) {
    throw new Error(provider + ' U2EB HTTPS health URL is not configured.');
  }
  let lastError;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (response.ok) return;
      lastError = new Error(provider + ' health endpoint returned HTTP ' + response.status + '.');
    } catch {
      lastError = new Error(provider + ' health endpoint was unreachable.');
    }
    await sleep(10_000);
  }
  throw lastError || new Error(provider + ' health verification failed.');
}

async function renderSync(values, sha, dryRun = false) {
  const token = process.env.RENDER_API_KEY?.trim();
  const serviceId = process.env.RENDER_SERVICE_ID?.trim();
  if (!token || !serviceId) throw new Error('Render API credential or U2EB API service ID is not configured.');
  const base = 'https://api.render.com/v1/services/' + encodeURIComponent(serviceId);
  const headers = { authorization: 'Bearer ' + token, accept: 'application/json' };
  let cursor = '';
  const current = new Map();
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const page = await request(base + '/env-vars?' + query, { headers }, 'Render');
    if (!Array.isArray(page)) throw new Error('Render environment inventory was not an array.');
    for (const item of page) {
      const entry = item?.envVar || item;
      if (typeof entry?.key === 'string') current.set(entry.key, entry.value);
    }
    cursor = typeof page.at(-1)?.cursor === 'string' ? page.at(-1).cursor : '';
  } while (cursor);

  const changed = Object.entries(values).filter(([key, value]) => current.get(key) !== value);
  if (!dryRun) for (const [key, value] of changed) {
    await request(base + '/env-vars/' + encodeURIComponent(key), {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ value }),
    }, 'Render');
  }

  let deployId = null;
  if (changed.length && !dryRun) {
    const deploy = await request(base + '/deploys', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ commitId: sha, deployMode: 'build_and_deploy' }),
    }, 'Render');
    deployId = deploy?.id;
    if (!deployId) throw new Error('Render did not return a deployment ID.');
    let status = '';
    for (let attempt = 0; attempt < 90; attempt += 1) {
      const deployState = await request(base + '/deploys/' + encodeURIComponent(deployId), { headers }, 'Render');
      status = deployState?.status || '';
      if (status === 'live') {
        if (deployState?.commit?.id !== sha) {
          throw new Error('Render live deployment does not match the requested source SHA.');
        }
        break;
      }
      if (['build_failed', 'update_failed', 'pre_deploy_failed', 'canceled', 'deactivated'].includes(status)) {
        throw new Error('Render deployment reached terminal state ' + status + '.');
      }
      await sleep(10_000);
    }
    if (status !== 'live') throw new Error('Render deployment did not reach live within 15 minutes.');
  }

  await verifyHealth(process.env.RENDER_HEALTH_URL?.trim(), 'Render');
  return { changed: changed.length, deploymentTriggered: Boolean(deployId), deploymentId: deployId };
}

async function railwayGraphql(token, query, variables) {
  const result = await request('https://backboard.railway.com/graphql/v2', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  }, 'Railway');
  if (Array.isArray(result?.errors) && result.errors.length) {
    throw new Error('Railway GraphQL operation failed.');
  }
  return result?.data;
}

async function railwaySync(values, sha, dryRun = false) {
  const token = process.env.RAILWAY_TOKEN?.trim();
  const projectId = process.env.RAILWAY_PROJECT_ID?.trim();
  const environmentId = process.env.RAILWAY_ENVIRONMENT_ID?.trim();
  const serviceId = process.env.RAILWAY_SERVICE_ID?.trim();
  if (!token || !projectId || !environmentId || !serviceId) {
    throw new Error('Railway token, project, U2EB environment, or API service ID is not configured.');
  }
  const variablesQuery = 'query Variables($projectId: String!, $environmentId: String!, $serviceId: String) { variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) }';
  const currentData = await railwayGraphql(token, variablesQuery, { projectId, environmentId, serviceId });
  const current = currentData?.variables || {};
  const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => current[key] !== value));
  const keys = Object.keys(changed);
  let deploymentId = null;
  if (keys.length && !dryRun) {
    const upsert = 'mutation UpsertVariables($input: VariableCollectionUpsertInput!) { variableCollectionUpsert(input: $input) }';
    await railwayGraphql(token, upsert, {
      input: { projectId, environmentId, serviceId, variables: changed },
    });
    const deploy = 'mutation DeployService($serviceId: String!, $environmentId: String!, $commitSha: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId, commitSha: $commitSha) }';
    const deployData = await railwayGraphql(token, deploy, { serviceId, environmentId, commitSha: sha });
    deploymentId = deployData?.serviceInstanceDeployV2;
    if (typeof deploymentId !== 'string' || !deploymentId) {
      throw new Error('Railway did not return a deployment ID.');
    }

    const deploymentQuery = 'query Deployment($id: String!) { deployment(id: $id) { id status } }';
    let status = '';
    for (let attempt = 0; attempt < 90; attempt += 1) {
      const deploymentData = await railwayGraphql(token, deploymentQuery, { id: deploymentId });
      status = deploymentData?.deployment?.status || '';
      if (status === 'SUCCESS') break;
      if (['FAILED', 'CRASHED', 'REMOVED', 'SKIPPED'].includes(status)) {
        throw new Error('Railway deployment reached terminal state ' + status + '.');
      }
      await sleep(10_000);
    }
    if (status !== 'SUCCESS') throw new Error('Railway deployment did not reach SUCCESS within 15 minutes.');
  }

  await verifyHealth(process.env.RAILWAY_HEALTH_URL?.trim(), 'Railway');
  return { changed: keys.length, deploymentTriggered: Boolean(deploymentId), deploymentId };
}


async function preflightProviders(dryRun) {
  const required = ['RENDER_API_KEY', 'RENDER_SERVICE_ID', 'RENDER_HEALTH_URL'];
  if (!dryRun) required.push('RAILWAY_TOKEN', 'RAILWAY_PROJECT_ID', 'RAILWAY_ENVIRONMENT_ID', 'RAILWAY_SERVICE_ID', 'RAILWAY_HEALTH_URL');
  for (const key of required) {
    if (!process.env[key]?.trim()) throw new Error('Missing required sync configuration: ' + key);
  }
  if (process.env.RENDER_SERVICE_ID.trim() !== 'srv-dbu9f1afngtc73e5fii0') {
    throw new Error('Render target is not the verified U2EB API service.');
  }
  if (!process.env.RENDER_HEALTH_URL.trim().startsWith('https://')) {
    throw new Error('RENDER_HEALTH_URL must use HTTPS.');
  }
  const renderUrl = 'https://api.render.com/v1/services/' + encodeURIComponent(process.env.RENDER_SERVICE_ID.trim()) + '/env-vars?limit=1';
  await request(renderUrl, { headers: { authorization: 'Bearer ' + process.env.RENDER_API_KEY.trim(), accept: 'application/json' } }, 'Render');

  if (dryRun) return;
  if (process.env.RAILWAY_PROJECT_ID.trim() !== EXPECTED_RAILWAY_PROJECT_ID ||
      process.env.RAILWAY_SERVICE_ID.trim() !== EXPECTED_RAILWAY_API_SERVICE_ID) {
    throw new Error('Railway project or API service does not match the verified RyanAI target.');
  }
  if (NON_U2EB_RAILWAY_ENVIRONMENT_IDS.has(process.env.RAILWAY_ENVIRONMENT_ID.trim())) {
    throw new Error('Railway target is staging or production; a dedicated U2EB environment is required.');
  }
  if (!process.env.RAILWAY_HEALTH_URL.trim().startsWith('https://')) {
    throw new Error('RAILWAY_HEALTH_URL must use HTTPS.');
  }
  const environmentQuery = 'query ProjectEnvironments($id: String!) { project(id: $id) { id environments { edges { node { id name } } } } }';
  const projectData = await railwayGraphql(process.env.RAILWAY_TOKEN.trim(), environmentQuery, { id: process.env.RAILWAY_PROJECT_ID.trim() });
  const project = projectData?.project;
  const environments = project?.environments?.edges?.map((edge) => edge?.node).filter(Boolean) || [];
  const targetEnvironment = environments.find((environment) => environment.id === process.env.RAILWAY_ENVIRONMENT_ID.trim());
  if (project?.id !== EXPECTED_RAILWAY_PROJECT_ID || !targetEnvironment || targetEnvironment.name !== 'U2EB') {
    throw new Error('Railway environment ID must resolve to the exact U2EB environment in the verified RyanAI project.');
  }

  await railwayGraphql(process.env.RAILWAY_TOKEN.trim(),
    'query Variables($projectId: String!, $environmentId: String!, $serviceId: String) { variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) }',
    { projectId: process.env.RAILWAY_PROJECT_ID.trim(), environmentId: process.env.RAILWAY_ENVIRONMENT_ID.trim(), serviceId: process.env.RAILWAY_SERVICE_ID.trim() });
}
async function main() {
  const sha = process.env.GITHUB_SHA || '';
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('A full 40-character GitHub commit SHA is required.');
  const values = runtimeValues();
  if (!Object.keys(values).length) throw new Error('No approved brain-provider runtime values were found in GitHub Secrets or Variables.');

  const dryRun = process.env.GITHUB_EVENT_NAME === 'schedule';
  await preflightProviders(dryRun);
  const outcomes = {};
  const failures = [];
  const providers = dryRun ? [['Render', renderSync]] : [['Render', renderSync], ['Railway', railwaySync]];
  if (dryRun) outcomes.Railway = { status: 'blocked-no-dedicated-u2eb-environment', changed: null, deploymentTriggered: false };
  for (const [provider, sync] of providers) {
    try {
      const result = await sync(values, sha, dryRun);
      outcomes[provider] = { status: 'host-health-ok', changed: result.changed, deploymentTriggered: result.deploymentTriggered };
    } catch (error) {
      outcomes[provider] = { status: 'failed' };
      failures.push(provider + ': ' + (error instanceof Error ? error.message : 'runtime sync failed'));
      break;
    }
  }

  // Emit counts and sanitized outcomes only; never emit values, deployment IDs, or API responses.
  console.log(JSON.stringify({
    sourceSha: sha,
    target: 'U2EB',
    mode: dryRun ? 'scheduled-read-only-drift-audit' : 'explicitly-authorized-sync',
    providerKeysSelected: Object.keys(values).length,
    outcomes,
    gigachatIncluded: false,
    productionDatabaseKeysIncluded: false,
  }));
  if (failures.length) {
    for (const failure of failures) console.error(failure);
    throw new Error('Runtime environment sync is incomplete; inspect the per-provider outcome above.');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Runtime environment sync failed.');
  process.exitCode = 1;
});
