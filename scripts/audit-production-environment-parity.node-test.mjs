import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = process.cwd();
const script = path.join(root, 'scripts/audit-production-environment-parity.mjs');
const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/ci/production-environment-parity.json'), 'utf8'));
const allSecrets = config.required_secrets.map((name) => ({ name }));
const allVariables = config.required_variables.map((name) => ({ name }));

function run(secrets, variables) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ryanai-env-parity-'));
  try {
    const secretsPath = path.join(dir, 'secrets.json');
    const variablesPath = path.join(dir, 'variables.json');
    fs.writeFileSync(secretsPath, JSON.stringify({ secrets }));
    fs.writeFileSync(variablesPath, JSON.stringify({ variables }));
    return spawnSync(process.execPath, [script, secretsPath, variablesPath], { cwd: root, encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('production environment passes with required names and optional providers absent', () => {
  const result = run(allSecrets, allVariables);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.values_read_or_printed, false);
  assert.deepEqual(report.missing_required_secrets, []);
  assert.deepEqual(report.missing_required_variables, []);
  assert.ok(report.optional_provider_secrets_absent.length > 0);
  assert.ok(Array.isArray(report.optional_variables_absent));
});

test('missing required production secret fails closed without exposing values', () => {
  const result = run(allSecrets.slice(1), allVariables);
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.ok(report.missing_required_secrets.includes(config.required_secrets[0]));
  assert.doesNotMatch(result.stdout, /super-secret|Bearer\s+/i);
});

test('missing required production variable fails closed', () => {
  const result = run(allSecrets, allVariables.slice(1));
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.ok(report.missing_required_variables.includes(config.required_variables[0]));
});

test('optional runtime secrets are not simultaneously required by the Docker parity contract', () => {
  const required = new Set(config.docker_runtime_required_secrets);
  const contradictory = (config.optional_runtime_secrets ?? []).filter((name) => required.has(name));
  assert.deepEqual(contradictory, []);
});
