import { useEffect, useState } from 'react';
import {
  getRyanAiCollaborationEvents,
  getRyanAiUiContext,
  subscribeRyanAiCollaborationEvents,
  subscribeRyanAiUiContext,
  type RyanAiCollaborationEvent,
  type RyanAiUiContext,
} from '@/lib/uiAwareness';

export function useRyanAiUiAwareness() {
  const [context, setContext] = useState<RyanAiUiContext>(() => getRyanAiUiContext());
  const [collaborationEvents, setCollaborationEvents] = useState<RyanAiCollaborationEvent[]>(
    () => getRyanAiCollaborationEvents(),
  );

  useEffect(() => {
    const unsubscribeContext = subscribeRyanAiUiContext(setContext);
    const unsubscribeCollaboration = subscribeRyanAiCollaborationEvents(setCollaborationEvents);
    setContext(getRyanAiUiContext());
    setCollaborationEvents(getRyanAiCollaborationEvents());
    return () => {
      unsubscribeContext();
      unsubscribeCollaboration();
    };
  }, []);

  return { context, collaborationEvents };
}
