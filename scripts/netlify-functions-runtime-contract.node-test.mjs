import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [netlifyToml, bootstrap, agentBackground, studioBackground, agentRecovery, studioRecovery, packageJson] = await Promise.all([
  read('netlify.toml'),
  read('netlify/runtime-bootstrap.mjs'),
  read('netlify/functions/agent-run-background.mjs'),
  read('netlify/functions/studio-task-background.mjs'),
  read('netlify/functions/agent-run-recovery.mjs'),
  read('netlify/functions/studio-task-recovery.mjs'),
  read('package.json').then(JSON.parse),
]);

test('every Netlify worker entrypoint bootstraps the database contract before loading runtime modules', () => {
  for (const [name, source] of [
    ['agent-run-background', agentBackground],
    ['studio-task-background', studioBackground],
    ['agent-run-recovery', agentRecovery],
    ['studio-task-recovery', studioRecovery],
  ]) {
    assert.match(source, /^import ['"]\.\.\/runtime-bootstrap\.mjs['"];?/m, name + ' must load the runtime bootstrap first');
    assert.match(source, /export const config = \{ (?:background: true|schedule: '\* \* \* \* \*') \}/, name + ' must retain its Netlify invocation mode');
  }
  assert.match(bootstrap, /RYANAI_NETLIFY_SERVER = 'true'/);
  assert.match(bootstrap, /RYANAI_DATABASE_MANIFEST_PATH = manifestPath/);
  assert.match(bootstrap, /existsSync/);
  assert.match(bootstrap, /resolve\(projectRoot, 'database\.yml'\)/);
  assert.match(bootstrap, /process\.env\.RYANAI_REPOSITORY_ROOT\?\.trim\(\) \|\| projectRoot/);
  assert.match(bootstrap, /RYANAI_REPOSITORY_ROOT = process\.env\.RYANAI_REPOSITORY_ROOT\?\.trim\(\) \|\| projectRoot/);
  assert.doesNotMatch(agentBackground + studioBackground + agentRecovery + studioRecovery, /process\.cwd\(\)/,
    'function handlers must not independently guess the repository root');
});

test('all four Netlify worker bundles include compiled runtime code and the database manifest', () => {
  for (const name of [
    'agent-run-background',
    'studio-task-background',
    'agent-run-recovery',
    'studio-task-recovery',
  ]) {
    const section = netlifyToml.match(new RegExp('\\[functions\\."' + name + '"\\][\\s\\S]*?included_files\\s*=\\s*\\[([^\\]]+)\\]'));
    assert.ok(section, name + ' must declare included_files');
    assert.match(section[1], /"database\.yml"/, name + ' must include database.yml');
    assert.match(section[1], /"dist\/server\/\*\*"/, name + ' must include compiled server modules');
    assert.match(section[1], /"netlify\/runtime-bootstrap\.mjs"/, name + ' must include the bootstrap module');
  }
});

test('the Netlify server regression suite runs the worker-runtime contract', () => {
  assert.match(packageJson.scripts['test:netlify-server'], /netlify-functions-runtime-contract\.node-test\.mjs/);
});

test('the Netlify Server bundle includes the compiled Fastify API runtime', () => {
  const section = netlifyToml.match(/\[server\][\s\S]*?includedFiles\s*=\s*\[([^\]]+)\]/);
  assert.ok(section, 'Netlify Server must declare includedFiles');
  assert.ok(section[1].includes('"dist/server/**"'));
  assert.ok(section[1].includes('"database.yml"'));
  assert.ok(section[1].includes('"dist/index.html"'));
});
