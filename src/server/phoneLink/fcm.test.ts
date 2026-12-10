import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptFcmToken, encryptFcmToken, hashFcmToken } from './fcm.js';

afterEach(() => vi.unstubAllEnvs());

describe('PhoneLink FCM token protection', () => {
  it('encrypts tokens with randomized authenticated ciphertext and round-trips them', () => {
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    const token = 'fcm-device-token-value-that-is-never-logged-or-shipped-to-apk';
    const first = encryptFcmToken(token);
    const second = encryptFcmToken(token);
    expect(first).not.toBe(second);
    expect(decryptFcmToken(first)).toBe(token);
    expect(decryptFcmToken(second)).toBe(token);
    expect(first.split('.')).toHaveLength(3);
  });

  it('uses a stable one-way digest for duplicate-token detection', () => {
    const token = 'fcm-device-token-value-that-is-never-logged-or-shipped-to-apk';
    expect(hashFcmToken(token)).toBe(hashFcmToken(token));
    expect(hashFcmToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashFcmToken(token)).not.toBe(hashFcmToken(token + '-rotated'));
  });

  it('fails closed when the server-side encryption key is absent or malformed', () => {
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', '');
    expect(() => encryptFcmToken('device-token')).toThrow(/not configured/i);
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(16).toString('base64'));
    expect(() => encryptFcmToken('device-token')).toThrow(/32 bytes/i);
  });
});
