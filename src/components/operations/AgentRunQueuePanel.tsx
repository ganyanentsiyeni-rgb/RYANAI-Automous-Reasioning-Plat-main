import { Activity, AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useRyanOperations } from '@/hooks/useRyanOperations';

function count(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString()
    : 'Not reported';
}

function label(value: string): string {
  return value.replace(/[_-]+/g, ' ');
}

function shortHash(value: string | null): string {
  return value ? `${value.slice(0, 12)}…` : 'Not supplied';
}

/** Displays persisted AgentRun telemetry and the server-authorized approval queue. */
export default function AgentRunQueuePanel() {
  const {
    tasks,
    awareness,
    loading,
    refreshing,
    error,
    lastConfirmedAt,
    hasActiveRuns,
    refresh,
    pendingApprovals,
    canReviewApprovals,
    approvalError,
    decideApproval,
    actionPending,
  } = useRyanOperations();

  const [decisionMessage, setDecisionMessage] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const queue = awareness?.globalQueue;
  const recentTasks = tasks.slice(0, 6);

  async function handleDecision(taskId: string, decision: 'approve' | 'reject', objective: string) {
    const action = decision === 'approve' ? 'APPROVE' : 'REJECT';

    if (actionPending || !window.confirm(
      `${action} this AgentRun?\n\n${objective}\n\n` +
      (decision === 'approve'
        ? 'Approval releases this queued task to the execution worker.'
        : 'Rejection cancels this queued task permanently.') +
      '\n\nThis decision will be recorded in the audit evidence.',
    )) return;

    setDecisionMessage(null);
    setDecisionError(null);

    try {
      const result = await decideApproval(taskId, decision);
      setDecisionMessage(
        `Task ${taskId} was ${result.status}. The approval queue has been refreshed.`,
      );
    } catch (cause) {
      setDecisionError(
        cause instanceof Error ? cause.message : 'The approval decision failed.',
      );
    }
  }

  return (
    <section aria-labelledby="agent-run-queue-title" className="mt-6 rounded-2xl border border-cyan-400/20 bg-slate-950/80 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-cyan-300">Durable execution telemetry</p>
          <h2 id="agent-run-queue-title" className="mt-1 text-xl font-semibold text-white">AgentRun queue</h2>
          <p className="mt-1 text-xs text-slate-500">
            {lastConfirmedAt
              ? `Last API-confirmed snapshot: ${new Date(lastConfirmedAt).toLocaleTimeString()}`
              : 'Waiting for a confirmed API snapshot'}
            {hasActiveRuns ? ' · Active runs are being polled' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing || actionPending}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/5 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh telemetry
        </button>
      </header>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[
          ['Queued', queue?.queued],
          ['Running', queue?.running],
          ['Failed', queue?.failed],
          ['Cancelled', queue?.cancelled],
          ['Total', queue?.total],
        ].map(([name, value]) => (
          <div key={String(name)} className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-500">{name}</p>
            <p className="mt-1 font-mono text-lg font-semibold text-cyan-100">
              {count(value as number | null | undefined)}
            </p>
          </div>
        ))}
      </div>

      {error && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {canReviewApprovals && (
        <section aria-labelledby="pending-approvals-title" className="mt-6 rounded-xl border border-amber-300/25 bg-amber-300/[0.04] p-4">
          <header className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-amber-300" />
            <h3 id="pending-approvals-title" className="text-sm font-semibold text-amber-100">
              Administrator approval queue
            </h3>
            <span className="rounded-full border border-amber-300/30 px-2 py-0.5 text-[10px] text-amber-200">
              {pendingApprovals.length} pending
            </span>
          </header>

          <p className="mt-2 text-xs text-slate-400">
            These requests are waiting for explicit administrator review. Approval releases a task to the worker.
          </p>

          {approvalError && (
            <p role="alert" className="mt-3 text-xs text-amber-200">{approvalError}</p>
          )}

          {decisionMessage && (
            <p role="status" className="mt-3 text-xs text-emerald-300">{decisionMessage}</p>
          )}

          {decisionError && (
            <p role="alert" className="mt-3 text-xs text-rose-300">{decisionError}</p>
          )}

          {pendingApprovals.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-white/10 p-3 text-xs text-slate-400">
              No pending reasoning approvals were returned by the administrator endpoint.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {pendingApprovals.map((approval) => (
                <li key={approval.id} className="rounded-lg border border-white/10 bg-slate-950/70 p-3">
                  <p className="whitespace-pre-wrap break-words text-sm font-medium text-slate-100">
                    {approval.objective}
                  </p>

                  <dl className="mt-3 grid gap-2 text-[11px] sm:grid-cols-2">
                    <div>
                      <dt className="text-slate-500">Task ID</dt>
                      <dd className="break-all font-mono text-slate-300">{approval.id}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Requester user ID</dt>
                      <dd className="break-all font-mono text-slate-300">{approval.userId}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Requested model</dt>
                      <dd className="break-words text-slate-300">{approval.requestedModel || 'Provider default'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Created</dt>
                      <dd className="text-slate-300">
                        {new Date(approval.createdAt).toLocaleString()}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Approval plan hash</dt>
                      <dd className="break-all font-mono text-slate-300">{shortHash(approval.planHash)}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Plan snapshot</dt>
                      <dd className="text-slate-300">
                        {approval.planSnapshot === null ? 'No snapshot attached' : 'Snapshot attached'}
                      </dd>
                    </div>
                    {approval.planSnapshot !== null && (
                      <>
                        <div>
                          <dt className="text-slate-500">Base commit</dt>
                          <dd className="break-all font-mono text-slate-300">{shortHash(approval.baseCommitSha)}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Proposed diff</dt>
                          <dd className="break-all font-mono text-slate-300">{shortHash(approval.proposedDiffHash)}</dd>
                        </div>
                      </>
                    )}
                  </dl>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionPending}
                      onClick={() => void handleDecision(approval.id, 'approve', approval.objective)}
                      className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/20 disabled:opacity-50"
                    >
                      Approve and release
                    </button>
                    <button
                      type="button"
                      disabled={actionPending}
                      onClick={() => void handleDecision(approval.id, 'reject', approval.objective)}
                      className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-400/20 disabled:opacity-50"
                    >
                      Reject task
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="mt-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-300">
          <Activity className="h-3.5 w-3.5 text-cyan-300" />
          Recent persisted AgentRuns
        </div>

        {loading && recentTasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs text-slate-500">
            Loading AgentRun telemetry…
          </p>
        ) : recentTasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs text-slate-500">
            No AgentRuns were returned by the API. This is not interpreted as proof that the queue is healthy or empty.
          </p>
        ) : (
          <ul className="space-y-2">
            {recentTasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.025] p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-slate-200">{task.objective || task.id}</p>
                  <p className="mt-1 truncate font-mono text-[10px] text-slate-500">{task.id}</p>
                </div>
                <div className="flex items-center gap-2 text-[10px]">
                  <span className="rounded-full border border-white/10 px-2 py-1 text-slate-300">
                    {label(task.status)}
                  </span>
                  <span className="text-slate-500">
                    {task.approvalStatus ? `Approval: ${label(task.approvalStatus)}` : 'Approval: not reported'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
