import React, { useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Redirect } from "expo-router";
import { useAuth } from "../src/useAuth";
import { RyanAIWebShell } from "../src/screens/RyanAIWebShell";
import { isRyanAIWebShellConfigured, resolveTrustedWebShell } from "../src/lib/trustedWebShell";
import { isMobileSupabaseConfigured, mobileSupabaseConfigurationError } from "../src/lib/supabase";
import ryanAiLogo from "../../ryanai_logo.jpg";

// Reuse the repository's existing RyanAI brand asset; do not redraw the logo.
// Reuse the repository's existing RyanAI brand asset; do not redraw the logo.
import ryanAiLogo from "../../ryanai_logo.jpg";

// Reuse the repository's existing RyanAI brand asset; do not redraw the logo.
// Reuse the repository's existing RyanAI brand asset; do not redraw the logo.
import ryanAiLogo from "../../../ryanai_logo.jpg";

const trustedWebShell = resolveTrustedWebShell();

function StartupScreen() {
  return (
    <View style={s.center}>
      <Image source={ryanAiLogo} style={s.startupLogo} accessibilityLabel="RyanAI Reasoning Platform" resizeMode="contain" />
      <ActivityIndicator color="#00F2FE" size="large" style={s.spinner} />
      <Text style={s.status}>Restoring your secure workspace…</Text>
      <Text style={s.hint}>Your workspace will open even if the API is offline.</Text>
    </View>
  );
}

export default function SignInRoute() {
  const { session, loading, signIn, signInWithOAuth } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (isRyanAIWebShellConfigured) {
    if (!trustedWebShell) return <View style={s.center}><Text style={s.status}>RyanAI web workspace configuration is invalid. A trusted HTTPS origin is required.</Text></View>;
    return <RyanAIWebShell trustedShell={trustedWebShell} />;
  }

  if (loading) return <StartupScreen />;
  if (session && !session.user.is_anonymous) return <Redirect href="/reasoning" />;

  async function submit() {
    if (busy || !email.trim() || !password || !isMobileSupabaseConfigured) return;
    setBusy(true); setError("");
    try { await signIn(email, password); }
    catch (e) { setError(e instanceof Error ? e.message : "Sign-in failed."); }
    finally { setBusy(false); }
  }
  async function social(provider: "google" | "github") {
    if (busy || !isMobileSupabaseConfigured) return;
    setBusy(true); setError("");
    try { await signInWithOAuth(provider); }
    catch (e) { setError(e instanceof Error ? e.message : "Sign-in failed."); }
    finally { setBusy(false); }
  }

  return (
    <View style={s.root}>
      <Image source={ryanAiLogo} style={s.signInLogo} accessibilityLabel="RyanAI Reasoning Platform" resizeMode="contain" />
      <Text style={s.title}>Welcome back</Text>
      <Text style={s.sub}>Sign in securely to your reasoning workspace.</Text>
      {!isMobileSupabaseConfigured && <View style={s.configNotice}><Text style={s.configTitle}>Setup required</Text><Text style={s.configText}>{mobileSupabaseConfigurationError}</Text></View>}
      <Pressable disabled={busy || !isMobileSupabaseConfigured} onPress={() => void social("google")} style={[s.social, (busy || !isMobileSupabaseConfigured) && s.disabled]}><Text style={s.socialText}>Continue with Google</Text></Pressable>
      <Pressable disabled={busy || !isMobileSupabaseConfigured} onPress={() => void social("github")} style={[s.social, (busy || !isMobileSupabaseConfigured) && s.disabled]}><Text style={s.socialText}>Continue with GitHub</Text></Pressable>
      <Text style={s.divider}>or use email</Text>
      <TextInput editable={isMobileSupabaseConfigured} style={s.input} value={email} onChangeText={setEmail} placeholder="Email address" placeholderTextColor="#94a3b8" autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
      <TextInput editable={isMobileSupabaseConfigured} style={s.input} value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor="#94a3b8" secureTextEntry autoComplete="current-password" />
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      <Pressable disabled={busy || !email.trim() || !password || !isMobileSupabaseConfigured} onPress={() => void submit()} style={[s.button, (busy || !email.trim() || !password || !isMobileSupabaseConfigured) && s.disabled]}>{busy ? <ActivityIndicator color="#0D0E15" /> : <Text style={s.buttonText}>Sign in</Text>}</Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: "center", padding: 24, gap: 14, backgroundColor: "#0D0E15" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: "#0D0E15" },
  startupLogo: { width: 280, height: 160, backgroundColor: "#FFFFFF", borderRadius: 10, marginBottom: 18 },
  signInLogo: { width: 220, height: 126, backgroundColor: "#FFFFFF", borderRadius: 10, marginBottom: 8, alignSelf: "flex-start" },
  spinner: { marginTop: 18, marginBottom: 14 },
  status: { color: "#F8FAFC", fontSize: 14, fontWeight: "600" },
  hint: { color: "#64748b", fontSize: 11, textAlign: "center", marginTop: 8 },
  title: { color: "#F8FAFC", fontSize: 28, fontWeight: "700" },
  sub: { color: "#aab3c5", marginBottom: 12 },
  configNotice: { borderWidth: 1, borderColor: "#8a5a25", backgroundColor: "#241b12", borderRadius: 12, padding: 12, gap: 6 },
  configTitle: { color: "#fbbf24", fontWeight: "800" },
  configText: { color: "#f3d6ad", fontSize: 12, lineHeight: 18 },
  social: { minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: "#41475d", backgroundColor: "#171925" },
  socialText: { color: "#F8FAFC", fontWeight: "700" },
  divider: { color: "#94a3b8", textAlign: "center", marginVertical: 4 },
  input: { color: "#F8FAFC", backgroundColor: "#171925", borderColor: "#41475d", borderWidth: 1, borderRadius: 12, padding: 15 },
  error: { color: "#fca5a5" },
  button: { minHeight: 50, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#00F2FE" },
  buttonText: { color: "#0D0E15", fontWeight: "800", fontSize: 16 },
  disabled: { opacity: .5 },
});
