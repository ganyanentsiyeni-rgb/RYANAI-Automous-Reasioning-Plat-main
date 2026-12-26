import { useCallback, useEffect, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { CheckCircle2, RefreshCw, Send, XCircle } from 'lucide-react';

type NotificationApproval = {
  approvalId: string;
  channel: 'whatsapp' | 'sms' | 'voice';
  recipient: string;
  status: string;
  expiresAt: string;
  payloadHash: string;
  message: string;
  subject: string;
  contentSid: string | null;
  contentVariables: string | null;
  idempotencyKey: string;
};

const channelLabel = (value: string) => value === 'voice' ? 'Voice call' : value.toUpperCase();

export default function NotificationApprovalDesk({ userId }: { userId: string }) {
  const [items, setItems] = useState<NotificationApproval[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await authenticatedFetch('/api/comms/notification-approvals', {
        headers: { Accept: 'application/json' },
      });
      const result = await response.json() as { approvals?: NotificationApproval[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Notification approval queue is unavailable.');
      setItems(Array.isArray(result.approvals) ? result.approvals : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Notification approval queue is unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setItems([]);
    setNotice('');
    void refresh();
  }, [userId, refresh]);

  async function decide(item: NotificationApproval, decision: 'approve' | 'reject') {
    if (busyId) return;
    setBusyId(item.approvalId);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch(
        `/api/comms/approvals/${encodeURIComponent(item.approvalId)}/${decision}`,
        { method: 'POST', headers: { Accept: 'application/json' } },
      );
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'The notification decision was not saved.');
      setNotice(decision === 'approve'
        ? 'Notification approved. It has not been sent; dispatch is a separate action.'
        : 'Notification rejected. No provider message was sent.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The notification decision was not saved.');
    } finally {
      setBusyId('');
    }
  }

  async function dispatch(item: NotificationApproval) {
    if (busyId || item.status !== 'approved') return;
    setBusyId(item.approvalId);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch('/api/comms/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          channel: item.channel,
          recipient: item.recipient,
          message: item.message,
          subject: item.subject,
          contentSid: item.contentSid,
          contentVariables: item.contentVariables,
          idempotencyKey: item.idempotencyKey,
          attachmentIds: [],
          approvalId: item.approvalId,
        }),
      });
      const result = await response.json() as { success?: boolean; status?: string; error?: string; replayed?: boolean };
      if (!response.ok || result.success !== true) throw new Error(result.error || 'Comms did not accept this notification.');
      setNotice(`Comms accepted the notification dispatch (${result.status || 'provider accepted'}). Final delivery depends on provider receipts.`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Dispatch failed or has an unknown outcome. Check Comms history before retrying.');
    } finally {
      setBusyId('');
    }
  }

  return (
    <section aria-label="PA notification approvals" className="space-y-3 rounded-xl border border-cyan-300/20 bg-slate-950/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-200">Communications · PA alerts</p>
          <h2 className="mt-1 text-lg font-semibold text-white">Owner notification approvals</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">Inspect the exact WhatsApp, SMS or voice alert and verified destination. Approval and provider dispatch are separate actions.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || Boolean(busyId)} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-slate-200 disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" />{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-300/20 p-3 text-xs text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-300/20 p-3 text-xs text-emerald-100">{notice}</p>}
      {loading && <p role="status" className="text-xs text-slate-400">Loading owner-scoped notification drafts…</p>}
      {!loading && items.length === 0 && !error && <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs text-slate-500">No PA notification drafts are waiting in this queue.</p>}
      <div className="grid gap-3">
        {items.map((item) => {
          const expired = now === 0 || new Date(item.expiresAt).getTime() <= now;
          const pending = item.status === 'pending' && !expired;
          return (
            <article key={item.approvalId} className="space-y-3 rounded-lg border border-white/10 bg-slate-900/70 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">{channelLabel(item.channel)} · {item.recipient}</h3>
                <span className="rounded-full border border-white/15 px-2.5 py-1 text-[10px] uppercase text-slate-200">{expired && item.status === 'pending' ? 'expired' : item.status}</span>
              </div>
              <div className="rounded-md bg-slate-950/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{item.subject || 'RyanAI notification'}</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-slate-200">{item.message}</p>
                <p className="mt-2 break-all font-mono text-[10px] text-slate-500">Payload SHA-256 · {item.payloadHash}</p>
                <p className="mt-1 text-[10px] text-slate-500">Expires · {new Date(item.expiresAt).toLocaleString()}</p>
              </div>
              {pending && <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void decide(item, 'approve')} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/25 px-3 py-2 text-xs text-emerald-100 disabled:opacity-50"><CheckCircle2 className="h-3.5 w-3.5" />Approve alert</button>
                <button type="button" onClick={() => void decide(item, 'reject')} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300/25 px-3 py-2 text-xs text-rose-100 disabled:opacity-50"><XCircle className="h-3.5 w-3.5" />Reject</button>
              </div>}
              {item.status === 'approved' && !expired && <button type="button" onClick={() => void dispatch(item)} disabled={Boolean(busyId)} className="inline-flex items-center gap-1 rounded-lg bg-cyan-300 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50"><Send className="h-3.5 w-3.5" />Dispatch through Comms</button>}
              {item.status === 'accepted' && <p className="text-xs text-cyan-100">Accepted by provider; final delivery is not confirmed until a delivery receipt arrives.</p>}
              {expired && item.status !== 'accepted' && <p className="text-xs text-slate-500">Expired draft. Decision and dispatch controls are disabled.</p>}
            </article>
          );
        })}
      </div>
    </section>
  );
}
