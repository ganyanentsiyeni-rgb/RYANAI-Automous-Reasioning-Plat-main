import { useCallback, useEffect, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { RefreshCw, ShieldCheck, XCircle, CheckCircle2, Clock3 } from 'lucide-react';

type HumanGate = {
  id: string;
  ownerUserId: string;
  reviewerUserId?: string | null;
  scope: string;
  action: string;
  status: string;
  binding: Record<string, unknown>;
  bindingHash: string;
  createdAt: string;
  expiresAt: string;
  requesterKind: string;
  requesterAgentRunId?: string | null;
  reviews?: Array<{ decision: string; note?: string | null; createdAt: string }>;
  approvals?: Array<{ decision: string; note?: string | null; createdAt: string }>;
  events?: Array<{ eventType: string; createdAt: string; payload?: Record<string, unknown> }>;
};
type GateScope = 'all' | 'engineering' | 'comms' | 'plugin';
type GateFilter = 'all' | 'pending_review' | 'reviewed' | 'pending_approval' | 'approved' | 'rejected' | 'blocked' | 'expired' | 'invalidated' | 'completed' | 'failed';

function label(value: string) {
  return value.replaceAll('_', ' ');
}
function safeBinding(binding: Record<string, unknown>) {
  return Object.entries(binding).filter(([key, value]) =>
    !/token|secret|password|authorization|credential/i.test(key) &&
    (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
  );
}

export default function HumanGateDesk({ userId }: { userId: string }) {
  const [gates, setGates] = useState<HumanGate[]>([]);
  const [filter, setFilter] = useState<GateFilter>('all');
  const [scope, setScope] = useState<GateScope>('all');
  const [searchText, setSearchText] = useState('');
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewerEmails, setReviewerEmails] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = filter === 'all' ? '' : `?status=${encodeURIComponent(filter)}`;
      const response = await authenticatedFetch('/api/human-gates' + query, { headers: { Accept: 'application/json' } });
      const payload = await response.json() as { gates?: HumanGate[]; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Human Approval queue is unavailable.');
      setGates(Array.isArray(payload.gates) ? payload.gates : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Human Approval queue is unavailable.');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setGates([]);
      setNotice('');
      void refresh();
    });
    return () => { active = false; };
  }, [userId, refresh]);

  async function decide(gate: HumanGate, phase: 'review' | 'approval', decision: 'accept' | 'request_changes' | 'approve' | 'reject') {
    if (busyId) return;
    setBusyId(gate.id);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(`/api/human-gates/${encodeURIComponent(gate.id)}/${phase}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ decision, note: decisionNotes[gate.id]?.trim() || undefined }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'The decision was not saved.');
      setDecisionNotes((current) => ({ ...current, [gate.id]: '' }));
      setNotice(phase === 'review'
        ? decision === 'accept' ? 'Review accepted. A separate approval decision is still required.' : 'Changes requested. No action was approved or dispatched.'
        : decision === 'approve' ? 'Human approval recorded. Execution remains a separate gated step.' : 'Request rejected. No action was dispatched.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The decision was not saved.');
    } finally {
      setBusyId('');
    }
  }

  async function assignReviewer(gate: HumanGate) {
    if (busyId || gate.ownerUserId !== userId || gate.reviewerUserId) return;
    const reviewerEmail = reviewerEmails[gate.id]?.trim();
    if (!reviewerEmail) {
      setError('Enter the independent reviewer email address.');
      return;
    }
    setBusyId(gate.id);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(`/api/human-gates/${encodeURIComponent(gate.id)}/reviewer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ reviewerEmail }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Reviewer assignment was not saved.');
      setReviewerEmails((current) => ({ ...current, [gate.id]: '' }));
      setNotice('Independent reviewer assigned. Only that reviewer can submit the review; the owner retains the separate approval decision.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Reviewer assignment failed.');
    } finally {
      setBusyId('');
    }
  }

  async function dispatchApprovedComms(gate: HumanGate) {
    if (busyId || gate.scope !== 'comms' || gate.status !== 'approved') return;
    const binding = gate.binding ?? {};
    const channel = binding.channel;
    const recipient = binding.recipient;
    const message = binding.message ?? binding.body;
    const idempotencyKey = binding.idempotency_key ?? binding.idempotencyKey;
    const approvalId = binding.comms_approval_id;
    const attachmentIds = Array.isArray(binding.attachment_ids)
      ? binding.attachment_ids
      : Array.isArray(binding.attachmentIds) ? binding.attachmentIds : [];
    if (!['whatsapp', 'sms', 'voice', 'email'].includes(String(channel))
      || typeof recipient !== 'string' || typeof message !== 'string'
      || typeof idempotencyKey !== 'string' || typeof approvalId !== 'string'
      || typeof (gate.requesterAgentRunId ?? binding.agent_run_id) !== 'string'
      || !attachmentIds.every((item) => typeof item === 'string')) {
      setError('This approved Comms request is missing its exact dispatch binding. No message was sent.');
      return;
    }
    setBusyId(gate.id);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch('/api/comms/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          channel,
          recipient,
          message,
          subject: typeof binding.subject === 'string' ? binding.subject : undefined,
          contentSid: typeof binding.content_sid === 'string' ? binding.content_sid
            : typeof binding.contentSid === 'string' ? binding.contentSid : undefined,
          contentVariables: typeof binding.content_variables === 'string' ? binding.content_variables
            : typeof binding.contentVariables === 'string' ? binding.contentVariables : undefined,
          idempotencyKey,
          attachmentIds,
          approvalId,
          agentRunId: gate.requesterAgentRunId ?? binding.agent_run_id,
        }),
      });
      const payload = await response.json() as { success?: boolean; status?: string; error?: string; replayed?: boolean };
      if (!response.ok || payload.success !== true) {
        throw new Error(payload.error || 'Comms did not accept the approved dispatch.');
      }
      setNotice(`Comms dispatch accepted: ${payload.status || 'provider accepted'}${payload.replayed ? ' (idempotent replay)' : ''}. Delivery receipts will update the final delivery state.`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Comms dispatch failed or has an unknown outcome. Check dispatch history before retrying.');
    } finally {
      setBusyId('');
    }
  }

  const normalizedSearch = searchText.trim().toLowerCase();
  const visibleGates = gates.filter((gate) => {
    if (scope !== 'all' && gate.scope !== scope) return false;
    if (!normalizedSearch) return true;
    return [gate.id, gate.action, gate.scope, gate.status, gate.ownerUserId,
      gate.reviewerUserId ?? '', gate.requesterAgentRunId ?? '']
      .some((value) => value.toLowerCase().includes(normalizedSearch));
  });

  return (
    <section aria-label="Human Approval desk" className="space-y-4 rounded-xl border border-amber-300/20 bg-slate-950/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-200">Governance · Human Approval</p>
          <h2 className="mt-1 text-lg font-semibold text-white">Human review and approval queue</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">Review and approval are separate recorded decisions. A notification or provider delivery receipt is never a human decision, and approval alone does not dispatch a message or deploy code.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || Boolean(busyId)} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-slate-200 hover:bg-white/5 disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" />{loading ? 'Refreshing…' : 'Refresh queue'}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-slate-400" htmlFor="human-gate-filter">Queue status</label>
        <select id="human-gate-filter" value={filter} onChange={(event) => setFilter(event.target.value as GateFilter)} className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white">
          {(['all','pending_review','reviewed','pending_approval','approved','rejected','blocked','expired','invalidated','completed','failed'] as GateFilter[]).map((item) => <option key={item} value={item}>{item === 'all' ? 'All requests' : label(item)}</option>)}
        </select>
        <label className="text-xs text-slate-400" htmlFor="human-gate-scope">Scope</label>
        <select id="human-gate-scope" value={scope} onChange={(event) => setScope(event.target.value as GateScope)} className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white">
          {(['all', 'engineering', 'comms', 'plugin'] as GateScope[]).map((item) => <option key={item} value={item}>{item === 'all' ? 'All scopes' : label(item)}</option>)}
        </select>
        <label className="sr-only" htmlFor="human-gate-search">Search HumanGate requests</label>
        <input id="human-gate-search" type="search" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search action, owner, reviewer or AgentRun" className="min-w-[220px] flex-1 rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white" />
        <span className="text-[11px] text-slate-500">{visibleGates.length} of {gates.length} request{gates.length === 1 ? '' : 's'}</span>
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-300/20 bg-rose-300/5 p-3 text-xs text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-3 text-xs text-emerald-100">{notice}</p>}
      {loading && <p role="status" className="text-xs text-slate-400">Loading authenticated Human Approval requests…</p>}
      {!loading && !error && visibleGates.length === 0 && <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs text-slate-500">No requests match this queue and search. Clear the filters or refresh to check for new requests.</p>}
      <div className="grid gap-3">
        {visibleGates.map((gate) => {
          const active = gate.status === 'pending_review' || gate.status === 'reviewed';
          const expired = now === 0 || new Date(gate.expiresAt).getTime() <= now;
          const reviewed = gate.reviews?.some((item) => item.decision === 'accept_for_approval') === true;
          const inboundResponses = gate.events?.filter((event) => event.eventType === 'inbound_response_received') ?? [];
          return (
            <article key={gate.id} className="space-y-3 rounded-lg border border-white/10 bg-slate-900/70 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-amber-200" /><h3 className="text-sm font-semibold text-white">{gate.action}</h3></div>
                <span className="rounded-full border border-white/15 px-2.5 py-1 text-[10px] uppercase tracking-wide text-slate-200">{label(gate.status)}</span>
              </div>
              <div className="grid gap-2 text-xs sm:grid-cols-3">
                <p className="text-slate-400">Scope <strong className="ml-1 capitalize text-slate-200">{gate.scope}</strong></p>
                <p className="text-slate-400">Requester <strong className="ml-1 text-slate-200">{gate.requesterKind === 'agent' ? 'PA Agent' : 'Human'}</strong></p>
                <p className="text-slate-400">Expires <strong className={`ml-1 ${expired ? 'text-rose-200' : 'text-slate-200'}`}>{new Date(gate.expiresAt).toLocaleString()}</strong></p>
              </div>
              {gate.scope === 'plugin' && <div className="rounded-md border border-cyan-300/15 bg-cyan-300/[0.03] p-3" data-plugin-human-gate="true">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200">Plugin execution approval</p>
                <p className="mt-1 text-[11px] leading-5 text-slate-300">This approval is bound to one provider, capability, owner connection and exact payload hash. Approval does not execute the plugin. The server-side plugin gateway must independently revalidate and atomically consume this approval before dispatch.</p>
                {gate.status === 'approved' && <p className="mt-1 text-[10px] text-amber-200">Approved · awaiting the separately authorized plugin execution request.</p>}
                {gate.status === 'executing' && <p className="mt-1 text-[10px] text-cyan-100">Execution claim recorded · terminal outcome is pending.</p>}
                {['completed', 'failed', 'rejected', 'blocked', 'expired', 'invalidated'].includes(gate.status) && <p className="mt-1 text-[10px] text-slate-400">Terminal state: {label(gate.status)}.</p>}
              </div>}
              <div className="rounded-md bg-slate-950/70 p-3">
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Immutable request binding</p>
                <dl className="grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2">
                  {safeBinding(gate.binding ?? {}).map(([key, value]) => <div key={key} className="min-w-0"><dt className="inline text-slate-500">{label(key)}: </dt><dd className="inline break-all text-slate-200">{String(value)}</dd></div>)}
                </dl>
                <p className="mt-2 break-all font-mono text-[10px] text-slate-500">Binding SHA-256 · {gate.bindingHash}</p>
                {gate.requesterAgentRunId && <p className="mt-1 break-all text-[10px] text-cyan-200">Originating AgentRun · {gate.requesterAgentRunId}</p>}
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" />Created {new Date(gate.createdAt).toLocaleString()}</span>
                <span>Reviews: {gate.reviews?.length ?? 0}</span>
                <span>Approvals: {gate.approvals?.length ?? 0}</span>
              </div>
              {inboundResponses.length > 0 && <div className="space-y-2 rounded-md border border-cyan-300/15 bg-cyan-300/[0.03] p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200">Inbound Comms responses · evidence only</p>
                {inboundResponses.map((event, index) => {
                  const payload = event.payload ?? {};
                  return <div key={`${event.createdAt}-${index}`} className="space-y-1 border-t border-white/5 pt-2 first:border-0 first:pt-0">
                    <p className="text-[10px] text-slate-500">{String(payload.channel ?? 'Comms')} · {new Date(event.createdAt).toLocaleString()}</p>
                    <p className="whitespace-pre-wrap break-words text-xs text-slate-200">{typeof payload.response === 'string' ? payload.response : 'Response received.'}</p>
                    <p className="text-[10px] text-amber-200">Not an approval. A signed-in owner must make the decision in this desk.</p>
                  </div>;
                })}
              </div>}
              {gate.ownerUserId === userId && !gate.reviewerUserId && gate.status === 'pending_review' && !expired && <div className="flex flex-wrap items-end gap-2 rounded-md border border-amber-200/15 bg-amber-200/[0.03] p-3">
                <label className="min-w-[220px] flex-1 text-[11px] text-slate-300">Independent reviewer email
                  <input type="email" value={reviewerEmails[gate.id] ?? ''} onChange={(event) => setReviewerEmails((current) => ({ ...current, [gate.id]: event.target.value }))} placeholder="reviewer@example.com" className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white" />
                </label>
                <button type="button" onClick={() => void assignReviewer(gate)} disabled={Boolean(busyId) || !(reviewerEmails[gate.id] ?? '').trim()} className="rounded-lg border border-amber-200/30 px-3 py-2 text-xs text-amber-100 hover:bg-amber-200/10 disabled:opacity-50">Assign reviewer</button>
              </div>}
              {gate.reviewerUserId && <p className="text-[11px] text-slate-500">Independent reviewer assigned · {gate.reviewerUserId === userId ? 'You are the assigned reviewer.' : 'A separate human reviewer is assigned.'}</p>}
              {((active && gate.status === 'pending_review' && gate.reviewerUserId === userId)
                || (active && gate.status === 'reviewed' && reviewed && gate.ownerUserId === userId)) && !expired && <label className="block text-[11px] text-slate-400">Decision rationale (optional)
                <textarea value={decisionNotes[gate.id] ?? ''} onChange={(event) => setDecisionNotes((current) => ({ ...current, [gate.id]: event.target.value }))} maxLength={4000} rows={2} placeholder="Add context for the audit record…" className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white" />
              </label>}
              {active && !expired && gate.status === 'pending_review' && gate.reviewerUserId === userId && <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void decide(gate, 'review', 'accept')} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/25 px-3 py-2 text-xs text-emerald-100 hover:bg-emerald-300/10 disabled:opacity-50"><CheckCircle2 className="h-3.5 w-3.5" />Accept for approval</button>
                <button type="button" onClick={() => void decide(gate, 'review', 'request_changes')} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300/25 px-3 py-2 text-xs text-rose-100 hover:bg-rose-300/10 disabled:opacity-50"><XCircle className="h-3.5 w-3.5" />Request changes</button>
              </div>}
              {active && !expired && gate.status === 'reviewed' && reviewed && gate.ownerUserId === userId && <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void decide(gate, 'approval', 'approve')} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-300 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-200 disabled:opacity-50"><CheckCircle2 className="h-3.5 w-3.5" />Approve</button>
                <button type="button" onClick={() => void decide(gate, 'approval', 'reject')} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300/25 px-3 py-2 text-xs text-rose-100 hover:bg-rose-300/10 disabled:opacity-50"><XCircle className="h-3.5 w-3.5" />Reject</button>
              </div>}
              {gate.scope === 'comms' && gate.status === 'approved' && gate.ownerUserId === userId && <div className="space-y-2">
                <p className="text-[11px] text-slate-400">Human approval is recorded. Dispatch goes through the owner-authenticated Comms route, which rechecks the exact payload, verified destination, feature flags, idempotency and provider state.</p>
                <button type="button" onClick={() => void dispatchApprovedComms(gate)} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg bg-cyan-300 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-200 disabled:opacity-50">Dispatch through Comms</button>
              </div>}
              {(expired || !active) && <p className="text-[11px] text-slate-500">{expired ? 'Expired request — decision controls are disabled.' : 'No decision controls are available for this state.'}</p>}
              {gate.reviews?.map((decision, index) => <p key={`review-${index}`} className="text-[11px] text-slate-400">Review · {label(decision.decision)} · {new Date(decision.createdAt).toLocaleString()}{decision.note ? ` · ${decision.note}` : ''}</p>)}
              {gate.approvals?.map((decision, index) => <p key={`approval-${index}`} className="text-[11px] text-slate-400">Approval · {label(decision.decision)} · {new Date(decision.createdAt).toLocaleString()}{decision.note ? ` · ${decision.note}` : ''}</p>)}
              {gate.events && gate.events.length > 0 && <details className="rounded-md border border-white/10 p-3">
                <summary className="cursor-pointer text-[11px] font-semibold text-slate-300">Full audit timeline ({gate.events.length} events)</summary>
                <ol className="mt-2 space-y-2 border-l border-white/10 pl-3">
                  {gate.events.map((event, index) => <li key={`${event.eventType}-${event.createdAt}-${index}`} className="text-[11px]">
                    <p className="text-slate-200">{label(event.eventType)}</p>
                    <p className="text-slate-500">{new Date(event.createdAt).toLocaleString()}</p>
                  </li>)}
                </ol>
              </details>}
            </article>
          );
        })}
      </div>
    </section>
  );
}
