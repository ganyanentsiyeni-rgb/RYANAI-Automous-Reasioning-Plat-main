import { AlertCircle, ClipboardCheck, ExternalLink, FileCheck2, ShieldCheck } from 'lucide-react';

const checks = [
  ['CIPC company registration', 'Company registration certificate and current company details'],
  ['SARS tax compliance', 'Tax Compliance Status (TCS) PIN / verification evidence'],
  ['Central Supplier Database', 'CSD registration report and supplier number'],
  ['PSIRA', 'Applicable company and security-officer registrations'],
  ['B-BBEE', 'Valid affidavit or certificate, where applicable'],
  ['COIDA / Compensation Fund', 'Letter of good standing, where applicable'],
  ['Public liability insurance', 'Current policy schedule and proof of cover'],
  ['Operational capacity', 'Staffing, training, equipment and service capability evidence'],
] as const;

export default function TenderWorkspace() {
  return <section className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">RyanAI / Uncle Security Services</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-white">Tender readiness workspace</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">Prepare the supplier evidence pack, monitor public opportunities and identify gaps before a human reviews any bid.</p></div>
      <span className="inline-flex w-fit items-center gap-2 rounded-full border border-amber-300/20 bg-amber-300/5 px-3 py-1.5 text-xs text-amber-200"><AlertCircle className="h-4 w-4" /> Verification pending</span>
    </header>
    <section className="rounded-2xl border border-cyan-200/10 bg-slate-900/70 p-5">
      <div className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Supplier profile</h2></div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2"><div><p className="text-xs uppercase tracking-wider text-slate-500">Legal entity</p><p className="mt-1 font-medium text-slate-100">RMN Ganyane (Pty) Ltd</p></div><div><p className="text-xs uppercase tracking-wider text-slate-500">Trading name</p><p className="mt-1 font-medium text-slate-100">Uncle Security Services (RyanAI Division)</p></div><div><p className="text-xs uppercase tracking-wider text-slate-500">Operating region</p><p className="mt-1 font-medium text-slate-100">South Africa</p></div><div><p className="text-xs uppercase tracking-wider text-slate-500">Evidence state</p><p className="mt-1 font-medium text-amber-200">All items pending verification</p></div></div>
    </section>
    <section className="rounded-2xl border border-white/10 bg-slate-900/50 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><ClipboardCheck className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Compliance evidence register</h2></div><span className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-400">0 of {checks.length} verified</span></div>
      <p className="mt-2 text-xs text-slate-500">These are readiness prompts, not a legal determination. Upload and verify each document through an approved secure evidence store before marking it complete.</p>
      <div className="mt-4 divide-y divide-white/5">{checks.map(([name, detail]) => <div key={name} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-medium text-slate-200">{name}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div><span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-amber-300/15 bg-amber-300/5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-amber-200"><AlertCircle className="h-3 w-3" /> Pending verification</span></div>)}</div>
    </section>
    <section className="grid gap-4 md:grid-cols-2">
      <article className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><div className="flex items-center gap-3"><FileCheck2 className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Tender pipeline</h2></div><p className="mt-3 text-sm text-slate-400">No live opportunities are loaded in this workspace yet. The procurement agent is limited to public, read-only sources; confirm every notice and closing date on the issuing authority’s official portal.</p><a className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-cyan-200 hover:text-cyan-100" href="https://www.etenders.gov.za/home/opportunities" target="_blank" rel="noopener noreferrer">Browse official eTender opportunities <ExternalLink className="h-4 w-4" /></a></article>
      <article className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><div className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Supplier portals</h2></div><ul className="mt-4 space-y-3 text-sm"><li><a className="text-cyan-200 hover:text-cyan-100" href="https://secure.csd.gov.za/" target="_blank" rel="noopener noreferrer">Central Supplier Database <ExternalLink className="inline h-3.5 w-3.5" /></a></li><li><a className="text-cyan-200 hover:text-cyan-100" href="https://www.sars.gov.za/" target="_blank" rel="noopener noreferrer">SARS <ExternalLink className="inline h-3.5 w-3.5" /></a></li><li><a className="text-cyan-200 hover:text-cyan-100" href="https://www.psira.co.za/" target="_blank" rel="noopener noreferrer">PSiRA <ExternalLink className="inline h-3.5 w-3.5" /></a></li><li><a className="text-cyan-200 hover:text-cyan-100" href="https://www.cipc.co.za/" target="_blank" rel="noopener noreferrer">CIPC <ExternalLink className="inline h-3.5 w-3.5" /></a></li></ul></article>
    </section>
    <p className="rounded-xl border border-amber-300/15 bg-amber-300/[0.04] p-4 text-xs leading-5 text-amber-100/80">RyanAI does not certify compliance, submit bids, access private supplier accounts or invent missing evidence. A designated human must verify eligibility, pricing, declarations and final submission.</p>
  </section>;
}
