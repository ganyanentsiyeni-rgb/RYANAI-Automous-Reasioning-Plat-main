import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';

const [bundleArg, expectedSha] = process.argv.slice(2);
if (!bundleArg || !expectedSha) throw new Error('usage: validate-ryanai-artifact-bundle.mjs <bundle-dir> <expected-sha>');
assert.match(expectedSha, /^[0-9a-f]{40}$/, 'expected SHA must be a full lowercase commit SHA');
const root = path.resolve(bundleArg);
const manifest = JSON.parse(await readFile(path.join(root, 'ryanai-artifact-manifest.json'), 'utf8'));
assert.equal(manifest.schema_version, 'ryanai.artifact-bundle/v1');
assert.equal(manifest.artifact_type, 'ryanai-topology-ci-artifact-bundle');
assert.equal(manifest.web_build_config.endpoint_policy, 'reserved-invalid-placeholders');
assert.equal(manifest.web_build_config.production_deployable, false);
assert.equal(manifest.source.repository, 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main');
assert.equal(manifest.source.commit_sha, expectedSha, 'artifact bundle must bind to the exact checked-out SHA');
assert.equal(manifest.source.provenance_status, 'exact-source-sha');
assert.equal(manifest.database_migrations.policy, 'packaged-only-not-applied');
assert.equal(manifest.database_migrations.hosted_data_mutated, false);
assert.equal(manifest.database_migrations.migration_execution, 'not-run');
assert.ok(manifest.database_migrations.primary_prisma_count > 0);
assert.ok(manifest.database_migrations.audiobook_prisma_count > 0);
assert.ok(manifest.database_migrations.supabase_sql_count > 0);
assert.ok(manifest.file_count > 0);
assert.equal(manifest.files.length, manifest.file_count);

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expectedFiles = new Set(manifest.files.map((file) => file.path));
for (const file of manifest.files) {
  const absolute = path.join(root, file.path);
  const stat = await lstat(absolute);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'manifest path must be a regular file: ' + file.path);
  const bytes = await readFile(absolute);
  assert.equal(bytes.length, file.size_bytes, 'size mismatch: ' + file.path);
  assert.equal(digest(bytes), file.sha256, 'SHA-256 mismatch: ' + file.path);
}
const checksums = (await readFile(path.join(root, 'SHA256SUMS'), 'utf8')).trim().split('\n');
for (const line of checksums) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
  assert.ok(match, 'invalid SHA256SUMS line');
  const [, expectedDigest, relative] = match;
  const bytes = await readFile(path.join(root, relative));
  assert.equal(digest(bytes), expectedDigest, 'SHA256SUMS mismatch: ' + relative);
  if (relative !== 'ryanai-artifact-manifest.json') assert.ok(expectedFiles.has(relative));
}
for (const required of [
  'api/dist/server/server/launcher.js',
  'api/dist/server/server/engineering/studioWorker.js',
  'web/index.html',
  'mcp/mcp-server/http.js',
  'database/prisma/schema.prisma',
  'database/prisma/audiobook/schema.prisma',
  'topology/Dockerfile.api',
  'topology/Dockerfile.web',
  'topology/Dockerfile.database',
  'topology/Dockerfile.mcp',
  'topology/Dockerfile.studio-worker',
  'topology/Dockerfile.ryanai_artifact',
  'topology/.github/workflows/docker-build.yml',
  'topology/.github/workflows/supply-chain-provenance.yml',
  'topology/.github/workflows/sbom.yml',
  'topology/.github/workflows/docker-publish.yml',
  'topology/docker-compose.yml',
  'topology/stacks/ryanai.stack.json',
  'governance/docs/governance/DATA_PROTECTION_AND_DR_POLICY.md',
  'governance/docs/security/WORKLOAD_IDENTITY_REGISTRY.md',
  'governance/docs/studio/NATIVE_CORE.md',
]) assert.ok(expectedFiles.has(required), 'missing required artifact: ' + required);
assert.ok(!manifest.files.some((file) => /(^|\/)(\.env(?:\.|$)|id_rsa|id_ed25519|.*\.p12|.*\.pfx)$/i.test(file.path)), 'secret-bearing environment/key files must not be bundled');
console.log(JSON.stringify({
  valid: true,
  commit_sha: expectedSha,
  files: manifest.file_count,
  bytes: manifest.total_bytes,
  migrations: manifest.database_migrations,
  hosted_data_mutated: false,
}, null, 2));
