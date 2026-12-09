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
