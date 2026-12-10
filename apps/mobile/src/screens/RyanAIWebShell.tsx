import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Linking, StyleSheet, Text, View } from "react-native";
import { WebView, type WebViewNavigation } from "react-native-webview";
import {
  isTrustedWebShellNavigation,
  parseRyanAINativeBridgeMessage,
  type TrustedWebShell,
} from "../lib/trustedWebShell";

type Props = { trustedShell: TrustedWebShell };

export function RyanAIWebShell({ trustedShell }: Props) {
  const [failed, setFailed] = useState(false);
  const trustedOrigin = trustedShell.origin;

  const handleNavigation = useCallback((request: WebViewNavigation) => {
    if (isTrustedWebShellNavigation(request.url, trustedOrigin)) return true;
    // Never load a different host or a non-HTTPS scheme inside the privileged WebView.
    if (request.url.startsWith("https://")) {
      void Linking.openURL(request.url).catch(() => undefined);
    }
    return false;
  }, [trustedOrigin]);

  const handleMessage = useCallback((event: { nativeEvent: { data: string; url: string } }) => {
    if (!isTrustedWebShellNavigation(event.nativeEvent.url, trustedOrigin)) return;
    const message = parseRyanAINativeBridgeMessage(event.nativeEvent.data);
    if (message?.type !== "ready") return;
    // A handshake acknowledgement only. No credentials or privileged native
    // capabilities are exposed until a separately reviewed capability is added.
    webViewRef.current?.injectJavaScript(
      "window.dispatchEvent(new CustomEvent('ryanai:native-bridge-ready',{detail:{version:1}}));true;"
    );
  }, [trustedOrigin]);

  const webViewRef = React.useRef<WebView | null>(null);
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
        onHttpError={(event) => {
          if (event.nativeEvent.statusCode >= 500) setFailed(true);
        }}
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
  copy: { color: "#94A3B8", fontSize: 13, textAlign: "center" },
});
