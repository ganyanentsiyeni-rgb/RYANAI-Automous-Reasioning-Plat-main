import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeConfiguredBrainRoles, probeConfiguredProviders, PROVIDER_HEALTH_CHALLENGE } from './providerHealth.js';

describe('registered provider health probes', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('probes configured providers with the selected allowlisted model and no fallback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ models: [{ name: 'local-test-model' }] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    vi.stubEnv('OPENAI_API_KEY', 'test-openai-key');
    vi.stubEnv('OPENAI_MODEL_ALLOWLIST', 'gpt-4o-mini');
    vi.stubEnv('NVIDIA_API_KEY', 'test-nvidia-key');
    vi.stubEnv('NVIDIA_MODEL_ALLOWLIST', 'nvidia-test-model');
    vi.stubEnv('QWEN_API_KEY', 'test-qwen-key');
    vi.stubEnv('QWEN_MODEL_ALLOWLIST', 'qwen-test-model');
    vi.stubEnv('OLLAMA_MODEL_ALLOWLIST', 'local-test-model');
    vi.stubEnv('GIGACHAT_AUTH_KEY', 'test-gigachat-auth');
    vi.stubEnv('GIGACHAT_MODEL_ALLOWLIST', 'GigaChat');
    vi.stubEnv('GIGACHAT_EVAL_APPROVED', 'true');
    vi.stubEnv('EZKIELYNA_API_KEY', 'test-ezkielyna-key');
    vi.stubEnv('EZKIELYNA_MODEL_ALLOWLIST', 'glm-5.3');
    vi.stubEnv('EZKIELYNA_EVAL_APPROVED', 'true');
    const invoke = vi.fn(async (_request: { providerId: string; model: string; prompt: string }, signal: AbortSignal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      return { response: PROVIDER_HEALTH_CHALLENGE };
    });

    const results = await probeConfiguredProviders(process.env, invoke);

    expect(results.map((item) => item.providerId)).toContain('openai');
    expect(results.map((item) => item.providerId)).toContain('nvidia');
    expect(results.map((item) => item.providerId)).toContain('qwen');
    expect(results.map((item) => item.providerId)).toContain('ollama');
    expect(results.map((item) => item.providerId)).toContain('gigachat');
    expect(results.map((item) => item.providerId)).toContain('ezkielyna');
    expect(results.filter((item) => item.status === 'HEALTHY')).toHaveLength(6);
    expect(invoke).toHaveBeenCalledTimes(6);
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      providerId: 'nvidia', model: 'nvidia-test-model',
      prompt: expect.stringContaining(PROVIDER_HEALTH_CHALLENGE),
    }), expect.any(AbortSignal));
  });

  it('blocks Ezkielyna health probes without explicit evaluation approval and outside development', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const baseEnv = {
      EZKIELYNA_API_KEY: 'test-ezkielyna-key',
      EZKIELYNA_MODEL_ALLOWLIST: 'glm-5.3',
    };
    const unapproved = await probeConfiguredProviders(baseEnv, invoke, ['ezkielyna']);
    expect(unapproved[0]).toMatchObject({
      providerId: 'ezkielyna', status: 'DEGRADED',
      lastError: expect.stringContaining('evaluation-only policy'),
    });
    expect(invoke).not.toHaveBeenCalled();

    for (const environment of [
      { NODE_ENV: 'staging' },
      { NODE_ENV: 'production' },
      { NODE_ENV: 'development', RYANAI_ENV: 'staging' },
      { NODE_ENV: 'development', RYANAI_ENV: 'production' },
    ]) {
      const blocked = await probeConfiguredProviders({
        ...baseEnv, EZKIELYNA_EVAL_APPROVED: 'true', ...environment,
      }, invoke, ['ezkielyna']);
      expect(blocked[0]).toMatchObject({
        providerId: 'ezkielyna', status: 'DEGRADED',
        lastError: expect.stringContaining('evaluation-only policy'),
      });
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it('can restrict direct probes to an explicit provider subset', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ models: [{ name: 'ollama-test-model' }] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredProviders({
      OPENAI_API_KEY: 'openai-test', OPENAI_MODEL_ALLOWLIST: 'gpt-4o-mini',
      NVIDIA_API_KEY: 'nvidia-test', NVIDIA_MODEL_ALLOWLIST: 'nvidia-test-model',
      QWEN_API_KEY: 'qwen-test', QWEN_MODEL_ALLOWLIST: 'qwen-test-model',
      OLLAMA_MODEL_ALLOWLIST: 'ollama-test-model',
      GIGACHAT_AUTH_KEY: 'gigachat-test', GIGACHAT_MODEL_ALLOWLIST: 'GigaChat',
      GIGACHAT_EVAL_APPROVED: 'true',
      EZKIELYNA_API_KEY: 'test-ezkielyna-key', EZKIELYNA_MODEL_ALLOWLIST: 'glm-5.3', EZKIELYNA_EVAL_APPROVED: 'true',
      ORCAROUTER_API_KEY: 'test-orca', ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
      ORCA_SECURITY_RESEARCH_APPROVED: 'true', NODE_ENV: 'development',
      DEEPSEEK_API_KEY: 'must-not-be-probed', DEEPSEEK_MODEL_ALLOWLIST: 'deepseek-test-model',
      ANTHROPIC_API_KEY: 'must-not-be-probed', ANTHROPIC_MODEL_ALLOWLIST: 'claude-test-model',
    }, invoke, ['nvidia', 'qwen', 'ollama', 'gigachat', 'ezkielyna', 'openai']);

    expect(results.map((item) => item.providerId)).toEqual(['openai', 'nvidia', 'qwen', 'ollama', 'gigachat', 'ezkielyna']);
    expect(invoke).toHaveBeenCalledTimes(6);
    expect(results.some((item) => item.providerId === 'deepseek' || item.providerId === 'anthropic')).toBe(false);
  });

  it('checks Ollama reachability and the local model list before inference', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [{ name: 'qwen3:8b' }, { name: 'llama3.2:3b' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));

    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
    }, invoke, ['ollama']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://127.0.0.1:11434/api/tags');
    expect(results[0]).toMatchObject({
      providerId: 'ollama', status: 'HEALTHY', model: 'qwen3:8b',
      endpointReachable: true, modelCount: 2, modelAvailable: true,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ providerId: 'ollama', model: 'qwen3:8b' }),
      expect.any(AbortSignal),
    );
  });

  it('accepts an untagged Ollama model when the inventory reports its :latest tag', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [{ name: 'llama3.2:latest' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      OLLAMA_MODEL_ALLOWLIST: 'llama3.2',
    }, invoke, ['ollama']);
    expect(results[0]).toMatchObject({
      providerId: 'ollama', status: 'HEALTHY', model: 'llama3.2',
      endpointReachable: true, modelAvailable: true,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ providerId: 'ollama', model: 'llama3.2' }),
      expect.any(AbortSignal),
    );
  });

  it('probes an unauthenticated Ollama Docker Compose service alias', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [{ name: 'qwen3:8b' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));

    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'http://ollama:11434/v1',
      OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
    }, invoke, ['ollama']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://ollama:11434/api/tags');
    expect(results[0]).toMatchObject({
      providerId: 'ollama', status: 'HEALTHY', model: 'qwen3:8b',
      endpointReachable: true, modelCount: 1, modelAvailable: true,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ providerId: 'ollama', model: 'qwen3:8b' }),
      expect.any(AbortSignal),
    );
  });

  it('sends OLLAMA_AUTH_TOKEN when checking a remote Ollama model inventory', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'https://ollama.example/v1', OLLAMA_AUTH_TOKEN: 'private-ollama-token',
      OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
    }, invoke, ['ollama']);
    expect(fetchMock).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
      headers: { authorization: 'Bearer private-ollama-token' },
    }));
    expect(results[0]).toMatchObject({ providerId: 'ollama', status: 'HEALTHY', modelAvailable: true });
  });

  it('does not probe remote Ollama without its required authentication token', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'https://ollama.example/v1', OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
    }, vi.fn(), ['ollama']);
    expect(results[0]).toMatchObject({ providerId: 'ollama', status: 'UNCONFIGURED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports reachable Ollama without an allowlisted model without attempting inference', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [{ name: 'qwen3:8b' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const invoke = vi.fn();

    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
    }, invoke, ['ollama']);

    expect(results[0]).toMatchObject({
      providerId: 'ollama', status: 'UNCONFIGURED',
      endpointReachable: true, modelCount: 1, modelAvailable: null,
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reports an unavailable allowlisted Ollama model without attempting inference', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [{ name: 'llama3.2:3b' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const invoke = vi.fn();

    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
    }, invoke, ['ollama']);

    expect(results[0]).toMatchObject({
      providerId: 'ollama', status: 'DEGRADED',
      endpointReachable: true, modelCount: 1, modelAvailable: false,
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reports Ollama unreachable without leaking the configured endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED http://private-host:11434/api/tags')));
    const invoke = vi.fn();

    const results = await probeConfiguredProviders({
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
    }, invoke, ['ollama']);

    expect(results[0]).toMatchObject({ providerId: 'ollama', status: 'DEGRADED' });
    expect(results[0]).not.toHaveProperty('endpointReachable');
    expect(JSON.stringify(results)).not.toContain('private-host');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('does not send inference requests for unconfigured providers while checking Ollama reachability', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ models: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const invoke = vi.fn();
    const results = await probeConfiguredProviders({}, invoke, ['openai', 'nvidia', 'qwen', 'ollama']);
    expect(results.every((item) => item.status === 'UNCONFIGURED')).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('marks unexpected responses and provider exceptions as degraded', async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ response: 'not the challenge' })
      .mockRejectedValueOnce(new Error('provider timeout'));
    const results = await probeConfiguredProviders({
      OPENAI_API_KEY: 'test-openai-key',
      OPENAI_MODEL_ALLOWLIST: 'gpt-4o-mini',
      NVIDIA_API_KEY: 'test-nvidia-key',
      NVIDIA_MODEL_ALLOWLIST: 'nvidia-test-model',
    }, invoke, ['openai', 'nvidia']);
    const openai = results.find((item) => item.providerId === 'openai');
    const nvidia = results.find((item) => item.providerId === 'nvidia');
    expect(openai).toMatchObject({ status: 'DEGRADED', lastError: 'Provider returned an unexpected probe response.' });
    expect(nvidia).toMatchObject({ status: 'DEGRADED', lastError: 'Provider inference timed out.' });
  });

  it('never exposes endpoint URLs, credentials, or raw transport errors', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error(
      'fetch failed for https://private.example/v1/chat/completions?token=secret with socket ECONNRESET',
    ));
    const results = await probeConfiguredProviders({
      OPENAI_API_KEY: 'do-not-leak-this-key',
      OPENAI_MODEL_ALLOWLIST: 'gpt-4o-mini',
    }, invoke, ['openai']);
    const openai = results.find((item) => item.providerId === 'openai');
    expect(openai?.status).toBe('DEGRADED');
    expect(openai?.lastError).toBe('Provider inference probe failed.');
    expect(JSON.stringify(results)).not.toContain('private.example');
    expect(JSON.stringify(results)).not.toContain('do-not-leak-this-key');
  });
  it('returns at the hard deadline when an adapter ignores abort signals', async () => {
    vi.useFakeTimers();
    const invoke = vi.fn((_request: { providerId: string; model: string; prompt: string }, _signal: AbortSignal) =>
      new Promise<{ response: string }>(() => undefined),
    );
    const pending = probeConfiguredProviders({
      OPENAI_API_KEY: 'test-openai-key',
      OPENAI_MODEL_ALLOWLIST: 'gpt-4o-mini',
    }, invoke, ['openai']);

    await vi.advanceTimersByTimeAsync(20_000);
    const results = await pending;
    const openai = results.find((item) => item.providerId === 'openai');

    expect(openai).toMatchObject({
      status: 'DEGRADED',
      lastError: 'Provider inference timed out.',
      latencyMs: 20_000,
    });
    expect(invoke.mock.calls[0]?.[1].aborted).toBe(true);
  });


  it('probes all eleven registered providers independently when configured', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [{ name: 'ollama-test-model' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const env = {
      OPENAI_API_KEY: 'test-openai', OPENAI_MODEL_ALLOWLIST: 'gpt-4o-mini',
      DEEPSEEK_API_KEY: 'test-deepseek', DEEPSEEK_MODEL_ALLOWLIST: 'deepseek-test',
      ANTHROPIC_API_KEY: 'test-anthropic', ANTHROPIC_MODEL_ALLOWLIST: 'claude-test',
      OPENROUTER_API_KEY: 'test-openrouter', OPENROUTER_MODEL_ALLOWLIST: 'openai/gpt-test',
      NVIDIA_API_KEY: 'test-nvidia', NVIDIA_MODEL_ALLOWLIST: 'nvidia-test',
      QWEN_API_KEY: 'test-qwen', QWEN_MODEL_ALLOWLIST: 'qwen-test',
      GROK_API_KEY: 'test-xai', GROK_MODEL_ALLOWLIST: 'grok-test',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1', OLLAMA_MODEL_ALLOWLIST: 'ollama-test-model',
      GIGACHAT_AUTH_KEY: 'test-gigachat', GIGACHAT_MODEL_ALLOWLIST: 'GigaChat',
      GIGACHAT_EVAL_APPROVED: 'true',
      EZKIELYNA_API_KEY: 'test-ezkielyna', EZKIELYNA_MODEL_ALLOWLIST: 'glm-5.3',
      EZKIELYNA_EVAL_APPROVED: 'true',
      ORCAROUTER_API_KEY: 'test-orca', ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
      ORCA_SECURITY_RESEARCH_APPROVED: 'true', NODE_ENV: 'development',
    };
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredProviders(env, invoke);

    expect(results.map((item) => item.providerId)).toEqual([
      'openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'ezkielyna', 'orca',
    ]);
    expect(results.every((item) => item.status === 'HEALTHY')).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(11);
  });


  it('probes the exact provider and model selected by each runtime brain', async () => {
    const env = {
      PRIMARY_REASONING_PROVIDER: 'nvidia',
      NVIDIA_API_KEY: 'nvidia-secret',
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1',
      PRIMARY_REASONING_MODEL: 'nvidia-selected-model',
      NVIDIA_MODEL_ALLOWLIST: 'nvidia-selected-model,nvidia-other-model',
      SECONDARY_REASONING_PROVIDER: 'qwen',
      QWEN_API_KEY: 'qwen-secret',
      QWEN_API_ENDPOINT: 'https://api.together.xyz/v1',
      SECONDARY_REASONING_MODEL: 'qwen-selected-model',
      QWEN_MODEL_ALLOWLIST: 'qwen-selected-model',
      LOGIC_REASONING_PROVIDER: 'logic',
      OPENAI_API_KEY: 'openai-secret',
      LOGIC_API_ENDPOINT: 'https://api.openai.com/v1',
      LOGIC_REASONING_MODEL: 'logic-selected-model',
      OPENAI_MODEL_ALLOWLIST: 'logic-selected-model',
    };
    const invoke = vi.fn(async (_request: { providerId: string; model: string }, _signal: AbortSignal) => ({
      response: PROVIDER_HEALTH_CHALLENGE,
    }));

    const results = await probeConfiguredBrainRoles(env, invoke);

    expect(results).toMatchObject([
      { brain: 'primary', providerId: 'nvidia', model: 'nvidia-selected-model', status: 'HEALTHY' },
      { brain: 'secondary', providerId: 'qwen', model: 'qwen-selected-model', status: 'HEALTHY' },
      { brain: 'logic', providerId: 'openai', model: 'logic-selected-model', status: 'HEALTHY' },
    ]);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'nvidia', model: 'nvidia-selected-model' }), expect.any(AbortSignal));
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'qwen', model: 'qwen-selected-model' }), expect.any(AbortSignal));
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'openai', model: 'logic-selected-model' }), expect.any(AbortSignal));
    expect(JSON.stringify(results)).not.toContain('secret');
  });

  it('accepts equivalent endpoint paths with a trailing slash', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredBrainRoles({
      PRIMARY_REASONING_PROVIDER: 'nvidia',
      NVIDIA_API_KEY: 'test-key',
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1/',
      PRIMARY_REASONING_MODEL: 'approved-model',
      NVIDIA_MODEL_ALLOWLIST: 'approved-model',
    }, invoke);
    expect(results[0]).toMatchObject({ brain: 'primary', providerId: 'nvidia', model: 'approved-model', status: 'HEALTHY' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('marks a selected brain degraded when its runtime model is outside the provider allowlist', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredBrainRoles({
      PRIMARY_REASONING_PROVIDER: 'nvidia',
      NVIDIA_API_KEY: 'nvidia-secret',
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1',
      PRIMARY_REASONING_MODEL: 'not-allowlisted-model',
      NVIDIA_MODEL_ALLOWLIST: 'approved-model',
    }, invoke);
    expect(results[0]).toMatchObject({
      brain: 'primary', providerId: 'nvidia', model: 'not-allowlisted-model',
      status: 'DEGRADED',
      lastError: 'The selected runtime model is not in the provider registry allowlist.',
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('uses the selected provider endpoint consistently for its exact brain health probe', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredBrainRoles({
      PRIMARY_REASONING_PROVIDER: 'nvidia',
      NVIDIA_API_KEY: 'nvidia-secret',
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1',
      PRIMARY_REASONING_MODEL: 'approved-model',
      NVIDIA_MODEL_ALLOWLIST: 'approved-model',
    }, invoke);
    expect(results[0]).toMatchObject({
      brain: 'primary', providerId: 'nvidia', model: 'approved-model', status: 'HEALTHY',
      lastError: null,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ providerId: 'nvidia', model: 'approved-model' }),
      expect.any(AbortSignal),
    );
    expect(JSON.stringify(results)).not.toContain('nvidia-secret');
  });


  it('never probes OrcaCyber without approval or from staging/production', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredProviders({
      NODE_ENV: 'production',
      ORCAROUTER_API_KEY: 'orca-test',
      ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
      ORCA_SECURITY_RESEARCH_APPROVED: 'true',
    }, invoke, ['orca']);
    expect(results[0]).toMatchObject({
      providerId: 'orca',
      status: 'DEGRADED',
      lastError: expect.stringContaining('not approved'),
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('never probes GigaChat in staging or production even when evaluation approval is set', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    const results = await probeConfiguredProviders({
      NODE_ENV: 'production',
      GIGACHAT_AUTH_KEY: 'gigachat-test',
      GIGACHAT_MODEL_ALLOWLIST: 'GigaChat',
      GIGACHAT_EVAL_APPROVED: 'true',
    }, invoke, ['gigachat']);
    expect(results[0]).toMatchObject({
      providerId: 'gigachat',
      status: 'DEGRADED',
      lastError: expect.stringContaining('evaluation-only policy'),
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('blocks OrcaCyber and GigaChat health probes when RYANAI_ENV is staging or production', async () => {
    const invoke = vi.fn(async () => ({ response: PROVIDER_HEALTH_CHALLENGE }));
    for (const environment of ['staging', 'production'] as const) {
      const orca = await probeConfiguredProviders({
        NODE_ENV: 'development', RYANAI_ENV: environment,
        ORCAROUTER_API_KEY: 'orca-test', ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
        ORCA_SECURITY_RESEARCH_APPROVED: 'true',
      }, invoke, ['orca']);
      expect(orca[0]).toMatchObject({ providerId: 'orca', status: 'DEGRADED' });

      const gigachat = await probeConfiguredProviders({
        NODE_ENV: 'development', RYANAI_ENV: environment,
        GIGACHAT_AUTH_KEY: 'gigachat-test', GIGACHAT_MODEL_ALLOWLIST: 'GigaChat',
        GIGACHAT_EVAL_APPROVED: 'true',
      }, invoke, ['gigachat']);
      expect(gigachat[0]).toMatchObject({ providerId: 'gigachat', status: 'DEGRADED' });
    }
    expect(invoke).not.toHaveBeenCalled();
  });

});
