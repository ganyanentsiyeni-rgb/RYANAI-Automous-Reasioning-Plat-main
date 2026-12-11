import React, { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { AuthProvider } from "../src/auth";
import {
  refreshCurrentRegisteredPushToken,
  refreshRegisteredPushToken,
} from "../src/lib/phoneLink";

// Let Android display the configured native launch surface until the first
// React screen is ready, then fade into the branded startup/sign-in route.
SplashScreen.setOptions({ duration: 350, fade: true });

export default function RootLayout() {
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = Notifications.addPushTokenListener((token) => {
      if (typeof token.data !== "string" || token.data.length < 40) return;
      void refreshRegisteredPushToken(token.data).catch(() => {
        // The next native token event can retry; never log the device token.
        console.warn("RyanAI PhoneLink push-token refresh failed.");
      });
    });
    // Also reconcile the current native token after cold starts; Firebase may
    // have rotated it while the app's JavaScript listener was not running.
    void refreshCurrentRegisteredPushToken().catch(() => {
      console.warn("RyanAI PhoneLink startup push-token refresh failed.");
    });
    return () => subscription.remove();
  }, []);

  return (
    <AuthProvider>
      <StatusBar style="light" backgroundColor="#0D0E15" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: "#0D0E15" },
          animation: "fade",
        }}
      />
    </AuthProvider>
  );
}
