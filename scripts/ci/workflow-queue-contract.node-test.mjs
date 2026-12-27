import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, `file://${process.cwd()}/`), 'utf8');
const branchGroup = 'github.event.pull_request.number || github.ref';
const prOnlyCancellation = "cancel-in-progress: ${{ github.event_name == 'pull_request' }}";

// Returns the text of every `concurrency:` mapping: its inline remainder plus the more-indented
// lines beneath it. Comment lines are skipped, so a commented-out run_id is not reported.
function concurrencyBlocks(source) {
  const lines = source.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)concurrency:(.*)$/);
    if (!match) continue;
    const indent = match[1].length;
    const parts = [match[2]];
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (line.trim() === '' || /^\s*#/.test(line)) continue;
      if (line.match(/^\s*/)[0].length <= indent) break;
      parts.push(line);
    }
    blocks.push(parts.join('\n'));
  }
  return blocks;
}

// A `concurrency:` mapping, top-level or nested under a job, must not key its group on
// github.run_id, because that gives every run its own queue. Other uses of github.run_id
// (for example, per-run ephemeral CI database credentials in job env) are not queues.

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
    for (const block of concurrencyBlocks(source)) {
      assert.ok(!block.includes('github.run_id'), `${path} must not create a unique queue per run`);
    }
  }
});

test('queued-run cleanup preserves current main while pruning superseded main pushes', () => {
  const source = read('.github/workflows/prune-obsolete-queued-pr-workflows.yml');
  assert.ok(source.includes('actions/runs?status=queued'));
  assert.ok(source.includes('commits/main'));
  assert.ok(source.includes('.event == "push"'));
  assert.ok(source.includes('.head_branch == "main"'));
  assert.ok(source.includes('.head_sha != $main_sha'));
  assert.ok(source.includes('.event == "pull_request"'));
  assert.ok(source.includes('head_repository.full_name'));
  assert.ok(source.includes('open_heads'));
  assert.ok(source.includes('($now - 1800)'));
  assert.ok(source.includes('all in-progress runs are preserved'));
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

// Negative controls. Each malformed form must be reported, and each safe form must not be.
const runIdQueueForms = {
  'block group keyed on run_id': 'concurrency:\n  group: ${{ github.run_id }}\n  cancel-in-progress: false\njobs: {}\n',
  'inline mapping keyed on run_id': 'concurrency: { group: "${{ github.run_id }}", cancel-in-progress: false }\njobs: {}\n',
  'inline scalar keyed on run_id': 'concurrency: queue-${{ github.run_id }}\njobs: {}\n',
  'job-level group keyed on run_id': 'jobs:\n  build:\n    concurrency:\n      group: ${{ github.run_id }}\n    runs-on: ubuntu-latest\n',
  'CRLF block group keyed on run_id': 'concurrency:\r\n  group: ${{ github.run_id }}\r\njobs: {}\r\n',
  'fallback to run_id when no PR number': 'concurrency:\n  group: pr-${{ github.event.pull_request.number || github.run_id }}\n',
};

const safeForms = {
  'run_id in job env, not a queue': 'concurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\njobs:\n  test:\n    env:\n      DB_PASSWORD: ci_${{ github.run_id }}\n',
  'comment mentioning run_id inside the block': 'concurrency:\n  # previously keyed on github.run_id\n  group: ${{ github.workflow }}-${{ github.ref }}\n',
  'run_id in a step with no concurrency mapping': 'jobs:\n  a:\n    steps:\n      - run: echo ${{ github.run_id }}\n',
};

test('every malformed run_id queue form is reported', () => {
  for (const [name, fixture] of Object.entries(runIdQueueForms)) {
    const flagged = concurrencyBlocks(fixture).some((block) => block.includes('github.run_id'));
    assert.equal(flagged, true, `expected a run_id queue to be reported: ${name}`);
  }
});

test('run_id outside a concurrency mapping is not reported', () => {
  for (const [name, fixture] of Object.entries(safeForms)) {
    const flagged = concurrencyBlocks(fixture).some((block) => block.includes('github.run_id'));
    assert.equal(flagged, false, `expected no run_id queue to be reported: ${name}`);
  }
});

test('a workflow with no concurrency mapping yields no blocks', () => {
  assert.deepEqual(concurrencyBlocks(safeForms['run_id in a step with no concurrency mapping']), []);
});
