import { useEffect, useMemo, useState } from 'react';
import type { PropsWithChildren } from 'react';
import type { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { supabase, mobileSupabaseConfigurationError } from './lib/supabase';
import { AuthContext, type AuthValue, type OAuthProvider } from './authContext';

const SESSION_RESTORE_TIMEOUT_MS = 12_000;
const redirectTo = makeRedirectUri({ scheme: 'ryanai', path: 'auth/callback' });
const oauthCodeExchanges = new Map<string, Promise<void>>();

function requireSupabase() {
  if (!supabase) throw new Error(mobileSupabaseConfigurationError ?? 'RyanAI sign-in is not configured in this build.');
  return supabase;
}

async function completeOAuthCallback(url: string) {
  const callback = new URL(url);
  const errorDescription = callback.searchParams.get('error_description') ?? callback.searchParams.get('error');
  if (errorDescription) throw new Error(errorDescription);
  if (callback.protocol !== 'ryanai:' || callback.hostname !== 'auth' || callback.pathname !== '/callback') {
    throw new Error('Unexpected OAuth callback URL.');
  }
  const code = callback.searchParams.get('code');
  if (!code) return;
  const existingExchange = oauthCodeExchanges.get(code);
  if (existingExchange) {
    await existingExchange;
    return;
  }
  const exchange = requireSupabase().auth.exchangeCodeForSession(code).then(({ error }) => {
    if (error) throw error;
  });
  oauthCodeExchanges.set(code, exchange);
  try {
    await exchange;
  } catch (error) {
    oauthCodeExchanges.delete(code);
    throw error;
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setSession(null);
      setLoading(false);
      return;
    }
    // With no configured client, the initial state is already signed out and not loading.
    if (!client) return;

    let active = true;
    let authChanged = false;
    let restoreTimer: ReturnType<typeof setTimeout> | undefined;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      authChanged = true;
      if (restoreTimer) clearTimeout(restoreTimer);
      setSession(next?.user.is_anonymous ? null : next);
      setLoading(false);
    });

    const restoreSession = async () => {
      let timedOut = false;
      const timeout = new Promise<never>((_resolve, reject) => {
        restoreTimer = setTimeout(() => {
          timedOut = true;
          reject(new Error('Session restore timed out.'));
        }, SESSION_RESTORE_TIMEOUT_MS);
      });
      try {
        const result = await Promise.race([client.auth.getSession(), timeout]);
        if (!active || authChanged) return;
        if (restoreTimer) clearTimeout(restoreTimer);
        setSession(result.error || result.data.session?.user.is_anonymous ? null : result.data.session);
        setLoading(false);
      } catch (error) {
        if (!active || authChanged) return;
        if (restoreTimer) clearTimeout(restoreTimer);
        setSession(null);
        setLoading(false);
        if (timedOut) console.warn('RyanAI session restoration exceeded 12 seconds; showing sign-in.');
        else console.warn('RyanAI session restoration failed; showing sign-in.', error);
      }
    };
    void restoreSession();

    const handleUrl = (url: string) => {
      let callback: URL;
      try { callback = new URL(url); } catch { return; }
      if (callback.protocol !== 'ryanai:' || callback.hostname !== 'auth' || callback.pathname !== '/callback') return;
      void completeOAuthCallback(url).catch((error: unknown) => console.error('Mobile OAuth callback failed:', error));
    };
    const subscriptionLink = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    void Linking.getInitialURL().then(url => { if (active && url) handleUrl(url); }).catch(() => undefined);

    return () => {
      active = false;
      if (restoreTimer) clearTimeout(restoreTimer);
      subscription.unsubscribe();
      subscriptionLink.remove();
    };
  }, []);

  const value = useMemo<AuthValue>(() => ({
    session,
    loading,
    async signIn(email, password) {
      const { error } = await requireSupabase().auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (error) throw error;
    },
    async signInWithOAuth(provider: OAuthProvider) {
      const { data, error } = await requireSupabase().auth.signInWithOAuth({
        provider,
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          scopes: provider === 'google' ? 'openid email profile' : 'read:user user:email',
        },
      });
      if (error) throw error;
      if (!data.url) throw new Error('Supabase did not return an OAuth authorization URL.');
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type === 'success') {
        await completeOAuthCallback(result.url);
        return;
      }
      if (result.type === 'cancel' || result.type === 'dismiss') return;
      throw new Error('OAuth sign-in did not complete. Please try again.');
    },
    async signOut() {
      const { error } = await requireSupabase().auth.signOut();
      if (error) throw error;
    },
  }), [session, loading]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
