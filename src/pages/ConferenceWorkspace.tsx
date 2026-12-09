import { CalendarDays, ExternalLink, Headphones, Link2, ShieldCheck, Video } from 'lucide-react';

const providers = [
  { name: 'Microsoft Teams', detail: 'Open Teams to create or join a meeting using your Microsoft account.', status: 'External handoff', href: 'https://teams.microsoft.com/v2/' },
  { name: 'Google Meet', detail: 'Open Google Meet. RyanAI does not create or store a meeting until an authorized adapter is connected.', status: 'External handoff', href: 'https://meet.google.com/' },
  { name: 'WhatsApp video', detail: 'Continue in WhatsApp and start a call from the app. Business Platform messaging is not an embedded video-conference service.', status: 'User initiated', href: 'https://web.whatsapp.com/' },
];

export default function ConferenceWorkspace() {
  return <section className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">RyanAI / Communications</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-white">Conference workspace</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">A single place to launch your meeting provider. Scheduling, attendance and meeting records will appear here once authorized calendar adapters are connected.</p></div>
      <span className="inline-flex w-fit items-center gap-2 rounded-full border border-amber-300/20 bg-amber-300/5 px-3 py-1.5 text-xs text-amber-200"><ShieldCheck className="h-4 w-4" /> Provider connections not verified</span>
    </header>
    <div className="grid gap-4 md:grid-cols-3">
      {providers.map((provider) => <article key={provider.name} className="flex min-h-64 flex-col rounded-2xl border border-cyan-200/10 bg-slate-900/70 p-5 shadow-lg shadow-black/10">
        <div className="flex items-center justify-between"><span className="rounded-xl border border-cyan-300/15 bg-cyan-300/5 p-3 text-cyan-200"><Video className="h-5 w-5" /></span><span className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] uppercase tracking-wider text-slate-400">{provider.status}</span></div>
        <h2 className="mt-5 text-lg font-semibold text-white">{provider.name}</h2><p className="mt-2 flex-1 text-sm leading-6 text-slate-400">{provider.detail}</p>
        <a href={provider.href} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-cyan-300/20 bg-cyan-300/10 px-4 py-2.5 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-300/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">Open provider <ExternalLink className="h-4 w-4" /></a>
      </article>)}
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><div className="flex items-center gap-3"><CalendarDays className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Upcoming meetings</h2></div><div className="mt-5 rounded-xl border border-dashed border-white/15 p-6 text-center"><p className="text-sm font-medium text-slate-300">No connected calendar events</p><p className="mt-1 text-xs text-slate-500">Connect an authorized Google or Microsoft calendar adapter to show real events here.</p></div></section>
      <section className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><div className="flex items-center gap-3"><Headphones className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Conference controls</h2></div><ul className="mt-5 space-y-3 text-sm text-slate-400"><li className="flex gap-2"><Link2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />Meeting links are created and managed in the provider until an approved adapter is available.</li><li className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />No call is started, invitation sent or attendee recorded by RyanAI from this page.</li><li className="flex gap-2"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />Calendar sync and in-app scheduling remain adapter-gated.</li></ul></section>
    </div>
  </section>;
}
