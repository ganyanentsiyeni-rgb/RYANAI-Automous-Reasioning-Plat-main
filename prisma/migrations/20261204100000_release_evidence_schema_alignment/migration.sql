-- Align public.release_evidence with prisma/schema.prisma so `prisma migrate diff`
-- reports no drift (the ephemeral Postgres and fresh-stack jobs both gate on it).
--
-- The composite foreign key (release_id, manifest_sha256) -> release_manifests
-- already guarantees the release exists, and release_manifests has a unique
-- constraint on that pair. The single-column foreign key on release_id created
-- by 20261202150000_release_control_plane is therefore redundant and is dropped.
-- Its ON DELETE RESTRICT protection is preserved by the composite constraint.
--
-- The provider and event_type column types were already constrained by CHECK
-- clauses; the schema now declares them as TEXT to match the database.

ALTER TABLE public.release_evidence
  DROP CONSTRAINT IF EXISTS release_evidence_release_id_fkey;
