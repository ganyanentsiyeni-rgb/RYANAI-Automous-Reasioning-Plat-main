import { useSyncExternalStore } from 'react';
import {
  getRyanAiCollaborationEventsSnapshot,
  getRyanAiUiContext,
  subscribeRyanAiCollaborationEventsStore,
  subscribeRyanAiUiContextStore,
} from '@/lib/uiAwareness';

export function useRyanAiUiAwareness() {
  const context = useSyncExternalStore(
    subscribeRyanAiUiContextStore,
    getRyanAiUiContext,
    getRyanAiUiContext,
  );
  const collaborationEvents = useSyncExternalStore(
    subscribeRyanAiCollaborationEventsStore,
    getRyanAiCollaborationEventsSnapshot,
    getRyanAiCollaborationEventsSnapshot,
  );

  return { context, collaborationEvents };
}
