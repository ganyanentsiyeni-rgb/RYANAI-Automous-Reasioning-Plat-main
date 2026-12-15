import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { clearOAuthCallbackError, peekOAuthCallbackError } from '@/lib/oauthCallbackError';

interface AuthPageProps {
  mode?: 'signin' | 'signup';
  loginAs?: 'user' | 'admin';
}

type OAuthProvider = 'google' | 'github';

const OAUTH_PROVIDER_LABELS: Record<OAuthProvider, string> = {
  google: 'Google',
  github: 'GitHub',
};

const SUPABASE_CALLBACK_URL = (() => {
  const projectUrl = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '');
  const fallback = 'the callback URL shown in Supabase Dashboard → Authentication → Sign In / Providers';
  if (!projectUrl || /replace[-_ ]with|placeholder|example/i.test(projectUrl)) return fallback;

  try {
    const parsed = new URL(projectUrl);
    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return fallback;
    }
    return `${parsed.origin}/auth/v1/callback`;
  } catch {
    return fallback;
  }
})();

function getAuthenticationErrorMessage(cause: unknown, fallback: string): string {
  if (!(cause instanceof Error)) return fallback;

  const authError = cause as Error & { code?: string; status?: number };
  const message = authError.message || '';
  if (
    authError.code === 'invalid_api_key' ||
    /invalid\\s+(?:project\\s+)?api\\s*key|api\\s*key\\s+is\\s+invalid/i.test(message)
  ) {
    return 'Supabase rejected the project API key. Check that VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY belong to the same Supabase project, then rebuild the frontend. Do not use a secret key in any VITE_ variable. This is a project configuration error, not an incorrect email or password.';
  }

  return message || fallback;
}

function getOAuthProviderError(provider: OAuthProvider, cause: unknown): Error | null {
  if (!(cause instanceof Error)) return null;

  const providerError = cause as Error & { code?: string; status?: number };
  const message = providerError.message || '';
  if (
    providerError.status === 400 &&
    providerError.code === 'validation_failed' &&
    (/provider.*not enabled/i.test(message) || /unsupported/i.test(message))
  ) {
    return new Error(
      `${OAUTH_PROVIDER_LABELS[provider]} sign-in is not enabled for this Supabase project. Enable ${OAUTH_PROVIDER_LABELS[provider]} in Authentication → Sign In / Providers, add its OAuth Client ID and Client Secret, and use this authorized callback URL: ${SUPABASE_CALLBACK_URL}.`,
    );
  }

  return cause;
}

/**
 * Render Supabase sign-in or signup, including Google and GitHub OAuth,
 * provider errors and email confirmation. Authentication is disabled without
 * a configured client; access follows verified session state.
 */
export default function AuthPage({ mode = 'signin', loginAs: initialLoginAs = 'user' }: AuthPageProps) {
  const [loginAs, setLoginAs] = useState<'user' | 'admin'>(initialLoginAs);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  // A failed Google or GitHub return is shown here instead of silently reloading the sign-in screen.
  const [error, setError] = useState(() => {
    const callbackError = peekOAuthCallbackError();
    return callbackError ? `Sign-in did not complete. ${callbackError}` : '';
  });
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  // React state updates are asynchronous; use a synchronous lock so rapid
  // clicks cannot start overlapping PKCE flows and overwrite stored OAuth state.
  const authAttemptInFlight = useRef(false);
  const isSignup = mode === 'signup';

  useEffect(() => {
    // The message is now held in component state; drop the stored copy so it is not shown again.
    clearOAuthCallbackError();
  }, []);

  const handleOAuthAuth = async (provider: OAuthProvider) => {
    if (!supabase || authAttemptInFlight.current) return;
    authAttemptInFlight.current = true;
    setError('');
    setSuccess('');
    // OAuth returns through the same session listener as password sign-in;
    // persist the selected access intent before leaving the app.
    if (!isSignup) sessionStorage.setItem('ryanai-login-intent', loginAs);
    setLoading(true);
    try {
      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          // The app uses hash routing. Keep the OAuth callback on the origin
          // without a hash so Supabase can parse its access token/code fragment.
          // The auth-state listener below routes the restored session to the dashboard.
          redirectTo: window.location.origin,
          scopes: provider === 'google' ? 'openid email profile' : 'read:user user:email',
        },
      });
      if (authError) throw getOAuthProviderError(provider, authError) ?? authError;
    } catch (cause) {
      setError(
        getAuthenticationErrorMessage(
          cause,
          `${OAUTH_PROVIDER_LABELS[provider]} authentication failed. Please try again.`,
        ),
      );
    } finally {
      authAttemptInFlight.current = false;
      setLoading(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase || authAttemptInFlight.current) return;
    setError('');
    setSuccess('');
    if (isSignup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    authAttemptInFlight.current = true;
    setLoading(true);
    try {
      const credentials = { email: email.trim().toLowerCase(), password };
      if (!isSignup) {
        sessionStorage.setItem('ryanai-login-intent', loginAs);
      }
      const { data, error: authError } = isSignup
        ? await supabase.auth.signUp({
            ...credentials,
            options: { data: { full_name: fullName.trim() || undefined } },
          })
        : await supabase.auth.signInWithPassword(credentials);
      if (authError) throw authError;
      // Access is granted only by the session listener, never by form submission.
      if (isSignup && !data.session) {
        setSuccess('Check your email to confirm your account, then sign in.');
        setPassword('');
        setConfirmPassword('');
      }
    } catch (cause) {
      setError(
        getAuthenticationErrorMessage(cause, 'Authentication failed. Please try again.'),
      );
    } finally {
      authAttemptInFlight.current = false;
      setLoading(false);
    }
  };

  return (
    <section className="mx-auto flex min-h-full max-w-md flex-col justify-center px-6 py-12">
      <h1 className="font-display text-2xl font-bold text-cyan-200">
        {isSignup ? 'Create your RYANAI account' : 'Sign in to RYANAI'}
      </h1>
      <p className="mb-6 mt-2 text-sm text-slate-400">
        Sign in to access your dashboard and workspace.
      </p>
      {!supabase ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-400/30 p-4 text-amber-200"
        >
          Sign in is unavailable because authentication has not been configured.
          Contact your administrator.
        </p>
      ) : (
        <>
          {!isSignup && (
            <div role="group" aria-label="Login account type" className="mb-4 grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-white/[0.02] p-1">
              <button type="button" aria-pressed={loginAs === 'user'} onClick={() => setLoginAs('user')} className={`rounded-md p-2.5 text-sm font-semibold transition-colors ${loginAs === 'user' ? 'bg-cyan-500/20 text-cyan-100' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'}`}>Login as User</button>
              <button type="button" aria-pressed={loginAs === 'admin'} onClick={() => setLoginAs('admin')} className={`rounded-md p-2.5 text-sm font-semibold transition-colors ${loginAs === 'admin' ? 'bg-amber-500/20 text-amber-100' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'}`}>Login as Admin</button>
            </div>
          )}
          <p className="mb-3 text-xs text-slate-500">{!isSignup && loginAs === 'admin' ? 'Administrator access is granted only when the verified account has the admin role.' : !isSignup ? 'Standard workspace access for verified RyanAI users.' : ''}</p>
          <div className="space-y-3">
            <button
              type="button"
              data-provider="google"
              onClick={() => void handleOAuthAuth('google')}
              disabled={loading}
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] p-3 font-semibold text-slate-100 hover:bg-white/[0.08] disabled:opacity-60"
            >
              {loading ? 'Please wait…' : loginAs === 'admin' ? 'Continue with Google as Admin' : 'Continue with Google as User'}
            </button>
            <button
              type="button"
              data-provider="github"
              onClick={() => void handleOAuthAuth('github')}
              disabled={loading}
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] p-3 font-semibold text-slate-100 hover:bg-white/[0.08] disabled:opacity-60"
            >
              {loading ? 'Please wait…' : loginAs === 'admin' ? 'Continue with GitHub as Admin' : 'Continue with GitHub as User'}
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-rose-300">
              {error}
            </p>
          )}
          {success && (
            <p role="status" className="mt-3 text-sm text-emerald-300">
              {success}
            </p>
          )}
          <div className="my-4 flex items-center gap-3 text-xs text-slate-500">
            <span className="h-px flex-1 bg-white/10" />
            <span>or use email</span>
            <span className="h-px flex-1 bg-white/10" />
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <fieldset
              disabled={loading}
              className="space-y-4 disabled:opacity-60"
            >
              {isSignup && (
                <label className="block text-sm">
                  Full name (optional)
                  <input
                    autoComplete="name"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    className="mt-1 block w-full rounded-lg bg-slate-800 p-3"
                  />
                </label>
              )}
              <label className="block text-sm">
                Email address
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="mt-1 block w-full rounded-lg bg-slate-800 p-3"
                />
              </label>
              <label className="block text-sm">
                Password
                <input
                  type="password"
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  required
                  minLength={isSignup ? 8 : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="mt-1 block w-full rounded-lg bg-slate-800 p-3"
                />
              </label>
              {isSignup && (
                <label className="block text-sm">
                  Confirm password
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    className="mt-1 block w-full rounded-lg bg-slate-800 p-3"
                  />
                </label>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-cyan-500/20 p-3 font-semibold text-cyan-200 disabled:opacity-60"
              >
                {loading
                  ? 'Please wait…'
                  : isSignup
                    ? 'Create account'
                    : loginAs === 'admin' ? 'Sign in as Admin' : 'Sign in as User'}
              </button>
            </fieldset>
          </form>
        </>
      )}
      {error && !supabase && (
        <p role="alert" className="mt-4 text-sm text-rose-300">{error}</p>
      )}
      <a
        href={isSignup ? '#/signin' : '#/signup'}
        className="mt-5 text-sm text-cyan-300"
      >
        {isSignup
          ? 'Already have an account? Sign in'
          : 'New to RYANAI? Sign up'}
      </a>
    </section>
  );
}
