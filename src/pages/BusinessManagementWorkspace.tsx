import { useState } from 'react';
import {
  Activity, BriefcaseBusiness, Building2, CalendarDays, ChartNoAxesCombined,
  CheckCircle2, CircleDollarSign, ClipboardList, Code2, Cpu, ExternalLink,
  FolderKanban, Handshake, Network, Plus, ShieldCheck, Users, Wifi,
} from 'lucide-react';

type Section = 'overview' | 'customers' | 'projects' | 'operations' | 'finance' | 'people' | 'compliance';

const navigation: { id: Section; label: string; icon: typeof Building2 }[] = [
  { id: 'overview', label: 'Overview', icon: Building2 },
  { id: 'customers', label: 'Customers & CRM', icon: Handshake },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'operations', label: 'Operations', icon: Activity },
  { id: 'finance', label: 'Finance', icon: CircleDollarSign },
  { id: 'people', label: 'People & assets', icon: Users },
  { id: 'compliance', label: 'Compliance', icon: ShieldCheck },
];

const services = [
  { title: 'Security services', detail: 'Physical security, guarding and protection services.', icon: ShieldCheck },
  { title: 'System development & programming', detail: 'Software engineering, application development and systems integration.', icon: Code2 },
  { title: 'Artificial intelligence', detail: 'AI-enabled products, automation and intelligent workflows.', icon: Cpu },
  { title: 'Internet of Things', detail: 'Connected devices, sensors, telemetry and smart-system integration.', icon: Wifi },
  { title: 'Cybersecurity', detail: 'Security engineering, cyber risk reduction and digital protection.', icon: Network },
];

const emptyStates: Record<Exclude<Section, 'overview'>, { title: string; detail: string; icon: typeof Building2 }> = {
  customers: { title: 'Customer register is ready to be connected', detail: 'No customer records are loaded. The next integration should add verified organisations, contacts, consent, communication history and relationship ownership.', icon: Handshake },
  projects: { title: 'Project portfolio is ready to be connected', detail: 'No projects are recorded. Future project records should track scope, owner, milestones, delivery status, risks and supporting documents.', icon: FolderKanban },
  operations: { title: 'Operations register is ready to be connected', detail: 'No operational records are loaded. Planned controls include service delivery, sites, incidents, work orders, schedules and service-level tracking.', icon: ClipboardList },
  finance: { title: 'Finance workspace is ready to be connected', detail: 'No financial records are loaded. Planned controls include budgets, quotations, invoices, expenses, cash flow and management reporting.', icon: CircleDollarSign },
  people: { title: 'People and asset registers are ready to be connected', detail: 'No employee, contractor, equipment or asset records are loaded. Sensitive personnel and asset data must use role-based access and audit trails.', icon: Users },
  compliance: { title: 'Compliance register is ready to be connected', detail: 'No certificates or compliance evidence have been verified here. Track requirements, responsible owners, expiry dates and evidence only after secure document storage is available.', icon: ShieldCheck },
};

function Metric({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Building2 }) {
  return <article className="rounded-2xl border border-white/10 bg-slate-900/60 p-4">
    <div className="flex items-center justify-between gap-3"><p className="text-xs font-medium text-slate-400">{label}</p><Icon className="h-4 w-4 text-cyan-200" /></div>
    <p className="mt-3 text-2xl font-semibold text-white">{value}</p><p className="mt-1 text-xs text-slate-500">{note}</p>
  </article>;
}

export default function BusinessManagementWorkspace() {
  const [section, setSection] = useState<Section>('overview');
  const active = navigation.find(item => item.id === section)!;
  return <section className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8" data-testid="business-management-workspace">
    <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">RyanAI / Uncle Security Services</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">Business Management</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">One management workspace for the company’s security, technology and digital services operations.</p>
      </div>
      <a href="https://za.linkedin.com/company/uncle-security-services" target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-2 rounded-xl border border-cyan-300/20 bg-cyan-300/[0.06] px-4 py-2.5 text-sm font-semibold text-cyan-100 hover:bg-cyan-300/10">Company LinkedIn <ExternalLink className="h-4 w-4" /></a>
    </header>

    <div className="rounded-2xl border border-cyan-300/15 bg-gradient-to-br from-cyan-300/[0.08] to-slate-900/70 p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div><p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-cyan-200/80">Company profile</p>
          <h2 className="mt-2 text-xl font-semibold text-white">RMN Ganyane (Pty) Ltd</h2>
          <p className="mt-1 text-sm text-slate-300">Trading as Uncle Security Services · South Africa</p>
        </div>
        <span className="inline-flex w-fit items-center gap-2 rounded-full border border-amber-300/20 bg-amber-300/5 px-3 py-1.5 text-xs text-amber-100"><Activity className="h-3.5 w-3.5" /> Management setup</span>
      </div>
      <p className="mt-4 max-w-4xl text-sm leading-6 text-slate-300">A multi-disciplinary business focused on security services, system development and programming, artificial intelligence, Internet of Things and cybersecurity.</p>
    </div>

    <nav aria-label="Business management sections" className="flex gap-2 overflow-x-auto pb-1">
      {navigation.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setSection(id)} aria-current={section === id ? 'page' : undefined} className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${section === id ? 'border-cyan-300/30 bg-cyan-300/10 text-cyan-100' : 'border-white/10 bg-slate-900/50 text-slate-400 hover:text-slate-100'}`}><Icon className="h-4 w-4" />{label}</button>)}
    </nav>

    {section === 'overview' ? <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Customers" value="0" note="No records connected" icon={Handshake} />
        <Metric label="Active projects" value="0" note="No records connected" icon={FolderKanban} />
        <Metric label="Open work items" value="0" note="No records connected" icon={ClipboardList} />
        <Metric label="Verified compliance items" value="0" note="Evidence not yet loaded" icon={CheckCircle2} />
      </div>
      <section className="space-y-3"><div className="flex items-center gap-2"><BriefcaseBusiness className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Business service lines</h2></div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{services.map(({ title, detail, icon: Icon }) => <article key={title} className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><Icon className="h-5 w-5 text-cyan-200" /><h3 className="mt-3 text-sm font-semibold text-white">{title}</h3><p className="mt-2 text-xs leading-5 text-slate-400">{detail}</p></article>)}</div>
      </section>
      <section className="grid gap-3 md:grid-cols-2">
        <article className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><div className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Management priorities</h2></div><ul className="mt-4 space-y-3 text-sm text-slate-300"><li className="flex gap-2"><span className="text-cyan-200">01</span> Establish the customer and supplier registers.</li><li className="flex gap-2"><span className="text-cyan-200">02</span> Track projects, service delivery and operational work.</li><li className="flex gap-2"><span className="text-cyan-200">03</span> Connect finance, people and asset records securely.</li><li className="flex gap-2"><span className="text-cyan-200">04</span> Verify compliance evidence and renewal dates.</li></ul></article>
        <article className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"><div className="flex items-center gap-2"><ChartNoAxesCombined className="h-5 w-5 text-cyan-200" /><h2 className="font-semibold text-white">Company profile links</h2></div><p className="mt-3 text-sm leading-6 text-slate-400">The LinkedIn company profile was located. A Facebook page has not yet been confidently matched to this legal entity, so no Facebook link is published here.</p><a href="https://za.linkedin.com/company/uncle-security-services" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-cyan-200 hover:text-cyan-100">Open LinkedIn profile <ExternalLink className="h-4 w-4" /></a></article>
      </section>
    </> : <section className="rounded-2xl border border-white/10 bg-slate-900/50 p-6 sm:p-8">
      {(() => { const EmptyIcon = emptyStates[section].icon; return <><div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-300/20 bg-cyan-300/[0.06]"><EmptyIcon className="h-5 w-5 text-cyan-200" /></div><h2 className="mt-4 text-lg font-semibold text-white">{emptyStates[section].title}</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">{emptyStates[section].detail}</p><p className="mt-5 inline-flex items-center gap-2 rounded-lg border border-amber-300/15 bg-amber-300/[0.04] px-3 py-2 text-xs text-amber-100"><Plus className="h-3.5 w-3.5" /> Data integration required before records can be created</p></>; })()}
    </section>}

    <p className="rounded-xl border border-amber-300/15 bg-amber-300/[0.04] p-4 text-xs leading-5 text-amber-100/80">Foundation stage: this workspace currently displays the company profile and management structure only. Customer, project, finance, personnel, asset and compliance records are not connected or persisted. Do not treat the zero values as business performance figures.</p>
  </section>;
}
