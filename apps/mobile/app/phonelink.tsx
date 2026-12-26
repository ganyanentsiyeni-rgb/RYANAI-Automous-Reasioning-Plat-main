import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect } from 'expo-router';
import { acknowledgeMobileEvent, disablePushNotifications, fetchMobileEvents, pairCurrentAndroid, pairingCodeFromQr, readPairedDevice, readPushNotificationStatus, refreshRegisteredPushToken, registerPushNotifications } from '../src/lib/phoneLink';
import * as Notifications from 'expo-notifications';

type MobileEvent = { id: string; eventType: string; title: string; body: string; createdAt: string };
const SCOPES = [
  { id: 'comms.receive', label: 'RyanAI Comms updates' },
  { id: 'tasks.receive', label: 'Studio task updates' },
  { id: 'notifications.receive', label: 'Native Android notifications (optional)' },
];

export default function PhoneLinkRoute() {
  const [permission, requestPermission] = useCameraPermissions();
  const [paired, setPaired] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [events, setEvents] = useState<MobileEvent[]>([]);
  const [pushCapable, setPushCapable] = useState(false);
  const [pushProviderConfigured, setPushProviderConfigured] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [status, setStatus] = useState('Your phone can pair directly with the RyanAI QR code.');
  const [error, setError] = useState('');
  const scanLock = useRef(false);

  const sync = useCallback(async () => {
    try {
      const device = await readPairedDevice();
      setPaired(Boolean(device));
      if (!device) {
        setEvents([]);
        setPushCapable(false);
        setPushProviderConfigured(false);
        setPushEnabled(false);
        return;
      }
      setEvents(await fetchMobileEvents());
      const push = await readPushNotificationStatus();
      setPushCapable(push.capable);
      setPushProviderConfigured(push.providerConfigured);
      setPushEnabled(push.enabled);
      setError('');
    } catch (cause) {
      // A revoked/expired device token is cleared by fetchMobileEvents. Re-read
      // SecureStore so the UI returns to pairing instead of remaining stuck.
      const activeDevice = await readPairedDevice().catch(() => null);
      setPaired(Boolean(activeDevice));
      if (!activeDevice) {
        setEvents([]);
        setStatus('PhoneLink access is no longer active. Pair this phone again from RyanAI.');
      }
      setError(cause instanceof Error ? cause.message : 'RyanAI sync is temporarily unavailable.');
    }
  }, []);

  useEffect(() => {
    void sync();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void sync();
    }, 30_000);
    const notificationSubscription = Notifications.addNotificationReceivedListener(() => { void sync(); });
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(() => { void sync(); });
    const pushTokenSubscription = Notifications.addPushTokenListener(token => {
      if (token.type === 'android' && typeof token.data === 'string') {
        void refreshRegisteredPushToken(token.data).catch(cause => {
          setError(cause instanceof Error ? cause.message : 'RyanAI could not refresh the FCM registration.');
        });
      }
    });
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void sync();
    });
    return () => { clearInterval(timer); subscription.remove(); notificationSubscription.remove(); responseSubscription.remove(); pushTokenSubscription.remove(); };
  }, [sync]);

  useFocusEffect(useCallback(() => {
    void sync();
    return undefined;
  }, [sync]));

  async function onQrScanned(data: string) {
    if (scanLock.current || busy) return;
    scanLock.current = true;
    setBusy(true);
    setScanning(false);
    setError('');
    try {
      const code = pairingCodeFromQr(data);
      setStatus('Verifying the RyanAI pairing code and registering this phone…');
      const device = await pairCurrentAndroid(code, selected);
      setPaired(true);
      let notificationError = '';
      if (selected.includes('notifications.receive')) {
        try {
          await registerPushNotifications();
          setPushCapable(true);
          setPushEnabled(true);
        } catch (cause) {
          notificationError = cause instanceof Error ? cause.message : 'Push notifications could not be enabled.';
        }
      }
      setStatus(`${device.deviceName} is securely paired with RyanAI.`);
      await sync();
      if (notificationError) setError(notificationError);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not pair this phone.');
      setStatus('No device was paired. You can scan another RyanAI QR code.');
    } finally {
      setBusy(false);
      scanLock.current = false;
    }
  }

  async function togglePushNotifications() {
    if (pushBusy) return;
    setPushBusy(true);
    setError('');
    try {
      if (pushEnabled) {
        await disablePushNotifications();
        setPushEnabled(false);
      } else {
        await registerPushNotifications();
        setPushEnabled(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update notification settings.');
    } finally {
      setPushBusy(false);
    }
  }

  async function acknowledge(id: string) {
    try {
      await acknowledgeMobileEvent(id);
      setEvents(current => current.filter(event => event.id !== id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not acknowledge this update.');
    }
  }

  return (
    <View style={s.root}>
      <Text style={s.eyebrow}>RYANAI / MOBILE</Text>
      <Text style={s.title}>PhoneLink</Text>
      <Text style={s.copy}>Pair this standalone Android app directly. No USB connection or companion app is needed.</Text>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      <Text style={s.status}>{status}</Text>
      {!paired && <>
        <Text style={s.section}>Choose what this phone may receive</Text>
        {SCOPES.map(scope => (
          <Pressable key={scope.id} onPress={() => setSelected(current => current.includes(scope.id) ? current.filter(item => item !== scope.id) : [...current, scope.id])} style={s.scope}>
            <Text style={s.scopeMark}>{selected.includes(scope.id) ? '☑' : '☐'}</Text>
            <Text style={s.scopeText}>{scope.label}</Text>
          </Pressable>
        ))}
        <Text style={s.muted}>Native push notifications will be available once RyanAI's push provider is configured.</Text>
        {!scanning ? (
          <Pressable style={s.button} disabled={busy} onPress={async () => {
            setError('');
            if (!permission?.granted) {
              const result = await requestPermission();
              if (!result.granted) { setError('Camera permission is needed to scan a RyanAI pairing QR code.'); return; }
            }
            setScanning(true);
          }}>
            <Text style={s.buttonText}>{busy ? 'Pairing…' : 'Scan RyanAI QR code'}</Text>
          </Pressable>
        ) : (
          <View style={s.cameraFrame}>
            <CameraView style={s.camera} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => void onQrScanned(data)} />
            <Pressable style={s.cancel} onPress={() => setScanning(false)}><Text style={s.cancelText}>Cancel scan</Text></Pressable>
          </View>
        )}
      </>}
      {paired && <>
        <Text style={s.connected}>This Android device is paired. RyanAI checks for updates while the app is active and syncs again when you reopen it.</Text>
        {pushCapable ? (
          <Pressable style={s.scope} disabled={pushBusy} onPress={() => void togglePushNotifications()}>
            <Text style={s.scopeMark}>{pushEnabled ? '☑' : '☐'}</Text>
            <Text style={s.scopeText}>{pushBusy ? 'Updating notifications…' : pushEnabled ? 'Disable native push notifications' : 'Enable native push notifications'}</Text>
          </Pressable>
        ) : !pushCapable ? <Text style={s.muted}>Native notification permission was not granted to this device. Revoke and pair again with the notification scope selected.</Text>
          : !pushProviderConfigured ? <Text style={s.muted}>Native notification permission is granted, but RyanAI's FCM server provider is not configured yet. The mobile inbox still syncs while this app is active.</Text>
          : null}
      </>}
      <Text style={s.section}>RyanAI mobile inbox</Text>
      {events.length === 0 ? <Text style={s.muted}>No pending updates. The inbox will refresh automatically.</Text> : events.map(event => (
        <Pressable key={event.id} onPress={() => void acknowledge(event.id)} style={s.event}>
          <Text style={s.eventTitle}>{event.title}</Text>
          <Text style={s.eventBody}>{event.body}</Text>
          <Text style={s.eventAction}>Tap to acknowledge</Text>
        </Pressable>
      ))}
      {busy && <ActivityIndicator color="#00F2FE" />}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D0E15', padding: 22, gap: 12 },
  eyebrow: { color: '#00F2FE', fontSize: 11, fontWeight: '800', letterSpacing: 2.5 },
  title: { color: '#F8FAFC', fontSize: 28, fontWeight: '800' },
  copy: { color: '#aab3c5', fontSize: 13, lineHeight: 20 },
  error: { color: '#fecaca', backgroundColor: '#35191d', borderRadius: 10, padding: 10 },
  status: { color: '#dbeafe', fontWeight: '600' },
  section: { color: '#00F2FE', fontWeight: '800', marginTop: 12 },
  scope: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, backgroundColor: '#171925' },
  scopeMark: { color: '#00F2FE', fontSize: 18 },
  scopeText: { color: '#F8FAFC' },
  button: { minHeight: 50, justifyContent: 'center', alignItems: 'center', backgroundColor: '#00F2FE', borderRadius: 12, marginTop: 8 },
  buttonText: { color: '#0D0E15', fontWeight: '900' },
  cameraFrame: { height: 340, overflow: 'hidden', borderRadius: 14, backgroundColor: '#000' },
  camera: { flex: 1 },
  cancel: { padding: 12, alignItems: 'center', backgroundColor: '#171925' },
  cancelText: { color: '#F8FAFC', fontWeight: '700' },
  connected: { color: '#86efac', backgroundColor: '#11251c', padding: 12, borderRadius: 10 },
  muted: { color: '#94a3b8' },
  event: { backgroundColor: '#171925', borderRadius: 12, padding: 12, gap: 5 },
  eventTitle: { color: '#F8FAFC', fontWeight: '800' },
  eventBody: { color: '#cbd5e1', lineHeight: 19 },
  eventAction: { color: '#00F2FE', fontSize: 11, fontWeight: '800' },
});
