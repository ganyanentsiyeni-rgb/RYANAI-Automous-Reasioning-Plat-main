import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEvidenceEnvelope, buildManifestEnvelope, canonicalizeJson, sha256,
  validateReleaseManifest, verifyEvidenceChain, PROVIDER_ORDER, EVIDENCE_PROVIDERS,
} from "./release-control-plane.mjs";

const digest = "a".repeat(64);
const commit = "b".repeat(40);
const validManifest = () => ({
  schema_version: "1.0.0",
  release_id: "rel-test-001",
  created_at: "2026-12-02T12:00:00.000Z",
  source: { repository: "ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main", commit_sha: commit, branch: "main", target_environment: "staging" },
  governance: { policy_engine: "RyanAI", authorization_mode: "operator_dispatch", provider_order: [...PROVIDER_ORDER] },
  gate_status: "PASSED",
  required_checks: [{ name: "CI", commit_sha: commit, conclusion: "success" }],
  artifacts: { images: { api: { ref: `ghcr.io/example/api@sha256:${digest}`, digest: `sha256:${digest}` } } },
});

test("canonical JSON sorts nested object keys and preserves array order", () => {
  assert.equal(canonicalizeJson({ z: 1, a: { y: 2, b: 3 }, list: [2, 1] }), '{"a":{"b":3,"y":2},"list":[2,1],"z":1}');
});

test("canonical JSON rejects undefined, non-finite numbers, cycles and class instances", () => {
  assert.throws(() => canonicalizeJson({ a: undefined }), /Undefined/);
  assert.throws(() => canonicalizeJson(Number.NaN), /finite/);
  const cycle = {}; cycle.self = cycle;
  assert.throws(() => canonicalizeJson(cycle), /cycles/);
  assert.throws(() => canonicalizeJson(new Map()), /plain objects/);
});

test("manifest accepts only exact-SHA passed checks and digest-pinned images", () => {
  const manifest = validManifest();
  assert.deepEqual(validateReleaseManifest(manifest), []);
  assert.equal(manifest.governance.authorization_mode, "operator_dispatch");
  assert.equal(Object.hasOwn(manifest.governance, "approval_ref"), false);
  assert.equal(Object.hasOwn(manifest.governance, "approved_by"), false);
  manifest.required_checks[0].commit_sha = "c".repeat(40);
  assert.ok(validateReleaseManifest(manifest).some((error) => error.includes("exact source SHA")));
  manifest.required_checks[0].commit_sha = commit;
  manifest.artifacts.images.api.ref = "ghcr.io/example/api:latest";
  assert.ok(validateReleaseManifest(manifest).some((error) => error.includes("digest-pinned")));
});

test("manifest hash excludes its own hash and is stable", () => {
  const manifest = validManifest();
  const first = buildManifestEnvelope(manifest);
  assert.equal(first.manifestSha256, sha256(first.canonicalPayload));
  assert.equal(buildManifestEnvelope({ ...manifest, manifest_sha256: first.manifestSha256 }).manifestSha256, first.manifestSha256);
});

test("evidence hash chain binds prior hash, provider, event and exact manifest", () => {
  const base = { release_id: "rel-test-001", manifest_sha256: digest, commit_sha: commit, provider: "render", event_type: "deploy_started", actor: "release-control-plane", recorded_at: "2026-12-02T12:00:00.000Z", details: { deployment_id: "dep-1" } };
  const first = buildEvidenceEnvelope(base, null);
  const second = buildEvidenceEnvelope({ ...base, event_type: "health_verified", evidence_id: "00000000-0000-4000-8000-000000000002" }, first.record_hash);
  assert.equal(first.prev_evidence_hash, null);
  assert.equal(second.prev_evidence_hash, first.record_hash);
  assert.notEqual(second.record_hash, first.record_hash);
  assert.equal(second.record_hash.length, 64);
});

test("evidence rejects unsupported providers and event types", () => {
  assert.throws(() => buildEvidenceEnvelope({ release_id: "r", manifest_sha256: digest, commit_sha: commit, provider: "aws", event_type: "deploy_started", actor: "test" }, null), /provider/);
  assert.throws(() => buildEvidenceEnvelope({ release_id: "r", manifest_sha256: digest, commit_sha: commit, provider: "render", event_type: "mystery", actor: "test" }, null), /event_type/);
});

test("evidence chain verifier accepts a complete sequence and rejects tampering", async () => {
  const base = {
    release_id: "rel-chain-test",
    manifest_sha256: digest,
    commit_sha: commit,
    provider: "control-plane",
    event_type: "gate_evaluated",
    actor: "release-control-plane",
    recorded_at: "2026-12-02T12:00:00.000Z",
    details: { verdict: "PASSED" },
  };
  const first = buildEvidenceEnvelope(base, null);
  const second = buildEvidenceEnvelope({
    ...base,
    event_type: "deploy_started",
    provider: "render",
    recorded_at: "2026-12-02T12:01:00.000Z",
    details: { deployment_id: "dep-test" },
  }, first.record_hash);
  const toRow = (envelope) => ({ ...envelope });
  const poolWith = (rows) => ({ query: async () => ({ rows, rowCount: rows.length }) });
  assert.deepEqual(
    await verifyEvidenceChain(poolWith([toRow(first), toRow(second)]), "rel-chain-test"),
    { release_id: "rel-chain-test", events_verified: 2, head_hash: second.record_hash },
  );
  const tampered = { ...toRow(second), details: { deployment_id: "forged" } };
  await assert.rejects(
    verifyEvidenceChain(poolWith([toRow(first), tampered]), "rel-chain-test"),
    /evidence chain verification failed/,
  );
});

test("new release provider order is Netlify-only while legacy evidence remains auditable", () => {
  assert.deepEqual(PROVIDER_ORDER, ["netlify"]);
  assert.deepEqual(EVIDENCE_PROVIDERS, ["control-plane", "render", "railway", "vercel", "netlify"]);
  for (const provider of ["render", "railway", "vercel", "netlify"]) {
    assert.doesNotThrow(() => buildEvidenceEnvelope({
      release_id: "rel-test-001",
      manifest_sha256: digest,
      commit_sha: commit,
      provider,
      event_type: "deploy_started",
      actor: "historical-evidence-test",
      recorded_at: "2026-12-02T12:00:00.000Z",
      details: { provider_history: true },
    }, null));
  }
});

test("manifest rejects missing operator dispatch mode, noncanonical provider order and invalid timestamp", () => {
  const manifest = validManifest();
  manifest.governance.authorization_mode = "approval_required";
  manifest.governance.provider_order = ["railway", "render", "vercel"];
  manifest.created_at = "not-a-date";
  const errors = validateReleaseManifest(manifest);
  assert.ok(errors.some((error) => error.includes("authorization_mode")));
  assert.ok(errors.some((error) => error.includes("provider_order")));
  assert.ok(errors.some((error) => error.includes("created_at")));
});


test("Netlify release manifest binds the built application to the exact source SHA without image artifacts", () => {
  const manifest = validManifest();
  manifest.artifacts = {
    application: {
      provider: "netlify",
      source_commit_sha: commit,
      build_contract: "netlify.toml",
    },
  };
  assert.deepEqual(validateReleaseManifest(manifest), []);
  manifest.artifacts.application.source_commit_sha = "c".repeat(40);
  assert.ok(validateReleaseManifest(manifest).some((error) => error.includes("exact source SHA")));
  manifest.artifacts.application.source_commit_sha = commit;
  manifest.artifacts.application.provider = "render";
  assert.ok(validateReleaseManifest(manifest).some((error) => error.includes("must be netlify")));
  manifest.artifacts.application.provider = "netlify";
  manifest.artifacts.images = { api: { ref: "ghcr.io/example/api:latest", digest } };
  assert.ok(validateReleaseManifest(manifest).some((error) => error.includes("must not include unused container image artifacts")));
});
