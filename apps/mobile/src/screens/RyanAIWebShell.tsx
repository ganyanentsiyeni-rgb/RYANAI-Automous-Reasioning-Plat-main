import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, type AppStateStatus, Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { WebView, type WebViewNavigation } from "react-native-webview";
import {
  isTrustedWebShellNavigation,
  parseRyanAINativeBridgeMessage,
  type TrustedWebShell,
} from "../lib/trustedWebShell";
import * as Notifications from "expo-notifications";
import { exchangeWebClaimForDeviceSession, fetchMobileEvents, pairingCodeFromQr, readPairedDevice, refreshCurrentRegisteredPushToken, refreshRegisteredPushToken } from "../lib/phoneLink";

type Props = { trustedShell: TrustedWebShell };

export function RyanAIWebShell({ trustedShell }: Props) {
  const [failed, setFailed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [pendingScanId, setPendingScanId] = useState("");
  const [permission, requestPermission] = useCameraPermissions();
  const scanLock = useRef(false);
  const syncInFlight = useRef(false);
  const webReady = useRef(false);
  const trustedOrigin = trustedShell.origin;
  const webViewRef = useRef<WebView<object> | null>(null);

  const dispatchToWeb = useCallback((eventName: string, detail: Record<string, unknown>) => {
    const payload = JSON.stringify(detail);
    webViewRef.current?.injectJavaScript(
      "window.dispatchEvent(new CustomEvent(" + JSON.stringify(eventName) + ",{detail:" + payload + "}));true;"
    );
  }, []);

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

  const syncDeviceInbox = useCallback(async () => {
    if (AppState.currentState !== "active" || !webReady.current || syncInFlight.current) return;
    syncInFlight.current = true;
    try {
      const device = await readPairedDevice();
      if (!device) {
        dispatchToWeb("ryanai:phonelink:device-events", { paired: false, events: [] });
        return;
      }
      const events = await fetchMobileEvents();
      dispatchToWeb("ryanai:phonelink:device-events", { paired: true, events });
    } catch (cause) {
      dispatchToWeb("ryanai:phonelink:device-events", {
        paired: false,
        error: cause instanceof Error ? cause.message : "RyanAI device inbox sync is temporarily unavailable.",
      });
    } finally {
      syncInFlight.current = false;
    }
  }, [dispatchToWeb]);

  useEffect(() => {
    // Reconcile the current FCM token on startup/resume. Android may rotate it
    // while the JavaScript runtime is stopped; server consent remains authoritative.
    const refreshPushRegistration = () => {
      void refreshCurrentRegisteredPushToken().catch(() => undefined);
    };
    refreshPushRegistration();
    const timer = setInterval(() => void syncDeviceInbox(), 30_000);
    const notificationReceived = Notifications.addNotificationReceivedListener(() => {
      void syncDeviceInbox();
    });
    const notificationResponse = Notifications.addNotificationResponseReceivedListener(() => {
      // A notification is only a wake-up signal; the authenticated inbox is authoritative.
      void syncDeviceInbox();
    });
    const pushToken = Notifications.addPushTokenListener(token => {
      if (token.type === "android" && typeof token.data === "string") {
        void refreshRegisteredPushToken(token.data).catch(() => undefined);
      }
    });
    const subscription = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active") {
        refreshPushRegistration();
        void syncDeviceInbox();
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
      notificationReceived.remove();
      notificationResponse.remove();
      pushToken.remove();
    };
  }, [syncDeviceInbox]);

  const handleMessage = useCallback(async (event: { nativeEvent: { data: string; url: string } }) => {
    if (!isTrustedWebShellNavigation(event.nativeEvent.url, trustedOrigin)) return;
    const message = parseRyanAINativeBridgeMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === "ready") {
      webReady.current = true;
      webViewRef.current?.injectJavaScript(
        "window.dispatchEvent(new CustomEvent('ryanai:native-bridge-ready',{detail:{version:1}}));true;"
      );
      void syncDeviceInbox();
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
        void syncDeviceInbox();
        dispatchToWeb("ryanai:phonelink:paired", {
          requestId: message.requestId,
          deviceId: message.deviceId,
          success: true,
          pushNotificationsRequested: pairing.pushNotificationsRequested,
          pushNotificationsEnabled: pairing.pushNotificationsEnabled,
        });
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
      {/* The WebView typings do not accept a style prop; the flex container owns layout. */}
      <View style={styles.web}>
        <WebView<object>
          ref={webViewRef}
          source={{ uri: trustedShell.url }}
          originWhitelist={["https://*"]}
          onShouldStartLoadWithRequest={handleNavigation}
          onMessage={handleMessage}
          onError={() => setFailed(true)}
          onHttpError={(event: { nativeEvent: { statusCode: number } }) => { if (event.nativeEvent.statusCode >= 500) setFailed(true); }}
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
        />
      </View>
      <Modal visible={scanning} animationType="slide" onRequestClose={closeScanner}>
        <View style={styles.scanner}>
          <Text style={styles.title}>Scan RyanAI PhoneLink</Text>
          <Text style={styles.copy}>Point the camera at the single-use QR code displayed in your signed-in RyanAI workspace.</Text>
          {permission?.granted ? (
            <CameraView
              style={styles.camera}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={handleBarcode}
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
