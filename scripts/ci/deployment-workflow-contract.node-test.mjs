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
  assert.ok(manifest.includes("contents: read"));
  assert.ok(!manifest.includes("packages: write"), "manifest storage does not publish packages; keep permissions least-privilege");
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
  assert.ok(netlify.includes("https://api.netlify.com/api/v1/sites/$NETLIFY_SITE_ID"));
  assert.ok(netlify.includes("const approvedHost = 'ryanai.netlify.app'"));
  assert.ok(netlify.includes("healthHost !== approvedHost"));
  assert.ok(netlify.includes("netlify build"), "manual Netlify deploy must build the configured server and static output first");
  assert.ok(netlify.indexOf("netlify build") < netlify.indexOf("netlify deploy --prod"), "Netlify build must complete before the manual production upload");
});

test("Netlify is the only configured deployment job", () => {
  assert.ok(deploy.includes("\n  netlify:"));
  assert.deepEqual(requiredExternalStatuses, []);
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.ok(ci.includes("deployment-workflow-contract.node-test.mjs"));
});

test("reusable CI/CD workflow validates the exact requested commit", () => {
  assert.ok(ciCd.includes("workflow_call:"));
  assert.ok(ciCd.includes("commit_sha:"));
  assert.ok(ciCd.includes("ref: ${{ inputs.commit_sha || github.sha }}"));
  assert.ok(ciCd.includes("SOURCE_SHA: ${{ inputs.commit_sha || github.sha }}"));
  assert.ok(ciCd.includes("git rev-parse HEAD"));
  assert.ok(ciCd.includes("npm run validate"));
});
