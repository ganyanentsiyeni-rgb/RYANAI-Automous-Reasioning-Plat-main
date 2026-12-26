import { useMemo, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';

type Capability = {
  id: string;
  risk: 'read' | 'write' | 'outbound' | 'destructive';
  requiresHumanApproval: boolean;
};

type Gate = {
  id: string;
  status: string;
  reviewerUserId?: string | null;
  binding?: Record<string, unknown>;
};

type Props = {
  userId: string;
  pluginId: string;
  providerId: string;
  connectionId: string;
  enabled: boolean;
  capabilities: Capability[];
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

async function sha256(value: unknown): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function examplePayload(providerId: string, _capabilityId: string): string {
  if (providerId === 'google-calendar' || providerId === 'microsoft-365-calendar') {
    return JSON.stringify({
      operation: 'create',
      summary: 'RyanAI meeting',
      start: '2026-12-28T10:00:00Z',
      end: '2026-12-28T10:30:00Z',
      timeZone: 'UTC',
    }, null, 2);
  }
  if (providerId === 'gmail') {
    return JSON.stringify({
      to: 'recipient@example.com',
      subject: 'RyanAI update',
      bodyText: 'Review this message before requesting approval.',
    }, null, 2);
  }
  if (providerId === 'slack') {
    return JSON.stringify({ channel: 'C0123456789', text: 'Approved RyanAI update.' }, null, 2);
  }
  if (providerId === 'notion') {
    return JSON.stringify({
      operation: 'create',
      parentPageId: '11111111-1111-4111-8111-111111111111',
      title: 'RyanAI notes',
      bodyText: 'Approved page content.',
    }, null, 2);
  }
  if (providerId === 'github') {
    return JSON.stringify({
      operation: 'update',
      repository: 'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main',
      pullNumber: 1,
      title: 'Updated pull request title',
    }, null, 2);
  }
  if (providerId === 'asana') {
    return JSON.stringify({
      operation: 'create',
      projectId: '1234567890',
      name: 'RyanAI task',
      notes: 'Approved task details.',
      dueOn: '2026-12-30',
    }, null, 2);
  }
  if (providerId === 'linear') {
    return JSON.stringify({
      operation: 'create',
      teamId: '11111111-1111-4111-8111-111111111111',
      title: 'RyanAI issue',
      description: 'Approved issue details.',
      priority: 2,
    }, null, 2);
  }
  return JSON.stringify({ operation: 'create' }, null, 2);
}

export default function PluginWriteActionPanel({
  userId, pluginId, providerId, connectionId, enabled, capabilities,
}: Props) {
  const writable = useMemo(() => capabilities.filter(item =>
    item.requiresHumanApproval && item.risk !== 'read'), [capabilities]);
  const [capabilityId, setCapabilityId] = useState(writable[0]?.id ?? '');
  const [payloadText, setPayloadText] = useState(() => examplePayload(providerId, writable[0]?.id ?? ''));
  const [reviewerEmail, setReviewerEmail] = useState('');
  const [gate, setGate] = useState<Gate | null>(null);
  const [payloadHash, setPayloadHash] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function changeCapability(next: string) {
    setCapabilityId(next);
    setPayloadText(examplePayload(providerId, next));
    setGate(null);
    setPayloadHash('');
    setIdempotencyKey('');
    setError('');
    setNotice('');
  }

  function changePayload(next: string) {
    setPayloadText(next);
    setGate(null);
    setPayloadHash('');
    setIdempotencyKey('');
    setError('');
    setNotice('');
  }

  function parsePayload(): Record<string, unknown> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadText);
    } catch {
      throw new Error('Enter a valid JSON object for the provider action.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('The provider action payload must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  }

  async function requestApproval() {
    if (busy) return;
    if (!enabled) {
      setError('Enable this provider preference before requesting an action.');
      return;
    }
    if (!reviewerEmail.trim()) {
      setError('Enter the email address of an independent human reviewer.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const input = parsePayload();
      if (providerId === 'github' && input.operation === 'create') {
        throw new Error('Creating new pull requests is paused by the current repository instruction. Existing PR updates remain available.');
      }
      const digest = await sha256(input);
      const key = idempotencyKey || `plugin:${providerId}:${capabilityId}:${window.crypto.randomUUID().replaceAll('-', '')}`;
      setIdempotencyKey(key);
      const binding = {
        kind: 'plugin',
        provider_id: providerId,
        capability_id: capabilityId,
        connection_id: connectionId,
        payload_hash: digest,
      };
      const response = await authenticatedFetch('/api/human-gates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ scope: 'plugin', action: 'plugin.execute', binding, idempotencyKey: key }),
      }, userId);
      const result = await response.json() as { gate?: Gate; error?: string };
      if (!response.ok || !result.gate?.id) throw new Error(result.error || 'Human review request could not be created.');
      setGate(result.gate);
      setPayloadHash(digest);
      const assign = await authenticatedFetch(`/api/human-gates/${encodeURIComponent(result.gate.id)}/reviewer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ reviewerEmail: reviewerEmail.trim() }),
      }, userId);
      const assignment = await assign.json() as { error?: string };
      if (!assign.ok) {
        setNotice('Approval request created. Reviewer assignment still needs attention in HumanGate Desk.');
        throw new Error(assignment.error || 'Independent reviewer assignment was not confirmed.');
      }
      setNotice('Approval request created and reviewer assigned. The reviewer must accept it, then the owner must approve it in Communications Center → HumanGate Desk.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not request plugin approval.');
    } finally {
      setBusy(false);
    }
  }

  async function loadGateStatus(): Promise<Gate> {
    if (!gate?.id) throw new Error('No HumanGate request is active.');
    const response = await authenticatedFetch(`/api/human-gates/${encodeURIComponent(gate.id)}`, {
      headers: { Accept: 'application/json' },
    }, userId);
    const result = await response.json() as { gate?: Gate; error?: string };
    if (!response.ok || !result.gate) throw new Error(result.error || 'Approval status could not be refreshed.');
    setGate(result.gate);
    if (['completed', 'failed', 'rejected', 'blocked', 'expired', 'invalidated'].includes(result.gate.status)) {
      setIdempotencyKey('');
    }
    return result.gate;
  }

  async function refreshApproval() {
    if (!gate?.id || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await loadGateStatus();
      setNotice(`HumanGate status: ${updated.status.replaceAll('_', ' ')}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Approval status could not be refreshed.');
    } finally {
      setBusy(false);
    }
  }

  async function recoverApproval() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const input = parsePayload();
      const digest = await sha256(input);
      const response = await authenticatedFetch('/api/human-gates?scope=plugin', {
        headers: { Accept: 'application/json' },
      }, userId);
      const result = await response.json() as { gates?: Gate[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Plugin approval queue could not be loaded.');
      const recovered = (result.gates ?? []).find(item => {
        const binding = item.binding ?? {};
        return binding.provider_id === providerId
          && binding.capability_id === capabilityId
          && binding.connection_id === connectionId
          && binding.payload_hash === digest
          && !['completed', 'failed', 'rejected', 'blocked', 'expired', 'invalidated'].includes(item.status);
      });
      if (!recovered) throw new Error('No active HumanGate request matches this exact payload and connection.');
      setGate(recovered);
      setPayloadHash(digest);
      setNotice(`Recovered HumanGate request: ${recovered.status.replaceAll('_', ' ')}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not recover the existing approval.');
    } finally {
      setBusy(false);
    }
  }

  async function executeApproved() {
    if (!gate?.id || gate.status !== 'approved' || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const input = parsePayload();
      const digest = await sha256(input);
      const boundHash = typeof gate.binding?.payload_hash === 'string' ? gate.binding.payload_hash : '';
      if (!payloadHash || digest !== payloadHash || digest !== boundHash) {
        throw new Error('The action payload no longer matches the approved request. Create a new approval for the edited payload.');
      }
      const response = await authenticatedFetch('/api/plugins/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          providerId,
          capabilityId,
          connectionRef: connectionId,
          input,
          humanApproval: { approvalId: gate.id, payloadHash: digest },
        }),
      }, userId);
      const result = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || result.success !== true) throw new Error(result.error || 'The approved provider action was not completed.');
      const terminal = await loadGateStatus();
      setNotice(`Provider action completed. HumanGate outcome: ${terminal.status.replaceAll('_', ' ')}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Provider execution failed or has an unknown outcome. Refresh HumanGate before retrying.');
      try { await loadGateStatus(); } catch { /* Preserve the execution error; refresh remains available. */ }
    } finally {
      setBusy(false);
    }
  }

  if (writable.length === 0) return null;

  return (
    <details className="mt-3 rounded-lg border border-amber-300/20 bg-amber-300/[0.025] p-3" data-plugin-write-panel={pluginId}>
      <summary className="cursor-pointer text-xs font-semibold text-amber-100">Governed write actions · HumanGate required</summary>
      <p className="mt-2 text-[11px] leading-5 text-slate-400">
        Write actions stay disabled until a separate reviewer accepts and the owner approves the exact provider, capability, connection and payload. Approval does not dispatch automatically.
      </p>
      {providerId === 'github' && <p className="mt-1 text-[11px] text-amber-200">New pull-request creation is paused. This panel permits updates to existing pull requests only. Replace the sample PR number with an existing PR number in the canonical RyanAI repository.</p>}
      {!enabled && <p className="mt-2 text-[11px] text-amber-200">Enable this integration preference and save it before requesting an action.</p>}
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1 text-[11px] text-slate-300">
          Capability
          <select value={capabilityId} onChange={event => changeCapability(event.target.value)} className="rounded-md border border-white/15 bg-slate-950 px-2.5 py-2 text-xs text-white">
            {writable.map(item => <option key={item.id} value={item.id}>{item.id} · {item.risk}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] text-slate-300">
          Exact action payload (JSON)
          <textarea value={payloadText} onChange={event => changePayload(event.target.value)} rows={7} spellCheck={false} className="w-full rounded-md border border-white/15 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-100" />
        </label>
        <label className="grid gap-1 text-[11px] text-slate-300">
          Independent reviewer email
          <input type="email" value={reviewerEmail} onChange={event => setReviewerEmail(event.target.value)} placeholder="reviewer@example.com" className="rounded-md border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void requestApproval()} disabled={busy || !enabled || !connectionId || !capabilityId} className="rounded-md border border-amber-300/25 px-3 py-2 text-xs text-amber-100 disabled:opacity-40">
            {busy ? 'Working…' : 'Request independent review'}
          </button>
          <button type="button" onClick={() => void recoverApproval()} disabled={busy || !connectionId || !capabilityId} className="rounded-md border border-white/15 px-3 py-2 text-xs text-slate-200 disabled:opacity-40">Find existing approval</button>
          {gate && <button type="button" onClick={() => void refreshApproval()} disabled={busy} className="rounded-md border border-white/15 px-3 py-2 text-xs text-slate-200 disabled:opacity-40">Refresh approval</button>}
          {gate?.status === 'approved' && <button type="button" onClick={() => void executeApproved()} disabled={busy} className="rounded-md border border-emerald-300/25 px-3 py-2 text-xs text-emerald-100 disabled:opacity-40">Execute approved action</button>}
        </div>
        {gate && <p className="break-all text-[10px] text-slate-400">HumanGate {gate.id} · {gate.status.replaceAll('_', ' ')}</p>}
        {notice && <p role="status" className="text-[11px] text-emerald-100">{notice}</p>}
        {error && <p role="alert" className="text-[11px] text-rose-200">{error}</p>}
        <p className="text-[10px] leading-4 text-slate-500">The action payload is hash-bound to the approval. After a reload, re-enter the exact JSON and use Find existing approval to recover its HumanGate status.</p>
      </div>
    </details>
  );
}
