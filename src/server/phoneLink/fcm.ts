import { createCipheriv, createDecipheriv, createHash, createSign, randomBytes } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const FCM_ENDPOINT = 'https://fcm.googleapis.com/v1/projects';
const TOKEN_SKEW_SECONDS = 60;

type FirebaseServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

let cachedAccessToken: { value: string; expiresAt: number; accountFingerprint: string } | null = null;

function serviceAccount(): FirebaseServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirebaseServiceAccount>;
    if (typeof parsed.project_id !== 'string' || typeof parsed.client_email !== 'string'
      || typeof parsed.private_key !== 'string') return null;
    return parsed as FirebaseServiceAccount;
  } catch {
    return null;
  }
}

function encryptionKey(): Buffer {
  const encoded = process.env.PHONELINK_PUSH_TOKEN_ENCRYPTION_KEY?.trim();
  if (!encoded) throw new Error('PhoneLink push-token encryption is not configured.');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('PhoneLink push-token encryption key must decode to 32 bytes.');
  return key;
}

export function isFcmDeliveryConfigured(): boolean {
  if (process.env.PHONELINK_FCM_ENABLED !== 'true' || !serviceAccount()) return false;
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function hashFcmToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function encryptFcmToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

export function decryptFcmToken(value: string): string {
  const [ivPart, tagPart, ciphertextPart] = value.split('.');
  if (!ivPart || !tagPart || !ciphertextPart) throw new Error('Invalid encrypted PhoneLink push token.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivPart, 'base64url'), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

async function getAccessToken(account: FirebaseServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const accountFingerprint = createHash('sha256')
    .update(account.project_id)
    .update('\0')
    .update(account.client_email)
    .update('\0')
    .update(account.private_key)
    .digest('hex');
  if (cachedAccessToken && cachedAccessToken.accountFingerprint === accountFingerprint
    && cachedAccessToken.expiresAt - TOKEN_SKEW_SECONDS > now) return cachedAccessToken.value;
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: FCM_SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + '.' + claim;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const assertion = unsigned + '.' + signer.sign(account.private_key).toString('base64url');
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const payload = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number };
  if (!response.ok || typeof payload.access_token !== 'string') {
    throw new Error('Firebase service-account authorization failed.');
  }
  cachedAccessToken = {
    value: payload.access_token,
    expiresAt: now + (typeof payload.expires_in === 'number' ? payload.expires_in : 3600),
    accountFingerprint,
  };
  return payload.access_token;
}

export async function sendFcmNotification(input: {
  token: string;
  eventId: string;
  eventType: string;
}): Promise<{ messageId: string }> {
  if (!isFcmDeliveryConfigured()) {
    throw new Error('Firebase Cloud Messaging is disabled or not fully configured on the RyanAI API.');
  }
  const account = serviceAccount();
  if (!account) throw new Error('Firebase Cloud Messaging is not configured on the RyanAI API.');
  const accessToken = await getAccessToken(account);
  const response = await fetch(FCM_ENDPOINT + '/' + encodeURIComponent(account.project_id) + '/messages:send', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: input.token,
        notification: {
          title: 'RyanAI',
          body: 'You have a new update. Open RyanAI to view it.',
        },
        data: {
          eventId: input.eventId,
          eventType: input.eventType,
        },
        android: {
          priority: 'HIGH',
          notification: { channel_id: 'ryanai-updates' },
        },
      },
    }),
  });
  const payload = await response.json().catch(() => ({})) as { name?: string; error?: { status?: string } };
  if (!response.ok || typeof payload.name !== 'string') {
    const error = new Error('Firebase Cloud Messaging rejected the notification.') as Error & { code?: string };
    error.code = payload.error?.status ?? String(response.status);
    throw error;
  }
  return { messageId: payload.name };
}
