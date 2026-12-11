import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const schema = await readFile(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
const migration = await readFile(new URL("../prisma/migrations/20261202170000_release_approvals/migration.sql", import.meta.url), "utf8");
const dispatchMigration = await readFile(new URL("../prisma/migrations/20261205210000_operator_dispatch_release_manifest/migration.sql", import.meta.url), "utf8");
const securityMigration = await readFile(new URL("../prisma/migrations/20261106000000_security_centre_core/migration.sql", import.meta.url), "utf8");
const ownerMigration = await readFile(new URL("../prisma/migrations/20261205130000_ryanai_single_owner_release_authorization/migration.sql", import.meta.url), "utf8");
const netlifyMigration = await readFile(new URL("../prisma/migrations/20261208120000_netlify_release_provider_contract/migration.sql", import.meta.url), "utf8");
const netlifyOnlyMigration = await readFile(new URL("../prisma/migrations/20261211150000_netlify_release_data_normalization/migration.sql", import.meta.url), "utf8");
const netlifyPurgeMigration = await readFile(new URL("../prisma/migrations/20261211110000_netlify_only_hosting_purge/migration.sql", import.meta.url), "utf8");
const approvalVerifier = await readFile(new URL("./verify-release-approval.mjs", import.meta.url), "utf8");

test("legacy provider approval records remain auditable but are not required by operator dispatch", () => {
  assert.match(schema, /model ReleaseApproval \{/);
  assert.match(schema, /approvalRef\s+String\?\s+@map\("approval_ref"\)/);
  assert.match(schema, /approvedBy\s+String\?\s+@map\("approved_by"\)/);
  assert.doesNotMatch(schema, /approval\s+ReleaseApproval\s+@relation\(fields:\s*\[approvalRef\]/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.release_approvals/);
  assert.match(dispatchMigration, /DROP CONSTRAINT IF EXISTS release_manifests_approval_ref_fkey/);
  assert.match(dispatchMigration, /ALTER COLUMN approved_by DROP NOT NULL/);
  assert.match(dispatchMigration, /ALTER COLUMN approval_ref DROP NOT NULL/);
  assert.match(dispatchMigration, /DROP TRIGGER IF EXISTS release_manifest_approval_consume/);
  assert.match(securityMigration, /scope IN \('kali_lab_scan', 'remediation_review'\)/);
  assert.match(securityMigration, /environment IN \('isolated_kali_lab', 'staging'\)/);
  assert.doesNotMatch(securityMigration, /'production'/);
});

test("legacy release approval decisions retain single-owner, time-limited, single-use authorization", () => {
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

test("legacy release approval rows remain server-only and retained for audit", () => {
  assert.match(migration, /release_approvals are retained for audit/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.release_approvals FROM PUBLIC/);
  assert.match(migration, /GRANT ALL ON TABLE public\.release_approvals TO service_role/);
});

test("Netlify-only release migrations preserve immutable history and constrain new records", () => {
  for (const migrationText of [netlifyPurgeMigration, netlifyOnlyMigration]) {
    assert.doesNotMatch(migrationText, /\\bUPDATE\\s+public\\.(release_manifests|release_approvals|release_evidence)\\b/i);
    assert.match(migrationText, /CHECK \\(provider_order = ARRAY\\['netlify'\\]::TEXT\\[\\]\\) NOT VALID/);
    assert.match(migrationText, /CHECK \\(provider IN \\('control-plane', 'netlify'\\)\\) NOT VALID/);
  }
  assert.match(approvalVerifier, /"netlify"/);
  assert.match(approvalVerifier, /\\["netlify"\\]/);
});
