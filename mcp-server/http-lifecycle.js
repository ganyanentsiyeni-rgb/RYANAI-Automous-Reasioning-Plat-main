export const MCP_HTTP_SHUTDOWN_GRACE_MS = 25_000;

/**
 * Stop accepting requests, reap idle keep-alive sockets, then force-close
 * remaining HTTP connections only after the bounded grace period.
 */
export function beginHttpShutdown(server, {
  graceMs = MCP_HTTP_SHUTDOWN_GRACE_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onError = () => {},
} = {}) {
  if (!Number.isFinite(graceMs) || graceMs < 1) {
    throw new RangeError('graceMs must be a positive finite number.');
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimer(timer);
      resolve(result);
    };

    server.close((error) => {
      if (error) onError(error);
      finish({ forced: false, error: error || null });
    });
    server.closeIdleConnections?.();

    timer = setTimer(() => {
      if (settled) return;
      server.closeAllConnections?.();
      finish({ forced: true, error: null });
    }, graceMs);
    timer?.unref?.();
  });
}
