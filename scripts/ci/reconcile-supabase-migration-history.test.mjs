import test from "node:test";
import assert from "node:assert/strict";
import { buildMigrationHistoryPlan } from "./reconcile-supabase-migration-history.mjs";

const local = [
  "20260908093451_create_profile_and_conversations.sql",
  "202611080001_phonelink_device_registry.sql",
  "20261122000000_prisma_runtime_schema_bootstrap.sql",
  "20261210190000_phonelink_fcm_push_registration.sql",
];

test("maps recorded migration names to committed timestamps", () => {
  const plan = buildMigrationHistoryPlan(local, [
    { version: "20261118220628", name: "20260908093451_create_profile_and_conversations" },
  ]);
  assert.deepEqual(plan, [{
    name: "20260908093451_create_profile_and_conversations",
    oldVersion: "20261118220628",
    newVersion: "20260908093451",
    addLocalVersion: true,
  }]);
});

test("recognizes the existing Prisma bootstrap alias without replaying its SQL", () => {
  const plan = buildMigrationHistoryPlan(local, [
    { version: "20261122212158", name: "prisma_runtime_schema_bootstrap_20261122" },
  ]);
  assert.equal(plan[0].newVersion, "20261122000000");
  assert.equal(plan[0].name, "20261122000000_prisma_runtime_schema_bootstrap");
});

test("leaves already normalized migration history unchanged", () => {
  assert.deepEqual(buildMigrationHistoryPlan(local, [
    { version: "20260908093451", name: "20260908093451_create_profile_and_conversations" },
  ]), []);
});

test("does not silently accept unknown remote migration names", () => {
  assert.throws(
    () => buildMigrationHistoryPlan(local, [{ version: "20261118220628", name: "untracked_remote_schema" }]),
    /no committed local counterpart/,
  );
});

test("rejects conflicting remote timestamps", () => {
  assert.throws(
    () => buildMigrationHistoryPlan(local, [
      { version: "20261118220628", name: "20260908093451_create_profile_and_conversations" },
      { version: "20261118220628", name: "prisma_runtime_schema_bootstrap_20261122" },
    ]),
    /version collision/,
  );
});

test("does not add a duplicate local timestamp when a partial repair already inserted it", () => {
  const plan = buildMigrationHistoryPlan(local, [
    { version: "20261118220628", name: "20260908093451_create_profile_and_conversations" },
    { version: "20260908093451", name: null },
  ]);
  assert.equal(plan[0].addLocalVersion, false);
});

test("accepts the repository's legacy 12-digit PhoneLink migration timestamp", () => {
  const plan = buildMigrationHistoryPlan(local, [
    { version: "20261118220743", name: "202611080001_phonelink_device_registry" },
  ]);
  assert.deepEqual(plan, [{
    name: "202611080001_phonelink_device_registry",
    oldVersion: "20261118220743",
    newVersion: "202611080001",
    addLocalVersion: true,
  }]);
});

test("rejects duplicate local migration timestamps", () => {
  assert.throws(() => buildMigrationHistoryPlan([
    "202611080001_first.sql",
    "202611080001_second.sql",
  ], []), /Duplicate local migration timestamp/);
});
