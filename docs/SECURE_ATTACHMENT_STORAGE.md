# RyanAI conversation attachment storage

RyanAI chat attachments use the private bucket `ryanai-attachments`. Comms uses the separate private bucket `ryanai-comms-attachments` and `communication_attachments` metadata bound to `communication_conversations` and `communication_messages`. Message rows retain object paths and metadata, not file bytes or public URLs.

## Enforced limits

The quota migration `20261030130000_attachment_quota_enforcement.sql` defines:

| Limit | Value |
| --- | ---: |
| Individual file | 20 MiB |
| Files per message | 8 |
| Combined files per message | 40 MiB |
| Stored files per account | 500 MiB |
| Upload requests per account | 100 per hour |
| Conversation archive import/export | 250 MiB |

The database quota trigger validates the owner/conversation relationship, uses a transaction-scoped advisory lock for per-account quota checks, and records upload events for a 48-hour rate window. Confirm that the deployed Supabase Storage version populates `storage.objects.metadata->>'size'` as expected before enabling the quotas in staging.

The client validates the extension/MIME allowlist and common file signatures for early feedback. Client checks are not an authorization boundary; Storage policies and database triggers are authoritative.

## Upload, scan and download lifecycle

1. The authenticated client creates a provisional message with a UUID before requesting upload URLs. The message row must exist before Storage insertion.
2. A signed upload URL is created for a unique path: `user UUID/conversation UUID/message UUID/random ID-filename`.
3. The browser sends the original file bytes to the signed URL (not multipart form data), reports byte progress, and supports cancellation.
4. If any file in the batch fails or is cancelled, the client attempts to remove every reserved object path. The user can retry with the retained file selection.
5. Attachment metadata and object paths are persisted against the provisional message after successful upload. Failed persistence attempts clean up uploaded objects and the provisional message where possible.
6. Storage triggers validate quotas and owner/conversation/message paths, then enqueue a malware scan when final byte-size metadata is available. Signed-upload reservation rows may be finalized by a Storage UPDATE before the scan row exists.
7. Each object path is one immutable generation. Replacing bytes requires a new random path; a path with prior scan history cannot be reused after deletion. Infected/purged objects and objects under an active cleanup lease cannot be replaced. This preserves the original scan verdict and prevents a cleanup worker from deleting a newly uploaded replacement.
8. Authenticated reads are allowed only for the owning user/conversation and only after the scan state is `clean`. Infected objects remain private quarantine objects until the retention worker removes their bytes through the Storage API.
9. Downloads/previews use short-lived signed read URLs. Conversation export packages original attachment bytes in a TAR archive; import validates the archive, revalidates files, regenerates IDs/object paths, and creates a separate conversation.

## Database migration order

Apply only in a disposable/local Supabase project first, in this exact order:

1. `20261030120000_private_conversation_attachments.sql` — private bucket and owner/conversation Storage CRUD policies.
2. `20261030130000_attachment_quota_enforcement.sql` — path validation, upload limits and rate accounting.
3. `20261030140000_attachment_malware_scan_quarantine.sql` — scan queue and clean-only authenticated reads.
4. `20261031100000_attachment_quarantine_retention.sql` — infected-object retention audit state.
5. `20261031110000_attachment_orphan_cleanup.sql` — conservative orphan cleanup queue and audit state.
6. `20261031120000_attachment_message_path_guard.sql` — requires the message UUID to exist in the conversation named in the object path.
7. `20261105130000_comms_secure_attachments.sql` — provisions the private Comms bucket, owner-bound metadata, and Comms Storage guards.
8. `20261105193000_attachment_signed_upload_reservations.sql` — validates final signed-upload metadata and enqueues scans after INSERT or UPDATE.
9. `20261129120000_finalize_exhausted_attachment_scans.sql`, `20261129130000_coordinate_attachment_cleanup_leases.sql`, and `20261129140000_quarantine_purge_leases.sql` — terminal recovery and coordinated cleanup leases.
10. `20261129150000_immutable_attachment_object_generations.sql` — preserves scan history and fences replacement against active cleanup.
11. `20261129160000_comms_attachment_identity_audit.sql` — enforces unique inbound provider-media identity and audits metadata deletion. Keep this Supabase migration paired with `prisma/migrations/20261129160000_comms_attachment_identity_audit/migration.sql` and the Prisma schema index.
12. `20261129170000_cleanup_detached_comms_attachment_objects.sql` — makes scan-recorded Comms objects eligible for leased orphan cleanup when their metadata reservation is gone, even if the parent message remains. Keep paired with `prisma/migrations/20261129170000_cleanup_detached_comms_attachment_objects/migration.sql`.

The scanner and orphan cleanup workers remain opt-in. Do not enable either worker merely because migrations are present. Malware scanning requires a private ClamAV daemon and server-only Supabase service-role credentials. Orphan cleanup independently requires server-only Supabase service-role credentials.

## Required staging acceptance tests

Use two distinct Supabase Auth users (A and B), separate conversations, and messages created before upload.

- As A, upload several allowed file types and verify the stored bytes match the original file hashes.
- As B, attempt to list, download, create a signed read URL, upload with upsert to A's path, update, and remove A's object. Every operation must be denied.
- As A, verify legitimate listing/download and signed URL access after the scan is clean.
- Verify pending, scanning, infected, and failed objects cannot be read or signed for reading.
- Verify duplicate concurrent inbound provider-media webhooks resolve to one owner/source/media reservation and cannot bind that media ID to a different message; verify metadata deletion emits an audit event.
- Verify a signed-upload reservation can finalize before a scan row exists; then verify a scanned path cannot be reused by INSERT, an existing infected/purged path cannot be updated, path renames are rejected, and an active orphan/quarantine cleanup lease blocks replacement.
- Verify invalid owner/conversation/message path IDs and a message from another conversation are rejected; confirm unrelated buckets are unaffected.
- Verify per-file, per-message, per-account and hourly quotas, including concurrent uploads and actual Storage metadata size accounting.
- Exercise upload progress, cancel, retry, partial failure, preview, original download, conversation deletion, export, import, and byte/hash integrity at Android-sized and desktop browser viewports.
- Verify infected-object retention and orphan cleanup only delete eligible objects, use the Supabase Storage API, and preserve audit records.
- Attach HTTP status/error evidence, object state, scan state, and before/after hashes to the issue/release record.

## Backup, rollback and production policy

Before any staging or production migration, take a database backup and object-storage inventory/backup. Rehearse migration application, restore, and rollback in a disposable project using the exact migration set. Restore database and matching object bytes together; verify object counts and representative hashes before reopening uploads.

For a failed rollout, disable the corresponding opt-in worker and block new attachment uploads at the application/configuration layer. Preserve object bytes and scan/audit rows. Never manually delete rows from `storage.objects`; remove bytes through the Supabase Storage API.

No production migration or rollout is authorized by this repository change. Production remains blocked until the two-account tests, Android/desktop E2E, Storage metadata verification, and backup/restore rehearsal are recorded and reviewed.


## Comms attachment extension

Comms uses an owner-bound bucket, metadata table, Storage path/quota and scan-enqueue triggers, and the existing durable ClamAV scan queue and quarantine cleanup. The owner-only Comms workspace issues one-use signed upload tokens, polls scan state, and exposes clean-only downloads. Reservation and scan lifecycle events are written to a dedicated RLS-protected audit table. Apply the Prisma migration before the Supabase migration in disposable staging. Set `RYANAI_OWNER_AUTH_USER_ID` to the verified Supabase owner UUID before enabling inbound media. Verify cross-account isolation, quotas, scan gating and backup/restore before production. No live migration or scanner activation is authorized by this code change.
