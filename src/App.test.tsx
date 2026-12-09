// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { authenticatedFetch } from '@/lib/authenticatedFetch';

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signOut: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
  listener: null as
    | ((event: AuthChangeEvent, session: Session | null) => void)
    | null,
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth } }));
vi.mock('@/lib/authenticatedFetch', () => ({
  authenticatedFetch: vi.fn().mockRejectedValue(new Error('API unavailable')),
}));
vi.mock('@/components/Greeting', () => ({
  default: () => <div data-testid="primary-multilingual-greeting">Primary multilingual greeting</div>,
}));
vi.mock('@/pages/LandingPage', () => ({
  default: () => <div>Public landing</div>,
}));
vi.mock('@/pages/Dashboard', () => ({
  default: ({ enabledModules }: { enabledModules?: Record<string, boolean> }) => (
    <div data-testid="private-dashboard" data-enabled-modules={JSON.stringify(enabledModules)}>Private dashboard</div>
  ),
}));
vi.mock('@/pages/OperatorConsole', () => ({
  default: () => <div>Private operator console</div>,
}));
vi.mock('@/pages/OperationsCenter', () => ({
  default: () => <div>Private operations center</div>,
}));
vi.mock('@/pages/ProfileSettings', () => ({
  default: (props: { initialPhoneLinkSettings?: unknown }) => <div data-testid="profile-settings" data-phone-link-settings={JSON.stringify(props.initialPhoneLinkSettings)}>Private profile settings</div>,
}));
vi.mock('@/pages/AdminConsole', () => ({
  default: ({ userId }: { userId: string }) => <div>Private admin console {userId}</div>,
}));
vi.mock('@/pages/QuantLab', () => ({
  default: ({ userId }: { userId: string }) => <div data-testid="private-quant-lab">Private quant lab {userId}</div>,
}));
vi.mock('@/pages/TradingTerminal', () => ({
  default: () => <div>Private trading terminal</div>,
}));
vi.mock('@/pages/ConferenceWorkspace', () => ({ default: () => <div>Private conference workspace</div> }));
vi.mock('@/pages/TenderWorkspace', () => ({ default: () => <div>Private tender readiness workspace</div> }));
vi.mock('@/pages/BusinessManagementWorkspace', () => ({ default: () => <div>Private business management workspace</div> }));
vi.mock('@/components/CommunicationsCenter', () => ({
  default: () => <div>Private communications</div>,
}));
vi.mock('@/pages/BasicProgrammingTools', () => ({
  default: () => <div>Private Basic Programming Tools</div>,
}));
vi.mock('@/pages/MusicWorkspace', () => ({ default: () => <div>Private RyanAI Music workspace</div> }));
vi.mock('@/pages/PhoneLinkWorkspace', () => ({ default: () => <div>Private PhoneLink workspace</div> }));
vi.mock('@/pages/AudiobookStudio', () => ({
  default: () => <div>Private audiobook studio</div>,
}));
vi.mock('@/pages/CodingStudio', () => ({
  default: () => <div>Private RyanAI Studio</div>,
}));
vi.mock('@/components/dashboard/RyanAICockpit', () => ({
  default: () => <div>Private cockpit</div>,
}));
vi.mock('@/pages/CommandCenter.tsx', () => ({
  default: ({ userEmail }: { userEmail: string }) => (
    <div>Private workspace {userEmail}</div>
  ),
}));
vi.mock('@/components/RyanVoiceStream', () => ({
  RyanVoiceStream: ({ language }: { language: string }) => (
    <div data-testid="global-ryanai-voice">Global voice {language}</div>
  ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: Root;
const session = {
  user: { id: 'alice', email: 'alice@example.com', user_metadata: {} },
} as Session;
const ownerSession = {
  user: {
    id: 'owner',
    email: 'owner@example.com',
    user_metadata: {},
    app_metadata: { owner: true },
  },
} as Session;
const adminSession = {
  user: {
    id: 'admin-user',
    email: 'admin@example.com',
    user_metadata: {},
    app_metadata: { role: 'admin' },
  },
} as Session;
const canonicalOwnerSession = {
  user: {
    id: 'canonical-owner',
    email: 'rmnganyane@gmail.com',
    user_metadata: {},
    app_metadata: {},
  },
} as Session;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(authenticatedFetch).mockReset().mockRejectedValue(new Error('API unavailable'));
  auth.listener = null;
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  auth.signOut.mockResolvedValue({ error: null });
  auth.onAuthStateChange.mockImplementation((listener) => {
    auth.listener = listener;
    return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function expectContent(text: string) {
  await vi.waitFor(() => {
    expect(container.textContent).toContain(text);
  });
}

async function mount(hash: string) {
  window.location.hash = hash;
  await act(async () => {
    root.render(<App />);
  });
}

describe('application authentication boundary', () => {
  it.each(['dashboard', 'programming', 'cockpit', 'workspace', 'operator', 'operations', 'settings', 'admin', 'studio', 'music', 'phonelink'])(
    'blocks anonymous direct access to %s',
    async (route) => {
      await mount(`/${route}`);
      await expectContent('Sign in to RYANAI');
      expect(container.textContent).not.toContain('Private');
    },
  );
  it('rejects Supabase anonymous sessions during restoration and auth events', async () => {
    const anonymousSession = {
      ...session,
      user: { ...session.user, is_anonymous: true },
    } as Session;
    auth.getSession.mockResolvedValue({
      data: { session: anonymousSession },
      error: null,
    });
    await mount('/dashboard');
    await expectContent('Sign in to RYANAI');
    expect(container.textContent).not.toContain('Private dashboard');
    await act(async () => auth.listener?.('SIGNED_IN', session));
    await expectContent('Private dashboard');
    await act(async () => auth.listener?.('SIGNED_IN', anonymousSession));
    await expectContent('Sign in to RYANAI');
    expect(container.textContent).not.toContain('Private dashboard');
  });
  it('routes an authenticated sign-in session to the Commander Dashboard', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/signin');
    await expectContent('Private dashboard');
    await vi.waitFor(() => expect(window.location.hash).toBe('#/dashboard'));
  });
  it('keeps the authenticated realtime voice control mounted while navigating between modules', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: false, displayName: 'Alice' } }) } as Response);
    await mount('/dashboard');
    await expectContent('Private dashboard');
    await vi.waitFor(() => expect(container.querySelector('[data-testid="global-ryanai-voice"]')?.textContent).toContain('Global voice en-ZA'));

    const voiceControl = container.querySelector('[data-testid="global-ryanai-voice"]');
    expect(voiceControl).not.toBeNull();

    await act(async () => {
      window.location.hash = '/operator';
      window.dispatchEvent(new Event('hashchange'));
    });
    await expectContent('Private operator console');
    expect(container.querySelector('[data-testid="global-ryanai-voice"]')).toBe(voiceControl);
  });

  it('does not mount realtime voice when the account preference disables it', async () => {
    const voiceDisabledSession = {
      ...session,
      user: {
        ...session.user,
        user_metadata: { ryanai_voice_enabled: false },
      },
    } as Session;
    auth.getSession.mockResolvedValue({ data: { session: voiceDisabledSession }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: false, displayName: 'Alice' } }) } as Response);
    await mount('/dashboard');
    await expectContent('Private dashboard');
    expect(container.querySelector('[data-testid="global-ryanai-voice"]')).toBeNull();
  });

  it('remounts Quant Lab when the authenticated account changes', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/quant');
    await expectContent('Private quant lab alice');

    const nextSession = {
      user: { id: 'bob', email: 'bob@example.com', user_metadata: {} },
    } as Session;
    await act(async () => auth.listener?.('SIGNED_IN', nextSession));
    await expectContent('Private quant lab bob');
    expect(container.querySelector('[data-testid="private-quant-lab"]')?.textContent).toContain('bob');
    expect(container.textContent).not.toContain('Private quant lab alice');
  });

  it('routes the compact PhoneLink QR alias to the authenticated PhoneLink workspace', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/p?code=PAIR-TEST-123');
    await expectContent('Private PhoneLink workspace');
  });

  it('opens RyanAI Music for an authenticated user with the workspace enabled', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/music');
    await expectContent('Private RyanAI Music workspace');
    expect(container.querySelector('nav a[href="#/music"]')).not.toBeNull();
  });
  it('hides a disabled workspace from navigation without revoking direct route authorization', async () => {
    const optedOut = { ...session, user: { ...session.user, user_metadata: { ryanai_dashboard_ui_preferences: { music: false } } } } as Session;
    auth.getSession.mockResolvedValue({ data: { session: optedOut }, error: null });
    await mount('/music');
    await expectContent('Private RyanAI Music workspace');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/music"]')).toBeNull();
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/settings"]')).not.toBeNull();
  });
  it('keeps the landing page public', async () => {
    await mount('/');
    await expectContent('Public landing');
    expect(container.querySelector('a[href="#/signup"]')).not.toBeNull();
  });
  it('keeps protected destinations out of anonymous navigation', async () => {
    await mount('/');
    expect(container.querySelector('nav a[href="#/dashboard"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/cockpit"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/workspace"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/operator"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/operations"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/settings"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/admin"]')).toBeNull();
    expect(container.querySelector('a.skip-link[href="#main-content"]')).not.toBeNull();
  });
  it('renders one personalized multilingual greeting for an authenticated account', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');
    await expectContent('Primary multilingual greeting');
    expect(container.querySelectorAll('[data-testid="primary-multilingual-greeting"]')).toHaveLength(1);
    expect(container.textContent).not.toContain('RyanAI · Personal welcome');
  });
  it('makes every regular-account workspace reachable from authenticated navigation', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');

    for (const path of ['/dashboard', '/programming', '/quant', '/cockpit', '/workspace', '/operator', '/operations', '/settings', '/trading', '/studio']) {
      expect(container.querySelector(`nav[aria-label="Main navigation"] a[href="#${path}"]`)).not.toBeNull();
      expect(container.querySelector(`nav[aria-label="Mobile navigation"] a[href="#${path}"]`)).not.toBeNull();
    }
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/audiobook"]')).toBeNull();
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/comms"]')).toBeNull();
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/admin"]')).toBeNull();
  });

  it('allows regular authenticated users into Conference but hides and blocks the owner-only tender workspace', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/conference');
    await expectContent('Private conference workspace');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/conference"]')).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/tenders"]')).toBeNull();

    await act(async () => {
      window.location.hash = '/tenders';
      window.dispatchEvent(new Event('hashchange'));
    });
    await expectContent('Your account does not have permission');
    expect(container.textContent).not.toContain('Private tender readiness workspace');
  });

  it('exposes the tender readiness workspace only to the verified owner account', async () => {
    auth.getSession.mockResolvedValue({ data: { session: ownerSession }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: true, role: 'admin' } }) } as Response);
    await mount('/tenders');
    await expectContent('Private tender readiness workspace');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/tenders"]')).not.toBeNull();
  });

  it('restricts Business Management to the company owner', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/business');
    await expectContent('Your account does not have permission');
    expect(container.textContent).not.toContain('Private business management workspace');
    expect(container.querySelector('nav a[href="#/business"]')).toBeNull();
  });

  it('opens Business Management for the company owner', async () => {
    auth.getSession.mockResolvedValue({ data: { session: ownerSession }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: true, role: 'admin' } }) } as Response);
    await mount('/business');
    await expectContent('Private business management workspace');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/business"]')).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Mobile navigation"] a[href="#/business"]')).not.toBeNull();
  });

  it('keeps dashboard cards aligned with legacy workspace visibility preferences', async () => {
    const legacySession = {
      ...session,
      user: {
        ...session.user,
        user_metadata: { ryanai_dashboard_ui: ['pa', 'workspace'] },
      },
    } as Session;
    auth.getSession.mockResolvedValue({ data: { session: legacySession }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');

    const dashboard = container.querySelector<HTMLElement>('[data-testid="private-dashboard"]');
    const enabledModules = JSON.parse(dashboard?.dataset.enabledModules ?? '{}') as Record<string, boolean>;
    expect(enabledModules.pa).toBe(true);
    expect(enabledModules.workspace).toBe(true);
    expect(enabledModules.cockpit).toBe(true);
    expect(enabledModules.quant).toBe(true);
    // Music and PhoneLink retain the explicit legacy compatibility defaults.
    expect(enabledModules.music).toBe(true);
    expect(enabledModules.phonelink).toBe(true);
  });

  it('keeps legacy Music and PhoneLink compatibility links unique', async () => {
    const legacySession = {
      ...session,
      user: {
        ...session.user,
        user_metadata: { ryanai_dashboard_ui: ['pa', 'workspace'] },
      },
    } as Session;
    auth.getSession.mockResolvedValue({ data: { session: legacySession }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');

    for (const navigation of ['Main navigation', 'Mobile navigation']) {
      expect(container.querySelectorAll(`nav[aria-label="${navigation}"] a[href="#/music"]`)).toHaveLength(1);
      expect(container.querySelectorAll(`nav[aria-label="${navigation}"] a[href="#/phonelink"]`)).toHaveLength(1);
    }
  });

  it('hides opted-out workspaces from desktop and mobile navigation without revoking direct access', async () => {
    const limitedSession = {
      ...session,
      user: {
        ...session.user,
        user_metadata: { ryanai_dashboard_ui_preferences: { pa: true, workspace: true, cockpit: false, quant: false, audiobook: false } },
      },
    } as Session;
    auth.getSession.mockResolvedValue({ data: { session: limitedSession }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');

    for (const navigation of ['Main navigation', 'Mobile navigation']) {
      for (const path of ['/pa', '/workspace', '/settings']) {
        expect(container.querySelector(`nav[aria-label="${navigation}"] a[href="#${path}"]`)).not.toBeNull();
      }
      for (const path of ['/cockpit', '/quant', '/audiobook']) {
        expect(container.querySelector(`nav[aria-label="${navigation}"] a[href="#${path}"]`)).toBeNull();
      }
    }

    await act(async () => {
      window.location.hash = '/cockpit';
      window.dispatchEvent(new Event('hashchange'));
    });
    await expectContent('Private cockpit');
  });

  it('allows the Dashboard navigation shortcut to be hidden while Settings remains available', async () => {
    const dashboardHidden = { ...session, user: { ...session.user, user_metadata: { ryanai_dashboard_ui_preferences: { dashboard: false } } } } as Session;
    auth.getSession.mockResolvedValue({ data: { session: dashboardHidden }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/dashboard"]')).toBeNull();
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/settings"]')).not.toBeNull();
  });

  it('opens Profile & Settings for an authenticated account', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/settings');
    await expectContent('Private profile settings');
    expect(container.querySelectorAll('[data-testid="profile-settings"]')).toHaveLength(1);
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/settings"]')).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Mobile navigation"] a[href="#/settings"]')).not.toBeNull();
  });

  it('hydrates saved PhoneLink preferences into the single Settings surface', async () => {
    const phoneLinkSession = {
      ...session,
      user: {
        ...session.user,
        user_metadata: { ryanai_phonelink_settings: { autoReconnect: false } },
      },
    } as Session;
    auth.getSession.mockResolvedValue({ data: { session: phoneLinkSession }, error: null });
    await mount('/settings');
    await expectContent('Private profile settings');
    const settings = container.querySelector('[data-testid="profile-settings"]');
    expect(settings).not.toBeNull();
    expect(JSON.parse(settings?.getAttribute('data-phone-link-settings') ?? '{}')).toMatchObject({ autoReconnect: false });
  });

  it('opens the authenticated Operations Center route', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/operations');
    await expectContent('Private operations center');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/operations"]')).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Mobile navigation"] a[href="#/operations"]')).not.toBeNull();
  });

  it('treats the canonical owner as owner/admin only after API identity verification', async () => {
    auth.getSession.mockResolvedValue({ data: { session: canonicalOwnerSession }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: true, role: 'admin' } }) } as Response);
    await mount('/dashboard');
    await expectContent('Private dashboard');
    expect(container.querySelector('nav a[href="#/admin"]')).not.toBeNull();
    expect(container.querySelector('nav a[href="#/comms"]')).not.toBeNull();
    expect(container.textContent).toContain('Owner account');
  });

  it('makes owner-only Comms available after API owner verification', async () => {
    auth.getSession.mockResolvedValue({ data: { session: ownerSession }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: true, role: 'admin' } }) } as Response);
    await mount('/comms');
    await expectContent('Private communications');
    expect(container.querySelector('nav[aria-label="Main navigation"] a[href="#/comms"]')).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Mobile navigation"] a[href="#/comms"]')).not.toBeNull();
  });

  it.each([
    ['programming', 'Private Basic Programming Tools'],
    ['quant', 'Private quant lab'],
    ['trading', 'Private trading terminal'],
    ['audiobook', 'Private audiobook studio'],
  ])('opens the %s workspace by its registered route', async (route, content) => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount(`/${route}`);
    await expectContent(content);
  });

  it('opens Operator for an authenticated regular account', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/operator');
    await expectContent('Private operator console');
  });

  it('opens RyanAI Studio for an authenticated regular account without admin claims', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/studio');
    await expectContent('Private RyanAI Studio');
    for (const nav of ['Main navigation', 'Mobile navigation']) {
      expect(container.querySelector(`nav[aria-label="${nav}"] a[href="#/studio"]`)).not.toBeNull();
    }
  });

  it('blocks the Admin Console for authenticated non-admin users', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/admin');
    await expectContent('Your account does not have permission to open this RyanAI workspace.');
    expect(container.textContent).not.toContain('Private admin console');
    expect(container.querySelector('nav a[href="#/admin"]')).toBeNull();
  });

  it('makes Admin Console available only after API admin verification', async () => {
    auth.getSession.mockResolvedValue({ data: { session: adminSession }, error: null });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ user: { isOwner: false, role: 'admin' } }) } as Response);
    await mount('/admin');
    await expectContent('Private admin console admin-user');
    for (const nav of ['Main navigation', 'Mobile navigation']) {
      expect(container.querySelector('nav[aria-label="' + nav + '"] a[href="#/admin"]')).not.toBeNull();
      expect(container.querySelector('nav[aria-label="' + nav + '"] a[href="#/operator"]')).not.toBeNull();
    }
  });


  it('fails closed when browser-visible owner or admin claims cannot be verified by the API', async () => {
    const staleOwnerSession = {
      user: {
        id: 'stale-owner',
        email: 'owner@example.com',
        user_metadata: {},
        app_metadata: { owner: true, role: 'admin' },
      },
    } as Session;
    auth.getSession.mockResolvedValue({ data: { session: staleOwnerSession }, error: null });
    await mount('/business');
    await expectContent('Your account does not have permission to open this RyanAI workspace.');
    expect(container.textContent).not.toContain('Private business management workspace');
    expect(container.querySelector('nav a[href="#/business"]')).toBeNull();
    expect(container.querySelector('nav a[href="#/admin"]')).toBeNull();
    expect(container.textContent).not.toContain('Owner account');
  });

  it('shows protected destinations after an authenticated session is restored', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');
    expect(container.querySelector('nav a[href="#/dashboard"]')).not.toBeNull();
    expect(container.querySelector('nav a[href="#/cockpit"]')).not.toBeNull();
    expect(container.querySelector('nav a[href="#/workspace"]')).not.toBeNull();
  });
  it('renders the authenticated PhoneLink workspace and navigation destination', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/phonelink');
    await expectContent('Private PhoneLink workspace');
    expect(container.querySelector('nav a[href="#/phonelink"]')).not.toBeNull();
  });

  it('renders accessible desktop and mobile navigation for authenticated routes', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');
    const desktopNavigation = container.querySelector('nav[aria-label="Main navigation"]');
    const mobileNavigation = container.querySelector('nav[aria-label="Mobile navigation"]');
    expect(desktopNavigation?.querySelector('a[href="#/dashboard"]')?.getAttribute('aria-current')).toBe('page');
    expect(mobileNavigation?.querySelector('a[href="#/dashboard"]')?.textContent).toContain('Dashboard');
    expect(container.querySelector('a.skip-link[href="#main-content"]')).not.toBeNull();
  });

  it('opens and closes the mobile navigation without removing its route links', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');

    const menuButton = container.querySelector<HTMLButtonElement>('button[aria-controls="mobile-navigation"]');
    const mobileNavigation = container.querySelector<HTMLElement>('#mobile-navigation');
    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
    expect(mobileNavigation?.hidden).toBe(true);
    expect(mobileNavigation?.querySelector('a[href="#/settings"]')).not.toBeNull();

    await act(async () => { menuButton?.click(); });
    expect(menuButton?.getAttribute('aria-expanded')).toBe('true');
    expect(mobileNavigation?.hidden).toBe(false);

    await act(async () => { menuButton?.click(); });
    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
    expect(mobileNavigation?.hidden).toBe(true);
  });

  it('closes the mobile navigation after a workspace route change', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');

    const menuButton = container.querySelector<HTMLButtonElement>('button[aria-controls="mobile-navigation"]');
    const mobileNavigation = container.querySelector<HTMLElement>('#mobile-navigation');
    await act(async () => { menuButton?.click(); });
    expect(mobileNavigation?.hidden).toBe(false);

    await act(async () => {
      window.location.hash = '/settings';
      window.dispatchEvent(new Event('hashchange'));
    });
    await expectContent('Private profile settings');
    expect(mobileNavigation?.hidden).toBe(true);
    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not mount protected content before restoration completes', async () => {
    let restore!: (value: unknown) => void;
    auth.getSession.mockReturnValue(
      new Promise((resolve) => {
        restore = resolve;
      }),
    );
    await mount('/workspace');
    expect(container.textContent).toContain('Restoring your session');
    expect(container.textContent).not.toContain('Private workspace');
    await act(async () => restore({ data: { session }, error: null }));
    await expectContent('Private workspace alice@example.com');
  });
  it('clears protected views when the session expires and unsubscribes on unmount', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/dashboard');
    await expectContent('Private dashboard');
    await act(async () => auth.listener?.('SIGNED_OUT', null));
    expect(container.textContent).not.toContain('Private dashboard');
    await expectContent('Sign in to RYANAI');
    await act(async () => root.unmount());
    expect(auth.unsubscribe).toHaveBeenCalledOnce();
  });
  it('ignores stale restoration after a newer sign-out event', async () => {
    let restore!: (value: unknown) => void;
    auth.getSession.mockReturnValue(
      new Promise((resolve) => {
        restore = resolve;
      }),
    );
    await mount('/workspace');
    await act(async () => auth.listener?.('SIGNED_OUT', null));
    await act(async () => restore({ data: { session }, error: null }));
    expect(container.textContent).not.toContain('Private workspace');
  });
  it('remounts all protected view state when the account changes', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/workspace');
    const previousView = container.querySelector('main');
    const nextSession = {
      ...session,
      user: { ...session.user, id: 'bob', email: 'bob@example.com' },
    } as Session;
    await act(async () => auth.listener?.('SIGNED_IN', nextSession));
    expect(container.querySelector('main')).not.toBe(previousView);
    expect(container.textContent).not.toContain('alice@example.com');
    await expectContent('Private workspace bob@example.com');
  });
  it('performs a real sign-out and removes protected content', async () => {
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
    await mount('/workspace');
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Open account and preferences menu"]')
        ?.click(),
    );
    const signOutButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Sign out of RyanAI'));
    expect(signOutButton).toBeDefined();
    await act(async () => signOutButton?.click());
    await expectContent('Sign in to RYANAI');
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(container.textContent).not.toContain('Private workspace');
  });
});
