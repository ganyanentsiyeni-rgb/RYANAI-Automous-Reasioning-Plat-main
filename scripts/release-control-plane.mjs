#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const PROVIDER_ORDER = Object.freeze(["netlify"]);
export const LEGACY_EVIDENCE_PROVIDERS = Object.freeze(["render", "railway", "vercel"]);
export const EVIDENCE_PROVIDERS = Object.freeze(["control-plane", ...LEGACY_EVIDENCE_PROVIDERS, ...PROVIDER_ORDER]);
export const EVIDENCE_EVENTS = Object.freeze([
  "gate_evaluated", "artifact_built", "artifact_scanned",
  "deploy_started", "health_verified", "deploy_failed", "rollback_triggered", "comms_notified",
]);
export const EVIDENCE_EVENT_TYPES = EVIDENCE_EVENTS;

function assertJsonValue(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("JSON numbers must be finite");
    return;
  }
  if (typeof value !== "object") throw new TypeError("Canonical JSON accepts JSON values only");
  if (seen.has(value)) throw new TypeError("Canonical JSON cannot contain cycles");
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new TypeError("Invalid Date in canonical JSON");
    return;
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError("Canonical JSON accepts only plain objects, arrays, and Date values");
  }
  seen.add(value);
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    if (item === undefined) throw new TypeError("Undefined is not a canonical JSON value");
    assertJsonValue(item, seen);
  }
  seen.delete(value);
}

export function canonicalizeJson(value) {
  assertJsonValue(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`).join(",")}}`;
}

export function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function validateReleaseManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || Object.getPrototypeOf(manifest) !== Object.prototype) return ["manifest must be a plain object"];
  if (manifest.schema_version !== "1.0.0") errors.push("schema_version must be 1.0.0");
  if (typeof manifest.release_id !== "string" || !manifest.release_id.trim()) errors.push("release_id is required");
  if (!manifest.created_at || !Number.isFinite(new Date(manifest.created_at).getTime())) errors.push("created_at must be a valid ISO-8601 timestamp");
  if (!/^[0-9a-f]{40}$/.test(manifest.source?.commit_sha ?? "")) errors.push("source.commit_sha must be a full lowercase 40-character SHA");
  if (!manifest.source?.repository || !manifest.source?.branch || !manifest.source?.target_environment) errors.push("source repository, branch, and target_environment are required");
  if (manifest.gate_status !== "PASSED") errors.push("only a PASSED gate can be manifested");
  if (manifest.governance?.policy_engine !== "RyanAI") errors.push("governance.policy_engine must be RyanAI");
  if (manifest.governance?.authorization_mode !== "operator_dispatch") {
    errors.push("governance.authorization_mode must be operator_dispatch");
  }
  if (!Array.isArray(manifest.governance?.provider_order) ||
      canonicalizeJson(manifest.governance.provider_order) !== canonicalizeJson(PROVIDER_ORDER)) {
    errors.push("provider_order must be netlify");
  }
  const application = manifest.artifacts?.application;
  const images = manifest.artifacts?.images;
  if (application !== undefined) {
    if (application?.provider !== "netlify") errors.push("artifacts.application.provider must be netlify");
    if (application?.source_commit_sha !== manifest.source?.commit_sha) errors.push("artifacts.application.source_commit_sha must match the exact source SHA");
    if (application?.build_contract !== "netlify.toml") errors.push("artifacts.application.build_contract must be netlify.toml");
    if (images !== undefined) errors.push("Netlify source releases must not include unused container image artifacts");
  } else if (!images || typeof images !== "object" || Array.isArray(images) || Object.keys(images).length === 0) {
    errors.push("a Netlify application artifact or at least one built image artifact is required");
  } else {
    for (const [name, artifact] of Object.entries(images)) {
      if (!artifact || typeof artifact.ref !== "string" || !/@sha256:[0-9a-f]{64}$/.test(artifact.ref)) {
        errors.push(`artifacts.images.${name}.ref must be digest-pinned`);
      }
      if (!/^sha256:[0-9a-f]{64}$/.test(artifact?.digest ?? "")) errors.push(`artifacts.images.${name}.digest must be sha256:<64 lowercase hex>`);
      if (artifact?.ref && artifact?.digest && !artifact.ref.endsWith(`@${artifact.digest}`)) errors.push(`artifacts.images.${name}.ref and digest disagree`);
    }
  }
  if (!Array.isArray(manifest.required_checks) || manifest.required_checks.length === 0 ||
      manifest.required_checks.some((check) => !check?.name || check.conclusion !== "success" || check.commit_sha !== manifest.source?.commit_sha) ||
      new Set((manifest.required_checks ?? []).map((check) => check?.name)).size !== (manifest.required_checks ?? []).length) {
    errors.push("every uniquely named required check must be successful on the exact source SHA; each required check must reference the exact source SHA");
  }
  return errors;
}

export function buildManifestEnvelope(manifest) {
  const errors = validateReleaseManifest(manifest);
  if (errors.length) throw new TypeError("Invalid release manifest: " + errors.join("; "));
  const { manifest_sha256: ignored, ...inputPayload } = manifest;
  // Hash a single normalized UTC timestamp so equivalent offsets cannot produce
  // different manifest identities for the same instant.
  const payload = { ...inputPayload, created_at: new Date(inputPayload.created_at).toISOString() };
  const canonicalPayload = canonicalizeJson(payload);
  const manifestSha256 = sha256(canonicalPayload);
  if (manifest.manifest_sha256 && manifest.manifest_sha256 !== manifestSha256) {
    throw new Error("supplied manifest_sha256 does not match canonical manifest payload");
  }
  return { payload, canonicalPayload, manifestSha256 };
}

export function buildEvidenceEnvelope(event, prevEvidenceHash = null) {
  if (!event || typeof event !== "object") throw new TypeError("evidence event is required");
  if (!event.release_id || !event.manifest_sha256 || !event.commit_sha || !event.actor) throw new TypeError("release_id, manifest_sha256, commit_sha, and actor are required");
  if (!/^[0-9a-f]{64}$/.test(event.manifest_sha256)) throw new TypeError("manifest_sha256 must be a 64-character lowercase SHA-256 digest");
  if (!/^[0-9a-f]{40}$/.test(event.commit_sha)) throw new TypeError("commit_sha must be a full lowercase 40-character SHA");
  if (!EVIDENCE_PROVIDERS.includes(event.provider)) throw new TypeError("unsupported evidence provider");
  if (!EVIDENCE_EVENTS.includes(event.event_type)) throw new TypeError("unsupported evidence event_type");
  if (prevEvidenceHash !== null && !/^[0-9a-f]{64}$/.test(prevEvidenceHash)) throw new TypeError("prevEvidenceHash must be null or a SHA-256 hex digest");
  const recordedAt = new Date(event.recorded_at ?? new Date().toISOString());
  if (!Number.isFinite(recordedAt.getTime())) throw new TypeError("recorded_at must be a valid timestamp");
  const payload = {
    actor: event.actor,
    commit_sha: event.commit_sha,
    details: event.details ?? {},
    event_type: event.event_type,
    manifest_sha256: event.manifest_sha256,
    prev_evidence_hash: prevEvidenceHash,
    provider: event.provider,
    recorded_at: recordedAt.toISOString(),
    release_id: event.release_id,
  };
  const canonicalPayload = canonicalizeJson(payload);
  return {
    evidence_id: event.evidence_id ?? randomUUID(),
    ...payload,
    prev_evidence_hash: prevEvidenceHash,
    canonical_payload: canonicalPayload,
    record_hash: sha256(canonicalPayload),
  };
}

export async function storeManifest(pool, manifest) {
  const errors = validateReleaseManifest(manifest);
  if (errors.length) throw new Error(`Release manifest rejected: ${errors.join("; ")}`);
  const envelope = buildManifestEnvelope(manifest);
  if (manifest.manifest_sha256 && manifest.manifest_sha256 !== envelope.manifestSha256) {
    throw new Error("supplied manifest_sha256 does not match canonical manifest payload");
  }
  const createdAt = new Date(manifest.created_at ?? new Date().toISOString()).toISOString();
  await pool.query(
    `INSERT INTO public.release_manifests
      (release_id, manifest_sha256, commit_sha, branch, target_environment, provider_order,
       gate_status, manifest_payload, canonical_payload, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,'PASSED',$7::jsonb,$8,$9::timestamptz)`,
    [manifest.release_id, envelope.manifestSha256, manifest.source.commit_sha, manifest.source.branch,
      manifest.source.target_environment, PROVIDER_ORDER, JSON.stringify(envelope.payload), envelope.canonicalPayload, createdAt],
  );
  return { release_id: manifest.release_id, manifest_sha256: envelope.manifestSha256 };
}

export async function appendReleaseEvidence(pool, event) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [event.release_id]);
    const manifest = await client.query(
      "SELECT manifest_sha256, commit_sha FROM public.release_manifests WHERE release_id = $1",
      [event.release_id],
    );
    if (manifest.rowCount !== 1 || manifest.rows[0].manifest_sha256.trim() !== event.manifest_sha256 ||
        manifest.rows[0].commit_sha.trim() !== event.commit_sha) {
      throw new Error("evidence does not match an existing immutable release manifest");
    }
    const latest = await client.query(
      "SELECT record_hash FROM public.release_evidence WHERE release_id = $1 ORDER BY seq_no DESC LIMIT 1",
      [event.release_id],
    );
    const envelope = buildEvidenceEnvelope(event, latest.rows[0]?.record_hash?.trim() ?? null);
    await client.query(
      `INSERT INTO public.release_evidence
        (evidence_id, release_id, manifest_sha256, commit_sha, provider, event_type, actor,
         prev_evidence_hash, record_hash, canonical_payload, details, recorded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::timestamptz)`,
      [envelope.evidence_id, envelope.release_id, envelope.manifest_sha256, envelope.commit_sha,
        envelope.provider, envelope.event_type, envelope.actor, envelope.prev_evidence_hash,
        envelope.record_hash, envelope.canonical_payload, JSON.stringify(envelope.details), envelope.recorded_at],
    );
    await client.query("COMMIT");
    return { evidence_id: envelope.evidence_id, prev_evidence_hash: envelope.prev_evidence_hash, record_hash: envelope.record_hash };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function verifyEvidenceChain(pool, releaseId) {
  const result = await pool.query(
    `SELECT evidence_id, release_id, manifest_sha256, commit_sha, provider, event_type, actor,
            prev_evidence_hash, record_hash, canonical_payload, details, recorded_at
       FROM public.release_evidence WHERE release_id = $1 ORDER BY seq_no ASC`,
    [releaseId],
  );
  let previous = null;
  for (const row of result.rows) {
    const expected = buildEvidenceEnvelope({
      evidence_id: row.evidence_id,
      release_id: row.release_id,
      manifest_sha256: row.manifest_sha256.trim(),
      commit_sha: row.commit_sha.trim(),
      provider: row.provider,
      event_type: row.event_type,
      actor: row.actor,
      details: row.details,
      recorded_at: new Date(row.recorded_at).toISOString(),
    }, previous);
    if ((row.prev_evidence_hash?.trim() ?? null) !== previous || row.canonical_payload !== expected.canonical_payload ||
        row.record_hash.trim() !== expected.record_hash) {
      throw new Error(`Release evidence chain verification failed at ${row.evidence_id}`);
    }
    previous = expected.record_hash;
  }
  return { release_id: releaseId, events_verified: result.rowCount, head_hash: previous };
}

async function main() {
  const [command, fileOrReleaseId] = process.argv.slice(2);
  if (command === "validate-manifest" || command === "create-manifest") {
    if (!fileOrReleaseId) throw new Error("usage: node scripts/release-control-plane.mjs validate-manifest <manifest.json>");
    const manifest = JSON.parse(await readFile(fileOrReleaseId, "utf8"));
    const errors = validateReleaseManifest(manifest);
    if (errors.length) throw new Error(errors.join("\n"));
    const envelope = buildManifestEnvelope(manifest);
    if (command === "create-manifest") {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(fileOrReleaseId, JSON.stringify({ ...envelope.payload, manifest_sha256: envelope.manifestSha256 }, null, 2) + "\n");
    }
    console.log(JSON.stringify({ valid: true, manifest_sha256: envelope.manifestSha256 }));
    return;
  }
  if (!process.env.RELEASE_EVIDENCE_DATABASE_URL) throw new Error("RELEASE_EVIDENCE_DATABASE_URL is required for database operations");
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: process.env.RELEASE_EVIDENCE_DATABASE_URL, max: 2, ssl: process.env.RELEASE_EVIDENCE_SSL === "require" ? { rejectUnauthorized: true } : undefined });
  try {
    if (command === "store-manifest") {
      const manifest = JSON.parse(await readFile(fileOrReleaseId, "utf8"));
      console.log(JSON.stringify(await storeManifest(pool, manifest)));
    } else if (command === "append-evidence") {
      const event = JSON.parse(await readFile(fileOrReleaseId, "utf8"));
      console.log(JSON.stringify(await appendReleaseEvidence(pool, event)));
    } else if (command === "verify-chain") {
      console.log(JSON.stringify(await verifyEvidenceChain(pool, fileOrReleaseId)));
    } else {
      throw new Error("commands: validate-manifest, create-manifest, store-manifest, append-evidence, verify-chain");
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
