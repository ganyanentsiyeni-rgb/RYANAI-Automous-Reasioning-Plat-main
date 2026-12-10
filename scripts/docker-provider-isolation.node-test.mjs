import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const activeDockerContracts = [
  'Dockerfile',
  'Dockerfile.api',
  'Dockerfile.web',
  'Dockerfile.database',
  'Dockerfile.studio-worker',
  'Dockerfile.mcp',
  'Dockerfile.ryanai_artifact',
  'Dockerfile.CI',
  'Dockerfile.Environment_secrets',
  'docker-compose.yml',
  'database.yml',
  '.github/workflows/docker.yml',
  '.github/workflows/docker-build.yml',
  '.github/workflows/docker-publish.yml',
  '.github/workflows/ci.yml',
];

const forbiddenProviderReference = /\b(?:render|railway|vercel)\b/i;

test('active Docker, database, and CI contracts stay independent of excluded hosting providers', () => {
  const violations = activeDockerContracts.flatMap((path) => {
    const lines = readFileSync(new URL('../' + path, import.meta.url), 'utf8').split(/\r?\n/);
    return lines.flatMap((line, index) => forbiddenProviderReference.test(line)
      ? [{ path, line: index + 1, content: line.trim() }]
      : []);
  });
  assert.deepEqual(violations, [], 'Excluded hosting-provider references must not enter active Docker contracts.');
});


test('manual API image publication uses the canonical API Dockerfile target', () => {
  const workflow = readFileSync(new URL('../.github/workflows/docker-publish.yml', import.meta.url), 'utf8');
  const lines = workflow.split(String.fromCharCode(10));
  assert.ok(workflow.includes('file: Dockerfile.api'));
  assert.ok(workflow.includes('target: api'));
  assert.ok(workflow.includes("dockerfile: 'Dockerfile.api'"));
  assert.ok(!lines.some((line) => line.trim() === 'file: Dockerfile'));
});


test('Compose build services point to existing Dockerfile targets', () => {
  const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');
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
    const source = readFileSync(new URL('../' + dockerfile, import.meta.url), 'utf8');
    const targetExists = source.split(/\r?\n/).some((line) =>
      line.trim().startsWith('FROM ') && line.includes(' AS ' + target));
    if (!targetExists) violations.push({ service, dockerfile, target });
  }

  assert.ok(serviceBlocks.length > 0, 'Compose services must be discoverable for target validation.');
  assert.deepEqual(violations, [], 'Every Compose build service must reference an existing Dockerfile target.');
});


test('Compose web and API ports match their container listeners and health probes', () => {
  const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');
  const webDockerfile = readFileSync(new URL('../Dockerfile.web', import.meta.url), 'utf8');
  const apiDockerfile = readFileSync(new URL('../Dockerfile.api', import.meta.url), 'utf8');
  const nginxTemplate = readFileSync(new URL('../nginx.conf.template', import.meta.url), 'utf8');

  const web = compose.match(/^  web:\n([\\s\\S]*?)(?=^  [A-Za-z0-9_-]+:\\s*$|^networks:)/m)?.[1] ?? '';
  const api = compose.match(/^  api:\n([\\s\\S]*?)(?=^  comms:\\s*$)/m)?.[1] ?? '';

  assert.match(webDockerfile, /ENV PORT=8080/);
  assert.ok(nginxTemplate.includes('listen ${PORT};'));
  assert.match(web, /PORT: 80/);
  assert.ok(web.includes('127.0.0.1:${RYANAI_LOCAL_WEB_PORT:-9190}:80'));
  assert.ok(web.includes('http://127.0.0.1/health'));

  assert.match(apiDockerfile, /PORT=3000/);
  assert.match(api, /PORT: 3000/);
  assert.ok(api.includes('127.0.0.1:${RYANAI_LOCAL_API_PORT:-3100}:3000'));
  assert.ok(api.includes('127.0.0.1:3000/readyz'));
});

test('Docker CI builds every Compose image target without publishing on PR or push', () => {
  const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');
  const workflow = readFileSync(new URL('../.github/workflows/docker.yml', import.meta.url), 'utf8');
  const serviceSection = compose.split(/^services:\\s*$/m)[1]?.split(/^(?:networks|volumes):\\s*$/m)[0] ?? '';
  const serviceBlocks = serviceSection
    .split(/(?=^  [A-Za-z0-9_-]+:\\s*$)/m)
    .filter((block) => /^  [A-Za-z0-9_-]+:\\s*$/m.test(block));
  const composeTargets = serviceBlocks.flatMap((block) => {
    if (!/^\\s+build:\\s*$/m.test(block)) return [];
    return [{
      dockerfile: block.match(/^\\s+dockerfile:\\s*([^\\s#]+)/m)?.[1] ?? 'Dockerfile',
      target: block.match(/^\\s+target:\\s*([^\\s#]+)/m)?.[1] ?? 'default',
    }];
  });
  const buildJob = workflow.match(/^  build-pr:[\\s\\S]*?(?=^  artifact-bundle:)/m)?.[0] ?? '';
  const matrixTargets = [...buildJob.matchAll(/- image: [^\\n]+\\n\\s+file: ([^\\n]+)\\n\\s+target: ([^\\n]+)/g)]
    .map((match) => ({ dockerfile: match[1].trim(), target: match[2].trim() }));
  const missing = composeTargets.filter((entry) =>
    !matrixTargets.some((candidate) => candidate.dockerfile === entry.dockerfile && candidate.target === entry.target));

  assert.ok(composeTargets.length > 0, 'Compose must declare build targets.');
  assert.deepEqual(missing, [], 'Docker CI must build every image target referenced by Compose.');
  assert.match(buildJob, /push:\\s*false/);
  const publishJob = workflow.match(/^  publish:[\\s\\S]*$/m)?.[0] ?? '';
  assert.match(publishJob, /inputs\\.publish_images == true/);
});

  assert.ok(composeTargets.length > 0, 'Compose must declare build targets.');
  assert.deepEqual(missing, [], 'Docker CI must build every image target referenced by Compose.');
  assert.match(buildJob, /push:\s*false/);
  const publishJob = workflow.match(/^  publish:[\s\S]*$/m)?.[0] ?? '';
  assert.match(publishJob, /inputs\.publish_images == true/);
  assert.match(publishJob, /inputs\\.publish_images == true/);
});
