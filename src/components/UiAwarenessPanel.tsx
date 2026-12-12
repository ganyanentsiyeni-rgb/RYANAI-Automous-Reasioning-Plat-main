import { useRyanAiUiAwareness } from '@/hooks/useRyanAiUiAwareness';

const platformLabel = {
  web: 'Web',
  desktop: 'Desktop',
  android: 'Android APK',
} as const;

const phaseLabel = {
  observation: 'Observation',
  reasoning: 'Reasoning',
  handoff: 'Handoff',
  action: 'Action',
  verification: 'Verification',
  blocker: 'Blocker',
} as const;

export default function UiAwarenessPanel({ compact = false }: { compact?: boolean }) {
  const { context, collaborationEvents } = useRyanAiUiAwareness();
  const latestEvent = collaborationEvents.at(-1);

  return (
    <section
      className={`rounded-xl border border-cyan-300/15 bg-slate-950/65 ${compact ? 'p-3' : 'p-4'}`}
      aria-label="Shared RyanAI UI awareness"
      aria-live="polite"
      data-testid="ryanai-ui-awareness"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-cyan-300">Shared UI awareness</p>
          <h2 className="mt-1 text-sm font-semibold text-white">{context.routeLabel}</h2>
        </div>
        <span className="rounded-full border border-cyan-300/20 bg-cyan-300/5 px-2.5 py-1 text-[10px] font-semibold text-cyan-100">
          {platformLabel[context.platform]}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <p className="text-[9px] uppercase tracking-wider text-slate-500">Current route</p>
          <p className="mt-1 truncate text-xs font-medium text-slate-200">{context.routePath}</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <p className="text-[9px] uppercase tracking-wider text-slate-500">Mapped controls</p>
          <p className="mt-1 text-xs font-medium text-slate-200">{context.controls.length} discovered</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <p className="text-[9px] uppercase tracking-wider text-slate-500">Layout</p>
          <p className="mt-1 text-xs font-medium capitalize text-slate-200">{context.viewport}</p>
        </div>
      </div>
      <p className="mt-3 text-[11px] leading-5 text-slate-400">
        {context.lastInteraction
          ? `Last observed UI interaction: ${context.lastInteraction.kind} · ${context.lastInteraction.label}`
          : 'Listening for UI interactions. Control labels are observed; entered field values are never collected.'}
      </p>
      <div className="mt-2 border-t border-white/10 pt-2">
        <p className="text-[9px] font-semibold uppercase tracking-wider text-violet-300">Live collaboration feed</p>
        {latestEvent ? (
          <p className="mt-1 text-[11px] leading-5 text-slate-300">
            {latestEvent.collaborator} · {phaseLabel[latestEvent.phase]}: {latestEvent.summary}
            {latestEvent.confidence === undefined ? '' : ` · ${Math.round(latestEvent.confidence * 100)}% confidence`}
          </p>
        ) : (
          <p className="mt-1 text-[11px] leading-5 text-slate-500">No verified Copilot, PA Agent or Observer reasoning events have been received in this session.</p>
        )}
      </div>
    </section>
  );
}
