import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { AuthProvider } from "../src/auth";

// Let Android display the configured native launch surface until the first
// React screen is ready, then fade into the branded startup/sign-in route.
SplashScreen.setOptions({ duration: 350, fade: true });

export default function RootLayout() {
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
