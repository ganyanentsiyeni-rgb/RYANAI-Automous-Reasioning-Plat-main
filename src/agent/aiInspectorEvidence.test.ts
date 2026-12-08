import { describe, expect, it } from 'vitest';
import { verifyAIInspectorEvidenceDigest } from './aiInspectorEvidence.js';

describe('AI Inspector evidence digest verification', () => {
  it('verifies the report bytes against the recorded SHA-256 digest', () => {
    const event = { payload: { capability: 'ai-inspector.inspect', report: 'Audit completed with a high finding.', reportDigest: 'e586357c04f36b48fd6d7100c5ceaa9e89c3d2d7e5edcffb278e53bfc30bed74' } };
    expect(verifyAIInspectorEvidenceDigest(event).payload).toMatchObject({ reportDigestVerified: true });
  });
  it('marks changed report text and malformed digests unverified', () => {
    const changed = { payload: { capability: 'ai-inspector.inspect', report: 'tampered', reportDigest: 'e586357c04f36b48fd6d7100c5ceaa9e89c3d2d7e5edcffb278e53bfc30bed74' } };
    const malformed = { payload: { capability: 'ai-inspector.inspect', report: 'report', reportDigest: 'not-a-digest' } };
    expect(verifyAIInspectorEvidenceDigest(changed).payload).toMatchObject({ reportDigestVerified: false });
    expect(verifyAIInspectorEvidenceDigest(malformed).payload).toMatchObject({ reportDigestVerified: false });
  });
  it('leaves unrelated evidence unchanged', () => {
    const event = { payload: { capability: 'repository.inspect', report: 'not an Inspector report' } };
    expect(verifyAIInspectorEvidenceDigest(event)).toBe(event);
  });
});
