import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildPhoneLinkPairingUrl, createPhoneLinkQr } from './phoneLinkQr';

// Golden digest of the module matrix for a canonical pairing URL. The matrix
// was independently decoded (OpenCV QRCodeDetector, re-verified 2026-12-12) back
// to this exact URL. The digest was re-derived after the fixture URL changed from
// the previous fixture origin in #2001; the encoder itself is unchanged. Any encoder
// change that alters the symbol must be re-verified with a decoder.
const CANONICAL_PAIRING_URL = 'https://ryanai.example.test/#/p?code=AbCdEfGhIjKlMnOpQrStUvWx';
const CANONICAL_MATRIX_SHA256 = 'bc070664c2ce8c90e949368ab9b32429fa76861229d2f52a9748c4c97f70d125';

describe('PhoneLink QR encoder', () => {
  it('locks the independently decodable symbol for a canonical pairing URL', () => {
    const serialized = createPhoneLinkQr(CANONICAL_PAIRING_URL)
      .map(row => row.map(module => (module ? '1' : '0')).join(''))
      .join('\n');
    expect(createHash('sha256').update(serialized).digest('hex')).toBe(CANONICAL_MATRIX_SHA256);
  });

  it('creates a version 5 QR matrix for a pairing URL', () => {
    const matrix = createPhoneLinkQr('https://ryanai.example/#/phonelink/pair?code=abcdefghijklmnopqrstuvwx');
    expect(matrix).toHaveLength(37);
    expect(matrix.every(row => row.length === 37)).toBe(true);
    expect(matrix[0][0]).toBe(true);
    expect(matrix[3][3]).toBe(true);
    expect(matrix[1][1]).toBe(false);
    expect(matrix[30][30]).toBe(true);
    expect(matrix[30][29]).toBe(false);
    expect(matrix[30][28]).toBe(true);
  });

  it('accepts the compact PhoneLink alias on a long deployment origin', () => {
    const url = 'https://ryanai.example.test/#/p?code=abcdefghijklmnopqrstuvwx';
    expect(new TextEncoder().encode(url).length).toBeLessThanOrEqual(106);
    expect(createPhoneLinkQr(url)).toHaveLength(37);
  });

  it('builds a visible, scannable QR payload on the same canonical host pinned by the Android APK', () => {
    const url = buildPhoneLinkPairingUrl('AbCdEfGhIjKlMnOpQrStUvWx', 'ryanai.netlify.app');
    expect(url).toBe('https://ryanai.netlify.app/#/p?code=AbCdEfGhIjKlMnOpQrStUvWx');
    expect(new TextEncoder().encode(url).length).toBeLessThanOrEqual(106);
    expect(createPhoneLinkQr(url)).toHaveLength(37);
  });

  it('defaults pairing QR generation to the canonical Netlify host and rejects URL-shaped host overrides', () => {
    expect(buildPhoneLinkPairingUrl('AbCdEfGhIjKlMnOpQrStUvWx')).toBe('https://ryanai.netlify.app/#/p?code=AbCdEfGhIjKlMnOpQrStUvWx');
    expect(() => buildPhoneLinkPairingUrl('AbCdEfGhIjKlMnOpQrStUvWx', 'https://ryanai.netlify.app')).toThrow(/hostname only/i);
  });

  it('rejects payloads that exceed the supported QR version', () => {
    expect(() => createPhoneLinkQr('x'.repeat(107))).toThrow(/too long/i);
  });
});
