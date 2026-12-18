import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowRightLeft, CheckCircle2, Clock3, LoaderCircle, RefreshCw, Send, ShieldCheck, XCircle } from 'lucide-react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { useRyanOperations } from '@/hooks/useRyanOperations';

import { derivePADelegationDisplayState } from '@/agent/paDelegationPresentation';

type Capability = 'repository.inspect' | 'diagnostics.run' | 'ai-inspector.inspect' | 'patch.propose' | 'tests.run' | 'evidence.record' | 'comms.task.create' | 'deployment.execute';
type Handoff = { fromAgent: string; toAgent: string; status: string; output?: string | null; error?: string | null };
type Delegation = {
  id: string;
  objective: string;
  status: string;
  requestedCapabilities: string[];
  createdAt: string;
  receipt?: { status: string; result?: unknown; error?: string | null } | null;
  commsRunId?: string | null;
  commsRun?: { id: string; status: string; approvalStatus: string; attempts: number; result?: unknown; error?: string | null; completedAt?: string | null } | null;
  agentRun?: {
    id: string;
    status: string;
    approvalStatus: string;
    attempts: number;
    result?: unknown;
    error?: string | null;
    completedAt?: string | null;
    handoffs?: Handoff[];
  } | null;
};

const CAPABILITIES: Array<{ id: Capability; label: string; enabled: boolean; pendingReason?: string }> = [
  { id: 'repository.inspect', label: 'Inspect the connected repository', enabled: true },
  { id: 'diagnostics.run', label: 'Collect read-only runtime diagnostics', enabled: true },
  { id: 'ai-inspector.inspect', label: 'Run AI Inspector and persist its evidence-linked report', enabled: true },
  { id: 'comms.task.create', label: 'Create an internal-only Comms task (required)', enabled: true },
  { id: 'patch.propose', label: 'Draft a reviewable patch recommendation', enabled: false, pendingReason: 'Worker handler pending' },
  { id: 'tests.run', label: 'Run an isolated test suite', enabled: false, pendingReason: 'Isolated runner pending' },
  { id: 'evidence.record', label: 'Record a separately governed evidence action', enabled: false, pendingReason: 'Worker handler pending' },
  { id: 'deployment.execute', label: 'Request deployment execution', enabled: false, pendingReason: 'Disabled pending Netlify-specific release integration' },
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(path, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : `PA handoff failed (HTTP ${response.status}).`);
  return payload as T;
}

function resultText(delegation: Delegation): string | null {
  const result = delegation.agentRun?.result as { synthesis?: string; verification?: { verified?: boolean; reason?: string | null } } | null | undefined;
  if (result && typeof result.synthesis === 'string') return result.synthesis;
  const receipt = delegation.receipt?.result as { synthesis?: string; verification?: { verified?: boolean; reason?: string | null } } | null | undefined;
  return receipt && typeof receipt.synthesis === 'string' ? receipt.synthesis : null;
}


export default function PADelegationPanel({ mode = 'copilot' }: { mode?: 'copilot' | 'pa' | 'shared' }) {
  const { createPADelegation } = useRyanOperations();
  const [delegations, setDelegations] = useState<Delegation[]>([]);
  const [objective, setObjective] = useState('');
  const [capabilities, setCapabilities] = useState<Capability[]>(['repository.inspect', 'comms.task.create']);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const createRequestRef = useRef<{ fingerprint: string; delegationId: string } | null>(null);
  const refreshSequence = useRef(0);
  const refreshController = useRef<AbortController | null>(null);
  const canCreate = mode === 'copilot' || mode === 'shared';
  const canApprove = mode === 'pa' || mode === 'shared';

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    refreshController.current?.abort();
    const controller = new AbortController();
    refreshController.current = controller;
    try {
      const payload = await api<{ delegations?: Delegation[] }>('/api/agent/ops/pa/delegations', { signal: controller.signal });
      if (controller.signal.aborted || sequence !== refreshSequence.current) return;
      setDelegations(Array.isArray(payload.delegations) ? payload.delegations : []);
      setError('');
    } catch (cause) {
      if (!controller.signal.aborted && sequence === refreshSequence.current) {
        setError(cause instanceof Error ? cause.message : 'PA Agent handoff history is unavailable.');
      }
    } finally {
      if (!controller.signal.aborted && sequence === refreshSequence.current) setLoading(false);
      if (refreshController.current === controller) refreshController.current = null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => { if (active && document.visibilityState === 'visible') await refresh(); };
    void load();
    const timer = window.setInterval(() => { void load(); }, 15000);
    const onFocus = () => { void load(); };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      refreshSequence.current += 1;
      refreshController.current?.abort();
      refreshController.current = null;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const submit = async () => {
    setBusy('create');
    setNotice('');
    setError('');
    try {
      const fingerprint = JSON.stringify({ objective: objective.trim(), capabilities: [...capabilities].sort() });
      if (!createRequestRef.current || createRequestRef.current.fingerprint !== fingerprint) {
        createRequestRef.current = { fingerprint, delegationId: crypto.randomUUID() };
      }
      const created = await createPADelegation(
        objective,
        capabilities,
        createRequestRef.current.delegationId,
      );
      createRequestRef.current = null;
      setObjective('');
      let dispatchNotice = 'Human approval request is visible in the RyanAI approval queue.';
      try {
        const dispatched = await api<{ queued: number; eventIds: string[] }>('/api/phonelink/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'comms.approval.requested',
            title: 'RyanAI human review / approval required',
            body: `PA Agent is requesting your review or approval: ${objective.trim().slice(0, 420)}. Open RyanAI → Human Approval UI to review or approve the request.`,
            metadata: {
              requestType: 'pa_delegation_human_decision',
              delegationId: created.delegationId,
              agentRunId: created.taskId,
              decisionPath: '/pa',
              availableDecisions: ['approve', 'reject'],
            },
          }),
        });
        dispatchNotice = dispatched.queued > 0
          ? `Dispatched to ${dispatched.queued} paired RyanAI device(s) through Comms / PhoneLink. Open Human Approval UI to review or approve.`
          : 'PA request is queued in Human Approval UI. No paired PhoneLink device with Comms inbox permission is currently available.';
      } catch (dispatchError) {
        dispatchNotice = `PA request was created, but PhoneLink notification dispatch failed: ${dispatchError instanceof Error ? dispatchError.message : 'notification unavailable'}. The request remains in Human Approval UI.`;
      }
      setNotice(dispatchNotice);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'PA Agent could not accept this handoff.');
    } finally {
      setBusy(null);
    }
  };

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    setBusy(id);
    setNotice('');
    setError('');
    try {
      await api(`/api/agent/ops/pa/delegations/${encodeURIComponent(id)}/${decision}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      setNotice(decision === 'approve'
        ? 'Human approval recorded. The decision is returned to PA Agent and its Comms task is queued. External provider messages remain separately gated.'
        : 'Request rejected. PA execution remains blocked and the decision is recorded.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The delegation decision could not be saved.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-2xl border border-cyan-300/15 bg-[#0b1020] p-4 text-slate-100 sm:p-5" aria-labelledby={`pa-handoff-${mode}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-cyan-300/20 bg-cyan-300/10 text-cyan-200"><ArrowRightLeft className="h-4 w-4" /></span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-300">RyanAI ↔ PA Agent</p>
            <h2 id={`pa-handoff-${mode}-title`} className="text-base font-semibold text-white">{mode === 'shared' ? 'Shared Human Approval & PA desk' : canApprove ? 'Human Approval UI' : 'Delegate work to PA Agent'}</h2>
          </div>
        </div>
        <button type="button" onClick={() => void refresh()} className="rounded-lg border border-white/10 p-2 text-slate-400 hover:text-white" aria-label="Refresh PA Agent handoffs"><RefreshCw className="h-4 w-4" /></button>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-400">
        {canCreate
          ? 'PA Agent and Darkside Copilot dispatch owner-scoped review / approval requests through Comms. The human decision is captured here and returned to the originating PA Agent.'
          : 'Human Approval UI: review incoming PA Agent requests and approve or reject them. Decisions return through the authenticated PA workflow; Comms dispatches the request to paired PhoneLink devices.'}
      </p>

      {canCreate && (
        <div className="mt-4 space-y-3 rounded-xl border border-white/10 bg-black/20 p-3">
          <label className="block text-xs font-medium text-slate-300" htmlFor="pa-agent-handoff-objective">What should PA Agent coordinate?</label>
          <textarea id="pa-agent-handoff-objective" value={objective} onChange={event => setObjective(event.target.value)} rows={3} maxLength={12000} placeholder="Example: Inspect the RyanAI API health, compare the current engineering blockers, and prepare a reviewable recommendation." className="w-full resize-y rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-cyan-300/40" />
          <div className="grid gap-2 sm:grid-cols-2">
            {CAPABILITIES.map(item => (
              <label key={item.id} className="flex items-center gap-2 text-[11px] text-slate-300">
                <input type="checkbox" disabled={!item.enabled || item.id === 'comms.task.create'} checked={capabilities.includes(item.id)} onChange={event => setCapabilities(current => event.target.checked ? [...current, item.id] : current.filter(value => value !== item.id))} className="accent-cyan-400 disabled:opacity-40" />
                <span>{item.label}{!item.enabled && <span className="ml-1 text-[9px] text-amber-300">· {item.pendingReason}</span>}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] text-slate-500">Available capabilities are enforced by the backend worker registry. Pending capabilities stay disabled here; deployment execution remains unavailable until the Netlify-specific release path is validated. Approval requests are dispatched through the Comms inbox to paired PhoneLink devices; outbound provider messaging remains separately gated.</p>
            <button type="button" onClick={() => void submit()} disabled={busy !== null || objective.trim().length < 5 || capabilities.length === 0} className="inline-flex items-center gap-2 rounded-lg border border-cyan-300/25 bg-cyan-300/10 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-300/15 disabled:cursor-not-allowed disabled:opacity-40">
              {busy === 'create' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Dispatch to PA Agent
            </button>
          </div>
        </div>
      )}

      {notice && <p role="status" className="mt-3 rounded-lg border border-emerald-300/15 bg-emerald-300/5 p-3 text-xs text-emerald-100">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-300/15 bg-rose-300/5 p-3 text-xs text-rose-100">{error}</p>}

      <div className="mt-4 space-y-3">
        {loading ? <p className="text-xs text-slate-500">Loading delegation history…</p> :
          delegations.length === 0 ? <p className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-500">No RyanAI ↔ PA Agent handoffs yet.</p> :
          delegations.map(delegation => {
            const synthesis = resultText(delegation);
            const presentation = derivePADelegationDisplayState({
              delegationStatus: delegation.status,
              requestedCapabilities: delegation.requestedCapabilities,
              agentRun: delegation.agentRun,
              receipt: delegation.receipt,
            });
            const status = presentation.status;
            const pending = delegation.status === 'pending_approval' && delegation.agentRun?.approvalStatus === 'pending' && delegation.agentRun.status === 'queued';
            return (
              <article key={delegation.id} className="rounded-xl border border-white/10 bg-black/20 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white">{delegation.objective}</p>
                    <p className="mt-1 text-[10px] text-slate-500">Created {new Date(delegation.createdAt).toLocaleString()} · {delegation.id.slice(0, 8)}</p>
                  </div>
                  <span className={`rounded-full border px-2 py-1 text-[10px] uppercase ${status === 'completed' ? 'border-emerald-300/20 bg-emerald-300/5 text-emerald-200' : status === 'failed' || status === 'rejected' ? 'border-rose-300/20 bg-rose-300/5 text-rose-200' : 'border-amber-300/20 bg-amber-300/5 text-amber-100'}`}>{status}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">{delegation.requestedCapabilities.map(cap => <span key={cap} className="rounded-md border border-white/10 px-2 py-1 text-[9px] text-slate-400">{cap}</span>)}</div>
                {delegation.agentRun?.handoffs && delegation.agentRun.handoffs.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400" aria-label="Agent handoff path">
                    {delegation.agentRun.handoffs.map((handoff, index) => (
                      <span key={index} className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-2 py-1">
                        {handoff.fromAgent} → {handoff.toAgent} · {handoff.status}
                      </span>
                    ))}
                  </div>
                )}
                {pending && canApprove && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void decide(delegation.id, 'approve')} disabled={busy !== null} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300/20 bg-emerald-300/5 px-3 py-2 text-xs font-semibold text-emerald-100 disabled:opacity-40"><ShieldCheck className="h-3.5 w-3.5" /> Approve & dispatch</button>
                    <button type="button" onClick={() => void decide(delegation.id, 'reject')} disabled={busy !== null} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-xs font-semibold text-rose-100 disabled:opacity-40"><XCircle className="h-3.5 w-3.5" /> Reject</button>
                  </div>
                )}
                {synthesis && <div className="mt-3 rounded-lg border border-emerald-300/10 bg-emerald-300/[0.04] p-3"><p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-200"><CheckCircle2 className="h-3.5 w-3.5" /> Workforce response · {((delegation.agentRun?.result as { verification?: { verified?: boolean } } | null)?.verification?.verified === true) ? 'three-brain complete' : 'verification not complete'}</p><p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-300">{synthesis}</p></div>}
                {delegation.commsRun && (
                  <div className="mt-3 rounded-lg border border-cyan-300/15 bg-cyan-300/[0.04] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200">Internal Comms task</p>
                    <p className="mt-1 text-xs text-slate-300">Status: {delegation.commsRun.status} · Attempts: {delegation.commsRun.attempts}</p>
                    <p className="mt-1 break-all text-[10px] text-slate-500">Task ID: {delegation.commsRun.id}</p>
                    {delegation.commsRun.error && <p className="mt-2 text-xs text-rose-200">{delegation.commsRun.error}</p>}
                    {typeof (delegation.commsRun.result as { synthesis?: unknown } | null)?.synthesis === 'string' && (
                      <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-300">{(delegation.commsRun.result as { synthesis: string }).synthesis}</p>
                    )}
                  </div>
                )}
                {delegation.agentRun?.error && <p className="mt-2 text-xs text-rose-200">{delegation.agentRun.error}</p>}
                {delegation.receipt?.error && <p className="mt-2 text-xs text-rose-200">{delegation.receipt.error}</p>}
                <p className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-slate-500"><Clock3 className="h-3 w-3" /> Attempts: {delegation.agentRun?.attempts ?? 0} · Receipt: {delegation.receipt?.status ?? 'not yet issued'}</p>
                <p className="mt-1 text-[10px] text-slate-400" aria-label="Capability evidence status">Capability evidence: {presentation.evidenceLabel}</p>
              </article>
            );
          })}
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-[10px] text-slate-500"><Activity className="h-3 w-3" /> Refreshes every 15 seconds while visible. Approval is always a separate human action.</div>
    </section>
  );
}
