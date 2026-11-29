# Attachment orphan cleanup

The orphan cleanup worker is separate from malware scanning and remains independently opt-in.

## Eligibility and safeguards

- Only objects in `ryanai-attachments` or `ryanai-comms-attachments` with a matching scan record are considered.
- Cleanup and malware scanning use mutually exclusive database leases on the scan row. Cleanup claims carry a per-claim token and 15-minute expiry; the scanner refuses rows with a live cleanup lease, and cleanup refuses rows with a live scanner lease.
- Completion and failure are finalized through a token-checked service-role RPC. A worker crash leaves an expiring lease; a failed Storage removal releases the lease while preserving the attempt/error audit, and a lost finalization lease is retried after expiry.
- Object paths are immutable generations. Cleanup leases are locked against concurrent Storage replacement; a path with prior scan history cannot be reinserted after its bytes are removed. A new upload must allocate a new random path.
- The path must match the recorded owner UUID and contain valid conversation and message UUID segments.
- For chat attachments, the owning message row must no longer exist for that conversation. For Comms attachments, either the message is gone or the exact owner/message/object metadata reservation is gone; this also recovers Storage bytes left behind by an ambiguous upload failure or reservation cleanup.
- The default grace period is 7 days (configurable from 1 to 90 days), protecting uploads that have not yet been committed to a message.
- Infected objects are excluded; their separate quarantine retention policy remains authoritative.
- Each cycle claims at most 100 candidates using `FOR UPDATE SKIP LOCKED`; expired claims are reclaimable, and attempts remain capped at five with six-hour spacing.
- Failed removals are retried no more than five times, at least six hours apart.
- Bytes are deleted through the Supabase Storage API. Scan rows remain as audit records with `orphan_purged_at`.

This deliberately favors false negatives over deleting a possibly referenced object. It will not remove an object merely because attachment metadata is absent from a message body; the message row itself must be gone.

## Opt-in configuration

Set `ATTACHMENT_ORPHAN_CLEANUP_ENABLED=true` only after applying the private attachment, malware scan, orphan cleanup, and coordinated lease migrations in a staging project and verifying behavior with two accounts.

- `ATTACHMENT_ORPHAN_GRACE_DAYS` (default 7; 1–90)
- `ATTACHMENT_ORPHAN_CLEANUP_INTERVAL_MS` (default 21600000; 60000–86400000)
- Requires server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- Does not require ClamAV and does not enable malware scanning.

Back up database and object storage before rollout. Confirm retention/legal requirements, verify that referenced objects are never selected, and test deletion and retry behavior in staging. Do not run cleanup against production until these checks pass.
