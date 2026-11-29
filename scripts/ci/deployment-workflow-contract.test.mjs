import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(".github/workflows/deploy-platforms.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

function providerBlock(provider) {
  const start = deploy.indexOf("\\n  " + provider + ":");
  assert.notEqual(start, -1, "missing provider job: " + provider);
  const next = deploy.indexOf("\\n  ", start + 3);
  return deploy.slice(start, next === -1 ? undefined : next);
}

test("Push Deploy is an explicit manual action pinned to an exact main SHA", () => {
  assert.match(deploy, /workflow_dispatch:/);
  assert.match(deploy, /push_deploy:[\\s\\S]*options:[\\s\\S]*- NO[\\s\\S]*- PUSH DEPLOY/);
  assert.match(deploy, /github\\.ref == 'refs\\/heads\\/main'/);
  assert.match(deploy, /github\\.sha == inputs\\.commit_sha/);
  assert.match(deploy, /Require exact current main SHA/);
});

test("one shared exact-SHA CI/security gate precedes all provider jobs", () => {
  assert.match(deploy, /ci_cd:[\\s\\S]*uses: \.\\/\.github\\/workflows\\/ci-cd\\.yml/);
  assert.match(deploy, /gate:[\\s\\S]*needs: ci_cd/);
  assert.match(deploy, /Wait for all required exact-SHA CI and security checks/);
  for (const provider of ["render", "railway", "vercel"]) {
    const block = providerBlock(provider);
    assert.match(block, /needs: gate/);
    assert.match(block, /needs\\.gate\\.result == 'success'/);
    assert.match(block, /DEPLOY_SHA: \\$\\{\\{ needs\\.gate\\.outputs\\.sha \\}\\}/);
    assert.match(block, /health|Health/);
  }
});

test("provider jobs are independent and cannot gate one another", () => {
  for (const provider of ["render", "railway", "vercel"]) {
    const block = providerBlock(provider);
    assert.match(block, /needs: gate/);
    assert.doesNotMatch(block, /needs:.*(render|railway|vercel)/);
  }
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.match(ci, /deployment-workflow-contract\\.test\\.mjs/);
});
