import { createHash } from 'node:crypto';

type EvidenceWithPayload = { payload: unknown };

/** Add a server-computed integrity result to AI Inspector evidence without changing persisted records. */
export function verifyAIInspectorEvidenceDigest<T extends EvidenceWithPayload>(event: T): T {
  if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) return event;
  const payload = event.payload as Record<string, unknown>;
  if (payload.capability !== 'ai-inspector.inspect') return event;
  const validShape = typeof payload.report === 'string'
    && typeof payload.reportDigest === 'string'
    && /^[a-f0-9]{64}$/i.test(payload.reportDigest);
  const verified = validShape
    && createHash('sha256').update(payload.report as string, 'utf8').digest('hex') === (payload.reportDigest as string).toLowerCase();
  return { ...event, payload: { ...payload, reportDigestVerified: verified } } as T;
}
