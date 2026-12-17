import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptFcmToken, encryptFcmToken, hashFcmToken, isFcmDeliveryConfigured, sendFcmNotification } from './fcm.js';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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

  it('sends only generic lock-screen text through the FCM v1 API', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    vi.stubEnv('PHONELINK_FCM_ENABLED', 'true');
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 4).toString('base64'));
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', JSON.stringify({
      project_id: 'ryanai-test',
      client_email: 'fcm-test@ryanai-test.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'server-access-token', expires_in: 3600 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ name: 'projects/ryanai-test/messages/123' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(isFcmDeliveryConfigured()).toBe(true);
    const result = await sendFcmNotification({
      token: 'native-fcm-device-token-that-is-private',
      eventId: '8b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c22',
      eventType: 'comms.delivery.updated',
    });
    expect(result.messageId).toBe('projects/ryanai-test/messages/123');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const request = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body));
    expect(body.message.notification).toEqual({
      title: 'RyanAI',
      body: 'You have a new update. Open RyanAI to view it.',
    });
    expect(body.message.data).toEqual({
      eventId: '8b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c22',
      eventType: 'comms.delivery.updated',
    });
  });

  it('refuses direct delivery calls while the FCM feature flag is disabled', async () => {
    vi.stubEnv('PHONELINK_FCM_ENABLED', 'false');
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 4).toString('base64'));
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', JSON.stringify({
      project_id: 'ryanai-test',
      client_email: 'fcm-test@ryanai-test.iam.gserviceaccount.com',
      private_key: 'not-used-while-disabled',
    }));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(sendFcmNotification({
      token: 'native-fcm-device-token-that-is-private',
      eventId: '8b0f1c1e-3c0a-4d3e-9a52-0b5f3b6a1c22',
      eventType: 'comms.delivery.updated',
    })).rejects.toThrow(/disabled or not fully configured/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the FCM adapter disabled until its explicit server feature flag is enabled', () => {
    vi.stubEnv('PHONELINK_FCM_ENABLED', 'false');
    vi.stubEnv('PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 4).toString('base64'));
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', JSON.stringify({
      project_id: 'ryanai-test',
      client_email: 'fcm-test@ryanai-test.iam.gserviceaccount.com',
      private_key: 'not-used-while-disabled',
    }));
    expect(isFcmDeliveryConfigured()).toBe(false);
  });
});
