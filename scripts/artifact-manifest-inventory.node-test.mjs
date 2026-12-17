import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

// Reconciles the artifact manifest's required-file inventory with what the
// release bundle actually copies. Validation is not weakened: a required path
// must still be produced by the bundle, and every workflow named by the
// manifest or bundle validator must exist in the repository.

const root = new URL('../', import.meta.url);
const read = (relative) => readFileSync(new URL(relative, root), 'utf8');

function requiredInventory() {
  const source = read('scripts/create-ryanai-artifact-manifest.mjs');
  const block = source.match(/const requiredFiles = \[([\s\S]*?)\];/);
  assert.ok(block, 'The manifest generator must keep a literal requiredFiles inventory.');
  return [...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function bundleDestinations() {
  return read('Dockerfile.ryanai_artifact')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('COPY '))
    .map((line) => line.split(/\s+/).at(-1))
    .filter((destination) => destination.startsWith('/bundle/'))
    .map((destination) => destination.slice('/bundle/'.length).replace(/\/$/, ''));
}

test('every required artifact path is produced by the release bundle', () => {
  const destinations = bundleDestinations();
  const missing = requiredInventory().filter((required) =>
    !destinations.some((destination) => required === destination || required.startsWith(destination + '/')),
  );
  assert.deepEqual(
    missing,
    [],
    'Required artifact paths must be copied by Dockerfile.ryanai_artifact or removed from the inventory with governance approval.',
  );
});

test('artifact generator preserves both migration jobs as local-only, package-only metadata', () => {
  const source = read('scripts/create-ryanai-artifact-manifest.mjs');
  for (const name of ['migrate', 'migrate-audiobook']) {
    assert.ok(source.includes("'" + name + "'"), 'artifact generator must require ' + name);
  }
  assert.ok(source.includes("migration_jobs: migrationJobs"));
  assert.ok(source.includes("execution: 'not-run-by-artifact-export'"));
});

test('every workflow named by the manifest or bundle validator exists in the repository', () => {
  const referenced = new Set();
  for (const file of ['scripts/create-ryanai-artifact-manifest.mjs', 'scripts/validate-ryanai-artifact-bundle.mjs']) {
    for (const match of read(file).matchAll(/topology\/\.github\/workflows\/([\w.-]+\.ya?ml)/g)) {
      referenced.add(match[1]);
    }
  }
  assert.ok(referenced.size > 0, 'The artifact tooling must reference the release workflows it packages.');
  const absent = [...referenced].filter((name) => !existsSync(new URL('.github/workflows/' + name, root)));
  assert.deepEqual(
    absent,
    [],
    'Workflows named by the artifact tooling must exist; the Netlify-only policy removes legacy publishers.',
  );
});
