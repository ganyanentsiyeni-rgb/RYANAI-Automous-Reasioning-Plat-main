import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(".github/workflows/deploy-platforms.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

function providerBlock(provider) {
  const start = deploy.indexOf("\n  " + provider + ":");
  assert.notEqual(start, -1, "missing provider job: " + provider);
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

test("one shared exact-SHA CI/security gate precedes all provider jobs", () => {
  assert.ok(deploy.includes("uses: ./.github/workflows/ci-cd.yml"));
  assert.ok(deploy.includes("gate:\n    name: Exact-SHA CI and security release gate\n    needs: ci_cd"), "release gate must depend only on exact-SHA CI");
  assert.ok(!deploy.includes("approval_id"));
  assert.ok(!deploy.includes("verify-release-approval.mjs"));
  assert.ok(!deploy.includes("needs: [ci_cd, approval]"));
  assert.ok(deploy.includes("authorization_mode:\\"operator_dispatch\\"") || deploy.includes("authorization_mode:\"operator_dispatch\""));
  assert.ok(deploy.includes("Wait for all required exact-SHA CI and security checks"));
  for (const provider of ["render", "railway", "vercel"]) {
    const block = providerBlock(provider);
    assert.ok(block.includes("needs: gate"), provider + " must depend on the shared gate");
    assert.ok(block.includes("needs.gate.result == 'success'"), provider + " must require a successful gate");
    assert.ok(block.includes("DEPLOY_SHA: ${{ needs.gate.outputs.sha }}"), provider + " must deploy the gated SHA");
    assert.ok(block.includes("health") || block.includes("Health"), provider + " must verify health");
  }
});

test("provider jobs are independent and cannot gate one another", () => {
  for (const provider of ["render", "railway", "vercel"]) {
    const block = providerBlock(provider);
    assert.ok(block.includes("needs: gate"));
    assert.ok(!/needs:\s*.*(render|railway|vercel)/.test(block));
  }
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.ok(ci.includes("deployment-workflow-contract.node-test.mjs"));
});
