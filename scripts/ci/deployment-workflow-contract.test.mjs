import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(".github/workflows/deploy-platforms.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

test("Push Deploy is an explicit manual action pinned to an exact main SHA", () => {
  assert.match(deploy, /workflow_dispatch:/);
  assert.match(deploy, /push_deploy:[\s\S]*options:[\s\S]*- NO[\s\S]*- PUSH DEPLOY/);
  assert.match(deploy, /github\.ref == 'refs\/heads\/main'/);
  assert.match(deploy, /github\.sha == inputs\.commit_sha/);
  assert.match(deploy, /Require exact current main SHA/);
});

test("one shared exact-SHA CI/security gate precedes all provider jobs", () => {
  assert.match(deploy, /ci_cd:[\s\S]*uses: \.\/\.github\/workflows\/ci-cd\.yml/);
  assert.match(deploy, /gate:[\s\S]*needs: ci_cd/);
  assert.match(deploy, /Wait for all required exact-SHA CI and security checks/);
  for (const provider of ["render", "railway", "vercel"]) {
    const block = deploy.match(new RegExp("^  " + provider + ":[\\s\\S]*?(?=^  [a-z_]+:|\\Z)", "m"));
    assert.ok(block, `missing provider job: ${provider}`);
    assert.match(block[0], /needs: gate/);
    assert.match(block[0], /needs\.gate\.result == 'success'/);
    assert.match(block[0], /DEPLOY_SHA: \$\{\{ needs\.gate\.outputs\.sha \}\}/);
    assert.match(block[0], /health|Health/);
  }
});

test("provider jobs are independent and cannot gate one another", () => {
  for (const provider of ["render", "railway", "vercel"]) {
    const start = deploy.indexOf("\n  " + provider + ":");
    assert.notEqual(start, -1, `missing ${provider} job`);
    const next = deploy.indexOf("\n  ", start + 3);
    const block = deploy.slice(start, next === -1 ? undefined : next);
    assert.match(block, /needs: gate/);
    assert.doesNotMatch(block, /needs:.*(render|railway|vercel)/);
  }
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.match(ci, /deployment-workflow-contract\.test\.mjs/);
});
