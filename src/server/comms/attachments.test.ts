import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { COMMS_ATTACHMENT_BUCKET, getCommsAttachmentScanStates } from './attachments';

const attachmentIdentityMigration = readFileSync(
  new URL('../../../supabase/migrations/20261129160000_comms_attachment_identity_audit.sql', import.meta.url),
  'utf8',
);
const attachmentPrismaSchema = readFileSync(
  new URL('../../../prisma/schema.prisma', import.meta.url),
  'utf8',
);

function makeStorage(options: {
  scans?: Array<{ object_name: string; status: string }>;
  objects?: string[];
} = {}) {
  const list = vi.fn(async () => ({
    data: (options.objects ?? []).map(name => ({ name })),
    error: null,
  }));
  class ScanQuery {
    select() { return this; }
    eq() { return this; }
    in() { return this; }
    then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
      return Promise.resolve({ data: options.scans ?? [], error: null }).then(resolve, reject);
    }
  }
  return {
    client: {
      from(table: string) {
        if (table !== 'ryanai_attachment_scans') throw new Error('Unexpected scan table.');
        return new ScanQuery();
      },
      storage: {
        from(bucket: string) {
          if (bucket !== COMMS_ATTACHMENT_BUCKET) throw new Error('Unexpected attachment bucket.');
          return { list };
        },
      },
    } as never,
    list,
  };
}

describe('Comms attachment scan state recovery', () => {
  it('does not treat an uploaded object with a missing scan row as a missing upload', async () => {
    const storage = makeStorage({ objects: ['photo.png'] });
    await expect(getCommsAttachmentScanStates(storage.client, [
      { id: 'attachment-1', objectName: 'owner/conversation/message/photo.png' },
    ])).resolves.toEqual({ 'attachment-1': 'uploaded_pending_scan' });
    expect(storage.list).toHaveBeenCalledWith('owner/conversation/message', { limit: 100, search: 'photo.png' });
  });

  it('keeps a missing object retryable while preserving failed scanner states', async () => {
    const storage = makeStorage({
      scans: [{ object_name: 'owner/conversation/message/rejected.pdf', status: 'failed' }],
    });
    await expect(getCommsAttachmentScanStates(storage.client, [
      { id: 'missing', objectName: 'owner/conversation/message/not-uploaded.png' },
      { id: 'failed', objectName: 'owner/conversation/message/rejected.pdf' },
    ])).resolves.toEqual({ missing: 'missing', failed: 'failed' });
    expect(storage.list).toHaveBeenCalledTimes(1);
  });

  it('fails closed when object presence cannot be verified', async () => {
    const storage = makeStorage();
    storage.list.mockResolvedValue({ data: null, error: { message: 'storage unavailable' } } as never);
    await expect(getCommsAttachmentScanStates(storage.client, [
      { id: 'attachment-1', objectName: 'owner/conversation/message/photo.png' },
    ])).rejects.toThrow('storage unavailable');
  });
});


describe('Comms attachment metadata lifecycle contract', () => {
  it('enforces one provider media identity per owner and source at the database layer', () => {
    expect(attachmentIdentityMigration).toContain(
      'communication_attachments_provider_media_identity_key',
    );
    expect(attachmentIdentityMigration).toContain(
      'ON public.communication_attachments(owner_user_id, source, provider_media_id)',
    );
    expect(attachmentPrismaSchema).toContain(
      '@@unique([ownerUserId, source, providerMediaId], map: "communication_attachments_provider_media_identity_key")',
    );
  });

  it('retains a metadata_removed audit event when reservation metadata is deleted', () => {
    expect(attachmentIdentityMigration).toContain("'metadata_removed'");
    expect(attachmentIdentityMigration).toContain('AFTER DELETE ON public.communication_attachments');
    expect(attachmentIdentityMigration).toContain('OLD.object_name');
  });
});
