import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [compose, apiDocker, mcpDocker, databaseDocker, studioWorkerDocker, dockerWorkflow, containerSecurityWorkflow, dockerBuildWorkflow, stackManifest] = await Promise.all([
  readFile(new URL("../../docker-compose.yml", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.api", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.mcp", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.database", import.meta.url), "utf8"),
  readFile(new URL("../../Dockerfile.studio-worker", import.meta.url), "utf8"),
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

test("API, web, MCP and database services share the private Compose network", () => {
  for (const name of ["api", "web", "mcp-server", "postgres", "audiobook-postgres", "mongodb", "redis"]) {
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
});

test("Studio worker uses its dedicated image across Compose, build and security matrices", () => {
  assert.match(serviceBlock("studio-worker"), /dockerfile:\\s*Dockerfile\\.studio-worker/);
  assert.doesNotMatch(serviceBlock("studio-worker"), /Dockerfile\\.api/);
  assert.match(studioWorkerDocker, /dist\\/server\\/server\\/engineering\\/studioWorker\\.js/);
  assert.match(studioWorkerDocker, /HEALTHCHECK NONE/);
  assert.match(dockerWorkflow, /- image: studio-worker\\n\\s+file: Dockerfile\\.studio-worker/);
  assert.match(containerSecurityWorkflow, /- image: studio-worker\\n\\s+file: Dockerfile\\.studio-worker/);
  assert.match(dockerBuildWorkflow, /- image: studio-worker\\n\\s+file: Dockerfile\\.studio-worker/);
});

test("Docker CI build and publish matrices use the standalone MCP Dockerfile", () => {
  assert.equal((dockerWorkflow.match(/file: Dockerfile\.mcp/g) || []).length, 2);
  assert.match(containerSecurityWorkflow, /- image: mcp\n\s+file: Dockerfile\.mcp\n\s+target: mcp-server/);
  assert.match(dockerBuildWorkflow, /- image: mcp-server\n\s+file: Dockerfile\.mcp\n\s+target: mcp-server/);
  assert.match(dockerWorkflow, /- image: database\n\s+file: Dockerfile\.database/);
  assert.match(dockerWorkflow, /- image: mcpjungle\n\s+file: Dockerfile\.database/);
});
