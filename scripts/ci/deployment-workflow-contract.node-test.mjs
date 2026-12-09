import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(".github/workflows/deploy-platforms.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const ciCd = readFileSync(".github/workflows/ci-cd.yml", "utf8");
const requiredExternalStatuses = JSON.parse(readFileSync("scripts/ci/required-release-status-contexts.json", "utf8"));

function jobBlock(job) {
  const start = deploy.indexOf("\n  " + job + ":");
  assert.notEqual(start, -1, "missing job: " + job);
  const remainder = deploy.slice(start + 1);
  const nextTopLevelJob = remainder.match(/\n(?=  [A-Za-z0-9_-]+:\s*$)/m);
  return nextTopLevelJob ? remainder.slice(0, nextTopLevelJob.index) : remainder;
}

test("Push Deploy is an explicit manual action pinned to an exact main SHA", () => {
  assert.ok(deploy.includes("workflow_dispatch:"));
  assert.ok(deploy.includes("inputs.push_deploy == 'PUSH DEPLOY'"));
  assert.ok(deploy.includes("github.ref == 'refs/heads/main'"));
  assert.ok(deploy.includes("github.sha == inputs.commit_sha"));
  assert.ok(deploy.includes("Require exact current main SHA"));
});

test("the shared exact-SHA gate precedes the manifest and Netlify deployment", () => {
  assert.ok(deploy.includes("uses: ./.github/workflows/ci-cd.yml"));
  assert.ok(deploy.includes("gate:\n    name: Exact-SHA CI and security release gate\n    needs: ci_cd"));
  assert.ok(!deploy.slice(0, deploy.indexOf("\njobs:")).includes("packages: write"));
  const manifest = jobBlock("manifest");
  assert.ok(manifest.includes("packages: write"));
  assert.ok(manifest.includes("needs: gate"));
  assert.ok(manifest.includes("needs.gate.result == 'success'"));
  assert.ok(manifest.includes("needs.gate.outputs.sha"));
  assert.ok(deploy.includes('provider_order:["netlify"]'));
  const netlify = jobBlock("netlify");
  assert.ok(!netlify.includes("packages: write"));
  assert.ok(netlify.includes("needs: manifest"));
  assert.ok(netlify.includes("needs.manifest.result == 'success'"));
  assert.ok(netlify.includes("DEPLOY_SHA: \${{ needs.manifest.outputs.sha }}"));
  assert.ok(netlify.includes("NETLIFY_HEALTH_URL"));
  assert.ok(netlify.includes("netlify build"), "manual Netlify deploy must build the configured server and static output first");
  assert.ok(netlify.indexOf("netlify build") < netlify.indexOf("netlify deploy --prod"), "Netlify build must complete before the manual production upload");
  assert.ok(netlify.includes("Priority 1 — Netlify"));
});

test("Render, Railway and Vercel deployment jobs are absent and external statuses are non-blocking", () => {
  assert.ok(!deploy.includes("\n  render:"));
  assert.ok(!deploy.includes("\n  railway:"));
  assert.ok(!deploy.includes("\n  vercel:"));
  assert.deepEqual(requiredExternalStatuses, []);
  assert.ok(!ci.includes("render-api-config-audit:"));
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.ok(ci.includes("deployment-workflow-contract.node-test.mjs"));
});

test("manual CI/CD image publishing uses the exact commit validated by the first job", () => {
  const publish = ciCd.slice(ciCd.indexOf("\n  publish:"));
  assert.ok(publish.includes("ref: \${{ inputs.commit_sha || github.sha }}"));
  assert.ok(publish.includes("git rev-parse HEAD"));
  assert.ok(publish.includes("type=raw,value=sha-\${{ inputs.commit_sha || github.sha }}"));
  assert.ok(publish.includes("org.opencontainers.image.revision=\${{ inputs.commit_sha || github.sha }}"));
});
