const MAX_PROMPT_CHARS = 32_000;
const MAX_OUTPUT_CHARS = 32_000;
const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_TIMEOUT_MS = 120_000;

function localEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('OpenFrogNano evaluation endpoint is invalid.'); }
  const host = url.hostname.toLowerCase();
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(host);
  const dockerLocal = ['ollama', 'host.docker.internal'].includes(host) && url.port === '11434';
  if (url.protocol !== 'http:' || (!loopback && !dockerLocal) || url.username || url.password ||
      url.search || url.hash || !['', '/', '/v1', '/v1/'].includes(url.pathname)) {
    throw new Error('OpenFrogNano evaluation is restricted to a local Ollama-compatible endpoint.');
  }
  return url.origin + (url.pathname.replace(/\/$/, '') || '/v1');
}

/**
 * Evaluation-only text inference. It cannot execute tools, modify a workspace,
 * access RyanAI credentials, or authorize/submit a patch. No model is downloaded.
 */
export async function runOpenFrogNanoEvaluation(options = {}, dependencies = {}) {
  const env = options.env ?? process.env;
  if (env.RYANAI_OPENFROGNANO_EVAL_ENABLED !== 'true') {
    throw new Error('OpenFrogNano evaluation is disabled; explicit opt-in is required.');
  }
  const model = env.RYANAI_OPENFROGNANO_MODEL?.trim();
  const allowed = (env.RYANAI_OPENFROGNANO_MODEL_ALLOWLIST ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!model || !allowed.includes(model)) {
    throw new Error('An exact OpenFrogNano model identifier in the evaluation allowlist is required.');
  }
  const endpoint = localEndpoint(env.RYANAI_OPENFROGNANO_ENDPOINT ?? 'http://127.0.0.1:11434/v1');
  const prompt = options.prompt;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT_CHARS) {
    throw new Error('Evaluation prompt must be non-empty and no longer than 32000 characters.');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error('Evaluation timeout must be between 1000 and 120000 milliseconds.');
  }
  const fetchImpl = dependencies.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(endpoint.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You are an evaluation-only coding assistant. Return a proposed answer as text. You have no tools, no execution access, and no authority to approve or apply changes.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
      }),
    });
    if (!response.ok) throw new Error('Local OpenFrogNano inference endpoint returned HTTP ' + response.status + '.');
    const payload = await response.json();
    const actualModel = typeof payload?.model === 'string' ? payload.model : '';
    const content = payload?.choices?.[0]?.message?.content;
    if (actualModel && actualModel !== model) throw new Error('Local inference returned a different model identity than the pinned evaluation model.');
    if (typeof content !== 'string' || !content.trim() || content.length > MAX_OUTPUT_CHARS) {
      throw new Error('Local inference returned an empty or oversized evaluation response.');
    }
    return Object.freeze({
      status: 'evaluation_response',
      model,
      response: content,
      usage: payload.usage && typeof payload.usage === 'object' ? payload.usage : null,
      toolExecution: false,
      workspaceMutation: false,
      authorization: false,
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error('OpenFrogNano local inference timed out.');
    if (error instanceof Error && error.message.startsWith('Local inference') || error instanceof Error && error.message.startsWith('Local OpenFrogNano')) throw error;
    throw new Error('OpenFrogNano local inference failed; no provider fallback was attempted.');
  } finally {
    clearTimeout(timer);
  }
}

export const openFrogNanoEvaluationPolicy = Object.freeze({
  enabledByDefault: false,
  localEndpointOnly: true,
  networkFallback: false,
  toolExecution: false,
  workspaceMutation: false,
  authorization: false,
  modelDownloadAtStartup: false,
  maxPromptChars: MAX_PROMPT_CHARS,
  maxOutputChars: MAX_OUTPUT_CHARS,
  maxTimeoutMs: MAX_TIMEOUT_MS,
});
