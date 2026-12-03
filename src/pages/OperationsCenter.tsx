import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  ListChecks,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';

interface AgentHandoff {
  fromAgent: string;
  toAgent: string;
  status: string;
  startedAt?: string | null;
  completedAt?: string | null;
  error?: string | null;
}

interface AgentTask {
  id: string;
  objective: string;
  status: string;
  createdAt: string;
  completedAt?: string | null;
  result?: unknown;
  error?: string | null;
  handoffs?: AgentHandoff[];
}

interface PendingAction {
  id: string;
  tool: string;
  summary: string;
  createdAt: string;
  expiresAt: string;
}

interface PendingAgentRunApproval {
  id: string;
  userId: string;
  objective: string;
  requestedModel?: string | null;
  status: string;
  approvalStatus: string;
  planHash: string;
  baseCommitSha?: string | null;
  proposedDiffHash?: string | null;
  createdAt: string;
}

interface ApiPayload<T> {
  tasks?: T[];
  actions?: T[];
  approvals?: T[];
  error?: string;
  status?: string;
}

async function readPayload<T>(response: Response, fallback: string): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as ApiPayload<unknown> & T;
  if (!response.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : fallback);
  }
  return payload;
}

function formatDate(value?: string | null): string {
  if (!value) return 'Not reported';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid date' : date.toLocaleString();
}

function taskResult(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'synthesis' in value) {
    const synthesis = (value as { synthesis?: unknown }).synthesis;
    return typeof synthesis === 'string' ? synthesis : null;
  }
  return null;
}

function statusClass(status: string): string {
  if (status === 'completed' || status === 'executed') return 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200';
  if (status === 'failed' || status === 'cancelled') return 'border-rose-400/25 bg-rose-400/10 text-rose-200';
  if (status === 'running' || status === 'approved') return 'border-cyan-400/25 bg-cyan-400/10 text-cyan-200';
  return 'border-amber-400/25 bg-amber-400/10 text-amber-100';
}

export default function OperationsCenter({ userId, isAdmin = false }: { userId: string; isAdmin?: boolean }) {
  const request = useCallback((input: string, init?: RequestInit) => authenticatedFetch(input, init, userId), [userId]);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [actions, setActions] = useState<PendingAction[]>([]);
  const [agentRunApprovals, setAgentRunApprovals] = useState<PendingAgentRunApproval[]>([]);
  const [objective, setObjective] = useState('');
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [loadingActions, setLoadingActions] = useState(isAdmin);
  const [loadingAgentRunApprovals, setLoadingAgentRunApprovals] = useState(isAdmin);
  const [submitting, setSubmitting] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [actingAgentRunId, setActingAgentRunId] = useState<string | null>(null);
  const [confirmApproveId, setConfirmApproveId] = useState<string | null>(null);
  const [confirmAgentRunDecision, setConfirmAgentRunDecision] = useState<{
    id: string;
    decision: 'approve' | 'reject';
  } | null>(null);
  const [taskError, setTaskError] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [agentRunApprovalError, setAgentRunApprovalError] = useState('');
  const [notice, setNotice] = useState('');
  const taskRequestId = useRef(0);
  const actionRequestId = useRef(0);
  const agentRunApprovalRequestId = useRef(0);
  const accountGeneration = useRef(0);

  /* eslint-disable react-hooks/set-state-in-effect -- account changes must synchronously clear prior-identity UI before the next account's data is rendered */
  useEffect(() => {
    // Clear account-bound content immediately and invalidate every request or mutation from the prior identity.
    accountGeneration.current += 1;
    taskRequestId.current += 1;
    actionRequestId.current += 1;
    agentRunApprovalRequestId.current += 1;
    setTasks([]);
    setActions([]);
    setAgentRunApprovals([]);
    setObjective('');
    setLoadingTasks(Boolean(userId));
    setLoadingActions(Boolean(userId && isAdmin));
    setLoadingAgentRunApprovals(Boolean(userId && isAdmin));
    setSubmitting(false);
    setActingId(null);
    setActingAgentRunId(null);
    setConfirmApproveId(null);
    setConfirmAgentRunDecision(null);
    setTaskError('');
    setApprovalError('');
    setAgentRunApprovalError('');
    setNotice('');
  }, [userId, isAdmin]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const refreshTasks = useCallback(async () => {
    const requestId = ++taskRequestId.current;
    setLoadingTasks(true);
    try {
      const response = await request('/api/agent/ops/tasks');
      const payload = await readPayload<ApiPayload<AgentTask>>(response, 'Could not load autonomous task history.');
      if (requestId !== taskRequestId.current) return;
      setTasks(Array.isArray(payload.tasks) ? payload.tasks : []);
      setTaskError('');
    } catch (error) {
      if (requestId === taskRequestId.current) setTaskError(error instanceof Error ? error.message : 'Could not load autonomous task history.');
    } finally {
      if (requestId === taskRequestId.current) setLoadingTasks(false);
    }
  }, [request]);

  const refreshActions = useCallback(async () => {
    const requestId = ++actionRequestId.current;
    setLoadingActions(isAdmin);
    if (!isAdmin) {
      setActions([]);
      setLoadingActions(false);
      return;
    }
    try {
      const response = await request('/api/actions');
      const payload = await readPayload<ApiPayload<PendingAction>>(response, 'Could not load pending approvals.');
      if (requestId !== actionRequestId.current) return;
      setActions(Array.isArray(payload.actions) ? payload.actions : []);
      setApprovalError('');
    } catch (error) {
      if (requestId === actionRequestId.current) setApprovalError(error instanceof Error ? error.message : 'Could not load pending approvals.');
    } finally {
      if (requestId === actionRequestId.current) setLoadingActions(false);
    }
  }, [isAdmin, request]);

  const refreshAgentRunApprovals = useCallback(async () => {
    const requestId = ++agentRunApprovalRequestId.current;
    setLoadingAgentRunApprovals(isAdmin);

    if (!isAdmin) {
      setAgentRunApprovals([]);
      setAgentRunApprovalError('');
      setLoadingAgentRunApprovals(false);
      return;
    }

    try {
      const response = await request('/api/agent/ops/approvals/pending');
      const payload = await readPayload<ApiPayload<PendingAgentRunApproval>>(
        response,
        'Could not load pending reasoning-run approvals.',
      );

      if (requestId !== agentRunApprovalRequestId.current) return;

      setAgentRunApprovals(Array.isArray(payload.approvals) ? payload.approvals : []);
      setAgentRunApprovalError('');
    } catch (error) {
      if (requestId === agentRunApprovalRequestId.current) {
        setAgentRunApprovalError(
          error instanceof Error ? error.message : 'Could not load pending reasoning-run approvals.',
        );
      }
    } finally {
      if (requestId === agentRunApprovalRequestId.current) {
        setLoadingAgentRunApprovals(false);
      }
    }
  }, [isAdmin, request]);

  const refresh = useCallback(async () => {
    await Promise.all([
      refreshTasks(),
      refreshActions(),
      refreshAgentRunApprovals(),
    ]);
  }, [refreshActions, refreshAgentRunApprovals, refreshTasks]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load tasks and actions on mount
    void refresh();
  }, [refresh]);

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = objective.trim();
    if (!trimmed || submitting) return;
    const generation = accountGeneration.current;

    setSubmitting(true);
    setTaskError('');
    setNotice('');
    try {
      const response = await request('/api/agent/ops/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objective: trimmed }),
      });
      const payload = await readPayload<{ taskId?: string; status?: string }>(response, 'The task could not be queued.');
      if (generation !== accountGeneration.current) return;
      setObjective('');
      setNotice(payload.taskId
        ? `Task ${payload.taskId} was saved to the durable queue with status ${payload.status || 'queued'}.`
        : 'The task was accepted by the durable queue.');
      await refreshTasks();
    } catch (error) {
      if (generation === accountGeneration.current) setTaskError(error instanceof Error ? error.message : 'The task could not be queued.');
    } finally {
      if (generation === accountGeneration.current) setSubmitting(false);
    }
  }

  async function decideAction(id: string, decision: 'approve' | 'reject') {
    const generation = accountGeneration.current;
    setActingId(id);
    setApprovalError('');
    setNotice('');
    try {
      const response = await request(`/api/actions/${encodeURIComponent(id)}/${decision}`, {
        method: 'POST',
      });
      const payload = await readPayload<{ status?: string }>(response, 'The approval decision could not be recorded.');
      if (generation !== accountGeneration.current) return;
      setConfirmApproveId(null);
      setNotice(decision === 'approve'
        ? `Approval recorded. Action status: ${payload.status || 'submitted'}.`
        : `Action rejected. Status: ${payload.status || 'rejected'}.`);
      await refreshActions();
    } catch (error) {
      if (generation === accountGeneration.current) setApprovalError(error instanceof Error ? error.message : 'The approval decision could not be recorded.');
    } finally {
      if (generation === accountGeneration.current) setActingId(null);
    }
  }

  async function decideAgentRunApproval(id: string, decision: 'approve' | 'reject') {
    if (!isAdmin || actingAgentRunId) return;

    const generation = accountGeneration.current;
    setActingAgentRunId(id);
    setAgentRunApprovalError('');
    setNotice('');

    try {
      const response = await request(
        `/api/agent/ops/tasks/${encodeURIComponent(id)}/${decision}`,
        { method: 'POST' },
      );

      const payload = await readPayload<{ success?: boolean; status?: string; taskId?: string }>(
        response,
        'The reasoning-run approval decision could not be recorded.',
      );

      if (generation !== accountGeneration.current) return;

      if (!payload.success || payload.taskId !== id) {
        throw new Error('The server did not confirm the requested reasoning-run decision.');
      }

      setConfirmAgentRunDecision(null);
      setNotice(
        decision === 'approve'
          ? `Reasoning run approved. Status: ${payload.status || 'approved'}.`
          : `Reasoning run rejected. Status: ${payload.status || 'rejected'}.`,
      );

      await refreshAgentRunApprovals();
    } catch (error) {
      if (generation === accountGeneration.current) {
        setAgentRunApprovalError(
          error instanceof Error ? error.message : 'The reasoning-run approval decision could not be recorded.',
        );
      }
    } finally {
      if (generation === accountGeneration.current) {
        setActingAgentRunId(null);
      }
    }
  }

  return (
    <section className="mx-auto max-w-7xl space-y-7 px-5 py-8 text-slate-100 sm:px-10" aria-labelledby="operations-title">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">RyanAI / Operator tools</p>
          <h1 id="operations-title" className="mt-2 text-3xl font-bold text-white">Operations Center</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
            Submit durable reasoning jobs, inspect their persisted progress, and review actions that require an administrator decision.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loadingTasks || (isAdmin && (loadingActions || loadingAgentRunApprovals))}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loadingTasks || loadingActions || loadingAgentRunApprovals ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>

      {notice && <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-sm text-emerald-200">{notice}</p>}

      <section aria-labelledby="task-submit-title" className="rounded-2xl border border-cyan-400/20 bg-slate-900/70 p-5">
        <div className="mb-4 flex items-center gap-3">
          <ListChecks className="h-6 w-6 text-cyan-300" />
          <div>
            <h2 id="task-submit-title" className="font-semibold text-white">Autonomous task queue</h2>
            <p className="text-xs text-slate-400">Tasks are persisted before workers execute them. Queue acceptance does not guarantee completion.</p>
          </div>
        </div>
        <form onSubmit={submitTask} className="space-y-3">
          <label htmlFor="operations-objective" className="block text-xs font-medium text-slate-300">Task objective</label>
          <textarea
            id="operations-objective"
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
            minLength={5}
            maxLength={20000}
            rows={4}
            required
            placeholder="Describe the research, analysis or engineering task RyanAI should queue…"
            className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-white placeholder:text-slate-600 focus:border-cyan-300 focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">{objective.length.toLocaleString()} / 20,000 characters</span>
            <button
              type="submit"
              disabled={submitting || objective.trim().length < 5}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> {submitting ? 'Queueing task…' : 'Queue task'}
            </button>
          </div>
        </form>
        {taskError && <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-rose-300"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{taskError}</p>}
      </section>

      <section aria-labelledby="task-history-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="task-history-title" className="text-xl font-semibold text-white">Your task history</h2>
            <p className="mt-1 text-xs text-slate-400">Account-scoped records returned by the authenticated task API.</p>
          </div>
          <span className="text-xs text-slate-500">{tasks.length} recent tasks</span>
        </div>
        {loadingTasks && <p role="status" className="rounded-xl border border-white/10 p-4 text-sm text-slate-400">Loading task history…</p>}
        {!loadingTasks && !taskError && tasks.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-5 text-sm text-slate-400">No autonomous tasks have been queued for this account yet.</p>}
        {!loadingTasks && tasks.map((task) => {
          const result = taskResult(task.result);
          return (
            <article key={task.id} className="rounded-xl border border-white/1
