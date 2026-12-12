export type RyanAiUiPlatform = 'web' | 'desktop' | 'android';
export type RyanAiUiControlKind = 'button' | 'link' | 'tab' | 'input' | 'select' | 'textarea' | 'form';
export type RyanAiUiInteractionKind = 'activate' | 'change' | 'submit';
export type RyanAiCollaborator = 'copilot' | 'pa-agent' | 'observer';
export type RyanAiCollaborationPhase = 'observation' | 'reasoning' | 'handoff' | 'action' | 'verification' | 'blocker';

export interface RyanAiUiControl {
  kind: RyanAiUiControlKind;
  label: string;
  disabled: boolean;
  destination?: string;
}
export interface RyanAiUiInteraction {
  kind: RyanAiUiInteractionKind;
  controlKind: RyanAiUiControlKind;
  label: string;
  routeId: string;
  occurredAt: string;
}
export interface RyanAiUiContext {
  routeId: string;
  routeLabel: string;
  routePath: string;
  platform: RyanAiUiPlatform;
  viewport: 'compact' | 'regular' | 'wide';
  controls: RyanAiUiControl[];
  lastInteraction: RyanAiUiInteraction | null;
  updatedAt: string;
}
export interface RyanAiCollaborationEvent {
  id: string;
  collaborator: RyanAiCollaborator;
  phase: RyanAiCollaborationPhase;
  summary: string;
  occurredAt: string;
  confidence?: number;
  evidenceRef?: string;
}
export interface RyanAiUiRouteDescriptor { id: string; label: string; path: string; }

const UI_CONTEXT_EVENT = 'ryanai:ui-context';
const UI_COLLABORATION_EVENT = 'ryanai:ui-collaboration';
const MAX_CONTROLS = 120;
const MAX_COLLABORATION_EVENTS = 30;

let currentContext: RyanAiUiContext = {
  routeId: 'unknown', routeLabel: 'Workspace', routePath: '/', platform: 'web',
  viewport: 'regular', controls: [], lastInteraction: null, updatedAt: new Date(0).toISOString(),
};
let collaborationEvents: RyanAiCollaborationEvent[] = [];

function emitContext(next: RyanAiUiContext): void {
  currentContext = next;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<RyanAiUiContext>(UI_CONTEXT_EVENT, { detail: next }));
}
function viewportFor(width: number): RyanAiUiContext['viewport'] {
  if (width < 640) return 'compact';
  if (width < 1280) return 'regular';
  return 'wide';
}
export function getRyanAiUiPlatform(userAgent?: string, tauri = false): RyanAiUiPlatform {
  if (tauri) return 'desktop';
  const agent = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (/Android/i.test(agent) && (/(?:;\s*wv\)|\bwv\b)/i.test(agent) || /Version\/4\.0/i.test(agent))) return 'android';
  return 'web';
}
export function getRyanAiUiContext(): RyanAiUiContext { return currentContext; }

function controlKind(element: HTMLElement): RyanAiUiControlKind | null {
  const tag = element.tagName.toLowerCase();
  const role = element.getAttribute('role');
  if (role === 'tab') return 'tab';
  if (tag === 'button' || role === 'button') return 'button';
  if (tag === 'a') return 'link';
  if (tag === 'select') return 'select';
  if (tag === 'textarea') return 'textarea';
  if (tag === 'input') return 'input';
  if (tag === 'form') return 'form';
  return null;
}
function controlLabel(element: HTMLElement, kind: RyanAiUiControlKind): string {
  const labelled = element.getAttribute('aria-label') || element.getAttribute('title');
  const associated = 'labels' in element
    ? Array.from((element as HTMLInputElement).labels ?? []).map((label) => label.textContent ?? '').join(' ')
    : '';
  const text = ['button', 'link', 'tab'].includes(kind) ? element.textContent ?? '' : '';
  const placeholder = 'placeholder' in element ? String((element as HTMLInputElement).placeholder ?? '') : '';
  const raw = labelled || associated || placeholder || text;
  return raw.replace(/\s+/g, ' ').trim().slice(0, 80) || `Unlabelled ${kind}`;
}
function controlDestination(element: HTMLElement): string | undefined {
  if (element.tagName.toLowerCase() !== 'a' || typeof window === 'undefined') return undefined;
  const href = (element as HTMLAnchorElement).getAttribute('href');
  if (!href) return undefined;
  try {
    const destination = new URL(href, window.location.origin);
    if (destination.origin !== window.location.origin) return undefined;
    const hashRoute = destination.hash.split('?')[0];
    return `${destination.pathname}${hashRoute}`.slice(0, 180);
  } catch { return undefined; }
}
export function scanRyanAiUiControls(root?: ParentNode): RyanAiUiControl[] {
  const source = root ?? (typeof document !== 'undefined' ? document : null);
  if (!source) return [];
  const candidates = source.querySelectorAll<HTMLElement>('button,a,[role="button"],[role="tab"],input,select,textarea,form');
  const seen = new Set<string>();
  const controls: RyanAiUiControl[] = [];
  for (const element of Array.from(candidates)) {
    if (element.closest('[hidden],[aria-hidden="true"]')) continue;
    const kind = controlKind(element);
    if (!kind) continue;
    const label = controlLabel(element, kind);
    const destination = controlDestination(element);
    const key = `${kind}|${label}|${destination ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const disabled = element.getAttribute('aria-disabled') === 'true'
      || ('disabled' in element && Boolean((element as HTMLButtonElement).disabled));
    controls.push({ kind, label, disabled, ...(destination ? { destination } : {}) });
    if (controls.length >= MAX_CONTROLS) break;
  }
  return controls;
}
export function publishRyanAiUiContext(route: RyanAiUiRouteDescriptor, platform: RyanAiUiPlatform): RyanAiUiContext {
  const width = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const next: RyanAiUiContext = {
    routeId: route.id, routeLabel: route.label, routePath: route.path, platform,
    viewport: viewportFor(width), controls: scanRyanAiUiControls(),
    lastInteraction: currentContext.lastInteraction, updatedAt: new Date().toISOString(),
  };
  emitContext(next);
  return next;
}
function describeInteraction(event: Event): RyanAiUiInteraction | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const element = target.closest<HTMLElement>('button,a,[role="button"],[role="tab"],input,select,textarea,form');
  if (!element) return null;
  const kind = controlKind(element);
  if (!kind) return null;
  return {
    kind: event.type === 'submit' ? 'submit' : event.type === 'change' ? 'change' : 'activate',
    controlKind: kind, label: controlLabel(element, kind), routeId: currentContext.routeId,
    occurredAt: new Date().toISOString(),
  };
}
export function recordRyanAiUiInteraction(event: Event): RyanAiUiContext {
  const interaction = describeInteraction(event);
  if (!interaction) return currentContext;
  const next = { ...currentContext, controls: scanRyanAiUiControls(), lastInteraction: interaction, updatedAt: new Date().toISOString() };
  emitContext(next);
  return next;
}
export function installRyanAiUiObserver(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  const onInteraction = (event: Event) => { recordRyanAiUiInteraction(event); };
  document.addEventListener('click', onInteraction, true);
  document.addEventListener('change', onInteraction, true);
  document.addEventListener('submit', onInteraction, true);
  const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => {
    const controls = scanRyanAiUiControls();
    if (JSON.stringify(controls) !== JSON.stringify(currentContext.controls)) {
      emitContext({ ...currentContext, controls, updatedAt: new Date().toISOString() });
    }
  }) : null;
  observer?.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['aria-label', 'aria-disabled', 'disabled', 'hidden', 'href', 'title'],
  });
  return () => {
    document.removeEventListener('click', onInteraction, true);
    document.removeEventListener('change', onInteraction, true);
    document.removeEventListener('submit', onInteraction, true);
    observer?.disconnect();
  };
}
export function subscribeRyanAiUiContext(listener: (context: RyanAiUiContext) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => listener((event as CustomEvent<RyanAiUiContext>).detail);
  window.addEventListener(UI_CONTEXT_EVENT, handler);
  return () => window.removeEventListener(UI_CONTEXT_EVENT, handler);
}
export function publishRyanAiCollaborationEvent(
  event: Omit<RyanAiCollaborationEvent, 'id' | 'occurredAt'> & { id?: string; occurredAt?: string },
): RyanAiCollaborationEvent {
  const normalized: RyanAiCollaborationEvent = {
    ...event,
    id: event.id ?? `${event.collaborator}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    occurredAt: event.occurredAt ?? new Date().toISOString(),
    summary: event.summary.replace(/\s+/g, ' ').trim().slice(0, 240),
    ...(event.confidence === undefined ? {} : { confidence: Math.max(0, Math.min(1, event.confidence)) }),
  };
  collaborationEvents = [...collaborationEvents, normalized].slice(-MAX_COLLABORATION_EVENTS);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<RyanAiCollaborationEvent>(UI_COLLABORATION_EVENT, { detail: normalized }));
  return normalized;
}
export function getRyanAiCollaborationEvents(): RyanAiCollaborationEvent[] { return [...collaborationEvents]; }
export function subscribeRyanAiCollaborationEvents(listener: (events: RyanAiCollaborationEvent[]) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => listener(getRyanAiCollaborationEvents());
  window.addEventListener(UI_COLLABORATION_EVENT, handler);
  return () => window.removeEventListener(UI_COLLABORATION_EVENT, handler);
}

export interface RyanAiReasoningUiContext {
  routeId: string;
  routeLabel: string;
  routePath: string;
  platform: RyanAiUiPlatform;
  viewport: RyanAiUiContext['viewport'];
  controls: RyanAiUiControl[];
  lastInteraction?: Pick<RyanAiUiInteraction, 'kind' | 'controlKind' | 'label'>;
}

/** Bounded, value-free UI metadata for an authenticated reasoning request. */
export function getRyanAiReasoningUiContext(): RyanAiReasoningUiContext {
  const context = currentContext;
  return {
    routeId: context.routeId.slice(0, 64),
    routeLabel: context.routeLabel.slice(0, 100),
    routePath: context.routePath.slice(0, 180),
    platform: context.platform,
    viewport: context.viewport,
    controls: context.controls.slice(0, 40).map((control) => ({
      kind: control.kind,
      label: control.label.slice(0, 80),
      disabled: control.disabled,
      ...(control.destination ? { destination: control.destination.slice(0, 180) } : {}),
    })),
    ...(context.lastInteraction ? {
      lastInteraction: {
        kind: context.lastInteraction.kind,
        controlKind: context.lastInteraction.controlKind,
        label: context.lastInteraction.label.slice(0, 80),
      },
    } : {}),
  };
}
