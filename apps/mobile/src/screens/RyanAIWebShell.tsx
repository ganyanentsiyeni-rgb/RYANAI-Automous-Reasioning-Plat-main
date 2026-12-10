import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import * as Notifications from "expo-notifications";
import { CameraView, useCameraPermissions } from "expo-camera";
import { WebView, type WebViewNavigation } from "react-native-webview";
import {
  isTrustedWebShellNavigation,
  parseRyanAINativeBridgeMessage,
  type TrustedWebShell,
} from "../lib/trustedWebShell";
import { exchangeWebClaimForDeviceSession, fetchMobileEvents, pairingCodeFromQr, readPairedDevice } from "../lib/phoneLink";

type Props = { trustedShell: TrustedWebShell };

export function RyanAIWebShell({ trustedShell }: Props) {
  const [failed, setFailed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [pendingScanId, setPendingScanId] = useState("");
  const [permission, requestPermission] = useCameraPermissions();
  const scanLock = useRef(false);
  const inboxSyncInFlight = useRef(false);
  const trustedOrigin = trustedShell.origin;
  const webViewRef = useRef<WebView | null>(null);

  const dispatchToWeb = useCallback((eventName: string, detail: Record<string, unknown>) => {
    const payload = JSON.stringify(detail);
    webViewRef.current?.injectJavaScript(
      "window.dispatchEvent(new CustomEvent(" + JSON.stringify(eventName) + ",{detail:" + payload + "}));true;"
    );
  }, []);

  const syncDeviceInbox = useCallback(async () => {
    if (inboxSyncInFlight.current) return;
    inboxSyncInFlight.current = true;
    try {
      const device = await readPairedDevice();
      if (!device) return;
      // Authenticate the foreground poll with the revocable device token.
      // The shared workspace refreshes its account-authorized inbox separately.
      const events = await fetchMobileEvents();
      if (events.length > 0) {
        dispatchToWeb("ryanai:phonelink:device-inbox-refresh", {
          deviceId: device.id,
          eventCount: events.length,
          syncedAt: new Date().toISOString(),
        });
      }
    } catch {
      // fetchMobileEvents clears revoked credentials. Never expose the token
      // or raw transport failures to the WebView.
    } finally {
      inboxSyncInFlight.current = false;
    }
  }, [dispatchToWeb]);

  useEffect(() => {
    const syncWhileActive = () => {
      if (AppState.currentState === "active") void syncDeviceInbox();
    };
    const interval = setInterval(syncWhileActive, 30_000);
    const appState = AppState.addEventListener("change", state => {
      if (state === "active") void syncDeviceInbox();
    });
    const received = Notifications.addNotificationReceivedListener(() => {
      void syncDeviceInbox();
    });
    const response = Notifications.addNotificationResponseReceivedListener(() => {
      void syncDeviceInbox();
    });
    syncWhileActive();
    return () => {
      clearInterval(interval);
      appState.remove();
      received.remove();
      response.remove();
    };
  }, [syncDeviceInbox]);

  const handleNavigation = useCallback((request: WebViewNavigation) => {
    if (isTrustedWebShellNavigation(request.url, trustedOrigin)) return true;
    // Never load a different host or a non-HTTPS scheme inside the privileged WebView.
    if (request.url.startsWith("https://")) void Linking.openURL(request.url).catch(() => undefined);
    return false;
  }, [trustedOrigin]);

  const openScanner = useCallback(async (requestId: string) => {
    setPendingScanId(requestId);
    setScanError("");
    scanLock.current = false;
    const result = permission?.granted ? permission : await requestPermission();
    if (!result.granted) {
      setScanError("Camera permission is required to scan a RyanAI PhoneLink QR code.");
      setScanning(true);
      return;
    }
    setScanning(true);
  }, [permission, requestPermission]);

  const handleMessage = useCallback(async (event: { nativeEvent: { data: string; url: string } }) => {
    if (!isTrustedWebShellNavigation(event.nativeEvent.url, trustedOrigin)) return;
    const message = parseRyanAINativeBridgeMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === "ready") {
      webViewRef.current?.injectJavaScript(
        "window.dispatchEvent(new CustomEvent('ryanai:native-bridge-ready',{detail:{version:1}}));true;"
      );
      return;
    }
    if (message.type === "phonelink.scan.request") {
      await openScanner(message.requestId);
      return;
    }
    if (message.type === "phonelink.pair.complete") {
      // A one-time exchange is accepted only for the scan request initiated by
      // this live WebView session; stale or unsolicited bridge messages are ignored.
      if (!pendingScanId || message.requestId !== pendingScanId) return;
      setPendingScanId("");
      try {
        const pairing = await exchangeWebClaimForDeviceSession(message.exchangeCode, message.deviceId);
        dispatchToWeb("ryanai:phonelink:paired", {
          requestId: message.requestId,
          deviceId: message.deviceId,
          success: true,
          pushNotificationsRequested: pairing.pushNotificationsRequested,
          pushNotificationsEnabled: pairing.pushNotificationsEnabled,
        });
        void syncDeviceInbox();
      } catch (cause) {
        dispatchToWeb("ryanai:phonelink:paired", {
          requestId: message.requestId,
          deviceId: message.deviceId,
          success: false,
          error: cause instanceof Error ? cause.message : "Secure device setup failed.",
        });
      }
    }
  }, [dispatchToWeb, openScanner, pendingScanId, syncDeviceInbox, trustedOrigin]);

  const handleBarcode = useCallback(({ data }: { data: string }) => {
    if (scanLock.current || !pendingScanId) return;
    scanLock.current = true;
    try {
      const code = pairingCodeFromQr(data);
      setScanning(false);
      setScanError("");
      dispatchToWeb("ryanai:phonelink:scan-result", { requestId: pendingScanId, code, success: true });
    } catch (cause) {
      scanLock.current = false;
      setScanError(cause instanceof Error ? cause.message : "This QR code is not a valid RyanAI PhoneLink code.");
    }
  }, [dispatchToWeb, pendingScanId]);

  const closeScanner = useCallback(() => {
    setScanning(false);
    scanLock.current = false;
    if (pendingScanId) dispatchToWeb("ryanai:phonelink:scan-result", { requestId: pendingScanId, success: false, cancelled: true });
    setPendingScanId("");
    setScanError("");
  }, [dispatchToWeb, pendingScanId]);

  const loadingView = useMemo(() => (
    <View style={styles.loading}>
      <ActivityIndicator color="#00F2FE" size="large" />
      <Text style={styles.loadingText}>Opening your RyanAI workspace…</Text>
    </View>
  ), []);

  if (failed) {
    return (
      <View style={styles.error}>
        <Text style={styles.title}>RyanAI is temporarily unavailable</Text>
        <Text style={styles.copy}>Check your connection and reopen the workspace.</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <WebView
        ref={webViewRef}
        source={{ uri: trustedShell.url }}
        originWhitelist={["https://*"]}
        onShouldStartLoadWithRequest={handleNavigation}
        onMessage={handleMessage}
        onError={() => setFailed(true)}
        onHttpError={(event) => { if (event.nativeEvent.statusCode >= 500) setFailed(true); }}
        startInLoadingState
        renderLoading={() => loadingView}
        javaScriptEnabled
        domStorageEnabled
        sharedCookiesEnabled
        thirdPartyCookiesEnabled={false}
        allowsBackForwardNavigationGestures
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        mixedContentMode="never"
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        style={styles.web}
      />
      <Modal visible={scanning} animationType="slide" onRequestClose={closeScanner}>
        <View style={styles.scanner}>
          <Text style={styles.title}>Scan RyanAI PhoneLink</Text>
          <Text style={styles.copy}>Point the camera at the single-use QR code displayed in your signed-in RyanAI workspace.</Text>
          {permission?.granted ? (
            <CameraView
              style={styles.camera}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={scanLock.current ? undefined : handleBarcode}
            />
          ) : (
            <View style={styles.permission}>
              <Text style={styles.copy}>{scanError || "Camera permission is needed to scan a pairing QR code."}</Text>
            </View>
          )}
          {!!scanError && <Text accessibilityRole="alert" style={styles.scanError}>{scanError}</Text>}
          <Pressable onPress={closeScanner} style={styles.cancel}><Text style={styles.cancelText}>Cancel scan</Text></Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0D0E15" },
  web: { flex: 1, backgroundColor: "#0D0E15" },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, backgroundColor: "#0D0E15" },
  loadingText: { color: "#F8FAFC", fontSize: 13, fontWeight: "600" },
  error: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10, backgroundColor: "#0D0E15" },
  title: { color: "#F8FAFC", fontSize: 20, fontWeight: "700", textAlign: "center" },
  copy: { color: "#94A3B8", fontSize: 13, textAlign: "center", lineHeight: 19 },
  scanner: { flex: 1, backgroundColor: "#0D0E15", padding: 22, paddingTop: 56, gap: 16 },
  camera: { flex: 1, minHeight: 280, borderRadius: 16, overflow: "hidden" },
  permission: { flex: 1, alignItems: "center", justifyContent: "center" },
  scanError: { color: "#fecaca", fontSize: 12, textAlign: "center" },
  cancel: { minHeight: 48, borderRadius: 12, backgroundColor: "#202536", alignItems: "center", justifyContent: "center" },
  cancelText: { color: "#F8FAFC", fontWeight: "700" },
});
