export const SUPPORTED_REASONING_PROVIDERS = Object.freeze([
  'openai',
  'deepseek',
  'anthropic',
  'openrouter',
  'nvidia',
  'qwen',
  'xai',
  'ollama',
  'gigachat',
  'orca',
  'ezkielyna',
]);

/**
 * MCP is a protocol client only. Provider credentials, endpoint selection,
 * model allowlists, Gen-X authorization and provider invocation remain in API.
 */
export async function routeReasoning(prompt, providerId = 'openai', model, options = {}) {
  const env = options.env || process.env;
  const delegatedToken = options.delegatedToken || '';
  const serviceToken = env.RYANAI_MCP_SERVICE_TOKEN || '';
  if (typeof delegatedToken !== 'string' || !delegatedToken) {
    throw new Error('An API-issued delegated identity is required for provider reasoning.');
  }
  if (typeof serviceToken !== 'string' || serviceToken.length < 32) {
    throw new Error('RyanAI MCP service authentication is not configured.');
  }
  if (providerId === 'orca' && options.securityResearchMode !== true) {
    throw new Error('OrcaCyber requires explicit securityResearchMode intent.');
  }
  if (!SUPPORTED_REASONING_PROVIDERS.includes(providerId)) {
    throw new Error('Unsupported provider selection.');
  }
  if (typeof model !== 'string' || !model.trim() || model.length > 200) {
    throw new Error('An explicit allowlisted provider model is required.');
  }
  const normalizedPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!normalizedPrompt || normalizedPrompt.length > 20000) {
    throw new Error('Prompt must contain 1–20,000 characters.');
  }
  const responseFormat = options.responseFormat || 'text';
  const hostedTools = options.hostedTools;
  if (hostedTools !== undefined && (!Array.isArray(hostedTools) || hostedTools.length !== 1 || hostedTools[0] !== 'web_search')) {
    throw new Error('hostedTools must contain only the supported web_search capability.');
  }
  if (hostedTools?.length && (providerId !== 'openai' || model.trim() !== 'gpt-6.3-astra')) {
    throw new Error('Hosted tools are supported only for the OpenAI GPT-6.3 Astra model.');
  }
  if (!['text', 'json_object'].includes(responseFormat)) {
    throw new Error('responseFormat must be text or json_object.');
  }

  let base;
  try {
    base = new URL(env.RYANAI_API_BASE_URL || 'http://127.0.0.1:3000');
  } catch {
    throw new Error('RyanAI API base URL is invalid.');
  }
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]', 'api'].includes(base.hostname.toLowerCase());
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash
    || (base.protocol !== 'https:' && !loopback)) {
    throw new Error('Remote RyanAI API endpoints must use HTTPS and a clean origin.');
  }

  const fetchImpl = options.fetch || fetch;
  if (hostedTools?.length) {
    const authorization = await fetchImpl(new URL('/api/internal/mcp/authorize', base), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + delegatedToken,
        'x-ryanai-service-token': serviceToken,
      },
      body: JSON.stringify({ scope: 'openai_web_search' }),
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(5000)])
        : AbortSignal.timeout(5000),
    });
    if (!authorization.ok) throw new Error('Gen-X denied the delegated OpenAI hosted web-search capability.');
    const authorizationResult = await authorization.json();
    let delegatedSubject;
    try {
      const tokenParts = delegatedToken.split('.');
      if (tokenParts.length !== 3) throw new Error('invalid token shape');
      const delegatedClaims = JSON.parse(Buffer.from(tokenParts[1], 'base64url').toString('utf8'));
      if (typeof delegatedClaims?.sub !== 'string' || !delegatedClaims.sub) throw new Error('missing delegated subject');
      delegatedSubject = delegatedClaims.sub;
    } catch {
      throw new Error('The delegated identity cannot be bound to the hosted web-search authorization.');
    }
    if (authorizationResult?.allowed !== true || authorizationResult?.scope !== 'openai_web_search'
        || authorizationResult?.principalId !== delegatedSubject) {
      throw new Error('RyanAI API did not confirm the delegated OpenAI hosted web-search capability for this identity.');
    }
  }

  const endpoint = new URL('/api/internal/mcp/reasoning', base);
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + delegatedToken,
      'x-ryanai-service-token': serviceToken,
      ...((providerId === 'gigachat' || providerId === 'ezkielyna') && options.evaluationMode === true ? { 'x-ryanai-eval-mode': 'true' } : {}),
      ...(providerId === 'orca' && options.securityResearchMode === true ? { 'x-ryanai-security-research-mode': 'true' } : {}),
    },
    body: JSON.stringify({
      providerId,
      model: model.trim(),
      prompt: normalizedPrompt,
      responseFormat,
      ...(hostedTools?.length ? { hostedTools } : {}),
    }),
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(60_000)])
      : AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const status = response.status;
    if (status === 401) throw new Error('RyanAI API rejected the delegated identity.');
    if (status === 403) throw new Error('Gen-X denied this provider request.');
    if (status === 429 || status === 503) throw new Error('RyanAI provider gateway is unavailable or rate limited.');
    throw new Error('RyanAI provider gateway returned HTTP ' + status + '.');
  }
  const payload = await response.json();
  if (payload?.success !== true || typeof payload.response !== 'string' || !payload.response.trim()
    || payload.providerId !== providerId || payload.model !== model.trim()) {
    throw new Error('RyanAI provider gateway returned an invalid response.');
  }
  return {
    mode: 'gateway',
    provider: payload.providerId,
    model: payload.model,
    response: payload.response,
    usage: payload.usage ?? null,
    ...(Array.isArray(payload.citations) ? { citations: payload.citations } : {}),
    responseFormat,
  };
}
