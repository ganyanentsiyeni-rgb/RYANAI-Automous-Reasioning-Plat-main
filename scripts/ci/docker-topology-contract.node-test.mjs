import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [compose, apiDocker, webDocker, mcpDocker, databaseDocker, studioWorkerDocker, artifactDocker, providerEnvDocker, migrationDocker, dockerWorkflow, containerSecurityWorkflow, dockerBuildWorkflow, stackManifest] = await Promise.all([
  readFile(new URL("../../docker-compose.yml", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.api", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.web", import.meta.url), "utf8"),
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
  assert.ok(dockerWorkflow.includes("name: Validate Docker Compose configuration"));
  assert.ok(dockerWorkflow.includes("docker compose config --quiet"));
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
  assert.match(databaseDocker, /FROM pgvector\/pgvector:pg16 AS supabase-postgres/);
  assert.match(databaseDocker, /FROM mongo:9 AS mongodb/);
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
  assert.equal(stack.jobs.find((job) => job.name === "migrate")?.dockerfile, "Dockerfile");
  assert.equal(stack.jobs.find((job) => job.name === "migrate")?.databaseScope, "local-compose-only");
  assert.deepEqual(
    stack.services.map((service) => service.name).sort(),
    ["api", "audiobook-postgres", "cloudflared", "comms", "mcp-proxy", "mcp-server", "mcpjungle", "mcpjungle-db", "mongodb", "postgres", "redis", "studio-worker", "web"].sort(),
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

test("Studio worker uses its dedicated runtime image across Compose, build and security matrices", () => {
  assert.ok(serviceBlock("studio-worker").includes("dockerfile: Dockerfile.studio-worker"));
  assert.ok(!serviceBlock("studio-worker").includes("Dockerfile.ryanai_artifact"));
  assert.ok(!serviceBlock("studio-worker").includes("Dockerfile.api"));
  assert.ok(studioWorkerDocker.includes("dist/server/server/engineering/studioWorker.js"));
  assert.ok(studioWorkerDocker.includes("HEALTHCHECK NONE"));
  for (const workflow of [dockerWorkflow, containerSecurityWorkflow, dockerBuildWorkflow]) {
    const canonicalWorker = workflow.split("- image: studio-worker\n")[1]?.split(/\n\s*- image: /)[0] ?? "";
    assert.ok(canonicalWorker.includes("file: Dockerfile.studio-worker"));
    assert.ok(canonicalWorker.includes("target: studio-worker"));
  }
  const buildPr = dockerWorkflow.split("  build-pr:")[1]?.split("\n  artifact-bundle:")[0] ?? "";
  assert.match(buildPr, /- image: studio-worker\n\s+file: Dockerfile\.studio-worker\n\s+target: studio-worker/);
  assert.match(buildPr, /- image: studio-worker-standalone\n\s+file: Dockerfile\.studio-worker\n\s+target: studio-worker/);
  assert.equal((buildPr.match(/file: Dockerfile\.studio-worker/g) || []).length, 2, "both canonical Studio Worker build targets must be covered in the active PR matrix");
  for (const workflow of [containerSecurityWorkflow, dockerBuildWorkflow]) {
    assert.ok(workflow.includes("- image: studio-worker-standalone"));
    assert.ok(workflow.includes("file: Dockerfile.studio-worker"));
  }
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

test("Studio worker uses its dedicated runtime image and waits for local Prisma migrations", () => {
  const migration = serviceBlock("migrate");
  const worker = serviceBlock("studio-worker");
  assert.ok(migration.includes("profiles: [migrations, workers]"));
  assert.ok(migration.includes("target: migrate"));
  assert.ok(migration.includes("postgres:5432/ryanai_db"));
  assert.ok(worker.includes("dockerfile: Dockerfile.studio-worker"));
  assert.ok(worker.includes("migrate:"));
  assert.ok(worker.includes("condition: service_completed_successfully"));
  assert.ok(worker.includes("postgres:"));
  assert.ok(worker.includes("condition: service_healthy"));
  assert.ok(studioWorkerDocker.includes("dist/server/server/engineering/studioWorker.js"));
  assert.ok(studioWorkerDocker.includes("HEALTHCHECK NONE"));
  const buildPr = dockerWorkflow.split("  build-pr:")[1]?.split("\n  artifact-bundle:")[0] ?? "";
  assert.match(buildPr, /- image: studio-worker\n\s+file: Dockerfile\.studio-worker\n\s+target: studio-worker/);
  assert.equal((buildPr.match(/file: Dockerfile\.studio-worker/g) || []).length, 1, "Dockerfile.studio-worker must build once in the PR matrix");
  for (const workflow of [containerSecurityWorkflow, dockerBuildWorkflow]) {
    assert.ok(workflow.includes("- image: studio-worker-standalone"));
    assert.ok(workflow.includes("file: Dockerfile.studio-worker"));
  }
});

test("RyanAI release artifact exporter includes API, web, MCP, all migrations and topology", () => {
  for (const item of [
    "COPY --from=api-builder /app/dist/server /bundle/api/dist/server",
    "COPY --from=web-builder /app/dist /bundle/web",
    "COPY --from=mcp-builder /app/mcp-server/http.js /bundle/mcp/mcp-server/http.js",
    "COPY prisma /bundle/database/prisma",
    "COPY supabase/migrations /bundle/database/supabase/migrations",
    "COPY Dockerfile.database /bundle/topology/Dockerfile.database",
    "COPY Dockerfile.studio-worker /bundle/topology/Dockerfile.studio-worker",
    "COPY Dockerfile.CI /bundle/topology/Dockerfile.CI",
    "COPY Dockerfile.Environment_secrets /bundle/topology/Dockerfile.Environment_secrets",
    "COPY scripts/create-ryanai-artifact-manifest.mjs /usr/local/bin/create-ryanai-artifact-manifest.mjs",
    "RUN node /usr/local/bin/create-ryanai-artifact-manifest.mjs /bundle /out",
    "COPY docker-compose.yml /bundle/topology/docker-compose.yml",
    "COPY netlify.toml /bundle/topology/netlify.toml",
    "COPY Caddyfile /bundle/topology/Caddyfile",
    "FROM scratch AS artifact-export",
    "COPY --from=artifact-packager /bundle/ /ryanai-artifact-bundle/",
    "COPY --from=artifact-packager /out/bundle-ready.txt /bundle-ready.txt",
  ]) assert.ok(artifactDocker.includes(item), "artifact exporter must include " + item);
  assert.equal((artifactDocker.match(/COPY Caddyfile \/bundle\/topology\/Caddyfile/g) || []).length, 1, "Caddy topology copy must appear exactly once");
  assert.ok(dockerBuildWorkflow.includes("file: Dockerfile.ryanai_artifact"));
  assert.ok(dockerBuildWorkflow.includes("target: artifact-export"));
  assert.ok(dockerBuildWorkflow.includes("push: false"));
  assert.ok(dockerBuildWorkflow.includes("outputs: type=local,dest=/tmp/ryanai-artifact-export"));
  assert.equal((artifactDocker.match(/COPY Caddyfile \/bundle\/topology\/Caddyfile/g) || []).length, 1, "Caddyfile must be packaged exactly once");
  assert.ok(providerEnvDocker.includes("PRIMARY_REASONING_PROVIDER="));
  assert.ok(providerEnvDocker.includes("GIGACHAT_AUTH_KEY=\"\""));
  assert.ok(providerEnvDocker.includes("OLLAMA_AUTH_TOKEN=\"\""));
  assert.ok(!providerEnvDocker.includes("Render"));
  assert.ok(!providerEnvDocker.includes("Railway"));
  assert.ok(dockerWorkflow.includes("file: Dockerfile.ryanai_artifact"));
  assert.ok(dockerWorkflow.includes("target: artifact-export"));
  assert.ok(dockerWorkflow.includes("Upload immutable exact-SHA artifact bundle"));
  assert.ok(!dockerBuildWorkflow.includes("artifact-bundle:"), "Docker image validation must not export a duplicate artifact bundle");
});

test("Docker CI build and publish matrices use the standalone MCP Dockerfile", () => {
  assert.equal((dockerWorkflow.match(/file: Dockerfile\.mcp/g) || []).length, 2);
  assert.match(containerSecurityWorkflow, /- image: mcp\n\s+file: Dockerfile\.mcp\n\s+target: mcp-server/);
  assert.match(dockerBuildWorkflow, /- image: mcp-server\n\s+file: Dockerfile\.mcp\n\s+target: mcp-server/);
  assert.match(dockerWorkflow, /- image: database\n\s+file: Dockerfile\.database/);
  assert.match(dockerWorkflow, /- image: mcpjungle\n\s+file: Dockerfile\.database/);
});
