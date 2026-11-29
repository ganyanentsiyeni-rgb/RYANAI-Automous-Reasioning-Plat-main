import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import net from 'node:net';
import { validateCommsFileSignature } from '../comms/attachments.js';

type ScanJob = { bucket_id: string; object_name: string; attempt: number; lease_token: string };
type ScanResult = 'clean' | 'infected';
type QuarantinePurgeJob = { id: number; bucket_id: string; object_name: string; lease_token: string };

type ScannerDatabase = {
  public: {
    Tables: {
      communication_attachments: { Row: { object_name: string; mime_type: string }; Insert: { object_name: string; mime_type: string }; Update: { object_name?: string; mime_type?: string }; Relationships: [] };
      ryanai_attachment_scans: {
        Row: {
          bucket_id: string;
          object_name: string;
          status: 'pending' | 'scanning' | 'clean' | 'infected' | 'failed';
          purged_at: string | null;
          scanned_at: string | null;
        };
        Insert: {
          bucket_id: string;
          object_name: string;
          status?: 'pending' | 'scanning' | 'clean' | 'infected' | 'failed';
          purged_at?: string | null;
          scanned_at?: string | null;
        };
        Update: {
          bucket_id?: string;
          object_name?: string;
          status?: 'pending' | 'scanning' | 'clean' | 'infected' | 'failed';
          purged_at?: string | null;
          scanned_at?: string | null;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      claim_ryanai_quarantine_purge_v1: { Args: { p_scanned_before: string; p_limit: number }; Returns: QuarantinePurgeJob[] };
      finish_ryanai_quarantine_purge_v1: { Args: { p_id: number; p_lease_token: string; p_purged: boolean; p_error: string | null }; Returns: undefined };
      finalize_ryanai_attachment_scan_exhausted_v1: {
        Args: Record<string, never>;
        Returns: number;
      };
      claim_ryanai_attachment_scan_v2: {
        Args: Record<string, never>;
        Returns: ScanJob[];
      };
      finish_ryanai_attachment_scan_v2: {
        Args: {
          p_bucket_id: string;
          p_object_name: string;
          p_status: ScanResult | 'failed';
          p_error: string | null;
          p_lease_token: string;
        };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};


const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_CLAMAV_RESPONSE_BYTES = 4096;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(name + ' is required when attachment scanning is enabled.');
  return value;
}

function boundedInteger(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(name + ` must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export async function finalizeExhaustedAttachmentScans(
  supabase: Pick<SupabaseClient<ScannerDatabase>, 'rpc'>,
): Promise<number> {
  const { data, error } = await supabase.rpc('finalize_ryanai_attachment_scan_exhausted_v1');
  if (error) throw error;
  return data ?? 0;
}

export async function scanWithClamAv(bytes: Uint8Array): Promise<ScanResult> {
  const host = required('CLAMAV_HOST');
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error('Attachment size is outside the scanner limit.');
  }
  const port = boundedInteger('CLAMAV_PORT', 3310, 1, 65535);
  const timeoutMs = boundedInteger('CLAMAV_TIMEOUT_MS', 60000, 1000, 300000);

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const response: Buffer[] = [];
    let responseBytes = 0;
    let settled = false;
    const finish = (error?: Error, result?: ScanResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(result!);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error('ClamAV scan timed out.')));
    socket.on('error', (error) => finish(error));
    socket.on('data', (chunk: Buffer) => {
      responseBytes += chunk.length;
      if (responseBytes > MAX_CLAMAV_RESPONSE_BYTES) {
        finish(new Error('ClamAV response exceeded the allowed size.'));
        return;
      }
      response.push(chunk);
      const text = Buffer.concat(response, responseBytes).toString('utf8');
      const complete = text.endsWith('\0') || text.endsWith('\n');
      if (!complete) return;
      if (/\bFOUND(?:\0|\n)$/.test(text)) finish(undefined, 'infected');
      else if (/\bOK(?:\0|\n)$/.test(text)) finish(undefined, 'clean');
      else finish(new Error('ClamAV returned an unrecognized response.'));
    });
    socket.on('connect', () => {
      socket.write(Buffer.from('zINSTREAM\0'));
      const chunkSize = 64 * 1024;
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        const chunk = Buffer.from(bytes.slice(offset, Math.min(offset + chunkSize, bytes.byteLength)));
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length, 0);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}


const QUARANTINE_PURGE_BATCH_SIZE = 25;
const DEFAULT_QUARANTINE_RETENTION_DAYS = 30;

export function quarantinePurgeCutoff(now: Date, retentionDays: number): string {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
    throw new Error('ATTACHMENT_QUARANTINE_RETENTION_DAYS must be an integer between 1 and 3650.');
  }
  if (!Number.isFinite(now.getTime())) throw new Error('A valid current date is required.');
  return new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

/** Claims and purges infected bytes one object at a time; scan rows remain audit records. */
export async function purgeExpiredQuarantinedAttachments(
  supabase: Pick<SupabaseClient<ScannerDatabase>, 'rpc' | 'storage'>,
  now = new Date(),
): Promise<number> {
  const retentionDays = boundedInteger(
    'ATTACHMENT_QUARANTINE_RETENTION_DAYS',
    DEFAULT_QUARANTINE_RETENTION_DAYS,
    1,
    3650,
  );
  const cutoff = quarantinePurgeCutoff(now, retentionDays);
  const { data, error } = await supabase.rpc('claim_ryanai_quarantine_purge_v1', {
    p_scanned_before: cutoff,
    p_limit: QUARANTINE_PURGE_BATCH_SIZE,
  });
  if (error) throw error;
  const jobs = (data as QuarantinePurgeJob[] | null) ?? [];
  let purged = 0;

  for (const job of jobs) {
    const removeError: { message: string } | null = await (async () => {
      try {
        const result = await supabase.storage.from(job.bucket_id).remove([job.object_name]);
        return result.error;
      } catch (error) {
        return { message: error instanceof Error ? error.message : 'Unknown Storage removal failure' };
      }
    })();
    let removeError: { message: string } | null = null;
    try {
      const result = await supabase.storage.from(job.bucket_id).remove([job.object_name]);
      removeError = result.error;
    } catch (error) {
      removeError = { message: error instanceof Error ? error.message : 'Unknown Storage removal failure' };
    }

    const { error: finalizeError } = await supabase.rpc('finish_ryanai_quarantine_purge_v1', {
      p_id: job.id,
      p_lease_token: job.lease_token,
      p_purged: !removeError,
      p_error: removeError?.message.slice(0, 300) ?? null,
    });
    if (finalizeError) {
      // Keep the lease until expiry; retry is idempotent if Storage already removed the bytes.
      console.error('[attachment-scanner] quarantine purge finalization failed', {
        id: job.id,
        message: finalizeError.message,
      });
      continue;
    }
    if (removeError) {
      console.error('[attachment-scanner] quarantined object purge failed', {
        id: job.id,
        bucketId: job.bucket_id,
        message: removeError.message,
      });
      continue;
    }
    purged += 1;
  }
  return purged;
}

export function startAttachmentScanner(): () => void {
  const supabase = createClient<ScannerDatabase>(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let stopped = false;
  let active = false;
  let lastPurgeAt = 0;
  const purgeIntervalMs = boundedInteger('ATTACHMENT_QUARANTINE_PURGE_INTERVAL_MS', 60 * 60 * 1000, 60000, 24 * 60 * 60 * 1000);
  const intervalMs = boundedInteger('ATTACHMENT_SCAN_INTERVAL_MS', 5000, 1000, 300000);

  const processOne = async () => {
    if (stopped || active) return;
    active = true;
    try {
      if (Date.now() - lastPurgeAt >= purgeIntervalMs) {
        lastPurgeAt = Date.now();
        try {
          const purged = await purgeExpiredQuarantinedAttachments(supabase);
          if (purged > 0) console.info('[attachment-scanner] expired quarantined objects purged', { count: purged });
        } catch (error) {
          console.error('[attachment-scanner] quarantine purge cycle failed', error instanceof Error ? error.message : error);
        }
      }
      await finalizeExhaustedAttachmentScans(supabase);

      const { data, error } = await supabase.rpc('claim_ryanai_attachment_scan_v2');
      if (error) throw error;
      const job = (data as ScanJob[] | null)?.[0];
      if (!job) return;

      try {
        const { data: file, error: downloadError } = await supabase.storage
          .from(job.bucket_id).download(job.object_name);
        if (downloadError || !file) throw downloadError || new Error('Storage returned no attachment data.');
        if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) {
          throw new Error('Attachment size is outside the scanner limit.');
        }
        const attachmentBytes = new Uint8Array(await file.arrayBuffer());
        if (job.bucket_id === 'ryanai-comms-attachments') {
          const { data: attachment, error: attachmentError } = await supabase.from('communication_attachments').select('mime_type').eq('object_name', job.object_name).maybeSingle();
          if (attachmentError || !attachment || !validateCommsFileSignature(attachmentBytes, attachment.mime_type)) throw new Error('Comms attachment signature does not match its reserved MIME type.');
        }
        const result = await scanWithClamAv(attachmentBytes);
        const { error: finishError } = await supabase.rpc('finish_ryanai_attachment_scan_v2', {
          p_bucket_id: job.bucket_id,
          p_object_name: job.object_name,
          p_status: result,
          p_error: null,
          p_lease_token: job.lease_token,
        });
        if (finishError) throw finishError;
        console.info('[attachment-scanner] scan finished', { outcome: result, attempt: job.attempt });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown scanner failure';
        const { error: finishError } = await supabase.rpc('finish_ryanai_attachment_scan_v2', {
          p_bucket_id: job.bucket_id,
          p_object_name: job.object_name,
          p_status: 'failed',
          p_error: message,
          p_lease_token: job.lease_token,
        });
        if (finishError) console.error('[attachment-scanner] unable to persist failure state', finishError.message);
        console.error('[attachment-scanner] scan failed', { attempt: job.attempt, message });
      }
    } catch (error) {
      console.error('[attachment-scanner] queue polling failed', error instanceof Error ? error.message : error);
    } finally {
      active = false;
    }
  };

  void processOne();
  const timer = setInterval(() => void processOne(), intervalMs);
  console.info('[attachment-scanner] enabled; polling durable scan queue');
  return () => { stopped = true; clearInterval(timer); };
}
