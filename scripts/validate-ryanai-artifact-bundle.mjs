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
const actualMigrationCounts = {
  primary_prisma_count: manifest.files.filter((file) => /^database\/prisma\/migrations\/[^/]+\/migration\.sql$/.test(file.path)).length,
  audiobook_prisma_count: manifest.files.filter((file) => /^database\/prisma\/audiobook\/migrations\/[^/]+\/migration\.sql$/.test(file.path)).length,
  supabase_sql_count: manifest.files.filter((file) => /^database\/supabase\/migrations\/[^/]+\.sql$/.test(file.path)).length,
};
assert.deepEqual(actualMigrationCounts, {
  primary_prisma_count: manifest.database_migrations.primary_prisma_count,
  audiobook_prisma_count: manifest.database_migrations.audiobook_prisma_count,
  supabase_sql_count: manifest.database_migrations.supabase_sql_count,
}, 'manifest migration inventory must match the actual packaged migration files');
assert.ok(manifest.file_count > 0);
assert.equal(manifest.files.length, manifest.file_count);
const requiredDockerfiles = [
  "Dockerfile", "Dockerfile.api", "Dockerfile.database", "Dockerfile.mcp",
  "Dockerfile.web", "Dockerfile.UI", "Dockerfile.studio-worker",
  "Dockerfile.Environment_secrets", "Dockerfile.CI", "Dockerfile.ryanai_artifact",
  "mcp-server/Dockerfile",
];
for (const dockerfile of requiredDockerfiles) {
  assert.ok(manifest.files.some((file) => file.path === "topology/" + dockerfile),
    "artifact manifest must contain Dockerfile: " + dockerfile);
}
assert.equal(requiredDockerfiles.length, 11, "the unified topology must contain exactly 12 Dockerfiles");

const stackManifestPath = path.join(root, 'topology/stacks/ryanai.stack.json');
const stackSchemaPath = path.join(root, 'topology/stacks/ryanai.stack.schema.json');
const stackManifest = JSON.parse(await readFile(stackManifestPath, 'utf8'));
const stackSchema = JSON.parse(await readFile(stackSchemaPath, 'utf8'));
assert.equal(stackManifest.schemaVersion, 'ryanai.stack/v1');
assert.ok(Array.isArray(stackManifest.services) && stackManifest.services.length > 0);
assert.ok(Array.isArray(stackManifest.jobs));
const composeServiceNames = stackManifest.services.map((service) => service.name).sort();
const composeJobNames = stackManifest.jobs.map((job) => job.name).sort();
assert.deepEqual(manifest.topology.compose_service_names, composeServiceNames);
assert.deepEqual(manifest.topology.compose_job_names, composeJobNames);
assert.deepEqual(composeJobNames, ['migrate', 'migrate-audiobook'], 'both database migration runners must be represented as explicit local Compose jobs');
for (const name of ['migrate', 'migrate-audiobook']) {
  const job = stackManifest.jobs.find((candidate) => candidate.name === name);
  assert.ok(job, 'missing local migration job: ' + name);
  assert.equal(job.executionPolicy, 'profile-gated-one-shot');
  assert.equal(job.databaseScope, 'local-compose-only');
  assert.equal(job.migrationPolicy, 'local-compose-only-explicit-profile');
}
assert.equal(manifest.topology.migration_job.execution, 'not-run-by-artifact-export');
assert.deepEqual(
  manifest.topology.migration_jobs.map((job) => job.name).sort(),
  ['migrate', 'migrate-audiobook'],
  'artifact metadata must preserve both local migration jobs',
);
for (const job of manifest.topology.migration_jobs) {
  assert.equal(job.execution, 'not-run-by-artifact-export');
  assert.equal(job.database_scope, 'local-compose-only');
  assert.equal(job.migration_policy, 'local-compose-only-explicit-profile');
}
assert.equal(stackSchema.properties.jobs.type, 'array');
const composeText = await readFile(path.join(root, 'topology/docker-compose.yml'), 'utf8');
const composeServicesBlock = composeText.split(/^services:\s*$/m)[1]?.split(/^(?:networks|volumes):\s*$/m)[0] ?? '';
const actualComposeNames = [...composeServicesBlock.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)].map((match) => match[1]).sort();
assert.deepEqual(
  [...composeServiceNames, ...composeJobNames].sort(),
  actualComposeNames,
  'the packaged stack manifest must cover every Compose service and the explicit migration job exactly once',
);

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expectedTargets = [
  ["migrate", "Dockerfile", "migrate"],
  ["api", "Dockerfile.api", "api"],
  ["api-standalone", "Dockerfile.api", "default-api"],
  ["api-mcp", "Dockerfile.api", "mcp-server"],
  ["comms", "Dockerfile.api", "comms"],
  ["studio-worker", "Dockerfile.studio-worker", "studio-worker"],
  ["studio-worker-standalone", "Dockerfile.studio-worker", "studio-worker"],
  ["web", "Dockerfile.web", "web"],
  ["ui-validation", "Dockerfile.UI", "ui"],
  ["postgres", "Dockerfile.database", "supabase-postgres"],
  ["audiobook", "Dockerfile.database", "neon-postgres"],
  ["documents", "Dockerfile.database", "mongodb"],
  ["mcpjungle", "Dockerfile.database", "mcpjungle"],
  ["mcp-proxy", "Dockerfile.database", "mcp-proxy"],
  ["mcpjungle-db", "Dockerfile.database", "mcpjungle-db"],
  ["mcp-server", "Dockerfile.mcp", "mcp-server"],
  ["mcp-server-compat", "mcp-server/Dockerfile", "mcp-server-compat"],
  ["ci-toolchain", "Dockerfile.CI", "ci-toolchain"],
  ["artifact-packager", "Dockerfile.ryanai_artifact", "artifact-packager"],
  ["artifact-export", "Dockerfile.ryanai_artifact", "artifact-export"],
];
assert.deepEqual(
  manifest.docker_build_targets.map(({ name, dockerfile, target }) => [name, dockerfile, target]),
  expectedTargets,
  'all canonical Dockerfile targets must be inventoried',
);
assert.ok(manifest.docker_build_targets.every((item) => item.publish === false));
const artifactDockerfile = await readFile(path.join(root, 'topology/Dockerfile.ryanai_artifact'), 'utf8');
assert.ok(artifactDockerfile.includes('COPY Caddyfile /bundle/topology/Caddyfile'));
assert.equal(artifactDockerfile.split('COPY Caddyfile /bundle/topology/Caddyfile').length - 1, 1, 'Caddy topology copy must appear exactly once');
assert.ok(artifactDockerfile.includes('COPY Dockerfile.Environment_secrets /bundle/topology/Dockerfile.Environment_secrets'));
assert.ok(artifactDockerfile.includes('COPY --from=artifact-packager /bundle/ /ryanai-artifact-bundle/'));
assert.ok(artifactDockerfile.includes('COPY --from=artifact-packager /out/bundle-ready.txt /bundle-ready.txt'));
const workflow = await readFile(path.join(root, 'topology/.github/workflows/docker-build.yml'), 'utf8');
const activeDockerWorkflow = await readFile(path.join(root, 'topology/.github/workflows/docker.yml'), 'utf8');
for (const [name, dockerfile, target] of expectedTargets.filter((item) => item[0] !== 'artifact-export')) {
  const block = workflow.split('- image: ' + name)[1]?.split(/\n\s*- image: /)[0] ?? '';
  assert.ok(block.includes('file: ' + dockerfile), 'Docker CI must build ' + name + ' from ' + dockerfile);
  assert.ok(block.includes('target: ' + target), 'Docker CI must build ' + name + ' target ' + target);
  const targetEntry = manifest.docker_build_targets.find((item) => item.name === name);
  const dockerfilePath = path.join(root, 'topology', targetEntry?.context ?? '', dockerfile);
  const source = await readFile(dockerfilePath, 'utf8');
  assert.ok(source.includes(' AS ' + target), 'missing Docker target ' + dockerfile + ':' + target);
}
assert.ok(!workflow.includes('artifact-bundle:'), 'Docker image validation workflow must not duplicate the canonical artifact export');
// artifact-packager legitimately builds Dockerfile.ryanai_artifact in the build matrix;
// only the canonical export target is forbidden in this workflow.
assert.ok(!workflow.includes('target: artifact-export'), 'Docker image validation workflow must not build the artifact export target');
const activeBuildMatrix = activeDockerWorkflow.split('  build-pr:')[1]?.split('\n  artifact-bundle:')[0] ?? '';
const activeBuildTargets = [...activeBuildMatrix.matchAll(/- image: ([^\n]+)\n\s+file: ([^\n]+)\n(?:\s+context: [^\n]+\n)?\s+target: ([^\n]+)/g)]
  .map(([, name, dockerfile, target]) => [name.trim(), dockerfile.trim(), target.trim()]);
assert.deepEqual(
  activeBuildTargets,
  expectedTargets.filter(([name]) => name !== 'artifact-export'),
  'active Docker build workflow must cover every canonical non-publishing Docker target exactly once',
);
assert.ok(activeDockerWorkflow.includes('  artifact-bundle:'));
assert.ok(activeDockerWorkflow.includes('file: Dockerfile.ryanai_artifact'));
assert.ok(activeDockerWorkflow.includes('target: artifact-export'));
assert.ok(activeDockerWorkflow.includes('node scripts/validate-ryanai-artifact-bundle.mjs'));
assert.ok(activeDockerWorkflow.includes('ryanai-artifact-bundle-${{ github.sha }}'));
assert.ok(activeDockerWorkflow.includes('          - image: migrate'));
assert.ok(activeDockerWorkflow.includes('push:\n    branches: [main, master]'));
assert.ok(activeDockerWorkflow.includes("github.event_name == 'push'"));
assert.ok(activeDockerWorkflow.includes('outputs: type=local,dest=/tmp/ryanai-artifact'));
assert.ok(activeDockerWorkflow.includes('retention-days: 14'));
assert.ok(activeDockerWorkflow.includes('Upload verified topology artifact'));
assert.ok(!workflow.includes('Dockerfile.mcp_server'));
assert.ok(!manifest.files.some((file) => file.path === 'topology/Dockerfile.mcp_server'));
assert.ok(!manifest.files.some((file) => file.path === 'topology/.github/workflows/deploy-platforms.yml'), 'retired multi-provider deployment workflow must not be packaged');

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
const checksumMap = new Map();
for (const line of checksums) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
  assert.ok(match, 'invalid SHA256SUMS line');
  const [, expectedDigest, relative] = match;
  assert.ok(!checksumMap.has(relative), 'duplicate SHA256SUMS entry: ' + relative);
  const bytes = await readFile(path.join(root, relative));
  assert.equal(digest(bytes), expectedDigest, 'SHA256SUMS mismatch: ' + relative);
  if (relative !== 'ryanai-artifact-manifest.json') assert.ok(expectedFiles.has(relative));
  checksumMap.set(relative, expectedDigest);
}
assert.equal(checksumMap.size, manifest.files.length + 1, 'SHA256SUMS must cover every packaged file and the manifest');
for (const file of manifest.files) assert.ok(checksumMap.has(file.path), 'missing checksum entry: ' + file.path);
assert.ok(checksumMap.has('ryanai-artifact-manifest.json'), 'manifest checksum entry is required');
for (const required of [
  'api/dist/server/server/launcher.js',
  'api/dist/server/server/engineering/studioWorker.js',
  'web/index.html',
  'mcp/mcp-server/http.js',
  'database/prisma/schema.prisma',
  'database/prisma/audiobook/schema.prisma',
  'topology/Dockerfile',
  'topology/Dockerfile.ryanai_artifact',
  'topology/Dockerfile.api',
  'topology/Dockerfile.web',
  'topology/Dockerfile.UI',
  'topology/mcp-server/Dockerfile',
  'topology/Dockerfile.database',
  'topology/Dockerfile.mcp',
  'topology/Dockerfile.studio-worker',
  'topology/Dockerfile.Environment_secrets',
  'topology/Dockerfile.CI',
  'topology/database.yml',
  'topology/certs/supabase/prod-ca-2021.crt',
  'topology/Caddyfile',
  'topology/nginx.conf.template',
  'topology/docker-entrypoint.sh',
  'topology/.github/workflows/docker-build.yml',
  'topology/.github/workflows/docker.yml',
  'topology/.github/workflows/ci.yml',
  'topology/.github/workflows/ci-cd.yml',
  'topology/.github/workflows/supply-chain-provenance.yml',
  'topology/.github/workflows/sbom.yml',
  'topology/docker-compose.yml',
  'topology/stacks/ryanai.stack.json',
  'topology/stacks/ryanai.stack.schema.json',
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
