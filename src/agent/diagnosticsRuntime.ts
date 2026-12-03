type RedisDiagnosticProbe = () => Promise<unknown>;

let redisDiagnosticProbe: RedisDiagnosticProbe | null = null;

/** Register the API's existing Redis client; never create a second connection for diagnostics. */
export function registerRedisDiagnosticProbe(probe: RedisDiagnosticProbe): void {
  redisDiagnosticProbe = probe;
}

export async function runRedisDiagnosticProbe(): Promise<unknown> {
  if (!redisDiagnosticProbe) throw new Error('REDIS_DIAGNOSTIC_PROBE_UNAVAILABLE');
  return redisDiagnosticProbe();
}
