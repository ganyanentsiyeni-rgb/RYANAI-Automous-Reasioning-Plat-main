import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { parseTrustedPhoneLinkPairingCode, resolveTrustedWebShell } from './trustedWebShell';

const DEVICE_TOKEN_KEY = 'ryanai.phonelink.device-token.v1';
const DEVICE_ID_KEY = 'ryanai.phonelink.device-id.v1';
const configuredApi = process.env.EXPO_PUBLIC_RYANAI_API_URL?.trim() ?? '';

function apiOrigin(): string {
  if (!configuredApi) throw new Error('PhoneLink is not configured in this APK. Set the RyanAI API URL in the mobile build environment.');
  const parsed = new URL(configuredApi);
  if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
    throw new Error('RyanAI PhoneLink requires an HTTPS API URL.');
  }
  return parsed.origin;
}

export function pairingCodeFromQr(raw: string): string {
  const trustedShell = resolveTrustedWebShell();
  if (!trustedShell) {
    throw new Error('PhoneLink requires the trusted RyanAI web application URL in this APK.');
  }
  const code = parseTrustedPhoneLinkPairingCode(raw, trustedShell.origin);
  if (!code) {
    throw new Error('This QR code is invalid or belongs to a different RyanAI workspace. Scan the code displayed by your signed-in RyanAI PhoneLink page.');
  }
  return code;
}

async function authenticatedRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) throw new Error('Sign in to RyanAI before pairing this phone.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token || data.session.user.is_anonymous) {
    throw new Error('Your RyanAI sign-in has expired. Sign in again, then scan the QR code.');
  }
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  headers.set('Content-Type', 'application/json');
  headers.set('Authorization', `Bearer ${data.session.access_token}`);
  const response = await fetch(new URL(path, apiOrigin()).toString(), {
    ...init,
    headers,
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : `PhoneLink request failed (HTTP ${response.status}).`);
  return payload as T;
}

export async function pairCurrentAndroid(code: string, capabilities: string[]) {
  const result = await authenticatedRequest<{
    exchangeCode: string;
    device: { id: string; deviceName: string };
  }>('/api/phonelink/pairings/claim', {
    method: 'POST',
    body: JSON.stringify({
      pairingCode: code,
      deviceName: Constants.deviceName?.trim() || 'RyanAI Android phone',
      platform: Platform.OS,
      capabilities,
    }),
  });

  // Claiming creates a paired-device row before the one-time exchange and
  // secure-storage writes complete. If a later step fails, compensate by
  // revoking that row so the user is not left with a ghost paired device.
  try {
    const exchanged = await fetch(new URL('/api/phonelink/device-sessions/exchange', apiOrigin()).toString(), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ exchangeCode: result.exchangeCode }),
    });
    const session = await exchanged.json().catch(() => ({})) as { deviceToken?: string; error?: string };
    if (!exchanged.ok || !session.deviceToken) {
      throw new Error(session.error || 'RyanAI could not issue a secure device session.');
    }
    await SecureStore.setItemAsync(DEVICE_TOKEN_KEY, session.deviceToken);
    await SecureStore.setItemAsync(DEVICE_ID_KEY, result.device.id);
    return result.device;
  } catch (cause) {
    await clearPairedDevice().catch(() => undefined);
    try {
      await authenticatedRequest('/api/phonelink/devices/' + encodeURIComponent(result.device.id), { method: 'DELETE' });
    } catch (cleanupError) {
      throw new Error('PhoneLink could not finish secure setup and automatic cleanup failed. Open RyanAI PhoneLink on the web, revoke the incomplete device entry, then pair again.', { cause: cleanupError });
    }
    if (cause instanceof Error) throw new Error('PhoneLink setup was rolled back: ' + cause.message, { cause });
    throw new Error('PhoneLink setup failed and the incomplete device entry was revoked. Please scan the QR code again.', { cause });
  }
}

/**
 * Completes the one-time exchange created by the authenticated web claim flow.
 * The web session stays inside the WebView; only the short-lived exchange code
 * crosses the origin-verified native bridge.
 */
export async function exchangeWebClaimForDeviceSession(exchangeCode: string, deviceId: string) {
  if (!/^[A-Za-z0-9_-]{30,50}$/.test(exchangeCode)) throw new Error('Invalid one-time PhoneLink exchange code.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deviceId)) {
    throw new Error('Invalid PhoneLink device identifier.');
  }
  const exchanged = await fetch(new URL('/api/phonelink/device-sessions/exchange', apiOrigin()).toString(), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ exchangeCode }),
  });
  const session = await exchanged.json().catch(() => ({})) as { deviceToken?: string; error?: string };
  if (!exchanged.ok || !session.deviceToken) {
    throw new Error(session.error || 'RyanAI could not issue a secure device session.');
  }
  try {
    await SecureStore.setItemAsync(DEVICE_TOKEN_KEY, session.deviceToken);
    await SecureStore.setItemAsync(DEVICE_ID_KEY, deviceId);
  } catch (cause) {
    await clearPairedDevice().catch(() => undefined);
    throw new Error(cause instanceof Error ? cause.message : 'RyanAI could not store the secure device session.', { cause });
  }
  let pushNotificationsRequested = false;
  let pushNotificationsEnabled = false;
  try {
    const pushStatus = await readPushNotificationStatus();
    if (pushStatus.capable) {
      pushNotificationsRequested = true;
      try {
        await registerPushNotifications();
        pushNotificationsEnabled = true;
      } catch {
        // Pairing remains valid when the user declines Android permission or
        // the optional FCM service is temporarily unavailable.
      }
    }
  } catch (cause) {
    const activeDevice = await readPairedDevice().catch(() => null);
    if (!activeDevice) throw cause;
  }
  return { id: deviceId, pushNotificationsRequested, pushNotificationsEnabled };
}

export async function readPairedDevice() {
  const [token, id] = await Promise.all([
    SecureStore.getItemAsync(DEVICE_TOKEN_KEY),
    SecureStore.getItemAsync(DEVICE_ID_KEY),
  ]);
  return token && id ? { token, id } : null;
}

export async function clearPairedDevice() {
  await Promise.all([
    SecureStore.deleteItemAsync(DEVICE_TOKEN_KEY),
    SecureStore.deleteItemAsync(DEVICE_ID_KEY),
  ]);
}

export async function fetchMobileEvents() {
  const device = await readPairedDevice();
  if (!device) return [];
  const response = await fetch(new URL('/api/phonelink/mobile/events', apiOrigin()).toString(), {
    headers: { Accept: 'application/json', Authorization: `Bearer ${device.token}` },
  });
  if (response.status === 401) {
    await clearPairedDevice();
    throw new Error('PhoneLink access has expired or been revoked. Pair this phone again from RyanAI.');
  }
  const payload = await response.json().catch(() => ({})) as { events?: Array<{ id: string; deviceId: string; eventType: string; title: string; body: string; createdAt: string }> ; error?: string };
  if (!response.ok) throw new Error(payload.error || `PhoneLink sync failed (HTTP ${response.status}).`);
  return (payload.events ?? []).flatMap(event => {
    if (!event || typeof event.id !== 'string' || typeof event.deviceId !== 'string' ||
      typeof event.eventType !== 'string' || typeof event.title !== 'string' ||
      typeof event.body !== 'string' || typeof event.createdAt !== 'string') return [];
    return [{
      id: event.id,
      deviceId: event.deviceId,
      eventType: event.eventType,
      title: event.title,
      body: event.body,
      createdAt: event.createdAt,
    }];
  });
}

export async function acknowledgeMobileEvent(eventId: string) {
  const device = await readPairedDevice();
  if (!device) throw new Error('This phone is not paired.');
  const response = await fetch(new URL(`/api/phonelink/mobile/events/${encodeURIComponent(eventId)}/ack`, apiOrigin()).toString(), {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${device.token}` },
  });
  if (!response.ok) throw new Error(`Could not acknowledge the RyanAI update (HTTP ${response.status}).`);
}


export async function readPushNotificationStatus() {
  const device = await readPairedDevice();
  if (!device) return { capable: false, consented: false, enabled: false };
  const response = await fetch(new URL('/api/phonelink/mobile/push-token', apiOrigin()).toString(), {
    headers: { Accept: 'application/json', Authorization: `Bearer ${device.token}` },
  });
  if (response.status === 401) {
    await clearPairedDevice();
    throw new Error('PhoneLink access has expired or been revoked. Pair this phone again from RyanAI.');
  }
  const payload = await response.json().catch(() => ({})) as { capable?: boolean; providerConfigured?: boolean; consented?: boolean; enabled?: boolean; error?: string };
  if (!response.ok) throw new Error(payload.error || `Could not read notification settings (HTTP ${response.status}).`);
  return {
    capable: payload.capable === true,
    providerConfigured: payload.providerConfigured === true,
    consented: payload.consented === true,
    enabled: payload.enabled === true,
  };
}

/**
 * Requests Android notification permission only after the user explicitly
 * enables the notification scope in PhoneLink. Only the native FCM token is
 * sent to the API; Firebase service-account credentials never enter the APK.
 */
async function submitFcmToken(token: string) {
  const device = await readPairedDevice();
  if (!device) throw new Error('Pair this phone with RyanAI before enabling notifications.');
  if (token.length < 40 || token.length > 4096) throw new Error('Android returned an invalid Firebase Cloud Messaging token.');
  const response = await fetch(new URL('/api/phonelink/mobile/push-token', apiOrigin()).toString(), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device.token}`,
    },
    body: JSON.stringify({ token, consent: true }),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (response.status === 401) {
    await clearPairedDevice();
    throw new Error('PhoneLink access has expired or been revoked. Pair this phone again from RyanAI.');
  }
  if (!response.ok) throw new Error(payload.error || `Could not enable RyanAI push notifications (HTTP ${response.status}).`);
}

export async function refreshRegisteredPushToken(token: string) {
  if (Platform.OS !== 'android') return false;
  const status = await readPushNotificationStatus();
  // Token rotation replaces a provider credential, not the user's consent.
  // Re-register only while the device still has notification scope and consent.
  if (!status.capable || !status.consented) return false;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) {
    // If Android permission was revoked in system settings, revoke the server
    // registration too instead of continuing remote delivery under stale consent.
    await disablePushNotifications();
    return false;
  }
  await submitFcmToken(token);
  return true;
}

/**
 * Reconcile a consented device's current native token on app startup. This
 * covers token rotations that happened while the JavaScript runtime was not
 * running and therefore could not be observed by the live token listener.
 */
export async function refreshCurrentRegisteredPushToken() {
  if (Platform.OS !== 'android') return false;
  const status = await readPushNotificationStatus();
  if (!status.capable || !status.consented) return false;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) {
    await disablePushNotifications();
    return false;
  }
  const nativeToken = await Notifications.getDevicePushTokenAsync();
  if (typeof nativeToken.data !== 'string' || nativeToken.data.length < 40) return false;
  return refreshRegisteredPushToken(nativeToken.data);
}

export async function registerPushNotifications() {
  if (Platform.OS !== 'android') throw new Error('RyanAI FCM push registration is currently Android-only.');
  const device = await readPairedDevice();
  if (!device) throw new Error('Pair this phone with RyanAI before enabling notifications.');
  await Notifications.setNotificationChannelAsync('ryanai-updates', {
    name: 'RyanAI updates',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 180, 120, 180],
  });
  const current = await Notifications.getPermissionsAsync();
  const permission = current.granted ? current : await Notifications.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Android notification permission was not granted. RyanAI push remains disabled.');
  const nativeToken = await Notifications.getDevicePushTokenAsync();
  if (typeof nativeToken.data !== 'string' || nativeToken.data.length < 40) {
    throw new Error('Android did not return a valid Firebase Cloud Messaging token.');
  }
  await submitFcmToken(nativeToken.data);
  return true;
}

export async function disablePushNotifications() {
  const device = await readPairedDevice();
  if (!device) return;
  const response = await fetch(new URL('/api/phonelink/mobile/push-token', apiOrigin()).toString(), {
    method: 'DELETE',
    headers: { Accept: 'application/json', Authorization: `Bearer ${device.token}` },
  });
  if (response.status === 401) {
    await clearPairedDevice();
    throw new Error('PhoneLink access has expired or been revoked. Pair this phone again from RyanAI.');
  }
  if (!response.ok) throw new Error(`Could not disable RyanAI push notifications (HTTP ${response.status}).`);
}
