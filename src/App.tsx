import { lazy, Suspense, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  Activity,
  BrainCircuit,
  Cpu,
  Code2,
  LayoutDashboard,
  TrendingUp,
  Wallet,
  MessageSquareText,
  BookAudio,
  Mail,
  Music2,
  Smartphone,
  Orbit,
  ShieldCheck,
  Settings,
  ListChecks,
  Menu,
  Network,
  X,
  ClipboardList,
  HelpCircle,
  Video,
  BriefcaseBusiness,
  LogIn,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';

import appManifest from '../app/routes.json';
import { UI_CONFIG } from '@/config/core';
const RyanAICockpit = lazy(() => import('@/components/dashboard/RyanAICockpit'));
const AgentControlPanel = lazy(() => import('@/components/AgentControlPanel').then((module) => ({ default: module.AgentControlPanel })));
const BrainKnowledgePanel = lazy(() => import('@/components/BrainKnowledgePanel'));
const SelfPatchPanel = lazy(() => import('@/components/SelfPatchPanel'));
const CommandCenter = lazy(() => import('@/pages/CommandCenter.tsx'));
const RyanVoiceStream = lazy(() => import('@/components/RyanVoiceStream').then((module) => ({ default: module.RyanVoiceStream })));
const DarksideCopilot = lazy(() => import('@/pages/DarksideCopilot'));
const CommunicationsCenter = lazy(() => import('@/components/CommunicationsCenter'));
const AudiobookStudio = lazy(() => import('@/pages/AudiobookStudio'));
const MusicWorkspace = lazy(() => import('@/pages/MusicWorkspace'));
const PhoneLinkWorkspace = lazy(() => import('@/pages/PhoneLinkWorkspace'));
const BasicProgrammingToolsPage = lazy(() => import('@/pages/BasicProgrammingTools'));
const DashboardPage = lazy(() => import('@/pages/Dashboard'));
const PAAgentPage = lazy(() => import('@/pages/PAAgent'));
const CodingStudio = lazy(() => import('@/pages/CodingStudio'));
const OperatorConsole = lazy(() => import('@/pages/OperatorConsole'));
const OperationsCenter = lazy(() => import('@/pages/OperationsCenter'));
const AdminConsole = lazy(() => import('@/pages/AdminConsole'));
const ProfileSettings = lazy(() => import('@/pages/ProfileSettings'));
const QuantLabPage = lazy(() => import('@/pages/QuantLab'));
const TradingTerminalPage = lazy(() => import('@/pages/TradingTerminal'));
const LandingPage = lazy(() => import('@/pages/LandingPage'));
const AuthPage = lazy(() => import('@/pages/AuthPage'));
const OAuthConsentPage = lazy(() => import('@/pages/OAuthConsentPage'));
const CommunitySurveyPage = lazy(() => import('@/pages/CommunitySurvey'));
const CommunityHelpPage = lazy(() => import('@/pages/CommunityHelp'));
const MissionOperatingSystem = lazy(() => import('@/pages/MissionOperatingSystem'));
const ConferenceWorkspace = lazy(() => import('@/pages/ConferenceWorkspace'));
const TenderWorkspace = lazy(() => import('@/pages/TenderWorkspace'));
const BusinessManagementWorkspace = lazy(() => import('@/pages/BusinessManagementWorkspace'));
import { useAuth } from '@/hooks/useAuth';
import { readOAuthCallbackError, storeOAuthCallbackError } from '@/lib/oauthCallbackError';
import Greeting from '@/components/Greeting';
import NeuralIcon from '@/components/brand/NeuralIcon';
import AccountControlCentre from '@/components/AccountControlCentre';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { DEFAULT_LANGUAGE, OWNER_DEFAULT_LANGUAGE, isRyanLanguage } from '@/shared/languages';
import { DEFAULT_MODEL, MODEL_LIST } from '@/lib/models';
import type { ModelId } from '@/lib/types';
import { getRyanAiUiPlatform, installRyanAiUiObserver, publishRyanAiUiContext } from '@/lib/uiAwareness';
import { normalizeAudiobookSettings, normalizeCopilotSettings, normalizeDashboardUiPreferences, normalizeInferenceSettings, normalizeMusicSettings, normalizePhoneLinkSettings, normalizeRyanVoiceSettings, type DashboardUiId } from '@/lib/settingsPreferences';

type Route = (typeof appManifest.routes)[number]['id'];

const routeFromHash = (): Route => {
  const segment = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  const route =
    segment === 'login'
      ? 'signin'
      : segment === 'register'
        ? 'signup'
        : segment === 'calculator'
          ? 'programming'
          : segment === 'p'
            ? 'phonelink'
            : segment;
  return (
    appManifest.routes.find((candidate) => candidate.id === route)?.id ??
    UI_CONFIG.defaultRoute
  );
};

const routeIcons: Record<Route, LucideIcon> = {
  landing: Orbit,
  copilot: BrainCircuit,
  signin: LogIn,
  signup: UserPlus,
  dashboard: LayoutDashboard,
  pa: BrainCircuit,
  programming: Code2,
  operator: Activity,
  operations: ListChecks,
  admin: ShieldCheck,
  settings: Settings,
  quant: TrendingUp,
  trading: Wallet,
  cockpit: Cpu,
  workspace: MessageSquareText,
  comms: Mail,
  audiobook: BookAudio,
  music: Music2,
  phonelink: Smartphone,
  studio: Code2,
  survey: ClipboardList,
  help: HelpCircle,
  architecture: Network,
  conference: Video,
  tenders: BriefcaseBusiness,
  business: BriefcaseBusiness,
};

const destinations = appManifest.routes.map((route) => ({
  ...route,
  icon: routeIcons[route.id],
}));
const routeUiOptions: Partial<Record<Route, DashboardUiId>> = {
  dashboard: 'dashboard', pa: 'pa', programming: 'programming', operator: 'operator',
  operations: 'operations', admin: 'admin', quant: 'quant', trading: 'trading',
  cockpit: 'cockpit', studio: 'studio', comms: 'comms', music: 'music', phonelink: 'phonelink', workspace: 'workspace',
};

export default function App() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [verifiedIdentity, setVerifiedIdentity] = useState<{ userId: string; isOwner: boolean; role?: 'user' | 'admin'; displayName?: string; serverVerified: boolean } | null>(null);
  const { session, loading, error, signingOut, signOut } = useAuth();
  const isAuthRoute = route === 'signin' || route === 'signup';
  // Supabase redirects OAuth authorization requests to this real path (not a hash route).
  const isOAuthConsentRoute = window.location.pathname.replace(/\/+$/, '') === '/oauth/consent';
  const user = session?.user;
  // Elevated UI access is granted only after the API verifies the current session.
  // Browser-visible JWT metadata is not a fallback when verification is unavailable.
  const identityVerified = Boolean(user && verifiedIdentity?.userId === user.id && verifiedIdentity.serverVerified);
  const isOwner = identityVerified && verifiedIdentity?.isOwner === true;
  const isAdmin = identityVerified && (verifiedIdentity?.role === 'admin' || isOwner);
  const dashboardUiPreferences = normalizeDashboardUiPreferences(user?.user_metadata?.ryanai_dashboard_ui_preferences);
  const enabledUiIds = (Object.keys(dashboardUiPreferences) as DashboardUiId[]).filter((id) => dashboardUiPreferences[id]);
  const roleAccessDenied = Boolean(user && (
    (route === 'admin' && !isAdmin)
    || ((route === 'comms' || route === 'tenders' || route === 'business') && !isOwner)
  ));
  const displayName =
    typeof user?.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : user?.email?.split('@')[0];
  // Visibility preferences affect navigation and shortcuts only; route/API authorization remains independent.
  const effectiveDashboardUiPreferences = dashboardUiPreferences;
  const audiobookSettings = normalizeAudiobookSettings(user?.user_metadata?.ryanai_audiobook_settings);
  const inferenceSettings = normalizeInferenceSettings(user?.user_metadata?.ryanai_inference_settings, MODEL_LIST, DEFAULT_MODEL);
  const musicSettings = normalizeMusicSettings(user?.user_metadata?.ryanai_music_settings);
  const phoneLinkSettings = normalizePhoneLinkSettings(user?.user_metadata?.ryanai_phonelink_settings);
  const ryanVoiceSettings = normalizeRyanVoiceSettings(user?.user_metadata?.ryanai_voice_settings);
  const copilotSettings = normalizeCopilotSettings(user?.user_metadata?.ryanai_copilot_settings);

  const handleSignOut = async () => {
    if (await signOut()) window.location.hash = '/signin';
  };

  const authenticatedUserId = user?.id;

  useEffect(() => {
    if (!authenticatedUserId) return;
    let active = true;
    void authenticatedFetch('/api/auth/verify')
      .then(async (response) => {
        if (!response.ok) throw new Error('Identity verification unavailable');
        return response.json() as Promise<{ user?: { isOwner?: boolean; role?: 'user' | 'admin'; displayName?: string } }>;
      })
      .then((result) => {
        if (active) setVerifiedIdentity({
          userId: authenticatedUserId,
          isOwner: result.user?.isOwner === true,
          role: result.user?.role,
          displayName: result.user?.displayName,
          serverVerified: Boolean(result.user),
        });
      })
      .catch(() => {
        if (active) setVerifiedIdentity({
          userId: authenticatedUserId,
          isOwner: false,
          role: 'user',
          displayName,
          serverVerified: false,
        });
      });
    return () => { active = false; };
  }, [authenticatedUserId, displayName]);

  useEffect(() => {
    // Supabase OAuth returns to the origin (no hash) so its URL fragment can
    // be consumed safely. Honor the explicit login intent only after the
    // server has verified the user's real role; never trust a browser-selected
    // admin flag as authorization.
    if (!session) return;
    const intent = sessionStorage.getItem('ryanai-login-intent');
    if (intent === 'admin' && verifiedIdentity?.userId === session.user.id && verifiedIdentity.serverVerified) {
      sessionStorage.removeItem('ryanai-login-intent');
      if (verifiedIdentity.role === 'admin' || verifiedIdentity.isOwner) {
        window.location.hash = '/admin';
      } else {
        void signOut();
        window.location.hash = '/signin';
      }
      return;
    }
    if (intent === 'user') sessionStorage.removeItem('ryanai-login-intent');
    if (isAuthRoute || route === 'landing') {
      window.location.hash = '/dashboard';
    }
  }, [session, isAuthRoute, route, verifiedIdentity, signOut]);

  useEffect(() => {
    // A failed provider sign-in returns to the site origin with the reason in the URL.
    // Keep the reason for the sign-in page and remove it from the address bar.
    const callbackError = readOAuthCallbackError(window.location);
    if (!callbackError) return;
    storeOAuthCallbackError(callbackError);
    window.history.replaceState(null, '', `${window.location.pathname}#/signin`);
    // Notify the route listener after the clean OAuth callback URL is installed.
    window.dispatchEvent(new Event('hashchange'));
  }, []);

  useEffect(() => installRyanAiUiObserver(), []);

  const uiPlatform = getRyanAiUiPlatform(undefined, isTauri());
  useEffect(() => {
    const descriptor = appManifest.routes.find((candidate) => candidate.id === route);
    if (descriptor) publishRyanAiUiContext(descriptor, uiPlatform);
  }, [route, uiPlatform]);

  useEffect(() => {
    const syncRoute = () => {
      setRoute(routeFromHash());
      setMobileNavOpen(false);
    };
    window.addEventListener('hashchange', syncRoute);
    return () => window.removeEventListener('hashchange', syncRoute);
  }, []);

  const visibleDestinations = destinations.filter(({ id }) =>
    user
      ? id !== 'signin' && id !== 'signup' && id !== 'survey'
        && (id !== 'comms' || isOwner)
        && (id !== 'business' || isOwner)
        && (id !== 'admin' || isAdmin)
        && (id === 'landing' || id === 'settings' || id === 'copilot' || id === 'survey' || id === 'help' || id === 'architecture' || id === 'conference' || (id === 'tenders' && isOwner) || (id === 'business' && isOwner) || (routeUiOptions[id] ? dashboardUiPreferences[routeUiOptions[id]!] : false))
      : id === 'landing' || id === 'signin' || id === 'signup' || id === 'survey' || id === 'help',
  );
  const currentTitle = destinations.find(({ id }) => id === route)?.label ?? 'Workspace';

  return (
    <div className="flex h-dvh min-h-[480px] flex-col overflow-hidden bg-[#0D0E15] text-[#F8FAFC] md:flex-row">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside className="relative z-30 hidden w-[252px] shrink-0 flex-col border-r border-cyan-300/10 bg-[#0a0d14] md:flex">
        <a href="#/" className="flex min-h-[76px] items-center gap-3 border-b border-white/5 px-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/30 bg-cyan-300/10 text-cyan-200"><NeuralIcon icon={BrainCircuit} active size="brand" /></span>
          <span><span className="block font-display text-sm font-black tracking-[0.2em] text-cyan-100">RYANAI</span><span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.18em] text-slate-500">Autonomous platform</span></span>
        </a>
        <p className="px-5 pb-2 pt-6 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-600">Platform</p>
        <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {visibleDestinations.map(({ id, path, label, icon: Icon }) => (
            <a key={id} href={id === 'landing' ? '#/' : `#${path}`} aria-current={route === id ? 'page' : undefined}
              className={`group flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${route === id ? 'border-cyan-300/20 bg-cyan-300/10 text-cyan-100' : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'}`}>
              <NeuralIcon icon={Icon} active={route === id} size="desktop" /><span>{label}</span>
              {route === id && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-cyan-300" />}
            </a>
          ))}
        </nav>
        <div className="border-t border-white/5 p-4">
          {user ? <AccountControlCentre displayName={displayName || ''} email={user.email ?? ''} roleLabel={isOwner ? 'Owner account' : isAdmin ? 'Administrator account' : 'Member account'} isOwner={isOwner} isAdmin={isAdmin} signingOut={signingOut} onSignOut={() => void handleSignOut()} /> : <p className="px-2 py-2 text-[11px] text-slate-600">Secure sign-in required for operator tools.</p>}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="relative z-20 shrink-0 border-b border-cyan-300/10 bg-[#0d111b]/95 shadow-lg shadow-black/10 backdrop-blur-xl">
          <div className="hidden min-h-[64px] items-center justify-between gap-4 px-6 md:flex xl:px-9">
            <div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-600">RyanAI / Platform</p><p className="mt-1 text-sm font-semibold text-slate-200">{currentTitle}</p></div>
            <div className="flex items-center gap-3"><span className="rounded-full border border-cyan-300/15 bg-cyan-300/[0.04] px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-cyan-200/80">Operator console</span></div>
          </div>
          <div className="flex min-h-[58px] items-center justify-between gap-3 px-4 md:hidden">
            <a href="#/" className="flex items-center gap-2 font-display text-sm font-black tracking-[0.18em] text-cyan-100"><NeuralIcon icon={BrainCircuit} active size="mobile-brand" />RYANAI</a>
            <button type="button" aria-controls="mobile-navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(open => !open)} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-cyan-300/20 bg-cyan-300/[0.06] px-3 py-2 text-xs font-semibold text-cyan-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
              {mobileNavOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Menu className="h-4 w-4" aria-hidden="true" />}
              <span>{mobileNavOpen ? 'Close' : 'Menu'}</span>
            </button>
            <div className="flex min-w-0 items-center gap-2">{user && <AccountControlCentre compact displayName={displayName || ''} email={user.email ?? ''} roleLabel={isOwner ? 'Owner account' : isAdmin ? 'Administrator account' : 'Member account'} isOwner={isOwner} isAdmin={isAdmin} signingOut={signingOut} onSignOut={() => void handleSignOut()} />}</div>
          </div>
          <nav id="mobile-navigation" hidden={!mobileNavOpen} aria-label="Mobile navigation" className="absolute inset-x-0 top-full z-40 grid max-h-[70dvh] grid-cols-1 gap-1 overflow-y-auto border-b border-cyan-300/15 bg-[#0a0d14] p-3 shadow-2xl shadow-black/40 sm:grid-cols-2 md:hidden">
            {visibleDestinations.map(({ id, path, label, icon: Icon }) => <a key={id} href={id === 'landing' ? '#/' : `#${path}`} aria-current={route === id ? 'page' : undefined} onClick={() => setMobileNavOpen(false)} className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${route === id ? 'border-cyan-300/25 bg-cyan-300/10 text-cyan-100' : 'border-white/5 text-slate-300 hover:bg-white/5'}`}><NeuralIcon icon={Icon} active={route === id} size="mobile" /><span>{label}</span>{route === id && <span className="ml-auto text-[10px] font-semibold uppercase tracking-wider text-cyan-200">Current</span>}</a>)}
          </nav>
        </header>
        <Suspense fallback={<p role="status" className="p-8 text-slate-300">Loading RyanAI workspace…</p>}>
          <main id="main-content" key={user?.id ?? 'signed-out'} tabIndex={-1} data-ryanai-route={route} data-ryanai-platform={uiPlatform} className="min-h-0 flex-1 overflow-y-auto focus:outline-none">
            {user && verifiedIdentity?.userId === user.id && <Greeting userId={user.id} displayName={verifiedIdentity.displayName || displayName} isOwner={isOwner} preferredLanguage={typeof user.user_metadata?.ryanai_language === 'string' ? user.user_metadata.ryanai_language : undefined} preferredVoiceEnabled={typeof user.user_metadata?.ryanai_voice_enabled === 'boolean' ? user.user_metadata?.ryanai_voice_enabled : undefined} />}
            {error && <p role="alert" className="p-4 text-rose-300">{error}</p>}
            {isOAuthConsentRoute ? loading ? <p role="status" className="p-8 text-slate-300">Restoring your session before authorization…</p> : user ? <OAuthConsentPage key={user.id} userId={user.id} /> : <AuthPage key="oauth-signin" mode="signin" />
              : route === 'landing' ? <LandingPage />
              : route === 'survey' ? <CommunitySurveyPage />
              : route === 'help' ? <CommunityHelpPage />
              : loading ? <p role="status" className="p-8 text-slate-300">Restoring your session…</p>
              : !user ? <AuthPage key={route} mode={route === 'signup' ? 'signup' : 'signin'} />
              : roleAccessDenied ? <p role="alert" className="p-8 text-sm text-rose-200">Your account does not have permission to open this RyanAI workspace.</p>
              : <>
                {route === 'architecture' && <MissionOperatingSystem />}
                {route === 'conference' && <ConferenceWorkspace />}
                {route === 'tenders' && <TenderWorkspace />}
                {route === 'business' && <BusinessManagementWorkspace />}
                {route === 'dashboard' && <DashboardPage isOwner={isOwner} isAdmin={isAdmin} enabledModules={effectiveDashboardUiPreferences} musicSettings={musicSettings} />}
                {route === 'copilot' && <DarksideCopilot onSignOut={() => void handleSignOut()} userId={user.id} userEmail={user.email ?? ''} userFullName={displayName} showInferenceConsole={effectiveDashboardUiPreferences.inferenceConsole} defaultInferenceModel={inferenceSettings.preferredModel as ModelId} voiceSettings={ryanVoiceSettings} copilotSettings={copilotSettings} />}
                {route === 'pa' && <PAAgentPage />}
                {route === 'settings' && <ProfileSettings key={user.id} userId={user.id} email={user.email ?? ''} initialDisplayName={displayName || ''} initialLanguage={typeof user.user_metadata?.ryanai_language === 'string' ? user.user_metadata?.ryanai_language : isOwner ? OWNER_DEFAULT_LANGUAGE : DEFAULT_LANGUAGE} initialVoiceEnabled={typeof user.user_metadata?.ryanai_voice_enabled === 'boolean' ? user.user_metadata?.ryanai_voice_enabled : undefined} initialRyanVoiceSettings={ryanVoiceSettings} initialCopilotSettings={copilotSettings} initialDashboardUiIds={enabledUiIds} initialDashboardUiPreferences={effectiveDashboardUiPreferences} initialAudiobookSettings={audiobookSettings} initialInferenceSettings={inferenceSettings} initialMusicSettings={user.user_metadata?.ryanai_music_settings} initialPhoneLinkSettings={phoneLinkSettings} initialPluginPreferences={user.user_metadata?.ryanai_plugin_preferences} isAdmin={isAdmin} isOwner={isOwner} onSignOut={() => void handleSignOut()} signingOut={signingOut} />}
                {route === 'operator' && <OperatorConsole userId={user.id} />}
                {route === 'operations' && <OperationsCenter userId={user.id} isAdmin={isAdmin} />}
                {route === 'admin' && (isAdmin ? <AdminConsole key={user.id} userId={user.id} /> : <p role="alert" className="p-8 text-sm text-rose-200">Administrator access is required to open the RyanAI Admin Console.</p>)}
                {route === 'quant' && <QuantLabPage key={user.id} userId={user.id} />}
                {route === 'trading' && <TradingTerminalPage />}
                {route === 'programming' && <BasicProgrammingToolsPage />}
                {route === 'comms' && (isOwner ? <CommunicationsCenter userId={user.id} phoneLinkSettings={phoneLinkSettings} /> : <p role="alert" className="p-8 text-sm text-rose-200">Owner access is required to open RyanAI Comms.</p>)}
                {route === 'music' && <MusicWorkspace settings={musicSettings} />}
                {route === 'phonelink' && <PhoneLinkWorkspace userId={user.id} settings={phoneLinkSettings} />}
                {route === 'audiobook' && <AudiobookStudio key={user.id} userId={user.id} defaultVoice={audiobookSettings.defaultVoice} defaultSpeed={audiobookSettings.narrationSpeed} />}
                {route === 'studio' && <CodingStudio />}
                {route === 'cockpit' && <><RyanAICockpit userId={user.id} isAdmin={isAdmin} />{isAdmin && <BrainKnowledgePanel />}{isOwner && <SelfPatchPanel />}{isTauri() && <AgentControlPanel />}</>}
                {(route === 'workspace' || isAuthRoute) && <div className="min-h-0"><CommandCenter onSignOut={() => void handleSignOut()} userId={user.id} userEmail={user.email ?? ''} userFullName={displayName} showInferenceConsole={dashboardUiPreferences.inferenceConsole} defaultInferenceModel={inferenceSettings.preferredModel as ModelId} voiceSettings={ryanVoiceSettings} copilotSettings={copilotSettings} preferredLanguage={typeof user.user_metadata?.ryanai_language === 'string' ? user.user_metadata?.ryanai_language : undefined} /></div>}
              </>}
          </main>
        </Suspense>
        {user && verifiedIdentity?.userId === user.id && verifiedIdentity.serverVerified && !isOAuthConsentRoute &&
          user.user_metadata?.ryanai_voice_enabled !== false && (
            <Suspense fallback={null}>
              <RyanVoiceStream
                key={user.id}
                language={
                  typeof user.user_metadata?.ryanai_language === 'string' &&
                  isRyanLanguage(user.user_metadata?.ryanai_language)
                    ? user.user_metadata?.ryanai_language
                    : DEFAULT_LANGUAGE
                }
                voice={ryanVoiceSettings.realtimeVoice}
                anniversaryEvolution={ryanVoiceSettings.anniversaryEvolution}
              />
            </Suspense>
          )}
      </div>
    </div>
  );
}