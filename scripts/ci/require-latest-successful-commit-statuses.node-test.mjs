import test from "node:test";
import assert from "node:assert/strict";
import { latestStatusesByContext, validateCommitStatuses } from "./require-latest-successful-commit-statuses.mjs";

const required = ["Vercel – app-a", "Vercel – app-b"];
const status = (id, context, created_at, state) => ({ id, context, created_at, state });

test("all required latest commit statuses must pass", () => {
  assert.deepEqual(validateCommitStatuses([
    status(1, required[0], "2026-11-29T10:00:00Z", "success"),
    status(2, required[1], "2026-11-29T10:00:00Z", "success")
  ], required), []);
});

test("latest failure blocks even when an older attempt succeeded", () => {
  const statuses = [
    status(1, required[0], "2026-11-29T10:00:00Z", "success"),
    status(2, required[0], "2026-11-29T11:00:00Z", "failure"),
    status(3, required[1], "2026-11-29T10:00:00Z", "success")
  ];
  assert.match(validateCommitStatuses(statuses, required)[0], /failure/);
});

test("missing required context blocks", () => {
  assert.match(validateCommitStatuses([status(1, required[0], "2026-11-29T10:00:00Z", "success")], required)[0], /missing/);
});

test("any additional non-success commit status blocks", () => {
  const statuses = [
    status(1, required[0], "2026-11-29T10:00:00Z", "success"),
    status(2, required[1], "2026-11-29T10:00:00Z", "success"),
    status(3, "other-provider", "2026-11-29T10:00:00Z", "failure")
  ];
  assert.match(validateCommitStatuses(statuses, required).join(" "), /other-provider/);
});

test("latest timestamp wins and id breaks ties", () => {
  const latest = latestStatusesByContext([
    status(1, required[0], "2026-11-29T10:00:00Z", "failure"),
    status(2, required[0], "2026-11-29T10:00:00Z", "success")
  ]);
  assert.equal(latest.get(required[0]).id, 2);
});


test("canonical Vercel status catalog matches observed GitHub context identities", async () => {
  const fs = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { dirname, resolve } = await import("node:path");
  const here = dirname(fileURLToPath(import.meta.url));
  const contexts = JSON.parse(fs.readFileSync(resolve(here, "required-release-status-contexts.json"), "utf8"));
  assert.deepEqual(contexts, [
    "Vercel – ryanai-automous-reasioning-plat-main-s5z2",
    "Vercel – ryanai-automous-reasioning-plat-main-s8fq",
    "Vercel – ryanai-automous-reasioning-plat-main-x547",
    "Vercel – ryanai-automous-reasioning-plat-main"
  ]);
});
