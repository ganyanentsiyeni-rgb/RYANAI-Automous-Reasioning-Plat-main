import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPhoneLinkQr } from './phoneLinkQr';

// Golden digest of the module matrix for a canonical pairing URL. The matrix
// was independently decoded (OpenCV QRCodeDetector) back to this exact URL, so
// any encoder change that alters the symbol must be re-verified with a decoder.
const CANONICAL_PAIRING_URL = 'https://ryanai-automous-reasioning-plat-main.vercel.app/#/p?code=AbCdEfGhIjKlMnOpQrStUvWx';
const CANONICAL_MATRIX_SHA256 = 'c101472886dbe183895e729e1942858e9d9c1fb6ec265cdba83c6e2fa89c6b98';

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
    const url = 'https://ryanai-automous-reasioning-plat-main.vercel.app/#/p?code=abcdefghijklmnopqrstuvwx';
    expect(new TextEncoder().encode(url).length).toBeLessThanOrEqual(106);
    expect(createPhoneLinkQr(url)).toHaveLength(37);
  });

  it('rejects payloads that exceed the supported QR version', () => {
    expect(() => createPhoneLinkQr('x'.repeat(107))).toThrow(/too long/i);
  });
});
