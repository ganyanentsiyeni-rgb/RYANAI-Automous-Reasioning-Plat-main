import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [bundleArg, outputArg] = process.argv.slice(2);
if (!bundleArg || !outputArg) throw new Error('usage: create-ryanai-artifact-manifest.mjs <bundle-dir> <output-dir>');

const bundle = path.resolve(bundleArg);
const output = path.resolve(outputArg);
const sourceSha = process.env.RYANAI_SOURCE_SHA ?? 'local-unverified';
const exactSha = /^[0-9a-f]{40}$/.test(sourceSha);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const requiredFiles = [
  'api/dist/server/server/launcher.js',
  'api/dist/server/server/engineering/studioWorker.js',
  'api/dist/app/routes.json',
  'api/dist/models/catalog.json',
  'web/index.html',
  'mcp/mcp-server/http.js',
  'database/prisma/schema.prisma',
  'database/prisma/migrations/migration_lock.toml',
  'database/prisma/audiobook/schema.prisma',
  'database/prisma/audiobook/migrations/migration_lock.toml',
  'database/supabase/migrations/20260908093451_create_profile_and_conversations.sql',
  'topology/Dockerfile',
  'topology/Dockerfile.ryanai_artifact',
  'topology/Dockerfile.api',
  'topology/Dockerfile.web',
  'topology/Dockerfile.UI',
  'topology/Dockerfile.database',
  'topology/Dockerfile.mcp',
  'topology/Dockerfile.studio-worker',
  'topology/Dockerfile.Environment_secrets',
  'topology/Dockerfile.CI',
  'topology/mcp-server/Dockerfile',
  'topology/workflows-ryanai/Dockerfile',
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
  'governance/docs/architecture/RYANAI_CANONICAL_TOPOLOGY.md',
  'governance/docs/architecture/TOPOLOGY_INTEGRATION_BACKLOG.md',
  'governance/docs/governance/DATA_PROTECTION_AND_DR_POLICY.md',
  'governance/docs/governance/INCIDENT_RESPONSE_RUNBOOK.md',
  'governance/docs/security/WORKLOAD_IDENTITY_REGISTRY.md',
  'governance/docs/studio/NATIVE_CORE.md',
  'governance/docs/studio/WORKER_SERVICE.md',
  'governance/RYANAI_ARTIFACT_REGISTER.md',
  'governance/CI-CD_githubworkflows.md',
  'governance/config/providers/provider-certification-matrix.yaml',
  'governance/policies/rego/ryanai_zero_trust.rego',
];

async function walk(directory, prefix = '') {
  const result = [];
  for (const entry of (await readdir(directory)).sort()) {
    if (entry === 'ryanai-artifact-manifest.json' || entry === 'SHA256SUMS') continue;
    const absolute = path.join(directory, entry);
    const relative = prefix ? prefix + '/' + entry : entry;
    const stat = await lstat(absolute);
    if (stat.isSymbolicLink()) throw new Error('Artifact bundle cannot contain symlinks: ' + relative);
    if (stat.isDirectory()) result.push(...await walk(absolute, relative));
    else if (stat.isFile()) {
      const bytes = await readFile(absolute);
      result.push({ path: relative, size_bytes: bytes.length, sha256: digest(bytes) });
    } else {
      throw new Error('Unsupported artifact filesystem entry: ' + relative);
    }
  }
  return result;
}

const files = await walk(bundle);
const fileSet = new Set(files.map((file) => file.path));
for (const required of requiredFiles) {
  if (!fileSet.has(required)) throw new Error('Required RyanAI artifact is missing: ' + required);
}
const primaryMigrations = files.filter((file) => /^database\/prisma\/migrations\/[^/]+\/migration\.sql$/.test(file.path));
const audiobookMigrations = files.filter((file) => /^database\/prisma\/audiobook\/migrations\/[^/]+\/migration\.sql$/.test(file.path));
const supabaseMigrations = files.filter((file) => /^database\/supabase\/migrations\/[^/]+\.sql$/.test(file.path));
if (!primaryMigrations.length || !audiobookMigrations.length || !supabaseMigrations.length) {
  throw new Error('All three committed migration chains must be present in the artifact bundle.');
}

const stackManifest = JSON.parse(await readFile(path.join(bundle, 'topology/stacks/ryanai.stack.json'), 'utf8'));
const composeServiceNames = stackManifest.services.map((service) => service.name).sort();
const composeJobNames = stackManifest.jobs.map((job) => job.name).sort();
const requiredMigrationJobs = ['migrate', 'migrate-audiobook'];
const migrationJobs = requiredMigrationJobs.map((name) => {
  const job = stackManifest.jobs.find((candidate) => candidate.name === name);
  if (!job) throw new Error('Required local migration job is missing from the packaged stack: ' + name);
  if (
    job.executionPolicy !== 'profile-gated-one-shot' ||
    job.databaseScope !== 'local-compose-only' ||
    job.migrationPolicy !== 'local-compose-only-explicit-profile'
  ) {
    throw new Error('The packaged migration job must remain an explicit local Compose-only one-shot: ' + name);
  }
  return {
    name: job.name,
    execution_policy: job.executionPolicy,
    database_scope: job.databaseScope,
    migration_policy: job.migrationPolicy,
    depends_on: job.dependsOn,
    profiles: job.profiles,
    execution: 'not-run-by-artifact-export',
  };
});
const migrationJob = migrationJobs.find((job) => job.name === 'migrate');
if (!composeServiceNames.length || requiredMigrationJobs.some((name) => !composeJobNames.includes(name))) {
  throw new Error('The complete Compose service inventory and both local migration jobs must be included in the artifact bundle.');
}

const dockerBuildTargets = [
  {
    "name": "migrate",
    "dockerfile": "Dockerfile",
    "target": "migrate",
    "build": "matrix",
    "execution": "explicit-only",
    "publish": false
  },
  {
    "name": "api",
    "dockerfile": "Dockerfile.api",
    "target": "api",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "api-standalone",
    "dockerfile": "Dockerfile.api",
    "target": "default-api",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "api-mcp",
    "dockerfile": "Dockerfile.api",
    "target": "mcp-server",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "comms",
    "dockerfile": "Dockerfile.api",
    "target": "comms",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "studio-worker",
    "dockerfile": "Dockerfile.studio-worker",
    "target": "studio-worker",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "studio-worker-standalone",
    "dockerfile": "Dockerfile.studio-worker",
    "target": "studio-worker",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "web",
    "dockerfile": "Dockerfile.web",
    "target": "web",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "ui-validation",
    "dockerfile": "Dockerfile.UI",
    "target": "ui",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "postgres",
    "dockerfile": "Dockerfile.database",
    "target": "supabase-postgres",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "audiobook",
    "dockerfile": "Dockerfile.database",
    "target": "neon-postgres",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "documents",
    "dockerfile": "Dockerfile.database",
    "target": "mongodb",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "mcpjungle",
    "dockerfile": "Dockerfile.database",
    "target": "mcpjungle",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "mcp-proxy",
    "dockerfile": "Dockerfile.database",
    "target": "mcp-proxy",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "mcpjungle-db",
    "dockerfile": "Dockerfile.database",
    "target": "mcpjungle-db",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "mcp-server",
    "dockerfile": "Dockerfile.mcp",
    "target": "mcp-server",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "mcp-server-compat",
    "dockerfile": "mcp-server/Dockerfile",
    "target": "mcp-server-compat",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "workflows-service",
    "dockerfile": "Dockerfile",
    "target": "runner",
    "context": "workflows-ryanai",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "ci-toolchain",
    "dockerfile": "Dockerfile.CI",
    "target": "ci-toolchain",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "artifact-packager",
    "dockerfile": "Dockerfile.ryanai_artifact",
    "target": "artifact-packager",
    "build": "matrix",
    "publish": false
  },
  {
    "name": "artifact-export",
    "dockerfile": "Dockerfile.ryanai_artifact",
    "target": "artifact-export",
    "build": "artifact-bundle",
    "publish": false
  }
];

const componentPrefixes = {
  api: ['api/'],
  web: ['web/'],
  mcp: ['mcp/'],
  comms: ['api/dist/server/server/launcher.js'],
  studio_worker: ['api/dist/server/server/engineering/studioWorker.js'],
  primary_database_migrations: ['database/prisma/migrations/'],
  audiobook_database_migrations: ['database/prisma/audiobook/'],
  supabase_sql_migrations: ['database/supabase/migrations/'],
  topology: ['topology/'],
  supply_chain: ['topology/.github/workflows/supply-chain-provenance.yml', 'topology/.github/workflows/sbom.yml'],
  identity_and_policy: ['governance/policies/', 'governance/docs/security/'],
  privacy_and_incident: ['governance/docs/governance/'],
  governance: ['governance/'],
};
const components = Object.fromEntries(Object.entries(componentPrefixes).map(([name, prefixes]) => {
  const selected = files.filter((file) => prefixes.some((prefix) => file.path.startsWith(prefix)));
  return [name, {
    file_count: selected.length,
    total_bytes: selected.reduce((sum, file) => sum + file.size_bytes, 0),
  }];
}));

components.docker_build_targets = { file_count: dockerBuildTargets.length, total_bytes: 0 };

const manifest = {
  schema_version: 'ryanai.artifact-bundle/v1',
  artifact_type: 'ryanai-topology-ci-artifact-bundle',
  source: {
    repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
    commit_sha: exactSha ? sourceSha : null,
    provenance_status: exactSha ? 'exact-source-sha' : 'local-unverified',
  },
  topology: {
    frontend: 'Vite static web CI artifact; reserved .invalid endpoints, rebuild with approved production values before deployment',
    api: 'Dockerfile.api build output; host selection remains pending',
    comms: 'Dockerfile.api comms target; RyanAI-only and human approval gated',
    mcp: 'Dockerfile.mcp standalone HTTP runtime',
    studio_worker: 'Dockerfile.studio-worker runtime',
    provider_environment_overlay: 'Dockerfile.Environment_secrets; runtime-only provider defaults; credentials injected through protected runtime secret storage',
    databases: ['Supabase PostgreSQL/pgvector', 'Audiobook PostgreSQL', 'MongoDB documents', 'Redis ephemeral coordination'],
    compose_service_names: composeServiceNames,
    compose_job_names: composeJobNames,
    migration_job: {
      execution_policy: migrationJob.execution_policy,
      database_scope: migrationJob.database_scope,
      migration_policy: migrationJob.migration_policy,
      execution: migrationJob.execution,
    },
    migration_jobs: migrationJobs,
  },
  web_build_config: { endpoint_policy: 'reserved-invalid-placeholders', production_deployable: false },
  database_migrations: {
    primary_prisma_count: primaryMigrations.length,
    audiobook_prisma_count: audiobookMigrations.length,
    supabase_sql_count: supabaseMigrations.length,
    policy: 'packaged-only-not-applied',
    hosted_data_mutated: false,
    migration_execution: 'not-run',
  },
  components,
  docker_build_targets: dockerBuildTargets,
  file_count: files.length,
  total_bytes: files.reduce((sum, file) => sum + file.size_bytes, 0),
  files,
};

await mkdir(output, { recursive: true });
const manifestPath = path.join(bundle, 'ryanai-artifact-manifest.json');
const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
await writeFile(manifestPath, manifestBytes);
const checksums = [...files, {
  path: 'ryanai-artifact-manifest.json',
  size_bytes: manifestBytes.length,
  sha256: digest(manifestBytes),
}].sort((a, b) => a.path.localeCompare(b.path));
await writeFile(path.join(bundle, 'SHA256SUMS'), checksums.map((file) => file.sha256 + '  ' + file.path).join('\n') + '\n');
await writeFile(path.join(output, 'bundle-ready.txt'), 'RyanAI artifact bundle created. Database migrations are packaged only; no migration was applied.\n');
