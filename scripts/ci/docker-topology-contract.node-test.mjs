import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [compose, apiDocker, webDocker, uiDocker, mcpDocker, databaseDocker, studioWorkerDocker, artifactDocker, providerEnvDocker, migrationDocker, dockerWorkflow, containerSecurityWorkflow, dockerBuildWorkflow, stackManifest, netlifyToml] = await Promise.all([
  readFile(new URL("../../docker-compose.yml", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.api", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.web", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.UI", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.mcp", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.database", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.studio-worker", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.ryanai_artifact", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.Environment_secrets", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile", import.meta.url), "utf8"),
  readFile(new URL("../../.github/workflows/docker.yml", import.meta.url), "utf8"),
  readFile(new URL("../../.github/workflows/container-security.yml", import.meta.url), "utf8"),
  readFile(new URL("../../.github/workflows/docker-build.yml", import.meta.url), "utf8"),
  readFile(new URL("../../stacks/ryanai.stack.json", import.meta.url), "utf8"),
  readFile(new URL("../../netlify.toml", import.meta.url), "utf8"),
]);

function serviceBlock(name) {
  const lines = compose.split(/\r?\n/);
  const expectedHeading = "  " + name + ":";
  const start = lines.findIndex((line) => line === expectedHeading);
  assert.notEqual(start, -1, "Compose service " + name + " must exist");
  let end = lines.findIndex((line, index) => index > start && (/^  [A-Za-z0-9_-]+:$/.test(line) || line === "networks:"));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join("\n");
}

test("Compose syntax validation is a required canonical Docker workflow job", () => {
  assert.ok(dockerWorkflow.includes("  compose-config:"));
  assert.ok(dockerWorkflow.includes("name: Validate local Compose configuration"));
  assert.ok(dockerWorkflow.includes("name: Validate Compose configuration with CI-only credentials"));
  assert.ok(dockerWorkflow.includes("docker compose config --quiet"));
  assert.ok(dockerWorkflow.includes("docker compose config --quiet"));
  assert.doesNotMatch(dockerWorkflow, /docker-compose\.local-stores\.yml|optional-stores/);
  assert.ok(dockerWorkflow.includes("docker compose --profile ci-mcp-gateway --profile cloudflare-edge config --quiet"));
  assert.ok(!dockerBuildWorkflow.includes("  compose-config:"), "Compose validation must have one canonical producer");
});

test("API, web, MCP and database services share the private Compose network", () => {
  for (const name of ["api", "web", "mcp-server", "comms", "studio-worker", "postgres", "audiobook-postgres", "mongodb", "redis", "mcp-proxy", "mcpjungle-db", "mcpjungle", "cloudflared"]) {
    assert.match(serviceBlock(name), /networks:\s*\[ryanai-net\]/, name + " must join ryanai-net");
  }
});

test("API and MCP health/delegation endpoints use Compose service DNS", () => {
  const api = serviceBlock("api");
  const mcp = serviceBlock("mcp-server");
  assert.match(api, /RYANAI_MCP_HEALTH_URL:.*http:\/\/mcp-server:8765\/health/);
  assert.match(mcp, /RYANAI_API_HEALTH_URL:.*http:\/\/api:3000\/readyz/);
  assert.match(mcp, /RYANAI_API_BASE_URL:.*http:\/\/api:3000/);
  assert.match(mcp, /api:\s*\n\s*condition: service_healthy/);
});

test("default Compose boots all three databases before API agent readiness", () => {
  const primary = serviceBlock("postgres");
  const audiobook = serviceBlock("audiobook-postgres");
  const documents = serviceBlock("mongodb");
  const api = serviceBlock("api");
  for (const [name, block] of [["postgres", primary], ["audiobook-postgres", audiobook], ["mongodb", documents]]) {
    assert.ok(block.includes("dockerfile: Dockerfile.database"), name + " must use the unified database Dockerfile");
    assert.doesNotMatch(block, /^\s+profiles:/m, name + " must start in the default topology");
    assert.ok(block.includes("healthcheck:"), name + " must have a runtime health check");
  }
  assert.ok(api.includes('RYANAI_REQUIRE_THREE_DATABASES: "true"'));
  assert.ok(api.includes("audiobook-postgres:5432/audiobook"));
  assert.ok(api.includes("@mongodb:27017/"));
  for (const dependency of ["postgres", "audiobook-postgres", "mongodb"]) {
    const block = api.split("    depends_on:")[1]?.split(/\n    [a-z_]+:/)[0] ?? "";
    assert.match(block, new RegExp(dependency + ":\\n\\s+condition: service_healthy"),
      "API must wait for healthy " + dependency);
  }
});
test("every Dockerfile.database build target carries or inherits a native healthcheck", () => {
  const targets = [
    ["supabase-postgres", true], ["postgres", false],
    ["neon-postgres", true], ["audiobook", false],
    ["mongodb", true], ["documents", false],
    ["mcpjungle", true], ["mcp-proxy", true], ["mcpjungle-db", true],
  ];
  for (const [target, declaresHealthcheck] of targets) {
    const stage = databaseDocker.split(new RegExp("FROM [^\\n]+ AS " + target + "\\n"))[1]?.split("\\nFROM ")[0] ?? "";
    assert.ok(stage.length > 0, "database target must exist: " + target);
    if (declaresHealthcheck) assert.match(stage, /^HEALTHCHECK /m, target + " must declare a native healthcheck");
    else {
      const parent = target === "postgres" ? "supabase-postgres" : target === "audiobook" ? "neon-postgres" : "mongodb";
      assert.match(databaseDocker, new RegExp("FROM " + parent + " AS " + target), target + " must inherit its parent target healthcheck");
      const parentStage = databaseDocker.split(new RegExp("FROM [^\\n]+ AS " + parent + "\\n"))[1]?.split("\\nFROM ")[0] ?? "";
      assert.match(parentStage, /^HEALTHCHECK /m, target + " parent must define the inherited healthcheck");
    }
  }
  assert.ok(serviceBlock("mcpjungle").includes("healthcheck:"));
  assert.ok(serviceBlock("mcpjungle").includes("test: [CMD, /mcpjungle, version]"));
  assert.ok(dockerWorkflow.includes("docker compose port mcpjungle 8080") && dockerWorkflow.includes("\"http://${mcpjungle_port}/health\""),
    "CI runner must verify the MCPJungle /health route through the published port");
});

test("Compose builds MCP from its dedicated Dockerfile and keeps database targets in Dockerfile.database", () => {
  assert.match(serviceBlock("mcp-server"), /dockerfile:\s*Dockerfile\.mcp/);
  assert.equal((serviceBlock("mcp-server").match(/^\s+dockerfile:/gm) || []).length, 1, "MCP service must declare exactly one Dockerfile");
  assert.doesNotMatch(serviceBlock("mcp-server"), /Dockerfile\.mcp_server/);
  assert.match(serviceBlock("postgres"), /dockerfile:\s*Dockerfile\.database/);
  assert.match(serviceBlock("audiobook-postgres"), /dockerfile:\s*Dockerfile\.database/);
  assert.match(serviceBlock("mongodb"), /dockerfile:\s*Dockerfile\.database/);
  assert.match(serviceBlock("mcp-proxy"), /dockerfile:\s*Dockerfile\.database/);
  assert.match(serviceBlock("mcpjungle"), /dockerfile:\s*Dockerfile\.database/);
  assert.match(serviceBlock("mcpjungle-db"), /dockerfile:\s*Dockerfile\.database/);
  assert.match(databaseDocker, /FROM pgvector\/pgvector:pg17 AS supabase-postgres/);
  assert.match(databaseDocker, /FROM mongo:9.0 AS mongodb/);
  assert.match(databaseDocker, /AS mcp-proxy/);
});

test("standalone MCP image contains the canonical tool registry and exposes its health endpoint", () => {
  assert.match(mcpDocker, /COPY mcp-server\/package\.json mcp-server\/package-lock\.json/);
  assert.ok(mcpDocker.includes("COPY package.json package-lock.json /app/"));
  assert.ok(mcpDocker.includes("COPY --from=mcp-builder --chown=node:node /app/package.json ./package.json"));
  assert.match(mcpDocker, /canonical-tool-registry\.json/);
  assert.match(mcpDocker, /ryanai\.stack\.json/);
  assert.match(mcpDocker, /EXPOSE 8765/);
  assert.match(mcpDocker, /mcp-server\/http\.js/);
  assert.match(mcpDocker, /USER node/);
  assert.match(apiDocker, /FROM api-runtime AS mcp-server/);
  const stack = JSON.parse(stackManifest);
  assert.equal(stack.services.find((service) => service.name === "mcp-server")?.dockerfile, "Dockerfile.mcp");
  assert.equal(stack.services.find((service) => service.name === "web")?.dockerfile, "Dockerfile.web");
  assert.equal(stack.services.find((service) => service.name === "studio-worker")?.dockerfile, "Dockerfile.studio-worker");
  assert.equal(stack.services.find((service) => service.name === "ui-validation")?.dockerfile, "Dockerfile.UI");
  assert.deepEqual(stack.services.find((service) => service.name === "ui-validation")?.profiles, ["ui-validation"]);
  assert.equal(stack.jobs.find((job) => job.name === "migrate")?.dockerfile, "Dockerfile");
  assert.equal(stack.jobs.find((job) => job.name === "migrate")?.databaseScope, "local-compose-only");
  const audiobookMigration = stack.jobs.find((job) => job.name === "migrate-audiobook");
  assert.equal(audiobookMigration?.dockerfile, "Dockerfile");
  assert.equal(audiobookMigration?.target, "migrate");
  assert.deepEqual(audiobookMigration?.dependsOn, ["audiobook-postgres"]);
  assert.deepEqual(audiobookMigration?.profiles, ["migrations"]);
  for (const store of ["audiobook-postgres", "mongodb"]) {
    assert.equal(stack.services.find((service) => service.name === store)?.profiles, undefined,
      store + " is required by the default three-store API topology");
  }
  for (const dependency of ["audiobook-postgres", "mongodb"]) {
    assert.ok(stack.services.find((service) => service.name === "api")?.dependsOn.includes(dependency));
    assert.ok(stack.services.find((service) => service.name === "comms")?.dependsOn.includes(dependency));
  }
  assert.deepEqual(
    stack.services.map((service) => service.name).sort(),
    ["api", "audiobook-postgres", "cloudflared", "comms", "mcp-proxy", "mcp-server", "mcpjungle", "mcpjungle-db", "mongodb", "postgres", "redis", "studio-worker", "ui-validation", "web"].sort(),
  );
});

test("web image serves static output and routes to the Compose API service", () => {
  const web = serviceBlock("web");
  assert.ok(web.includes("dockerfile: Dockerfile.web"));
  assert.ok(web.includes("API_HOST: api"));
  assert.ok(web.includes("condition: service_healthy"));
  assert.ok(webDocker.includes("COPY --from=web-builder /app/dist /usr/share/nginx/html"));
  assert.ok(webDocker.includes("API_HOST=api"));
  assert.ok(webDocker.includes("API_PORT=3000"));
  assert.ok(webDocker.includes("API_SCHEME=http"));
  assert.ok(webDocker.includes("/health"));
});

test("unified UI Dockerfile validates app components and produces a local runtime image", () => {
  assert.ok(uiDocker.includes("npm run test:ui-awareness-contract"));
  assert.ok(uiDocker.includes("npm run test:server-ui-awareness-boundary"));
  assert.ok(uiDocker.includes("npm run typecheck"));
  assert.ok(uiDocker.includes("npm run build:web"));
  assert.ok(uiDocker.includes('ARG VITE_API_BASE_URL="/api"'));
  assert.ok(uiDocker.includes('ARG VITE_COMMS_BASE_URL="/api/comms"'));
  assert.ok(uiDocker.includes("VITE_API_BASE_URL=$VITE_API_BASE_URL"));
  assert.ok(uiDocker.includes("VITE_COMMS_BASE_URL=$VITE_COMMS_BASE_URL"));
  assert.ok(uiDocker.includes("COPY --from=ui-validation /app/dist /usr/share/nginx/html"));
  assert.ok(uiDocker.includes("RyanAI UI validation runtime"));
  assert.ok(!uiDocker.includes("netlify deploy"));
});

test("migration image carries Prisma and Supabase migration assets without auto-running Supabase SQL", () => {
  const migrateStage = migrationDocker.slice(migrationDocker.indexOf("FROM node:24-alpine AS migrate"));
  assert.ok(migrateStage.includes("COPY prisma ./prisma"));
  assert.ok(migrateStage.includes("COPY supabase/migrations ./supabase/migrations"));
  assert.ok(migrateStage.includes("test -s supabase/migrations/20261108020000_studio_artifact_storage.sql"));
  assert.ok(migrateStage.includes("dist/migrate/db/migrate.js"));
});

test("Studio worker waits for the local Prisma migration job to complete successfully", () => {
  const migration = serviceBlock("migrate");
  const worker = serviceBlock("studio-worker");
  assert.ok(migration.includes("profiles: [migrations, workers]"));
  assert.ok(migration.includes("dockerfile: Dockerfile"));
  assert.ok(migration.includes("target: migrate"));
  assert.ok(migration.includes("postgres:5432/ryanai_db"));
  assert.ok(worker.includes("migrate:"));
  assert.ok(worker.includes("condition: service_completed_successfully"));
  assert.ok(worker.includes("postgres:"));
  assert.ok(worker.includes("condition: service_healthy"));
});

test("Studio worker uses its dedicated Compose runtime image and the full topology build matrix", () => {
  assert.ok(serviceBlock("studio-worker").includes("dockerfile: Dockerfile.studio-worker"));
  assert.ok(studioWorkerDocker.includes("dist/server/server/engineering/studioWorker.js"));
  assert.ok(studioWorkerDocker.includes("HEALTHCHECK NONE"));
  const expectedTopologyImages = [
    "migrate", "api", "api-standalone", "api-mcp", "comms",
    "studio-worker", "studio-worker-standalone", "web", "ui-validation", "postgres",
    "audiobook", "documents", "mcpjungle", "mcp-proxy", "mcpjungle-db", "mcp-server",
    "mcp-server-compat", "ci-toolchain", "artifact-packager",
  ];
  for (const workflow of [dockerWorkflow, dockerBuildWorkflow]) {
    const images = [...workflow.matchAll(/^\s+- image: ([a-z0-9-]+)/gm)].map((match) => match[1]);
    assert.deepEqual(images, expectedTopologyImages, "canonical Docker workflows must build every topology image target");
  }
  const securityImages = [...containerSecurityWorkflow.matchAll(/^\s+- image: ([a-z0-9-]+)/gm)].map((match) => match[1]);
  assert.deepEqual(securityImages, ["api", "web"], "container security scan retains the focused API/web matrix");
});
test("unified UI image has a profile-gated runtime wired to the healthy API", () => {
  const ui = serviceBlock("ui-validation");
  assert.ok(ui.includes("dockerfile: Dockerfile.UI"));
  assert.ok(ui.includes("target: ui"));
  assert.ok(ui.includes("condition: service_healthy"));
  assert.ok(ui.includes("127.0.0.1:"));
  assert.ok(uiDocker.includes("RUN npm run db:generate"));
  assert.ok(uiDocker.includes("npm run typecheck"));
  assert.ok(uiDocker.includes("npm run build:web"));
  assert.ok(uiDocker.includes("EXPOSE 8080"));
  assert.ok(uiDocker.includes("HEALTHCHECK"));
});
test("web image serves static output and routes to the private Compose API service", () => {
  const web = serviceBlock("web");
  assert.ok(web.includes("dockerfile: Dockerfile.web"));
  assert.ok(web.includes("API_HOST: api"));
  assert.ok(web.includes("condition: service_healthy"));
  assert.ok(webDocker.includes("COPY --from=web-builder /app/dist /usr/share/nginx/html"));
  assert.ok(webDocker.includes("API_HOST=api"));
  assert.ok(webDocker.includes("API_PORT=3000"));
  assert.ok(webDocker.includes("API_SCHEME=http"));
});

test("migration image carries Prisma and Supabase migration assets without auto-running Supabase SQL", () => {
  assert.ok(migrationDocker.includes("COPY prisma ./prisma"));
  assert.ok(migrationDocker.includes("COPY supabase/migrations ./supabase/migrations"));
  assert.ok(migrationDocker.includes("test -s supabase/migrations/20261108020000_studio_artifact_storage.sql"));
  assert.ok(migrationDocker.includes("dist/migrate/db/migrate.js"));
});

test("API Docker images carry the provider defaults from Dockerfile.Environment_secrets without baking credentials", () => {
  const providerDefaults = [
    'PRIMARY_REASONING_PROVIDER="nvidia"',
    'SECONDARY_REASONING_PROVIDER="qwen"',
    'LOGIC_REASONING_PROVIDER="openai"',
    'NVIDIA_API_ENDPOINT="https://integrate.api.nvidia.com/v1"',
    'NVIDIA_MODEL="nvidia/nemotron-3-ultra-550b-a55b"',
    'QWEN_API_ENDPOINT="https://api.together.xyz/v1"',
    'QWEN_MODEL="Qwen/Qwen3-235B-A22B-Instruct-2507-tput"',
    'LOGIC_API_ENDPOINT="https://api.openai.com/v1"',
    'LOGIC_REASONING_MODEL="gpt-4o-mini"',
    'RYANAI_INFERENCE_MODE="cloud"',
    'OLLAMA_BASE_URL="http://host.docker.internal:11434/v1"',
    'OLLAMA_URL="http://host.docker.internal:11434/v1"',
    'OLLAMA_MODEL="qwen2.5:1.5b"',
    'GIGACHAT_API_ENDPOINT="https://api.giga.chat/v1"',
    'GIGACHAT_SCOPE="GIGACHAT_API_PERS"',
    'GIGACHAT_MODEL="GigaChat"',
    'GIGACHAT_EVAL_APPROVED="false"',
  ];
  for (const value of providerDefaults) {
    assert.ok(providerEnvDocker.includes(value), 'provider overlay must define ' + value);
    assert.ok(apiDocker.includes(value), 'standalone API image must carry ' + value);
    assert.ok(migrationDocker.includes(value), 'root API image must carry ' + value);
  }
  for (const key of [
    'NVIDIA_API_KEY', 'QWEN_API_KEY', 'TOGETHER_API_KEY', 'OPENROUTER_API_KEY',
    'DASHSCOPE_API_KEY', 'LOGIC_API_KEY', 'OPENAI_API_KEY', 'GIGACHAT_AUTH_KEY', 'OLLAMA_AUTH_TOKEN',
  ]) {
    assert.match(providerEnvDocker, new RegExp(key + '=""'));
    assert.match(apiDocker, new RegExp(key + '=""'));
    assert.match(migrationDocker, new RegExp(key + '=""'));
  }
  assert.doesNotMatch(databaseDocker, /(?:NVIDIA|QWEN|OPENAI|GIGACHAT)_API_KEY/,
    'database-only images must not inherit AI provider credentials');
});

test("RyanAI artifact Dockerfile retains its canonical bundle inputs and has a dedicated non-publishing export job", () => {
  for (const item of [
    "COPY --from=api-builder /app/dist/server /bundle/api/dist/server",
    "COPY --from=web-builder /app/dist /bundle/web",
    "COPY Dockerfile.UI /bundle/topology/Dockerfile.UI",
    "COPY prisma /bundle/database/prisma",
    "COPY supabase/migrations /bundle/database/supabase/migrations",
    "COPY docker-compose.yml /bundle/topology/docker-compose.yml",
    "COPY netlify.toml /bundle/topology/netlify.toml",
    "FROM scratch AS artifact-export",
    "COPY --from=artifact-packager /bundle/ /ryanai-artifact-bundle/",
  ]) assert.ok(artifactDocker.includes(item), "artifact exporter must include " + item);
  assert.equal(artifactDocker.split("COPY Caddyfile /bundle/topology/Caddyfile").length - 1, 1);
  assert.ok(providerEnvDocker.includes("PRIMARY_REASONING_PROVIDER="));
  assert.ok(providerEnvDocker.includes('GIGACHAT_AUTH_KEY=""'));
  assert.ok(providerEnvDocker.includes('OLLAMA_AUTH_TOKEN=""'));
  for (const workflow of [dockerWorkflow, containerSecurityWorkflow, dockerBuildWorkflow]) {
    assert.ok(!workflow.includes("push: true"), "Docker CI must never publish images");
  }
  assert.ok(dockerWorkflow.includes("  artifact-bundle:"), "canonical Docker CI must export the verified topology bundle");
  assert.ok(dockerWorkflow.includes("file: Dockerfile.ryanai_artifact"));
  assert.ok(dockerWorkflow.includes("target: artifact-export"));
  assert.ok(dockerWorkflow.includes("node scripts/validate-ryanai-artifact-bundle.mjs"));
});

test("Docker CI validates the complete topology without publishing images", () => {
  const expectedTopologyImages = [
    "migrate", "api", "api-standalone", "api-mcp", "comms",
    "studio-worker", "studio-worker-standalone", "web", "ui-validation", "postgres",
    "audiobook", "documents", "mcpjungle", "mcp-proxy", "mcpjungle-db", "mcp-server",
    "mcp-server-compat", "ci-toolchain", "artifact-packager",
  ];
  for (const workflow of [dockerWorkflow, dockerBuildWorkflow]) {
    const images = [...workflow.matchAll(/^\s+- image: ([a-z0-9-]+)/gm)].map((match) => match[1]);
    assert.deepEqual(images, expectedTopologyImages);
    assert.ok(workflow.includes("push: false"));
    assert.ok(!workflow.includes("push: true"));
  }
  const securityImages = [...containerSecurityWorkflow.matchAll(/^\s+- image: ([a-z0-9-]+)/gm)].map((match) => match[1]);
  assert.deepEqual(securityImages, ["api", "web"]);
  assert.ok(containerSecurityWorkflow.includes("outputs: type=docker,dest=/tmp/ryanai-${{ matrix.image }}.tar"));
  assert.ok(!containerSecurityWorkflow.includes("push: true"));
});

test("container security scans pass the complete same-origin web build configuration", () => {
  assert.ok(containerSecurityWorkflow.includes("VITE_APP_ENV=staging"));
  assert.ok(containerSecurityWorkflow.includes("VITE_API_BASE_URL=/api"));
  assert.ok(containerSecurityWorkflow.includes("VITE_COMMS_BASE_URL=/api/comms"));
  assert.ok(containerSecurityWorkflow.includes("VITE_SUPABASE_URL=https://ryanai-ci.supabase.invalid"));
  assert.ok(containerSecurityWorkflow.includes("VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ci_placeholder"));
  assert.ok(containerSecurityWorkflow.includes("VITE_SUPABASE_ANON_KEY=sb_publishable_ci_placeholder"));
  assert.ok(!containerSecurityWorkflow.includes("push: true"), "container security scans must never publish images");
});

test("Docker and Compose web builds mirror Netlify's same-origin production contract", () => {
  const web = serviceBlock("web");
  for (const docker of [migrationDocker, webDocker]) {
    assert.ok(docker.includes('ARG VITE_API_BASE_URL="/api"'));
    assert.ok(docker.includes('ARG VITE_COMMS_BASE_URL="/api/comms"'));
    assert.ok(docker.includes("VITE_API_BASE_URL=$VITE_API_BASE_URL"));
    assert.ok(docker.includes("VITE_COMMS_BASE_URL=$VITE_COMMS_BASE_URL"));
  }
  assert.ok(web.includes('VITE_API_BASE_URL: ${VITE_API_BASE_URL:-/api}'));
  assert.ok(web.includes('VITE_COMMS_BASE_URL: ${VITE_COMMS_BASE_URL:-/api/comms}'));
  assert.ok(web.includes('VITE_APP_ENV: ${VITE_APP_ENV:-production}'));
  assert.ok(compose.includes('RYANAI_NETLIFY_SERVER: "false"'));
  assert.ok(netlifyToml.includes('VITE_API_BASE_URL = "/api"'));
  assert.ok(netlifyToml.includes('VITE_COMMS_BASE_URL = "/api/comms"'));
  assert.ok(artifactDocker.includes('ARG VITE_API_BASE_URL=/api'));
  assert.ok(artifactDocker.includes('ARG VITE_COMMS_BASE_URL=/api/comms'));
  assert.ok(!artifactDocker.includes('https://api.ryanai.invalid'));
  assert.ok(!artifactDocker.includes('https://comms.ryanai.invalid'));
});

test("the Netlify production three-store readiness contract is represented by default Compose", () => {
  assert.ok(serviceBlock("api").includes('RYANAI_REQUIRE_THREE_DATABASES: "true"'));
  assert.ok(serviceBlock("api").includes('AUDIOBOOK_DATABASE_URL: postgresql://audiobook:'));
  assert.ok(serviceBlock("api").includes('MONGODB_URI: mongodb://'));
  assert.ok(serviceBlock("api").includes('audiobook-postgres:5432/audiobook'));
  assert.ok(serviceBlock("api").includes('@mongodb:27017/'));
  assert.doesNotMatch(dockerWorkflow, /docker-compose\.local-stores\.yml|optional-stores/);
});
