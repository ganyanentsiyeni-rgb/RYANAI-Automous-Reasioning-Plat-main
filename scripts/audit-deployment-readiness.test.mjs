import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const auditScript = fileURLToPath(new URL("./audit-deployment-readiness.mjs", import.meta.url));

test("deployment readiness reports only the authorized Netlify target", () => {
  const result = spawnSync(process.execPath, [auditScript], {
    encoding: "utf8",
    env: {
      ...process.env,
      RENDER_STAGING_DEPLOY_ENABLED: "true",
      RAILWAY_STAGING_DEPLOY_ENABLED: "true",
      VERCEL_DEPLOY_ENABLED: "true",
      NETLIFY_DEPLOY_ENABLED: "false",
    },
  });

  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split(/\\r?\\n/);
  assert.equal(
    lines.filter((line) => line.includes(" | Netlify | ")).length,
    1,
    "Netlify must appear exactly once",
  );
  for (const excluded of ["Render", "Railway", "Vercel"]) {
    assert.equal(
      lines.some((line) => line.includes(` | ${excluded} | `)),
      false,
      `${excluded} must never appear as an active deployment target`,
    );
  }
  assert.match(result.stdout, /DISABLED \\| DEFAULT \\| Netlify/);
  assert.match(result.stdout, /No deployments were triggered\\./);
});
