import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const activeDockerContracts = [
  'Dockerfile',
  'Dockerfile.api',
  'Dockerfile.web',
  'Dockerfile.UI',
  'Dockerfile.database',
  'Dockerfile.studio-worker',
  'Dockerfile.mcp',
  'Dockerfile.ryanai_artifact',
  'Dockerfile.CI',
  'Dockerfile.Environment_secrets',
  'mcp-server/Dockerfile',
  'workflows-ryanai/Dockerfile',
  'docker-compose.yml',
  'database.yml',
  '.github/workflows/docker.yml',
  '.github/workflows/docker-build.yml',
  '.github/workflows/ci.yml',
];

const forbiddenHostedDeployment = /(?:deploy-platforms|netlify deploy --prod|hosting-provider-deploy)/i;

function workflowBuildTargets(workflow) {
  return [...workflow.matchAll(/- image: ([^\n]+)\n\s+file: ([^\n]+)\n(?:\s+context: [^\n]+\n)?\s+target: ([^\n]+)/g)]
    .map((match) => ({
      image: match[1].trim(),
      dockerfile: match[2].trim(),
      ...(match[0].match(/\n\s+context: ([^\n]+)/) ? { context: match[0].match(/\n\s+context: ([^\n]+)/)[1].trim() } : {}),
      target: match[3].trim(),
    }));
}

test('active Docker, database, and CI contracts remain build-only', () => {
  const violations = activeDockerContracts.flatMap((path) => {
    const lines = read(path).split(/\r?\n/);
    return lines.flatMap((line, index) => forbiddenHostedDeployment.test(line)
      ? [{ path, line: index + 1, content: line.trim() }]
      : []);
  });
  assert.deepEqual(violations, [], 'Hosted deployment commands must not enter active Docker contracts.');
});

test('legacy manual GHCR image publication workflow remains removed', () => {
  assert.throws(
    () => readFileSync(new URL('../.github/workflows/docker-publish.yml', import.meta.url), 'utf8'),
    { code: 'ENOENT' },
    'The legacy manual image-publishing workflow must remain absent.',
  );
});

test('Compose build services point to existing Dockerfile targets', () => {
  const compose = read('docker-compose.yml');
  const serviceSection = compose.split(/^services:\s*$/m)[1]?.split(/^(?:networks|volumes):\s*$/m)[0] ?? '';
  const serviceBlocks = serviceSection
    .split(/(?=^  [A-Za-z0-9_-]+:\s*$)/m)
    .filter((block) => /^  [A-Za-z0-9_-]+:\s*$/m.test(block));
  const violations = [];

  for (const block of serviceBlocks) {
    if (!/^\s+build:\s*$/m.test(block)) continue;
    const service = block.match(/^  ([A-Za-z0-9_-]+):\s*$/m)?.[1] ?? 'unknown';
    const dockerfile = block.match(/^\s+dockerfile:\s*([^\s#]+)/m)?.[1];
    const target = block.match(/^\s+target:\s*([^\s#]+)/m)?.[1];
    if (!dockerfile || !target) {
      violations.push({ service, reason: 'build must declare both dockerfile and target' });
      continue;
    }
    const source = read(dockerfile);
    const targetExists = source.split(/\r?\n/).some((line) =>
      line.trim().startsWith('FROM ') && line.includes(' AS ' + target));
    if (!targetExists) violations.push({ service, dockerfile, target });
  }

  assert.ok(serviceBlocks.length > 0, 'Compose services must be discoverable for target validation.');
  assert.deepEqual(violations, [], 'Every Compose build service must reference an existing Dockerfile target.');
});

test('Compose web and API ports match their container listeners and health probes', () => {
  const compose = read('docker-compose.yml');
  const webDockerfile = read('Dockerfile.web');
  const apiDockerfile = read('Dockerfile.api');
  const nginxTemplate = read('nginx.conf.template');
  assert.ok(read('Dockerfile.ryanai_artifact').includes('COPY Dockerfile.UI /bundle/topology/Dockerfile.UI'));
  const mcpjungleDockerfile = read('Dockerfile.database');
  assert.match(mcpjungleDockerfile, /FROM ghcr\\.io\\/mcpjungle\\/mcpjungle:[^\\s]+ AS mcpjungle[\\s\\S]*?HEALTHCHECK[^\\n]+CMD \\\[\\\"\\/mcpjungle\\\", \\\"version\\\"\\]/,
    'The distroless MCPJungle image must use its bundled CLI for health checks; wget is not installed in the image.');
  const dockerWorkflow = read('.github/workflows/docker.yml');

  const web = compose.match(/^  web:\n([\s\S]*?)(?=^  [A-Za-z0-9_-]+:\s*$|^networks:)/m)?.[1] ?? '';
  const api = compose.match(/^  api:\n([\s\S]*?)(?=^  comms:\s*$)/m)?.[1] ?? '';

  assert.match(webDockerfile, /ENV PORT=8080/);
  assert.ok(webDockerfile.includes('ARG VITE_API_BASE_URL="/api"'));
  assert.ok(web.includes('VITE_API_BASE_URL: ${VITE_API_BASE_URL:-/api}'));
  assert.ok(dockerWorkflow.includes('VITE_API_BASE_URL=/api'));
  assert.ok(dockerWorkflow.includes('VITE_COMMS_BASE_URL=/api/comms'));
  assert.ok(nginxTemplate.includes('listen ' + '$' + '{PORT};'));
  assert.match(web, /PORT: 80/);
  assert.ok(web.includes('127.0.0.1:' + '${RYANAI_LOCAL_WEB_PORT:-9190}:80'));
  assert.ok(web.includes('http://127.0.0.1/health'));

  assert.match(apiDockerfile, /PORT=3000/);
  assert.match(api, /PORT: 3000/);
  assert.ok(api.includes('127.0.0.1:' + '${RYANAI_LOCAL_API_PORT:-3100}:3000'));
  assert.ok(api.includes('127.0.0.1:3000/readyz'));
});

test('Docker CI builds the dedicated API and Web targets without publishing', () => {
  const compose = read('docker-compose.yml');
  const serviceSection = compose.split(/^services:\s*$/m)[1]?.split(/^(?:networks|volumes):\s*$/m)[0] ?? '';
  const apiBlock = serviceSection.match(/^  api:\n([\s\S]*?)(?=^  [A-Za-z0-9_-]+:\s*$|(?![\s\S]))/m)?.[1] ?? '';
  const webBlock = serviceSection.match(/^  web:\n([\s\S]*?)(?=^  [A-Za-z0-9_-]+:\s*$|(?![\s\S]))/m)?.[1] ?? '';
  const expected = [
    { image: 'api', dockerfile: 'Dockerfile.api', target: 'api', block: apiBlock },
    { image: 'web', dockerfile: 'Dockerfile.web', target: 'web', block: webBlock },
  ];

  const workflowTargets = [];
  for (const workflowPath of ['.github/workflows/docker.yml', '.github/workflows/docker-build.yml']) {
    const workflow = read(workflowPath);
    const targets = workflowBuildTargets(workflow);
    const apiTarget = targets.find(({ image }) => image === 'api');
    const webTarget = targets.find(({ image }) => image === 'web');
    assert.deepEqual(apiTarget, { image: 'api', dockerfile: 'Dockerfile.api', target: 'api' },
      workflowPath + ' must build the canonical API Docker target.');
    assert.deepEqual(webTarget, { image: 'web', dockerfile: 'Dockerfile.web', target: 'web' },
      workflowPath + ' must build the canonical Web Docker target.');
    assert.ok(targets.length >= 2, workflowPath + ' must validate its declared Docker build matrix.');
    assert.equal(new Set(targets.map(({ image }) => image)).size, targets.length,
      workflowPath + ' must not define duplicate image targets.');
    workflowTargets.push(targets);
    assert.match(workflow, /push:\s*false/);
    assert.doesNotMatch(workflow, /push:\s*true|packages:\s*write|ghcr\.io|Log in to GitHub Container Registry/i);
    assert.match(workflow, /VITE_API_BASE_URL=\/api/);
    assert.match(workflow, /VITE_COMMS_BASE_URL=\/api\/comms/);
  }

  assert.deepEqual(workflowTargets[0], workflowTargets[1],
    'Docker CI workflows must build the same complete target matrix.');
  for (const dockerfile of [
    'Dockerfile', 'Dockerfile.api', 'Dockerfile.database', 'Dockerfile.mcp',
    'mcp-server/Dockerfile', 'Dockerfile.web', 'Dockerfile.UI',
    'Dockerfile.studio-worker', 'Dockerfile.CI', 'Dockerfile.ryanai_artifact',
  ]) {
    assert.ok(workflowTargets.every((targets) => targets.some((entry) => entry.dockerfile === dockerfile)),
      dockerfile + ' must be represented in both non-publishing Docker CI matrices.');
  }
  // `file` is resolved from the repository root (the Docker CLI working directory),
  // while `context` selects the build directory. The workflows-service Dockerfile
  // therefore has to be named by its repo-root path; naming it bare as `Dockerfile`
  // resolves to the root Dockerfile, which has no `runner` stage.
  const workflowsServiceDockerfile = 'workflows-ryanai/Dockerfile';
  for (const targets of workflowTargets) {
    assert.ok(targets.some((entry) => entry.image === 'workflows-service'
      && entry.dockerfile === workflowsServiceDockerfile && entry.context === 'workflows-ryanai'
      && entry.target === 'runner'),
    'workflows-ryanai/Dockerfile must be represented through its dedicated build context.');
  }
  assert.match(read(workflowsServiceDockerfile), /^FROM\s+\S+\s+AS\s+runner\s*$/m,
    workflowsServiceDockerfile + ' must declare the runner stage the workflows-service matrix entry requests.');
  const dockerWorkflow = read('.github/workflows/docker.yml');
  assert.match(dockerWorkflow, /--file Dockerfile\.Environment_secrets/);
  assert.match(dockerWorkflow, /--build-arg RYANAI_BASE_IMAGE=ryanai-api-overlay-base:ci/);
  assert.match(dockerWorkflow, /name: Build and inspect secret-free provider overlay/);
  // mcpjungle waits on api, and api waits on the stores below. Failure diagnostics
  // must reach the service that is actually unhealthy, not only its dependents.
  assert.match(dockerWorkflow,
    /logs --no-color --tail 300 api postgres audiobook-postgres mongodb redis mcpjungle-db mcp-server mcp-proxy mcpjungle/,
    'MCPJungle failure diagnostics must include the api service and its store dependencies.');
  assert.match(dockerWorkflow, /\.State\.Health/,
    'MCPJungle failure diagnostics must print the api container health probe state.');
  // Codacy must surface per-analyzer error notifications, not only an exit code.
  assert.match(read('.github/workflows/codacy.yml'), /toolExecutionNotifications/,
    'Codacy must summarize analyzer error notifications from its SARIF output.');
  // The provider overlay's FROM uses ryanai-api-overlay-base:ci, which the previous step
  // loads into the Docker daemon. The default docker-container buildx driver cannot see
  // that local image and tries to pull it, so the overlay job must build on the daemon driver.
  const overlayJob = dockerWorkflow.slice(
    dockerWorkflow.indexOf('  provider-overlay:'),
    dockerWorkflow.indexOf('  mcpjungle-runtime:'),
  );
  assert.match(overlayJob, /docker\/setup-buildx-action@[^\n]+\n\s+with:\n(?:\s+#[^\n]*\n)*\s+driver: docker/,
    'The provider overlay must build on the docker driver so its FROM can use the locally loaded API base image.');
  // api readiness requires the primary and audiobook schemas that the migrate services create,
  // and api's healthcheck is what gates mcpjungle. The MCPJungle job must apply the same
  // migrations as the three-database job before it boots the gateway.
  const mcpJob = dockerWorkflow.slice(
    dockerWorkflow.indexOf('  mcpjungle-runtime:'),
    dockerWorkflow.indexOf('  artifact-bundle:'),
  );
  const migrateAt = mcpJob.indexOf('--profile migrations run --build --rm migrate\n');
  const audiobookMigrateAt = mcpJob.indexOf('--profile migrations run --build --rm migrate-audiobook');
  const gatewayBootAt = mcpJob.indexOf('--profile ci-mcp-gateway up');
  assert.ok(migrateAt > -1 && audiobookMigrateAt > -1 && gatewayBootAt > -1,
    'MCPJungle runtime must apply both PostgreSQL migrations and boot the gateway.');
  assert.ok(migrateAt < gatewayBootAt && audiobookMigrateAt < gatewayBootAt,
    'MCPJungle runtime must apply the API schema migrations before the gateway boots, because api readiness requires them.');
  for (const { image, dockerfile, target, block } of expected) {
    assert.ok(block.includes('dockerfile: ' + dockerfile), image + ' Compose service must use ' + dockerfile);
    assert.ok(block.includes('target: ' + target), image + ' Compose service must use target ' + target);
    assert.ok(workflowTargets.every((targets) => targets.some((entry) =>
      entry.image === image && entry.dockerfile === dockerfile && entry.target === target)),
    image + ' must be included in both non-publishing Docker CI matrices.');
  }
});
