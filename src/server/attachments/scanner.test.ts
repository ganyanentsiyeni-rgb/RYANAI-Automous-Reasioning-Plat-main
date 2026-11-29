import net from 'node:net';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeExhaustedAttachmentScans, purgeExpiredQuarantinedAttachments, quarantinePurgeCutoff, scanWithClamAv } from './scanner';

const attachmentGenerationMigration = readFileSync(
  new URL('../../../supabase/migrations/20261129150000_immutable_attachment_object_generations.sql', import.meta.url),
  'utf8',
);

const detachedCommsOrphanMigration = readFileSync(
  new URL('../../../supabase/migrations/20261129170000_cleanup_detached_comms_attachment_objects.sql', import.meta.url),
  'utf8',
);

const quarantinePurgeMigration = readFileSync(
  new URL('../../../supabase/migrations/20261129140000_quarantine_purge_leases.sql', import.meta.url),
  'utf8',
);

const originalHost = process.env.CLAMAV_HOST;
const originalPort = process.env.CLAMAV_PORT;
const originalTimeout = process.env.CLAMAV_TIMEOUT_MS;

afterEach(() => {
  if (originalHost === undefined) delete process.env.CLAMAV_HOST;
  else process.env.CLAMAV_HOST = originalHost;
  if (originalPort === undefined) delete process.env.CLAMAV_PORT;
  else process.env.CLAMAV_PORT = originalPort;
  if (originalTimeout === undefined) delete process.env.CLAMAV_TIMEOUT_MS;
  else process.env.CLAMAV_TIMEOUT_MS = originalTimeout;
});

async function withClamAvReply(reply: string, run: (port: number, received: Buffer[]) => Promise<void>) {
  const received: Buffer[] = [];
  const server = net.createServer((socket) => {
    socket.on('data', (chunk) => {
      received.push(Buffer.from(chunk));
      const request = Buffer.concat(received);
      if (request.length >= 4 && request.subarray(-4).every((byte) => byte === 0)) socket.end(reply);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('ClamAV test server did not bind a TCP port.');
  try {
    await run(address.port, received);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}


describe('attachment object generation immutability', () => {
  it('guards both private buckets and preserves tombstoned scan paths', () => {
    expect(attachmentGenerationMigration).toContain("'ryanai-attachments', 'ryanai-comms-attachments'");
    expect(attachmentGenerationMigration).toContain('BEFORE INSERT OR UPDATE ON storage.objects');
    expect(attachmentGenerationMigration).toContain('FOR UPDATE');
    expect(attachmentGenerationMigration).toContain('An infected or purged attachment generation cannot be replaced');
    expect(attachmentGenerationMigration).toContain('An attachment under cleanup lease cannot be replaced');
    expect(attachmentGenerationMigration).toContain('An attachment generation with scan history cannot be replaced; allocate a new object path');
    expect(attachmentGenerationMigration).toContain('Attachment path has prior scan history; allocate a new object path');
    expect(attachmentGenerationMigration).toContain('OLD.name <> NEW.name');
    expect(attachmentGenerationMigration).not.toMatch(/DELETE\\s+FROM\\s+public\\.ryanai_attachment_scans/i);
  });

  it('allows Storage to finalize a signed-upload reservation before a scan row exists', () => {
    expect(attachmentGenerationMigration).toContain('Storage signed-upload reservations may be finalized by an UPDATE before a');
    expect(attachmentGenerationMigration).toContain('IF FOUND THEN');
  });
});

describe('detached Comms attachment orphan recovery', () => {
  it('claims Comms objects whose metadata reservation was removed even if the message remains', () => {
    expect(detachedCommsOrphanMigration).toContain('public.communication_attachments a');
    expect(detachedCommsOrphanMigration).toContain('a.object_name = s.object_name');
    expect(detachedCommsOrphanMigration).toContain('OR NOT EXISTS (');
    expect(detachedCommsOrphanMigration).toContain('a.communication_message_id = split_part(s.object_name');
    expect(detachedCommsOrphanMigration).toContain('FOR UPDATE SKIP LOCKED');
    expect(detachedCommsOrphanMigration).toContain('orphan_cleanup_lease_token = gen_random_uuid()');
    expect(detachedCommsOrphanMigration).toContain('TO service_role');
  });
});

describe('exhausted attachment scan recovery', () => {
  it('runs terminal recovery before queue claims and returns the finalized row count', async () => {
    const rpc = vi.fn(async () => ({ data: 3, error: null }));
    await expect(finalizeExhaustedAttachmentScans({ rpc } as never)).resolves.toBe(3);
    expect(rpc).toHaveBeenCalledWith('finalize_ryanai_attachment_scan_exhausted_v1');
  });

  it('does not continue queue processing when terminal recovery fails', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'recovery unavailable' } }));
    await expect(finalizeExhaustedAttachmentScans({ rpc } as never)).rejects.toEqual({ message: 'recovery unavailable' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('treats an empty recovery result as no rows finalized', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    await expect(finalizeExhaustedAttachmentScans({ rpc } as never)).resolves.toBe(0);
  });
});

describe('ClamAV INSTREAM protocol', () => {
  it('sends a length-prefixed stream and accepts a clean response', async () => {
    await withClamAvReply('stream: OK\0', async (port, received) => {
      process.env.CLAMAV_HOST = '127.0.0.1';
      process.env.CLAMAV_PORT = String(port);
      await expect(scanWithClamAv(new TextEncoder().encode('safe attachment'))).resolves.toBe('clean');
      const request = Buffer.concat(received);
      expect(request.subarray(0, 10)).toEqual(Buffer.from('zINSTREAM\0'));
      expect(request.includes(Buffer.from('safe attachment'))).toBe(true);
    });
  });

  it('returns infected when ClamAV reports a complete detection response', async () => {
    await withClamAvReply('stream: test-signature FOUND\0', async (port) => {
      process.env.CLAMAV_HOST = '127.0.0.1';
      process.env.CLAMAV_PORT = String(port);
      await expect(scanWithClamAv(new TextEncoder().encode('test payload'))).resolves.toBe('infected');
    });
  });

  it('rejects malformed timeout configuration before opening a socket', async () => {
    process.env.CLAMAV_HOST = '127.0.0.1';
    process.env.CLAMAV_PORT = '1';
    process.env.CLAMAV_TIMEOUT_MS = 'not-a-number';
    await expect(scanWithClamAv(new TextEncoder().encode('payload'))).rejects.toThrow(
      'CLAMAV_TIMEOUT_MS must be an integer between 1000 and 300000.',
    );
  });

  it('rejects payloads above the enforced 20 MiB upload limit', async () => {
    process.env.CLAMAV_HOST = '127.0.0.1';
    await expect(scanWithClamAv(new Uint8Array(20 * 1024 * 1024 + 1))).rejects.toThrow(
      'Attachment size is outside the scanner limit.',
    );
  });

  it('rejects empty payloads', async () => {
    process.env.CLAMAV_HOST = '127.0.0.1';
    await expect(scanWithClamAv(new Uint8Array())).rejects.toThrow(
      'Attachment size is outside the scanner limit.',
    );
  });
});

describe('quarantine retention policy', () => {
  it('calculates the exact retention cutoff', () => {
    expect(quarantinePurgeCutoff(new Date('2026-10-31T12:00:00.000Z'), 30))
      .toBe('2026-10-01T12:00:00.000Z');
  });

  it('rejects unsafe retention windows', () => {
    expect(() => quarantinePurgeCutoff(new Date('2026-10-31T12:00:00.000Z'), 0)).toThrow(
      'ATTACHMENT_QUARANTINE_RETENTION_DAYS must be an integer between 1 and 3650.',
    );
    expect(() => quarantinePurgeCutoff(new Date('2026-10-31T12:00:00.000Z'), 3651)).toThrow(
      'ATTACHMENT_QUARANTINE_RETENTION_DAYS must be an integer between 1 and 3650.',
    );
    expect(() => quarantinePurgeCutoff(new Date('invalid'), 30)).toThrow('A valid current date is required.');
  });
});


describe('quarantine purge execution', () => {
  it('defines bounded, token-fenced service-role claims for both private buckets', () => {
    expect(quarantinePurgeMigration).toContain("s.status = 'infected'");
    expect(quarantinePurgeMigration).toContain("'ryanai-attachments', 'ryanai-comms-attachments'");
    expect(quarantinePurgeMigration).toContain('FOR UPDATE SKIP LOCKED');
    expect(quarantinePurgeMigration).toContain('LEAST(GREATEST(COALESCE(p_limit, 25), 1), 25)');
    expect(quarantinePurgeMigration).toContain('s.quarantine_purge_lease_token = p_lease_token');
    expect(quarantinePurgeMigration).toContain("interval '6 hours'");
    expect(quarantinePurgeMigration).toContain("interval '15 minutes'");
    expect(quarantinePurgeMigration).toContain('TO service_role');
    expect(quarantinePurgeMigration).not.toMatch(/DELETE\s+FROM\s+storage\.objects/i);
  });
  const originalRetention = process.env.ATTACHMENT_QUARANTINE_RETENTION_DAYS;
  afterEach(() => {
    if (originalRetention === undefined) delete process.env.ATTACHMENT_QUARANTINE_RETENTION_DAYS;
    else process.env.ATTACHMENT_QUARANTINE_RETENTION_DAYS = originalRetention;
  });

  function makeClient(jobs: Array<{ id: number; bucket_id: string; object_name: string; lease_token: string }>, removeErrors: Record<number, { message: string }> = {}, finalizeErrors: Record<number, { message: string }> = {}) {
    const removed: Array<{ bucket: string; paths: string[] }> = [];
    const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'claim_ryanai_quarantine_purge_v1') return { data: jobs, error: null };
      if (name === 'finish_ryanai_quarantine_purge_v1') {
        const id = Number(args?.p_id);
        return { data: null, error: finalizeErrors[id] ?? null };
      }
      return { data: null, error: { message: 'unexpected RPC' } };
    });
    return {
      rpc,
      removed,
      storage: { from(bucket: string) { return { async remove(paths: string[]) {
        const id = jobs.find((job) => job.bucket_id === bucket && job.object_name === paths[0])?.id;
        removed.push({ bucket, paths });
        return { error: id === undefined ? null : removeErrors[id] ?? null };
      } }; } },
    };
  }

  const jobs = [
    { id: 11, bucket_id: 'ryanai-comms-attachments', object_name: 'owner/conversation/message/file-a', lease_token: 'lease-a' },
    { id: 12, bucket_id: 'ryanai-attachments', object_name: 'owner/conversation/message/file-b', lease_token: 'lease-b' },
  ];

  it('claims a bounded batch and removes each expired infected object separately with token-fenced audit', async () => {
    process.env.ATTACHMENT_QUARANTINE_RETENTION_DAYS = '30';
    const client = makeClient(jobs);
    await expect(purgeExpiredQuarantinedAttachments(client as never, new Date('2026-11-05T12:00:00.000Z'))).resolves.toBe(2);
    expect(client.rpc).toHaveBeenNthCalledWith(1, 'claim_ryanai_quarantine_purge_v1', {
      p_scanned_before: '2026-10-06T12:00:00.000Z', p_limit: 25,
    });
    expect(client.removed).toEqual([
      { bucket: jobs[0].bucket_id, paths: [jobs[0].object_name] },
      { bucket: jobs[1].bucket_id, paths: [jobs[1].object_name] },
    ]);
    expect(client.rpc).toHaveBeenNthCalledWith(2, 'finish_ryanai_quarantine_purge_v1', {
      p_id: 11, p_lease_token: 'lease-a', p_purged: true, p_error: null,
    });
    expect(client.rpc).toHaveBeenNthCalledWith(3, 'finish_ryanai_quarantine_purge_v1', {
      p_id: 12, p_lease_token: 'lease-b', p_purged: true, p_error: null,
    });
  });

  it('finalizes individual Storage failures without marking them purged and continues other objects', async () => {
    const client = makeClient(jobs, { 11: { message: 'storage unavailable' } });
    await expect(purgeExpiredQuarantinedAttachments(client as never, new Date('2026-11-05T12:00:00.000Z'))).resolves.toBe(1);
    expect(client.rpc).toHaveBeenNthCalledWith(2, 'finish_ryanai_quarantine_purge_v1', {
      p_id: 11, p_lease_token: 'lease-a', p_purged: false, p_error: 'storage unavailable',
    });
    expect(client.rpc).toHaveBeenNthCalledWith(3, 'finish_ryanai_quarantine_purge_v1', {
      p_id: 12, p_lease_token: 'lease-b', p_purged: true, p_error: null,
    });
  });

  it('leaves a failed finalization lease to expire for safe retry', async () => {
    const client = makeClient([jobs[0]], {}, { 11: { message: 'database unavailable' } });
    await expect(purgeExpiredQuarantinedAttachments(client as never, new Date('2026-11-05T12:00:00.000Z'))).resolves.toBe(0);
    expect(client.rpc).toHaveBeenCalledWith('finish_ryanai_quarantine_purge_v1', {
      p_id: 11, p_lease_token: 'lease-a', p_purged: true, p_error: null,
    });
  });

  it('fails closed when the durable claim RPC fails', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'claim unavailable' } }));
    const client = { rpc, storage: { from: vi.fn() } };
    await expect(purgeExpiredQuarantinedAttachments(client as never, new Date('2026-11-05T12:00:00.000Z')))
      .rejects.toEqual({ message: 'claim unavailable' });
    expect(client.storage.from).not.toHaveBeenCalled();
  });

  it('rejects invalid retention configuration before claiming work', async () => {
    process.env.ATTACHMENT_QUARANTINE_RETENTION_DAYS = '0';
    const rpc = vi.fn();
    const client = { rpc, storage: { from: vi.fn() } };
    await expect(purgeExpiredQuarantinedAttachments(client as never, new Date('2026-11-05T12:00:00.000Z')))
      .rejects.toThrow('ATTACHMENT_QUARANTINE_RETENTION_DAYS must be an integer between 1 and 3650.');
    expect(rpc).not.toHaveBeenCalled();
  });
});
