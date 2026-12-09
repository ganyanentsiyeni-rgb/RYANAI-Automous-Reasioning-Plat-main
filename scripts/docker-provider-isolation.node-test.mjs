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
];

const forbiddenProviderReference = /\b(?:render|railway|vercel)\b/i;

test('active Docker and database contracts stay independent of excluded hosting providers', () => {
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
