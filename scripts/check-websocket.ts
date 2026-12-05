import WebSocket from 'ws';

/** Check upgrades or an exact HTTP rejection without putting credentials in URLs. */
export async function checkWebSocket(
  apiUrl: string,
  timeoutMs: number,
  options: { token?: string; expectedStatus?: number } = {},
): Promise<void> {
  let ticket: string | undefined;

  // The production WebSocket route accepts a one-time ticket, not a reusable
  // bearer token. Obtain the ticket over the authenticated HTTPS API first.
  if (options.token) {
    const ticketResponse = await fetch(new URL('/api/v1/realtime/events-ticket', apiUrl), {
      method: 'POST',
      headers: { Authorization: `Bearer ${options.token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!ticketResponse.ok) {
      throw new Error(`Expected HTTP 201 realtime ticket, received HTTP ${ticketResponse.status}`);
    }
    const payload = await ticketResponse.json() as { ticket?: unknown };
    if (typeof payload.ticket !== 'string' || !payload.ticket) {
      throw new Error('Realtime ticket response did not contain a valid one-time ticket');
    }
    ticket = payload.ticket;
  }

  const url = new URL('/ws', apiUrl);
  if (ticket) url.searchParams.set('ticket', ticket);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(url, { followRedirects: false });
    let settled = false;
    /** Settle the check once, clearing its timer and terminating the socket. */
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.terminate();
      if (error) reject(error);
      else resolve();
    };
    const timeout = setTimeout(
      () => finish(new Error(`WebSocket check timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    socket.once('open', () =>
      finish(
        options.expectedStatus
          ? new Error(
              `Expected HTTP ${options.expectedStatus}, received WebSocket upgrade`,
            )
          : undefined,
      ),
    );
    socket.once('unexpected-response', (_request, response) => {
      response.resume();
      finish(
        response.statusCode === options.expectedStatus
          ? undefined
          : new Error(
              `Expected ${options.expectedStatus ? `HTTP ${options.expectedStatus}` : 'WebSocket upgrade'}, received HTTP ${response.statusCode}`,
            ),
      );
    });
    // Keep this listener installed: terminating a pending handshake emits an error.
    socket.on('error', () => finish(new Error('WebSocket connection failed')));
  });
}
