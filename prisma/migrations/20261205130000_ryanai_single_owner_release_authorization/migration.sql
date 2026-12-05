-- RyanAI single-owner release authorization.
-- Preserve attribution and one-time consumption while removing the
-- second-person separation-of-duties rule that conflicts with owner governance.
-- Owner-approved via PR #1448. No rows or approval evidence are deleted.
-- Schema change only; never applied automatically to hosted environments.

ALTER TABLE public.release_approvals
  DROP CONSTRAINT IF EXISTS release_approval_separation_of_duties;
