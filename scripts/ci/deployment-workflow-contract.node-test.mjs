import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(".github/workflows/deploy-platforms.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const ciCd = readFileSync(".github/workflows/ci-cd.yml", "utf8");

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

test("one shared exact-SHA CI/security gate precedes manifest and provider jobs", () => {
  assert.ok(deploy.includes("uses: ./.github/workflows/ci-cd.yml"));
  assert.ok(deploy.includes("gate:\n    name: Exact-SHA CI and security release gate\n    needs: ci_cd"), "release gate must depend only on exact-SHA CI");
  const manifest = jobBlock("manifest");
  assert.ok(manifest.includes("needs: gate"), "manifest and immutable artifacts must follow the shared gate");
  assert.ok(manifest.includes("needs.gate.result == 'success'"));
  assert.ok(manifest.includes("needs.gate.outputs.sha"), "manifest must be pinned to the gated SHA");
  assert.ok(!deploy.includes("approval_id"));
  assert.ok(!deploy.includes("verify-release-approval.mjs"));
  assert.ok(!deploy.includes("needs: [ci_cd, approval]"));
  assert.ok(deploy.includes('authorization_mode:"operator_dispatch"'));
  assert.ok(deploy.includes("Wait for all required exact-SHA CI and security checks"));
  for (const provider of ["render", "railway", "netlify"]) {
    const block = jobBlock(provider);
    assert.ok(block.includes("needs: manifest"), provider + " must depend on the immutable manifest");
    assert.ok(block.includes("needs.manifest.result == 'success'"), provider + " must require a successful manifest");
    assert.ok(block.includes("DEPLOY_SHA: ${{ needs.manifest.outputs.sha }}"), provider + " must deploy the SHA recorded by the manifest");
    assert.ok(block.includes("health") || block.includes("Health"), provider + " must verify health");
  }
});

test("provider jobs are independent and cannot gate one another", () => {
  for (const provider of ["render", "railway", "netlify"]) {
    const block = jobBlock(provider);
    assert.ok(block.includes("needs: manifest"));
    assert.ok(!/needs:\s*.*(render|railway|netlify)/.test(block));
  }
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.ok(ci.includes("deployment-workflow-contract.node-test.mjs"));
});

test("manual CI/CD image publishing uses the exact commit validated by the first job", () => {
  const publish = ciCd.slice(ciCd.indexOf("\n  publish:"));
  assert.ok(publish.includes("ref: ${{ inputs.commit_sha || github.sha }}"), "publish job must checkout the validated source SHA");
  assert.ok(publish.includes('git rev-parse HEAD'), "publish job must verify its checkout");
  assert.ok(publish.includes("type=raw,value=sha-${{ inputs.commit_sha || github.sha }}"), "image tag must encode the validated full source SHA");
  assert.ok(publish.includes("org.opencontainers.image.revision=${{ inputs.commit_sha || github.sha }}"), "image revision label must match the validated source SHA");
});
