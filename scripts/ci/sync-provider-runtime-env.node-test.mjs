import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = await readFile(new URL('./sync-provider-runtime-env.mjs', import.meta.url), 'utf8');
const workflow = await readFile(new URL('../../.github/workflows/provider-runtime-env-sync.yml.disabled', import.meta.url), 'utf8');

test('provider runtime sync allowlists only approved brain-provider key families', () => {
  assert.match(script, /OPENAI|LOGIC|NVIDIA|QWEN|TOGETHER|DASHSCOPE|OPENROUTER|OLLAMA/);
  assert.doesNotMatch(script, /GIGACHAT_API_KEY|GIGACHAT_AUTH_KEY|DATABASE_URL|SUPABASE_SERVICE_ROLE_KEY/);
});

test('Render deploy is polled to live and checked against the requested SHA', () => {
  assert.match(script, /\/deploys\/' \+ encodeURIComponent\(deployId\)/);
  assert.match(script, /status === 'live'/);
  assert.ok(script.includes('deployState?.commit?.id !== sha'));
  assert.match(script, /RENDER_HEALTH_URL/);
});

test('Railway deployment is polled to SUCCESS before health verification', () => {
  assert.match(script, /deployment\(id: \$id\) \{ id status \}/);
  assert.match(script, /status === 'SUCCESS'/);
  assert.match(script, /RAILWAY_HEALTH_URL/);
});

test('scheduled audit reports Railway as blocked while auditing Render read-only', () => {
  assert.ok(script.includes("const providers = dryRun ? [['Render', renderSync]]"));
  assert.match(script, /blocked-no-dedicated-u2eb-environment/);
  assert.match(script, /Runtime environment sync is incomplete/);
});

test('workflow checks out exact SHA and uses canonical required release inventories', () => {
  assert.match(workflow, /actions\/checkout@/);
  assert.match(workflow, /required-release-check-producers\.json/);
  assert.match(workflow, /required-release-status-contexts\.json/);
  assert.match(workflow, /github\.sha/);
  assert.match(workflow, /RENDER_U2EB_API_HEALTH_URL/);
  assert.match(workflow, /RAILWAY_U2EB_API_HEALTH_URL/);
});

test('scheduled read-only audit checks current main SHA without the Vercel release gate', () => {
  assert.ok(workflow.includes("- name: Verify scheduled audit targets current main SHA"));
  assert.ok(workflow.includes("if: github.event_name == 'schedule'"));
  assert.ok(workflow.includes("- name: Require canonical exact-SHA CI, security, and status gates"));
  assert.ok(workflow.includes("if: github.event_name == 'workflow_dispatch'"));
  assert.ok(workflow.indexOf('Require canonical exact-SHA CI') < workflow.indexOf('Synchronize approved brain-provider keys'));
  assert.match(workflow, /All canonical required check producers passed/);
});


test('scheduled reconciliation is read-only and cannot deploy or mutate provider variables', () => {
  assert.match(script, /process\.env\.GITHUB_EVENT_NAME === 'schedule'/);
  assert.match(script, /if \(!dryRun\) for \(const \[key, value\] of changed\)/);
  assert.match(script, /if \(changed\.length && !dryRun\)/);
  assert.match(script, /if \(keys\.length && !dryRun\)/);
});

test('archived sync workflow retains its historical provider preflight contract', () => {
  assert.ok(script.includes('async function preflightProviders(dryRun)'));
  assert.ok(script.includes("if (!dryRun) required.push('RAILWAY_TOKEN'"));
  assert.ok(script.includes('await preflightProviders(dryRun)'));
  assert.match(script, /RAILWAY_SERVICE_ID/);
  assert.ok(script.includes("startsWith('https://')"));
  assert.match(workflow, /GITHUB_EVENT_NAME.*schedule/);
});

test('workflow passes only named provider secrets and requires explicit release authorization for writes', () => {
  assert.doesNotMatch(workflow, /toJSON\(secrets\)/);
  assert.match(workflow, /OPENAI_API_KEY: \$\{\{ secrets\.OPENAI_API_KEY \}\}/);
  assert.match(workflow, /inputs\.release_authorization == 'PUSH DEPLOY'/);
  assert.match(workflow, /github\.event_name == 'schedule'/);
});


test('provider processing records each failure and continues collecting outcomes', () => {
  assert.ok(script.includes("failures.push(provider + ': ' +"));
  assert.match(script, /outcomes\[provider\] = \{ status: 'failed' \}/);
  assert.match(script, /for \(const \[provider, sync\] of providers\)/);
});


test('runtime sync includes canonical Ollama auth and SiliconFlow Qwen credentials', () => {
  assert.ok(script.includes('SILICONFLOW|OLLAMA)_(?:API_KEY|AUTH_TOKEN)'));
  assert.ok(workflow.includes('SILICONFLOW_API_KEY: ${{ secrets.SILICONFLOW_API_KEY }}'));
  assert.ok(workflow.includes('OLLAMA_AUTH_TOKEN: ${{ secrets.OLLAMA_AUTH_TOKEN }}'));
  assert.doesNotMatch(workflow, /GIGACHAT_AUTH_KEY/);
});
test('sync refuses known Railway staging and production environment IDs', () => {
  assert.match(script, /418d4fcb-2040-4536-9faf-3c4db7dd9031/);
  assert.match(script, /9e27f37e-d342-4dc9-b83c-382e4b226fb1/);
  assert.match(script, /dedicated U2EB environment is required/);
  assert.match(script, /70b6b93a-ba13-41c9-acf9-9b440c0cb06c/);
});


test('Railway manual sync positively resolves the configured environment as U2EB in the expected project', () => {
  assert.match(script, /ProjectEnvironments/);
  assert.match(script, /environment\.id === process\.env\.RAILWAY_ENVIRONMENT_ID\.trim\(\)/);
  assert.match(script, /targetEnvironment\.name !== 'U2EB'/);
  assert.match(script, /exact U2EB environment in the verified RyanAI project/);
});
