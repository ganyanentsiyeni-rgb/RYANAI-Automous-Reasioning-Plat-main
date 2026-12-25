import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, `file://${process.cwd()}/`), 'utf8');
const branchGroup = 'github.event.pull_request.number || github.ref';
const prOnlyCancellation = "cancel-in-progress: ${{ github.event_name == 'pull_request' }}";

// The queue rule governs the top-level `concurrency:` block only. Other uses of
// github.run_id (for example, per-run ephemeral CI database credentials) do not
// create a queue and must not trip this check.
function concurrencyBlock(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^concurrency:/.test(line));
  if (start === -1) return '';
  const body = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !/^\s*#/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n');
}

test('CI workflows coalesce stale pending runs without interrupting main validation', () => {
  for (const path of [
    '.github/workflows/ci.yml',
    '.github/workflows/ci-execution-completeness.yml',
    '.github/workflows/database.yml',
    '.github/workflows/docker.yml',
    '.github/workflows/codacy.yml',
    '.github/workflows/docker-build.yml',
    '.github/workflows/desktop-build.yml',
    '.github/workflows/phonelink-android.yml',
    '.github/workflows/aerial-ai-ran.yml',
    '.github/workflows/mobile-app.yml',
  ]) {
    const source = read(path);
    assert.ok(source.includes(branchGroup), `${path} must group by PR number or ref`);
    assert.ok(source.includes(prOnlyCancellation), `${path} may cancel in-progress PR work only`);
    assert.ok(!concurrencyBlock(source).includes('github.run_id'), `${path} must not create a unique queue per run`);
  }
});

test('Netlify boundary keeps an active main check and only the newest pending branch check', () => {
  const source = read('.github/workflows/netlify-hosting-contract.yml');
  assert.ok(source.includes('github.ref'));
  assert.ok(source.includes('cancel-in-progress: false'));
});

test('database push validation coalesces by branch while manual writes remain serialized', () => {
  const source = read('.github/workflows/database-sync.yml');
  assert.ok(source.includes("format('database-sync-validation-{0}', github.ref)"));
  assert.ok(source.includes("github.event_name == 'workflow_dispatch' && 'database-sync-write'"));
  assert.ok(source.includes('cancel-in-progress: false'));
  assert.ok(source.includes('workflow_dispatch'));
});
