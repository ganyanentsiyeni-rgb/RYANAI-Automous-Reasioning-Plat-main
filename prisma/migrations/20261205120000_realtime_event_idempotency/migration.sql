ALTER TABLE "public"."realtime_events"
  ADD COLUMN "idempotency_key" VARCHAR(200);

-- Nullable keys preserve existing non-idempotent publishers. A scoped partial
-- unique index serializes concurrent retries without constraining NULL events.
CREATE UNIQUE INDEX "realtime_events_idempotency_scope_key"
  ON "public"."realtime_events" ("audience_type", "audience_id", "channel", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
