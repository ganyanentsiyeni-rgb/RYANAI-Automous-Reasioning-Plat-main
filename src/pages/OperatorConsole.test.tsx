// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { listOfflineTasks } from '@/lib/offlineTaskOutbox';
import { replayOfflineTaskBatch } from '@/lib/offlineTaskSyncClient';
import OperatorConsole from './OperatorConsole';
import OperationsCenter from '@/pages/OperationsCenter';

type TextMatcher = string | RegExp;
type QueryScope = Document | HTMLElement;
const mountedTestRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

function normalizeTestText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function matchesTestText(value: string, matcher: TextMatcher): boolean {
  const normalized = normalizeTestText(value);
  if (matcher instanceof RegExp) {
    matcher.lastIndex = 0;
    return matcher.test(normalized);
  }
  return normalized === normalizeTestText(matcher);
}

function queryByTextIn(scope: QueryScope, matcher: TextMatcher): HTMLElement | null {
  const candidates = Array.from(scope.querySelectorAll<HTMLElement>('*'))
    .filter((element) => matchesTestText(element.textContent, matcher));
  return candidates.find((element) =>
    !Array.from(element.children).some((child) => matchesTestText(child.textContent, matcher)),
  ) ?? candidates[0] ?? null;
}

function getByTextIn(scope: QueryScope, matcher: TextMatcher): HTMLElement {
  const found = queryByTextIn(scope, matcher);
  if (!found) throw new Error(`Unable to find text: ${String(matcher)}`);
  return found;
}

function roleOf(element: HTMLElement): string | null {
  const explicit = element.getAttribute('role');
  if (explicit) return explicit.split(/\s+/)[0] ?? null;
  const tag = element.tagName.toLowerCase();
  if (tag === 'button') return 'button';
  if (/^h[1-6]$/.test(tag)) return 'heading';
  if (tag === 'section' && (element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby'))) return 'region';
  if (tag === 'textarea' || tag === 'select') return tag === 'select' ? 'combobox' : 'textbox';
  if (tag === 'input') {
    const type = (element as HTMLInputElement).type;
    return ['button', 'submit', 'reset', 'image'].includes(type) ? 'button' : type === 'checkbox' ? 'checkbox' : 'textbox';
  }
  return null;
}

function accessibleTestName(element: HTMLElement): string {
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) return normalizeTestText(labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
  return normalizeTestText(element.getAttribute('aria-label') ?? element.getAttribute('title') ?? element.textContent);
}

function queryByRoleIn(scope: QueryScope, role: string, options?: { name?: TextMatcher }): HTMLElement | null {
  return Array.from(scope.querySelectorAll<HTMLElement>('*')).find((element) =>
    roleOf(element) === role && (options?.name === undefined || matchesTestText(accessibleTestName(element), options.name)),
  ) ?? null;
}

function getByRoleIn(scope: QueryScope, role: string, options?: { name?: TextMatcher }): HTMLElement {
  const found = queryByRoleIn(scope, role, options);
  if (!found) throw new Error(`Unable to find role ${role} with name ${String(options?.name ?? '')}`);
  return found;
}

function findByTextIn(scope: QueryScope, matcher: TextMatcher): Promise<HTMLElement> {
  return vi.waitFor(() => getByTextIn(scope, matcher));
}

function findByRoleIn(scope: QueryScope, role: string, options?: { name?: TextMatcher }): Promise<HTMLElement> {
  return vi.waitFor(() => getByRoleIn(scope, role, options));
}

function findAllByRoleIn(scope: QueryScope, role: string, options?: { name?: TextMatcher }): Promise<HTMLElement[]> {
  return vi.waitFor(() => {
    const found = Array.from(scope.querySelectorAll<HTMLElement>('*'))
      .filter((element) => roleOf(element) === role && (options?.name === undefined || matchesTestText(accessibleTestName(element), options.name)));
    if (!found.length) throw new Error(`Unable to find role ${role}`);
    return found;
  });
}

const screen = {
  getByText: (matcher: TextMatcher) => getByTextIn(document, matcher),
  queryByText: (matcher: TextMatcher) => queryByTextIn(document, matcher),
  findByText: (matcher: TextMatcher) => findByTextIn(document, matcher),
  getByRole: (role: string, options?: { name?: TextMatcher }) => getByRoleIn(document, role, options),
  queryByRole: (role: string, options?: { name?: TextMatcher }) => queryByRoleIn(document, role, options),
  findByRole: (role: string, options?: { name?: TextMatcher }) => findByRoleIn(document, role, options),
  findAllByRole: (role: string, options?: { name?: TextMatcher }) => findAllByRoleIn(document, role, options),
};

function within(scope: HTMLElement) {
  return {
    getByText: (matcher: TextMatcher) => getByTextIn(scope, matcher),
    findByText: (matcher: TextMatcher) => findByTextIn(scope, matcher),
    getByRole: (role: string, options?: { name?: TextMatcher }) => getByRoleIn(scope, role, options),
  };
}

const waitFor = <T,>(callback: () => T | Promise<T>): Promise<T> => vi.waitFor(callback);

const fireEvent = {
  click: async (target: Element) => act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }),
};

async function render(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedTestRoots.push({ root, container });
  await act(async () => root.render(element));
  return {
    container,
    rerender: async (next: ReactElement) => act(async () => root.render(next)),
  };
}

async function cleanup() {
  const mounted = mountedTestRoots.splice(0);
  await Promise.all(mounted.map(async ({ root, container }) => {
    await act(async () => root.unmount());
    container.remove();
  }));
}


vi.mock('@/lib/authenticatedFetch', () => ({
  authenticatedFetch: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: 'operator-account-a', is_anonymous: false } } },
        error: null,
      })),
    },
  },
}));
vi.mock('@/lib/offlineTaskOutbox', () => ({
  enqueueOfflineTask: vi.fn(),
  listOfflineTasks: vi.fn(async () => []),
  recordOfflineTaskFailure: vi.fn(),
}));
vi.mock('@/lib/offlineTaskSyncClient', () => ({
  replayOfflineTaskBatch: vi.fn(),
}));
vi.mock('@/components/OperationalAwarenessPanel', () => ({
  default: () => <div />,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mockedAuthenticatedFetch = vi.mocked(authenticatedFetch);
const listOfflineTasksMock = vi.mocked(listOfflineTasks);

interface MockResponseInit {
  status?: number;
  body?: unknown;
}

function jsonResponse({ status = 200, body = {} }: MockResponseInit): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function extractUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.pathname + input.search;
  return input.url;
}

describe('Operator Console account ownership', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(replayOfflineTaskBatch).mockResolvedValue({ acceptedIds: [], rejectedIds: [], error: null });
    mockedAuthenticatedFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ tasks: [] }),
    } as Response);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    await cleanup();
    vi.restoreAllMocks();
  });

  it('loads task history using the account identity supplied by the authenticated app', async () => {
    await act(async () => root.render(<OperatorConsole userId="operator-account-a" />));
    await vi.waitFor(() =>
      expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
        '/api/agent/ops/tasks',
        { headers: { Accept: 'application/json' } },
        'operator-account-a',
      ),
    );
  });

  it('loads the offline outbox using the authenticated account identity', async () => {
    await act(async () => root.render(<OperatorConsole userId="operator-account-a" />));
    await vi.waitFor(() => expect(listOfflineTasksMock).toHaveBeenCalledWith('operator-account-a'));
  });

  it('never renders offline tasks owned by a different account', async () => {
    listOfflineTasksMock.mockResolvedValue([
      {
        taskId: 'foreign-task',
        ownerId: 'operator-account-b',
        objective: 'A task belonging to another account',
        createdAt: new Date().toISOString(),
        attempts: 0,
        lastError: null,
      },
    ]);
    await act(async () => root.render(<OperatorConsole userId="operator-account-a" />));
    await vi.waitFor(() => expect(listOfflineTasksMock).toHaveBeenCalledWith('operator-account-a'));
    expect(container.textContent).not.toContain('A task belonging to another account');
    expect(container.textContent).toContain('No local tasks are waiting for server acceptance.');
  });

  it('does not load account task history without an authenticated account identity', async () => {
    await act(async () => root.render(<OperatorConsole userId="" />));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockedAuthenticatedFetch).not.toHaveBeenCalledWith(
      '/api/agent/ops/tasks',
      expect.anything(),
      '',
    );
  });

  it('hides the previous account task history immediately when the app account changes', async () => {
    let releaseNext!: (value: Response) => void;
    mockedAuthenticatedFetch.mockImplementation(async (_input, _init, ownerId) => {
      if (ownerId === 'operator-account-b') {
        return await new Promise<Response>((resolve) => {
          releaseNext = resolve;
        });
      }
      return {
        ok: true,
        json: async () => ({
          tasks: [
            {
              id: 'task-a',
              objective: 'Private task for account A',
              status: 'completed',
              createdAt: '2026-11-28T00:00:00.000Z',
            },
          ],
        }),
      } as Response;
    });

    await act(async () => root.render(<OperatorConsole userId="operator-account-a" />));
    await vi.waitFor(() => expect(container.textContent).toContain('Private task for account A'));

    await act(async () => root.render(<OperatorConsole userId="operator-account-b" />));
    expect(container.textContent).not.toContain('Private task for account A');
    expect(container.textContent).toContain('Loading task history');
    expect(container.textContent).toContain('Task history');

    await act(async () =>
      releaseNext({
        ok: true,
        json: async () => ({
          tasks: [
            {
              id: 'task-b',
              objective: 'Account B task',
              status: 'queued',
              createdAt: '2026-11-28T00:01:00.000Z',
            },
          ],
        }),
      } as Response),
    );
    await vi.waitFor(() => expect(container.textContent).toContain('Account B task'));
  });
});

describe('OperationsCenter', () => {
  const defaultPendingApprovals = [
    {
      id: 'run-approval-1',
      userId: 'synthetic-user-b',
      objective: 'Analyse the reasoning provider architecture',
      requestedModel: 'nvidia/nemotron-3-ultra-550b-a55b',
      status: 'queued',
      approvalStatus: 'pending',
      planHash: 'plan-hash-123',
      baseCommitSha: 'commit-abc',
      proposedDiffHash: 'diff-xyz',
      createdAt: '2026-11-05T10:02:00.000Z',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockedAuthenticatedFetch.mockImplementation(async (input, init) => {
      const path = extractUrl(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (path === '/api/agent/ops/approvals/pending' && method === 'GET') {
        return jsonResponse({ body: { approvals: defaultPendingApprovals } });
      }
      if (path === '/api/agent/ops/tasks/run-approval-1/approve' && method === 'POST') {
        return jsonResponse({
          body: { success: true, status: 'approved', taskId: 'run-approval-1' },
        });
      }
      if (path === '/api/agent/ops/tasks/run-approval-1/reject' && method === 'POST') {
        return jsonResponse({
          body: { success: true, status: 'rejected', taskId: 'run-approval-1' },
        });
      }
      if (path === '/api/agent/ops/tasks' && method === 'GET') {
        return jsonResponse({
          body: {
            tasks: [
              {
                id: 'task-1',
                objective: 'Audit local inference latency across RTX nodes',
                status: 'completed',
                createdAt: '2026-11-05T09:00:00.000Z',
                completedAt: '2026-11-05T09:05:00.000Z',
                result: { synthesis: 'P95 latency stayed within target.' },
              },
            ],
          },
        });
      }
      if (path === '/api/agent/ops/tasks' && method === 'POST') {
        return jsonResponse({
          status: 202,
          body: { taskId: 'task-queued-1', status: 'queued' },
        });
      }
      if (path === '/api/actions' && method === 'GET') {
        return jsonResponse({
          body: {
            actions: [
              {
                id: 'action-1',
                tool: 'dispatch_webhook',
                summary: 'Send status summary to external endpoint',
                createdAt: '2026-11-05T09:10:00.000Z',
                expiresAt: '2026-11-05T10:10:00.000Z',
              },
            ],
          },
        });
      }
      if (path === '/api/actions/action-1/approve' && method === 'POST') {
        return jsonResponse({ body: { status: 'submitted' } });
      }
      if (path === '/api/actions/action-1/reject' && method === 'POST') {
        return jsonResponse({ body: { status: 'rejected' } });
      }

      return jsonResponse({ status: 404, body: { error: `Unhandled route: ${method} ${path}` } });
    });
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  it('loads authenticated task history, external actions, and reasoning run approvals for admins', async () => {
    await render(<OperationsCenter userId="admin-user-1" isAdmin />);

    expect(await screen.findByText('Audit local inference latency across RTX nodes')).toBeInTheDocument();
    expect(await screen.findByText('Send status summary to external endpoint')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reasoning run approvals' })).toBeInTheDocument();
    expect(await screen.findByText('Analyse the reasoning provider architecture')).toBeInTheDocument();
    expect(screen.getByText('nvidia/nemotron-3-ultra-550b-a55b')).toBeInTheDocument();
    expect(screen.getByText('plan-hash-123')).toBeInTheDocument();
    expect(screen.getByText('commit-abc')).toBeInTheDocument();
    expect(screen.getByText('diff-xyz')).toBeInTheDocument();

    expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
      '/api/agent/ops/tasks',
      undefined,
      'admin-user-1',
    );
    expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
      '/api/actions',
      undefined,
      'admin-user-1',
    );
    expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
      '/api/agent/ops/approvals/pending',
      undefined,
      'admin-user-1',
    );
  });

  it('does not load or render reasoning run approvals for non-admin users', async () => {
    await render(<OperationsCenter userId="standard-user-1" isAdmin={false} />);

    expect(await screen.findByText('Audit local inference latency across RTX nodes')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Reasoning run approvals' })).not.toBeInTheDocument();
    expect(screen.queryByText('Analyse the reasoning provider architecture')).not.toBeInTheDocument();

    expect(mockedAuthenticatedFetch).not.toHaveBeenCalledWith(
      '/api/agent/ops/approvals/pending',
      undefined,
      'standard-user-1',
    );

    const calledUrls = mockedAuthenticatedFetch.mock.calls.map(([input]) => extractUrl(input));
    expect(calledUrls).toContain('/api/agent/ops/tasks');
    expect(calledUrls).not.toContain('/api/agent/ops/approvals/pending');
    expect(calledUrls).not.toContain('/api/actions');
  });

  it('requires confirmation and posts approval for a reasoning run', async () => {
    await render(<OperationsCenter userId="admin-user-1" isAdmin />);

    const reasoningSection = screen.getByRole('region', { name: 'Reasoning run approvals' });
    const runItem = await within(reasoningSection).findByText('Analyse the reasoning provider architecture');
    const card = runItem.closest('article')!;

    await fireEvent.click(within(card).getByRole('button', { name: 'Review approval' }));

    expect(within(card).getByText(/This authorises the queued reasoning run to execute/i)).toBeInTheDocument();
    expect(mockedAuthenticatedFetch).not.toHaveBeenCalledWith(
      '/api/agent/ops/tasks/run-approval-1/approve',
      expect.anything(),
      'admin-user-1',
    );

    const confirmGroup = within(card).getByRole('group', {
      name: 'Confirm approve for reasoning run run-approval-1',
    });
    await fireEvent.click(within(confirmGroup).getByRole('button', { name: 'Confirm reasoning approval' }));

    await waitFor(() => {
      expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
        '/api/agent/ops/tasks/run-approval-1/approve',
        { method: 'POST' },
        'admin-user-1',
      );
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Reasoning run approved. Status: approved.',
    );
  });

  it('requires confirmation and posts rejection for a reasoning run', async () => {
    await render(<OperationsCenter userId="admin-user-1" isAdmin />);

    const reasoningSection = screen.getByRole('region', { name: 'Reasoning run approvals' });
    const runItem = await within(reasoningSection).findByText('Analyse the reasoning provider architecture');
    const card = runItem.closest('article')!;

    await fireEvent.click(within(card).getByRole('button', { name: 'Review rejection' }));

    expect(within(card).getByText(/This permanently rejects the pending reasoning run/i)).toBeInTheDocument();
    expect(mockedAuthenticatedFetch).not.toHaveBeenCalledWith(
      '/api/agent/ops/tasks/run-approval-1/reject',
      expect.anything(),
      'admin-user-1',
    );

    const confirmGroup = within(card).getByRole('group', {
      name: 'Confirm reject for reasoning run run-approval-1',
    });
    await fireEvent.click(within(confirmGroup).getByRole('button', { name: 'Confirm reasoning rejection' }));

    await waitFor(() => {
      expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
        '/api/agent/ops/tasks/run-approval-1/reject',
        { method: 'POST' },
        'admin-user-1',
      );
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Reasoning run rejected. Status: rejected.',
    );
  });

  it('surfaces an error if the server does not confirm the reasoning-run decision', async () => {
    mockedAuthenticatedFetch.mockImplementation(async (input, init) => {
      const path = extractUrl(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (path === '/api/agent/ops/approvals/pending' && method === 'GET') {
        return jsonResponse({ body: { approvals: defaultPendingApprovals } });
      }
      if (path === '/api/agent/ops/tasks/run-approval-1/approve' && method === 'POST') {
        return jsonResponse({
          body: { success: true, status: 'approved', taskId: 'different-id' },
        });
      }
      if (path === '/api/agent/ops/tasks' && method === 'GET') {
        return jsonResponse({ body: { tasks: [] } });
      }
      if (path === '/api/actions' && method === 'GET') {
        return jsonResponse({ body: { actions: [] } });
      }
      return jsonResponse({ status: 404, body: { error: 'Not found' } });
    });

    await render(<OperationsCenter userId="admin-user-1" isAdmin />);

    const reasoningSection = screen.getByRole('region', { name: 'Reasoning run approvals' });
    const runItem = await within(reasoningSection).findByText('Analyse the reasoning provider architecture');
    const card = runItem.closest('article')!;

    await fireEvent.click(within(card).getByRole('button', { name: 'Review approval' }));
    await fireEvent.click(within(card).getByRole('button', { name: 'Confirm reasoning approval' }));

    const alerts = await screen.findAllByRole('alert');
    expect(
      alerts.some((el) =>
        el.textContent?.includes('The server did not confirm the requested reasoning-run decision.'),
      ),
    ).toBe(true);
  });

  it('clears prior reasoning approvals and ignores stale responses when switching accounts', async () => {
    const secondUserPending = deferred<Response>();

    mockedAuthenticatedFetch.mockImplementation(async (input, init, uid) => {
      const path = extractUrl(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (path === '/api/agent/ops/approvals/pending' && method === 'GET') {
        if (uid === 'admin-user-1') {
          return jsonResponse({ body: { approvals: defaultPendingApprovals } });
        }
        if (uid === 'admin-user-2') {
          return secondUserPending.promise;
        }
      }
      if (path === '/api/agent/ops/tasks' && method === 'GET') {
        return jsonResponse({ body: { tasks: [] } });
      }
      if (path === '/api/actions' && method === 'GET') {
        return jsonResponse({ body: { actions: [] } });
      }
      return jsonResponse({ status: 404, body: { error: 'Not found' } });
    });

    const { rerender } = await render(<OperationsCenter userId="admin-user-1" isAdmin />);
    expect(await screen.findByText('Analyse the reasoning provider architecture')).toBeInTheDocument();

    await rerender(<OperationsCenter userId="admin-user-2" isAdmin />);

    expect(screen.queryByText('Analyse the reasoning provider architecture')).not.toBeInTheDocument();
    expect(screen.getByText('Loading reasoning-run approvals…')).toBeInTheDocument();

    secondUserPending.resolve(
      jsonResponse({
        body: {
          approvals: [
            {
              id: 'run-approval-2',
              userId: 'synthetic-user-c',
              objective: 'Verify second account reasoning queue',
              requestedModel: 'Qwen/Qwen3-235B-A22B-Instruct-2507',
              status: 'queued',
              approvalStatus: 'pending',
              planHash: 'plan-hash-456',
              createdAt: '2026-11-05T11:00:00.000Z',
            },
          ],
        },
      }),
    );

    expect(await screen.findByText('Verify second account reasoning queue')).toBeInTheDocument();
  });
});
