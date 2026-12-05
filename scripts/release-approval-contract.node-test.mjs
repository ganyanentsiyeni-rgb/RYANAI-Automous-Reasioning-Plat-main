import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const schema = await readFile(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
const migration = await readFile(new URL("../prisma/migrations/20261202170000_release_approvals/migration.sql", import.meta.url), "utf8");
const securityMigration = await readFile(new URL("../prisma/migrations/20261106000000_security_centre_core/migration.sql", import.meta.url), "utf8");
const ownerMigration = await readFile(new URL("../prisma/migrations/20261205130000_ryanai_single_owner_release_authorization/migration.sql", import.meta.url), "utf8");
test("provider release approvals are distinct from phase-1 security approvals", () => {
  assert.match(schema, /model ReleaseApproval \{/);
  assert.match(schema, /approval\s+ReleaseApproval\s+@relation\(fields: \[approvalRef\]/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.release_approvals/);
  assert.match(migration, /release_manifests_approval_ref_fkey/);
  assert.match(securityMigration, /scope IN \('kali_lab_scan', 'remediation_review'\)/);
  assert.match(securityMigration, /environment IN \('isolated_kali_lab', 'staging'\)/);
  assert.doesNotMatch(securityMigration, /'production'/);
});
test("release approval decisions are owner-authorized, time-limited, and single-use", () => {
  assert.match(migration, /decided_by <> requested_by/);
  assert.match(ownerMigration, /DROP CONSTRAINT IF EXISTS release_approval_separation_of_duties/);
  assert.match(migration, /expires_at > requested_at/);
  assert.match(migration, /OLD\.status = 'pending' AND NEW\.status IN \('approved','rejected'\)/);
  assert.match(migration, /OLD\.consumed_at IS NULL AND NEW\.consumed_at IS NOT NULL/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /approval_record\.consumed_at IS NOT NULL/);
  assert.match(migration, /approval_record\.request_hash <> expected_request_hash/);
  assert.match(migration, /approval_record\.decided_by IS DISTINCT FROM NEW\.approved_by/);
});
test("release approval rows are server-only and retained for audit", () => {
  assert.match(migration, /release_approvals are retained for audit/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.release_approvals FROM PUBLIC/);
  assert.match(migration, /GRANT ALL ON TABLE public\.release_approvals TO service_role/);
});
