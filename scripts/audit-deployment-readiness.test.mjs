import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const auditScript = fileURLToPath(new URL("./audit-deployment-readiness.mjs", import.meta.url));

test("deployment readiness reports exactly Render, Railway, and Netlify", () => {
  const result = spawnSync(process.execPath, [auditScript], {
    encoding: "utf8",
    env: {
      ...process.env,
      RENDER_STAGING_DEPLOY_ENABLED: "false",
      RAILWAY_STAGING_DEPLOY_ENABLED: "false",
      NETLIFY_DEPLOY_ENABLED: "false",
    },
  });

  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split(/\r?\n/);
  for (const name of ["Render", "Railway", "Netlify"]) {
    assert.equal(
      lines.filter((line) => line.includes(` | ${name} | `)).length,
      1,
      `${name} must appear exactly once`,
    );
  }
  for (const removed of ["AWS ECS staging", "Azure AKS staging", "Datadog Synthetics"]) {
    assert.equal(
      lines.filter((line) => line.includes(` | ${removed} | `)).length,
      0,
      `${removed} must not be treated as a RyanAI deployment provider`,
    );
  }
});
