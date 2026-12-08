import process from 'node:process';

const SECRET_KEY = /^(?:OPENAI|LOGIC|NVIDIA|QWEN|TOGETHER|DASHSCOPE|OPENROUTER|OLLAMA)_(?:API_KEY|AUTH_TOKEN)$/;
const VARIABLE_KEY = /^(?:(?:OPENAI|LOGIC|NVIDIA|QWEN|TOGETHER|DASHSCOPE|OPENROUTER|OLLAMA)_(?:API_ENDPOINT|BASE_URL|URL|MODEL|DEFAULT_MODEL|REASONING_MODEL|MODEL_ALLOWLIST|MODE)|(?:PRIMARY|SECONDARY|LOGIC)_REASONING_PROVIDER|RYANAI_INFERENCE_MODE)$/;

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
  const secrets = parseObject(process.env.RUNTIME_SECRETS_JSON, 'GitHub secrets context');
  const variables = parseObject(process.env.RUNTIME_VARS_JSON, 'GitHub variables context');
  const selected = {};
  for (const [key, value] of Object.entries(variables)) {
    if (VARIABLE_KEY.test(key) && typeof value === 'string' && value.trim()) selected[key] = value;
  }
  for (const [key, value] of Object.entries(secrets)) {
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

async function renderSync(values, sha) {
  const token = process.env.RENDER_API_KEY?.trim();
  const serviceId = process.env.RENDER_SERVICE_ID?.trim();
  if (!token || !serviceId) throw new Error('Render API credential or U2EB API service ID is not configured.');
  const base = 'https://api.render.com/v1/services/' + encodeURIComponent(serviceId);
  let cursor = '';
  const current = new Map();
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const page = await request(base + '/env-vars?' + query, {
      headers: { authorization: 'Bearer ' + token, accept: 'application/json' },
    }, 'Render');
    if (!Array.isArray(page)) throw new Error('Render environment inventory was not an array.');
    for (const item of page) {
      const entry = item?.envVar || item;
      if (typeof entry?.key === 'string') current.set(entry.key, entry.value);
    }
    cursor = typeof page.at(-1)?.cursor === 'string' ? page.at(-1).cursor : '';
  } while (cursor);

  const changed = Object.entries(values).filter(([key, value]) => current.get(key) !== value);
  for (const [key, value] of changed) {
    await request(base + '/env-vars/' + encodeURIComponent(key), {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ value }),
    }, 'Render');
  }
  if (changed.length) {
    const deploy = await request(base + '/deploys', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ commitId: sha, deployMode: 'build_and_deploy' }),
    }, 'Render');
    if (!deploy?.id) throw new Error('Render did not return a deployment ID.');
  }
  return { changed: changed.length };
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

async function railwaySync(values, sha) {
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
  if (keys.length) {
    const upsert = 'mutation UpsertVariables($input: VariableCollectionUpsertInput!) { variableCollectionUpsert(input: $input) }';
    await railwayGraphql(token, upsert, {
      input: { projectId, environmentId, serviceId, variables: changed },
    });
    const deploy = 'mutation DeployService($serviceId: String!, $environmentId: String!, $commitSha: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId, commitSha: $commitSha) }';
    await railwayGraphql(token, deploy, { serviceId, environmentId, commitSha: sha });
  }
  return { changed: keys.length };
}

async function main() {
  const sha = process.env.GITHUB_SHA || '';
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('A full 40-character GitHub commit SHA is required.');
  const values = runtimeValues();
  if (!Object.keys(values).length) throw new Error('No approved brain-provider runtime values were found in GitHub Secrets or Variables.');
  const [render, railway] = await Promise.all([renderSync(values, sha), railwaySync(values, sha)]);
  // Emit counts and names only; never emit values or API responses.
  console.log(JSON.stringify({
    sourceSha: sha,
    target: 'U2EB',
    providerKeysSelected: Object.keys(values).length,
    renderKeysChanged: render.changed,
    railwayKeysChanged: railway.changed,
    gigachatIncluded: false,
    productionDatabaseKeysIncluded: false,
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Runtime environment sync failed.');
  process.exitCode = 1;
});
