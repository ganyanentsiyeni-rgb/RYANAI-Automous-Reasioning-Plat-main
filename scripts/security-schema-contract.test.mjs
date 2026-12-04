import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const migration = await readFile(new URL('../prisma/migrations/20261106000000_security_centre_core/migration.sql', import.meta.url), 'utf8');
const attachmentWorkerPrivileges = await readFile(
  new URL('../supabase/migrations/20261202193000_restrict_attachment_scan_worker_rpcs.sql', import.meta.url),
  'utf8',
);
const attachmentWorkerFencing = await readFile(
  new URL('../supabase/migrations/20261202210000_harden_attachment_worker_lease_fencing.sql', import.meta.url),
  'utf8',
);
const attachmentWorkerWallClockFence = await readFile(
  new URL('../supabase/migrations/20261202220000_use_wall_clock_for_attachment_lease_fences.sql', import.meta.url),
  'utf8',
);

test('Security Centre models reuse the existing audit and engineering evidence ledgers', () => {
  for (const model of ['SecurityScan', 'SecurityFinding', 'SecurityEvidence', 'SecurityRemediation', 'SecurityApproval']) {
    assert.match(schema, new RegExp('model ' + model + ' \\{'));
  }
  assert.match(schema, /model JarvisAuditEvent \{/);
  assert.match(schema, /model AgentRunEvidence \{/);
});

test('scan environments exclude production and Kali execution requires a scoped approval', () => {
  assert.match(migration, /'isolated_ci', 'isolated_kali_lab', 'staging'/);
  assert.match(migration, /security_scans_kali_requires_approval/);
  assert.match(migration, /scope <> 'kali_lab_scan'/);
  assert.match(migration, /approval_record\.used_at IS NOT NULL/);
  assert.match(migration, /approval_record\.commit_sha IS DISTINCT FROM NEW\.commit_sha/);
  assert.doesNotMatch(migration, /'production'/);
  assert.match(migration, /ALTER TABLE public\.%I ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.%I FROM %I/);
  assert.match(migration, /GRANT ALL ON TABLE public\.%I TO service_role/);
});

test('evidence is append-only and content hashes are validated', () => {
  assert.match(migration, /reject_security_evidence_mutation/);
  assert.match(migration, /security_evidence_immutable/);
  // Literal SQL check: the ^ and $ in the regex must be escaped, otherwise they are
  // line anchors and can never match the CHECK clause in the middle of a line.
  assert.match(migration, /sha256 ~ '\^\[0-9a-f\]\{64\}\$'/);
});

test('remediation records are recommendations and have no automatic apply state', () => {
  assert.match(migration, /'proposed', 'approved', 'rejected', 'verified'/);
  assert.doesNotMatch(migration, /'applied'/);
  assert.match(migration, /verification_scan_id UUID REFERENCES public\.security_scans/);
});

test('legacy attachment worker RPCs are unavailable to public and authenticated clients', () => {
  for (const signature of [
    'public.claim_ryanai_attachment_scan()',
    'public.claim_ryanai_orphan_attachment_cleanup(timestamptz, integer)',
    'public.finish_ryanai_attachment_scan(text, text, text, text)',
  ]) {
    assert.ok(
      attachmentWorkerPrivileges.includes('REVOKE ALL ON FUNCTION ' + signature),
      'missing client-role revoke for ' + signature,
    );
  }
  assert.match(attachmentWorkerPrivileges, /FROM PUBLIC, anon, authenticated;/);
  assert.match(attachmentWorkerPrivileges, /GRANT EXECUTE ON FUNCTION public\.claim_ryanai_orphan_attachment_cleanup/);
  // The worker RPCs are granted to service_role on purpose. Every EXECUTE grant in this
  // migration must therefore target service_role only, never PUBLIC, anon or authenticated.
  const executeGrantees = [...attachmentWorkerPrivileges.matchAll(/GRANT EXECUTE ON FUNCTION [^;]+ TO ([^;]+);/g)]
    .map((match) => match[1].trim());
  assert.ok(executeGrantees.length > 0, 'expected at least one EXECUTE grant');
  for (const grantee of executeGrantees) {
    assert.equal(grantee, 'service_role');
  }
  assert.doesNotMatch(attachmentWorkerPrivileges, /DROP TRIGGER|agent_run_evidence/);
});

test('legacy scanner entry points stay revoked from service_role', () => {
  assert.match(attachmentWorkerFencing, /REVOKE ALL ON FUNCTION public\.claim_ryanai_attachment_scan\(\) FROM service_role/);
  assert.match(attachmentWorkerFencing, /REVOKE ALL ON FUNCTION public\.finish_ryanai_attachment_scan\(text, text, text, text\) FROM service_role/);
});

test('orphan cleanup and quarantine finalizers reject expired leases', () => {
  assert.match(attachmentWorkerFencing, /orphan_cleanup_lease_token = p_lease_token[\s\S]*orphan_cleanup_lease_expires_at > now\(\)/);
  assert.match(attachmentWorkerFencing, /quarantine_purge_lease_token = p_lease_token[\s\S]*quarantine_purge_lease_expires_at > now\(\)/);
});

test('attachment lease completion uses wall-clock expiry at the database write', () => {
  assert.match(attachmentWorkerWallClockFence, /orphan_cleanup_lease_token = p_lease_token[\s\S]*orphan_cleanup_lease_expires_at > clock_timestamp\(\)/);
  assert.match(attachmentWorkerWallClockFence, /quarantine_purge_lease_token = p_lease_token[\s\S]*quarantine_purge_lease_expires_at > clock_timestamp\(\)/);
  assert.doesNotMatch(attachmentWorkerWallClockFence, /(?:orphan_cleanup_lease_expires_at|quarantine_purge_lease_expires_at) > now\(\)/);
});

const triggerFunctionSearchPathHardening = await readFile(
  new URL('../supabase/migrations/20261202230000_harden_trigger_function_search_paths.sql', import.meta.url),
  'utf8',
);

test('trigger functions use a pinned catalog search path and deny direct browser-role execution', () => {
  const functions = [
    'reject_jarvis_audit_event_mutation',
    'reject_agent_run_evidence_mutation',
    'quant_paper_order_fill_defaults',
    'quant_paper_trade_fill_id',
    'consume_security_scan_approval',
    'reject_security_evidence_mutation',
    'reject_plugin_authorization_event_mutation',
  ];

  for (const name of functions) {
    assert.ok(
      triggerFunctionSearchPathHardening.includes(
        'ALTER FUNCTION public.' + name + '()\n  SET search_path = pg_catalog;',
      ),
      'missing pinned search_path for ' + name,
    );
    assert.ok(
      triggerFunctionSearchPathHardening.includes(
        'REVOKE EXECUTE ON FUNCTION public.' + name + '()\n  FROM PUBLIC, anon, authenticated;',
      ),
      'missing browser-role EXECUTE revoke for ' + name,
    );
  }

  assert.doesNotMatch(triggerFunctionSearchPathHardening, /SECURITY DEFINER|DROP TRIGGER|CREATE TRIGGER/);
  assert.doesNotMatch(triggerFunctionSearchPathHardening, /GRANT EXECUTE/);
});
