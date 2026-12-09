-- Bind each owner-approved outbound dispatch to its exact approval row.
-- Existing and inbound automated dispatches remain NULL; no historical inference is attempted.
ALTER TABLE public.outbound_comms_dispatches
  ADD COLUMN IF NOT EXISTS approval_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS outbound_comms_dispatches_approval_id_key
  ON public.outbound_comms_dispatches (approval_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'outbound_comms_dispatches_approval_id_fkey'
       AND conrelid = 'public.outbound_comms_dispatches'::regclass
  ) THEN
    ALTER TABLE public.outbound_comms_dispatches
      ADD CONSTRAINT outbound_comms_dispatches_approval_id_fkey
      FOREIGN KEY (approval_id)
      REFERENCES public.comms_send_approvals(id)
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
