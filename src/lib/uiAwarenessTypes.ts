// Shared UI-awareness types. This module must stay free of DOM globals: it is
// imported by server-side code, which is type-checked without the DOM lib.
// Runtime UI-awareness behaviour lives in src/lib/uiAwareness.ts.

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

export interface RyanAiReasoningUiContext {
  routeId: string;
  routeLabel: string;
  routePath: string;
  platform: RyanAiUiPlatform;
  viewport: RyanAiUiContext['viewport'];
  controls: RyanAiUiControl[];
  lastInteraction?: Pick<RyanAiUiInteraction, 'kind' | 'controlKind' | 'label'>;
}
