function createAbortError() {
  const error = new Error('MCP HTTP client disconnected before the response completed.');
  error.name = 'AbortError';
  return error;
}

/**
 * Bridge Node HTTP disconnect events into an AbortSignal for the active MCP
 * exchange. A normal response close must not abort work after it has finished.
 */
export function createHttpRequestAbortSignal(request, response) {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) controller.abort(createAbortError());
  };
  const onRequestAborted = () => abort();
  const onResponseClose = () => {
    if (!response.writableEnded) abort();
  };

  if (request.aborted) abort();
  else request.once('aborted', onRequestAborted);

  if (response.destroyed && !response.writableEnded) abort();
  else response.once('close', onResponseClose);

  return {
    signal: controller.signal,
    dispose() {
      request.removeListener('aborted', onRequestAborted);
      response.removeListener('close', onResponseClose);
    },
  };
}
