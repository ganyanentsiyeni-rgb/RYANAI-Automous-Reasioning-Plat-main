import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseDocument } from 'yaml';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const validatorPath = path.join(repoRoot, 'scripts', 'validate-stack-manifest.mjs');
const sourceManifest = JSON.parse(readFileSync(path.join(repoRoot, 'stacks', 'ryanai.stack.json'), 'utf8'));
const sourceSchema = readFileSync(path.join(repoRoot, 'stacks', 'ryanai.stack.schema.json'), 'utf8');

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ryanai-stack-validator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const makeDir = (relative) => mkdirSync(path.join(dir, relative), { recursive: true });
  const put = (relative, value = '# fixture\n') => {
    const destination = path.join(dir, relative);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, value, 'utf8');
  };

  makeDir('stacks');
  put('stacks/ryanai.stack.json', JSON.stringify(structuredClone(sourceManifest), null, 2));
  put('stacks/ryanai.stack.schema.json', sourceSchema);
  put('Dockerfile');
  put('Dockerfile.api');
  put('Dockerfile.database');
  put('Dockerfile.mcp');
  put('Dockerfile.web');
  put('Dockerfile.UI');
  put('Dockerfile.studio-worker');
  put('Dockerfile.ryanai_artifact', 'FROM scratch AS artifact-export\nCOPY --from=artifact-packager /out/ /\n');
  put('Dockerfile.ryanai_artifact', 'FROM scratch AS artifact-export\nCOPY --from=artifact-packager /bundle/ /ryanai-artifact-bundle/\nCOPY --from=artifact-packager /out/bundle-ready.txt /bundle-ready.txt\nCOPY Caddyfile /bundle/topology/Caddyfile\nCOPY Dockerfile.Environment_secrets /bundle/topology/Dockerfile.Environment_secrets\n');
  put('netlify.toml');
  put('mcp-server/Dockerfile');
  put('k8s/kustomization.yaml');
  put('k8s/ryanai-apps.yaml');
  put('k8s/ryanai-databases.yaml');
  put('docker-compose.yml', [
    'services:',
    '  postgres:',
    '    image: postgres',
    '  redis:',
    '    image: redis',
    'volumes:',
    '  postgres_data:',
    '  audiobook_data:',
    '  mongodb_data:',
    '  redis_data:',
    '  mcpjungle_data:',
    '',
  ].join('\n'));

  return {
    dir,
    manifest: JSON.parse(readFileSync(path.join(dir, 'stacks/ryanai.stack.json'), 'utf8')),
    saveManifest(manifest) {
      writeFileSync(path.join(dir, 'stacks/ryanai.stack.json'), JSON.stringify(manifest, null, 2), 'utf8');
    },
  };
}

function validate(dir) {
  return spawnSync(process.execPath, [validatorPath], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 10_000,
    env: { ...process.env },
  });
}

test('declares the full Compose service topology and both isolated migration jobs', () => {
  const names = new Set(sourceManifest.services.map((service) => service.name));
  for (const name of [
    'api', 'web', 'mcp-server', 'comms', 'studio-worker',
    'postgres', 'audiobook-postgres', 'mongodb', 'redis',
    'mcp-proxy', 'mcpjungle-db', 'mcpjungle', 'cloudflared',
  ]) assert.ok(names.has(name), 'missing Compose topology service: ' + name);
  assert.equal(sourceManifest.services.find((service) => service.name === 'web')?.dockerfile, 'Dockerfile.web');
  assert.equal(sourceManifest.services.find((service) => service.name === 'studio-worker')?.dockerfile, 'Dockerfile.studio-worker');
  assert.equal(sourceManifest.jobs.find((job) => job.name === 'migrate')?.databaseScope, 'local-compose-only');
  assert.equal(sourceManifest.jobs.find((job) => job.name === 'migrate')?.migrationPolicy, 'local-compose-only-explicit-profile');
  assert.equal(sourceManifest.jobs.find((job) => job.name === 'migrate-audiobook')?.migrationPolicy, 'local-compose-only-explicit-profile');
  for (const name of ['audiobook-postgres', 'mongodb']) {
    const service = sourceManifest.services.find((item) => item.name === name);
    assert.equal(service?.profiles, undefined, name + ' is required by the default three-store API topology');
  }
  for (const dependency of ['audiobook-postgres', 'mongodb']) {
    assert.ok(sourceManifest.services.find((item) => item.name === 'api')?.dependsOn.includes(dependency));
    assert.ok(sourceManifest.services.find((item) => item.name === 'comms')?.dependsOn.includes(dependency));
  }
  assert.deepEqual(Object.keys(sourceManifest.deploymentTargets).sort(), ['dockerCompose', 'kubernetes', 'netlify']);
});

test('accepts the repository stack manifest and schema', (t) => {
  const f = fixture(t);
  const result = validate(f.dir);
  assert.equal(result.status, 0, result.stdout + '\n' + result.stderr);
  assert.match(result.stdout, /PASS RyanAI stack manifest, schema, path, and credential policy validated/);
});


test('requires a non-published topology artifact bundle with package-only migrations', (t) => {
  const f = fixture(t);
  const result = validate(f.dir);
  assert.equal(result.status, 0, result.stdout + '\\n' + result.stderr);

  f.manifest.artifacts.bundle.publish = true;
  f.saveManifest(f.manifest);
  const unsafe = validate(f.dir);
  assert.equal(unsafe.status, 1);
  assert.match(unsafe.stderr, /Artifact bundle must remain a non-published build artifact/);
  assert.match(unsafe.stderr, /Stack manifest does not conform to schema/);
});

test('Docker web build contexts include the root logo imported by StartupSplashGate', () => {
  for (const dockerfileName of ['Dockerfile.web', 'Dockerfile.ryanai_artifact']) {
    const dockerfile = readFileSync(path.join(repoRoot, dockerfileName), 'utf8');
    assert.ok(
      dockerfile.includes('COPY ryanai_logo.jpg ./ryanai_logo.jpg'),
      dockerfileName + ' must copy the root RyanAI logo into its web build context',
    );
  }
});

test('rejects an artifact export that does not materialize the canonical bundle path', (t) => {
  const f = fixture(t);
  const invalidDockerfile = [
    'FROM scratch AS artifact-export',
    'COPY --from=artifact-packager /out/ /',
  ].join(String.fromCharCode(10));
  writeFileSync(path.join(f.dir, 'Dockerfile.ryanai_artifact'), invalidDockerfile, 'utf8');
  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /canonical ryanai-artifact-bundle path/);
});
test('rejects a stale repository source-of-truth reference', (t) => {
  const f = fixture(t);
  f.manifest.repository = 'RyanAI-Automated/RYANAI-Automous-Reasioning-Plat';
  f.saveManifest(f.manifest);

  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Stack repository must match the authorised RyanAI source-of-truth repository/);
});

test('rejects dependencies that do not resolve to declared stack services', (t) => {
  const f = fixture(t);
  f.manifest.services[0].dependsOn.push('missing-worker');
  f.saveManifest(f.manifest);

  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown dependency missing-worker declared by stack component api/);
});

test('rejects a service path that traverses outside the repository', (t) => {
  const f = fixture(t);
  f.manifest.services[0].dockerfile = '../outside.Dockerfile';
  f.saveManifest(f.manifest);

  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Dockerfile path must stay inside the repository/);
});

test('rejects absolute and traversal deployment targets', (t) => {
  const unsafeTargets = ['../outside.yaml', '/tmp/outside.yaml', 'C:\\outside.yaml'];
  for (const target of unsafeTargets) {
    const f = fixture(t);
    f.manifest.deploymentTargets.kubernetes[0] = target;
    f.saveManifest(f.manifest);

    const result = validate(f.dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Deployment target must be a repository-relative path/);
  }
});

test('rejects a symlink whose target resolves outside the repository', (t) => {
  if (process.platform === 'win32') {
    t.skip('Creating file symlinks can require elevated privileges on Windows');
    return;
  }
  const f = fixture(t);
  const outside = path.join(os.tmpdir(), 'ryanai-validator-outside-' + path.basename(f.dir) + '.txt');
  writeFileSync(outside, 'not a project file', 'utf8');
  t.after(() => rmSync(outside, { force: true }));
  symlinkSync(outside, path.join(f.dir, 'Dockerfile-external'));

  f.manifest.services[0].dockerfile = 'Dockerfile-external';
  f.saveManifest(f.manifest);
  const result = validate(f.dir);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Dockerfile path must stay inside the repository/);
});

test('reports malformed service entries without crashing', (t) => {
  const f = fixture(t);
  f.manifest.services[0] = null;
  f.saveManifest(f.manifest);

  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Each stack service must be an object/);
  assert.doesNotMatch(result.stderr, /TypeError|Cannot read properties of null/);
});

test('rejects common credential key variants without echoing secret values', (t) => {
  const f = fixture(t);
  const credentialKeys = ['password', 'apiKey', 'api_key', 'client-secret', 'accessToken', 'authorization'];
  for (const key of credentialKeys) {
    f.manifest.services[0][key] = 'secret-fixture-value-do-not-print-' + key;
  }
  f.saveManifest(f.manifest);

  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Do not store credentials in stack manifest/);
  for (const key of credentialKeys) {
    assert.ok(result.stderr.includes('.' + key), 'Expected credential policy to identify ' + key);
  }
  assert.doesNotMatch(result.stdout + result.stderr, /secret-fixture-value-do-not-print/);
});

test('enforces schema constraints on service ports', (t) => {
  const f = fixture(t);
  f.manifest.services[0].port = 0;
  f.saveManifest(f.manifest);

  const result = validate(f.dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid port for stack service/);
  assert.match(result.stderr, /Stack manifest does not conform to schema/);
});


test('Compose exposes the compiled Studio worker only through an explicit opt-in profile', () => {
  const composePath = path.join(repoRoot, 'docker-compose.yml');
  const document = parseDocument(readFileSync(composePath, 'utf8'), { uniqueKeys: true });
  assert.deepEqual(document.errors, [], document.errors.map((error) => error.message).join('\\n'));
  const worker = document.getIn(['services', 'studio-worker']);
  assert.ok(worker, 'studio-worker service must be declared');
  assert.deepEqual(worker.get('profiles')?.toJSON(), ['workers']);
  assert.equal(worker.getIn(['build', 'target']), 'studio-worker');
  assert.equal(worker.getIn(['build', 'dockerfile']), 'Dockerfile.studio-worker');
  assert.equal(worker.getIn(['environment', 'DATABASE_URL']), 'postgresql://ryanai:${DB_PASSWORD:?Set DB_PASSWORD in .env}@postgres:5432/ryanai_db');
  assert.equal(worker.getIn(['environment', 'STUDIO_WORKER_ENABLED']), 'true');
  assert.equal(worker.getIn(['depends_on', 'postgres', 'condition']), 'service_healthy');
  const workerDockerfile = worker.getIn(['build', 'dockerfile']);
  assert.equal(workerDockerfile, 'Dockerfile.studio-worker');
  const dockerfile = readFileSync(path.join(repoRoot, workerDockerfile), 'utf8');
  assert.match(dockerfile, /FROM node:24-alpine AS studio-worker/);
  assert.ok(dockerfile.includes('HEALTHCHECK NONE'));
  assert.ok(dockerfile.includes('CMD ["sh", "-c", "exec sh scripts/verify-node-ca.sh node dist/server/server/engineering/studioWorker.js"]'));
});

test('Compose exposes the dedicated Comms service only through its opt-in profile', () => {
  const composePath = path.join(repoRoot, 'docker-compose.yml');
  const document = parseDocument(readFileSync(composePath, 'utf8'), { uniqueKeys: true });
  assert.deepEqual(document.errors, [], document.errors.map((error) => error.message).join('\\n'));
  const comms = document.getIn(['services', 'comms']);
  assert.ok(comms, 'comms service must be declared');
  assert.deepEqual(comms.get('profiles')?.toJSON(), ['comms']);
  assert.equal(comms.getIn(['build', 'dockerfile']), 'Dockerfile.api');
  assert.equal(comms.getIn(['build', 'target']), 'comms');
  assert.equal(comms.getIn(['environment', 'RYANAI_SERVICE_ROLE']), 'comms');
  assert.equal(comms.getIn(['environment', 'COMMUNICATIONS_ENABLED']), 'true');
  assert.equal(comms.getIn(['environment', 'RYANAI_COMMS_TEST_AUTHORIZED']), 'false');
  assert.equal(comms.getIn(['depends_on', 'api', 'condition']), 'service_started');
  const dockerfile = readFileSync(path.join(repoRoot, 'Dockerfile.api'), 'utf8');
  assert.match(dockerfile, /FROM api-runtime AS comms/);
});

test('docker-compose environment mapping has no duplicate keys', () => {
  const composePath = path.join(repoRoot, 'docker-compose.yml');
  const document = parseDocument(readFileSync(composePath, 'utf8'), { uniqueKeys: true });
  assert.deepEqual(document.errors, [], document.errors.map((error) => error.message).join('\\n'));
  const mcpEnvironment = document.getIn(['services', 'mcp-server', 'environment']);
  assert.equal(
    mcpEnvironment.items.filter((item) => item.key?.value === 'RYANAI_MCP_ENABLED_TOOLS').length,
    1,
    'mcp-server must declare RYANAI_MCP_ENABLED_TOOLS exactly once',
  );
});
