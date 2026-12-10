import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Redirect } from "expo-router";
import { useAuth } from "../src/useAuth";
import { isMobileSupabaseConfigured, mobileSupabaseConfigurationError } from "../src/lib/supabase";

function StartupScreen() {
  return (
    <View style={s.center}>
      <View style={s.logoMark}><Text style={s.logoLetter}>R</Text></View>
      <Text style={s.brand}>RYANAI</Text>
      <Text style={s.starting}>AUTONOMOUS REASONING</Text>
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
      <View style={s.brandRow}><View style={s.smallMark}><Text style={s.smallLetter}>R</Text></View><Text style={s.brand}>RYANAI</Text></View>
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
  logoMark: { width: 76, height: 76, borderRadius: 22, borderWidth: 1, borderColor: "rgba(0,242,254,.55)", backgroundColor: "#111d2a", alignItems: "center", justifyContent: "center", marginBottom: 18, shadowColor: "#00F2FE", shadowOpacity: .25, shadowRadius: 18, elevation: 8 },
  logoLetter: { color: "#00F2FE", fontSize: 42, fontWeight: "900", letterSpacing: -3 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 },
  smallMark: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: "#00F2FE", alignItems: "center", justifyContent: "center" },
  smallLetter: { color: "#00F2FE", fontWeight: "900", fontSize: 20 },
  brand: { color: "#00F2FE", letterSpacing: 4, fontWeight: "900", fontSize: 18 },
  starting: { color: "#94a3b8", fontSize: 10, letterSpacing: 2.2, fontWeight: "700" },
  spinner: { marginTop: 34, marginBottom: 14 },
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
