export type RyanAIRuntimeRole = 'api' | 'comms';

/** Resolve the process role explicitly; unknown values fail closed. */
export function resolveRyanAIRuntimeRole(value: string | undefined): RyanAIRuntimeRole {
  if (value === undefined || value.trim() === '' || value === 'api') return 'api';
  if (value === 'comms') return 'comms';
  throw new Error('RYANAI_SERVICE_ROLE must be either api or comms.');
}

export function shouldRunApiBackgroundWorkers(role: RyanAIRuntimeRole): boolean {
  return role === 'api';
}
