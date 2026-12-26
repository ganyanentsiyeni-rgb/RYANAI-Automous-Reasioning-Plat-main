import { describe, expect, it } from 'vitest';
import { isLocalInferenceEndpoint, isSupportedBrainProviderSelection, resolveBrainApiKey, resolveBrainProviderConfig } from './providerConfig.js';
import { resolveProviderProbeConfig } from './providerProbeConfig.js';
import { resolveProviderRuntime } from './providerRegistry.js';

describe('independent brain provider credentials', () => {
  it('does not report cloud providers as configured without their own credentials', () => {
    const env = {
      NVIDIA_API_KEY: undefined,
      QWEN_API_KEY: undefined,
      LOGIC_API_KEY: undefined,
      OPENAI_API_KEY: undefined,
    };

    expect(resolveBrainProviderConfig('primary', env).credential).toBe(false);
    expect(resolveBrainProviderConfig('secondary', env).credential).toBe(false);
    expect(resolveBrainProviderConfig('logic', env).credential).toBe(false);
  });

  it('does not reuse a local runtime credential for explicitly configured cloud endpoints', () => {
    const env = {
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_API_KEY: 'local-test-token',
      NVIDIA_API_ENDPOINT: 'https://integrate.api.nvidia.com/v1',
      QWEN_API_ENDPOINT: 'https://api.together.xyz/v1',
      LOGIC_API_ENDPOINT: 'https://api.openai.com/v1',
    };

    expect(resolveBrainProviderConfig('primary', env)).toMatchObject({
      endpoint: 'https://integrate.api.nvidia.com/v1',
      credential: false,
    });
    expect(resolveBrainProviderConfig('secondary', env)).toMatchObject({
      endpoint: 'https://api.together.xyz/v1',
      credential: false,
    });
    expect(resolveBrainProviderConfig('logic', env)).toMatchObject({
      endpoint: 'https://api.openai.com/v1',
      credential: false,
    });
  });

  it('uses TOGETHER_API_ENDPOINT when the canonical Qwen endpoint is not set', () => {
    const env = {
      TOGETHER_API_ENDPOINT: 'https://api.together.xyz/v1',
      TOGETHER_API_KEY: 'together-endpoint-key',
    };
    const config = resolveBrainProviderConfig('secondary', env);
    expect(config.endpoint).toBe('https://api.together.xyz/v1');
    expect(config.credential).toBe(true);
    expect(resolveBrainApiKey('secondary', config, env)).toBe('together-endpoint-key');
  });

  it('uses endpoint-matched default model identifiers for supported Qwen hosts', () => {
    expect(resolveBrainProviderConfig('secondary', {}).model).toBe('Qwen/Qwen3-235B-A22B-Instruct-2507-tput');
    expect(resolveBrainProviderConfig('secondary', {
      QWEN_API_ENDPOINT: 'https://openrouter.ai/api/v1',
    }).model).toBe('qwen/qwen3-235b-a22b-2507');
    expect(resolveBrainProviderConfig('secondary', {
      QWEN_API_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    }).model).toBe('qwen3-235b-a22b-instruct-2507');
    expect(resolveBrainProviderConfig('secondary', {
      QWEN_API_ENDPOINT: 'https://api.siliconflow.com/v1',
    }).model).toBe('Qwen/Qwen3-235B-A22B-Instruct-2507');
  });

  it('uses OLLAMA_AUTH_TOKEN for remote Ollama while allowing local unauthenticated inference', () => {
    const remote = resolveBrainProviderConfig('primary', {
      PRIMARY_REASONING_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'https://ollama.example/v1',
      OLLAMA_MODEL: 'qwen3:8b', OLLAMA_AUTH_TOKEN: 'private-ollama-token',
    });
    expect(remote.credential).toBe(true);
    expect(resolveBrainApiKey('primary', remote, { OLLAMA_AUTH_TOKEN: 'private-ollama-token' })).toBe('private-ollama-token');
    const local = resolveBrainProviderConfig('primary', {
      PRIMARY_REASONING_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1', OLLAMA_MODEL: 'qwen3:8b',
    });
    expect(local.credential).toBe(true);
    expect(resolveBrainApiKey('primary', local, {})).toBe('ollama');
  });

  it('accepts OLLAMA_API_KEY as a compatibility alias for OLLAMA_AUTH_TOKEN', () => {
    const config = resolveBrainProviderConfig('primary', {
      PRIMARY_REASONING_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'https://ollama.example/v1',
      OLLAMA_MODEL: 'qwen3:8b', OLLAMA_API_KEY: 'legacy-ollama-token',
    });
    expect(config.credential).toBe(true);
    expect(resolveBrainApiKey('primary', config, { OLLAMA_API_KEY: 'legacy-ollama-token' })).toBe('legacy-ollama-token');
  });

  it('maps regional DashScope MaaS endpoints to the DashScope credential', () => {
    const env = {
      QWEN_API_ENDPOINT: 'https://abc123.maas.aliyuncs.com/compatible-mode/v1',
      DASHSCOPE_API_KEY: 'regional-dashscope-key',
    };
    const config = resolveBrainProviderConfig('secondary', env);
    expect(config.model).toBe('qwen3-235b-a22b-instruct-2507');
    expect(config.credential).toBe(true);
    expect(resolveBrainApiKey('secondary', config, env)).toBe('regional-dashscope-key');
  });

  it('uses the provider-specific key for the configured Qwen endpoint', () => {
    const cases = [
      ['https://api.together.xyz/v1', 'TOGETHER_API_KEY', 'together-test'],
      ['https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY', 'openrouter-test'],
      ['https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'DASHSCOPE_API_KEY', 'dashscope-test'],
      ['https://api.siliconflow.com/v1', 'SILICONFLOW_API_KEY', 'siliconflow-test'],
    ] as const;

    for (const [endpoint, keyName, keyValue] of cases) {
      const env = {
        QWEN_API_ENDPOINT: endpoint,
        QWEN_API_KEY: 'generic-qwen-fallback',
        [keyName]: keyValue,
      };
      const config = resolveBrainProviderConfig('secondary', env);
      expect(resolveBrainApiKey('secondary', config, env)).toBe(keyValue);
      expect(config.credential).toBe(true);
    }
  });

  it('uses QWEN_API_KEY as a compatibility fallback for a custom endpoint', () => {
    const env = {
      QWEN_API_ENDPOINT: 'https://inference.example.test/v1',
      QWEN_API_KEY: 'custom-qwen-key',
    };
    const config = resolveBrainProviderConfig('secondary', env);
    expect(resolveBrainApiKey('secondary', config, env)).toBe('custom-qwen-key');
  });

  it('never uses the OpenAI key for Qwen', () => {
    const env = {
      QWEN_API_ENDPOINT: 'https://api.together.xyz/v1',
      OPENAI_API_KEY: 'openai-only',
    };
    const config = resolveBrainProviderConfig('secondary', env);
    expect(config.credential).toBe(false);
    expect(resolveBrainApiKey('secondary', config, env)).toBe('');
  });

  it('honours QWEN_MODEL and SECONDARY_REASONING_MODEL overrides', () => {
    expect(resolveBrainProviderConfig('secondary', {
      QWEN_API_ENDPOINT: 'https://openrouter.ai/api/v1',
      QWEN_MODEL: 'custom/qwen-model',
    }).model).toBe('custom/qwen-model');
    expect(resolveBrainProviderConfig('secondary', {
      QWEN_API_ENDPOINT: 'https://openrouter.ai/api/v1',
      QWEN_MODEL: 'qwen-model',
      SECONDARY_REASONING_MODEL: 'secondary-override',
    }).model).toBe('secondary-override');
  });

  it('accepts each cloud provider credential independently', () => {
    expect(resolveBrainProviderConfig('primary', { NVIDIA_API_KEY: 'nvidia-test' }).credential).toBe(true);
    expect(resolveBrainProviderConfig('secondary', { QWEN_API_KEY: 'qwen-test' }).credential).toBe(true);
    expect(resolveBrainProviderConfig('logic', { LOGIC_API_KEY: 'logic-test' }).credential).toBe(true);
  });

  it('keeps Logic key precedence explicit: LOGIC_API_KEY wins over OPENAI_API_KEY', () => {
    const env = {
      LOGIC_API_ENDPOINT: 'https://api.openai.com/v1',
      LOGIC_API_KEY: 'logic-key-selected',
      OPENAI_API_KEY: 'openai-fallback',
    };
    const config = resolveBrainProviderConfig('logic', env);
    expect(resolveBrainApiKey('logic', config, env)).toBe('logic-key-selected');
  });

  it('supports the documented OpenAI compatibility key fallback for Logic', () => {
    const env = { OPENAI_API_KEY: 'openai-test' };
    const config = resolveBrainProviderConfig('logic', env);
    expect(config.credential).toBe(true);
    expect(resolveBrainApiKey('logic', config, env)).toBe('openai-test');
  });

  it('allows a shared local credential only when the brain actually targets the local runtime', () => {
    const env = {
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_API_KEY: 'local-test-token',
    };

    for (const brain of ['primary', 'secondary', 'logic'] as const) {
      expect(resolveBrainProviderConfig(brain, env)).toMatchObject({
        endpoint: 'http://localhost:1234/v1',
        credential: true,
      });
    }
  });
});

  it('honours the Logic endpoint selector before shared OpenAI and LM Studio aliases', () => {
    expect(resolveBrainProviderConfig('logic', {
      LOGIC_API_ENDPOINT: 'https://logic.example.test/v1',
      OPENAI_API_ENDPOINT: 'https://openai-endpoint.example.test/v1',
      OPENAI_BASE_URL: 'https://openai-base.example.test/v1',
    }).endpoint).toBe('https://logic.example.test/v1');
    expect(resolveBrainProviderConfig('logic', {
      OPENAI_API_ENDPOINT: 'https://openai-endpoint.example.test/v1',
      OPENAI_BASE_URL: 'https://openai-base.example.test/v1',
    }).endpoint).toBe('https://openai-endpoint.example.test/v1');
  });

describe('isolated provider probe credential resolution', () => {
  it.each([
    ['primary', 'nvidia-test-key', { NVIDIA_API_KEY: 'nvidia-test-key' }],
    ['secondary', 'together-test-key', {
      QWEN_API_ENDPOINT: 'https://api.together.xyz/v1',
      TOGETHER_API_KEY: 'together-test-key',
    }],
    ['secondary', 'openrouter-test-key', {
      QWEN_API_ENDPOINT: 'https://openrouter.ai/api/v1',
      OPENROUTER_API_KEY: 'openrouter-test-key',
    }],
    ['secondary', 'dashscope-test-key', {
      QWEN_API_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      DASHSCOPE_API_KEY: 'dashscope-test-key',
    }],
    ['secondary', 'siliconflow-test-key', {
      QWEN_API_ENDPOINT: 'https://api.siliconflow.com/v1',
      SILICONFLOW_API_KEY: 'siliconflow-test-key',
    }],
    ['logic', 'logic-test-key', { LOGIC_API_KEY: 'logic-test-key' }],
  ] as const)('maps the runtime credential for %s probes', (brain, expectedKey, env) => {
    const config = resolveProviderProbeConfig(brain, env);
    expect(config.apiKey).toBe(expectedKey);
    expect(config.endpoint).toMatch(/^https:\/\//);
    expect(config.model).toBeTruthy();
  });

  it('uses the exact endpoint-selected Qwen credential used by runtime, ignoring probe-only overrides', () => {
    const env = {
      PROVIDER_API_KEY: 'probe-only-key',
      QWEN_API_ENDPOINT: 'https://api.together.xyz/v1',
      TOGETHER_API_KEY: 'runtime-together-key',
      QWEN_API_KEY: 'legacy-qwen-key',
    };
    const runtime = resolveBrainProviderConfig('secondary', env);
    const probe = resolveProviderProbeConfig('secondary', env);

    expect(probe).toEqual({
      apiKey: resolveBrainApiKey('secondary', runtime, env),
      endpoint: runtime.endpoint,
      model: runtime.model,
    });
    expect(probe.apiKey).toBe('runtime-together-key');
  });

  it('uses the same Logic credential precedence for live execution and verification', () => {
    const env = {
      PROVIDER_API_KEY: 'probe-only-key',
      LOGIC_API_KEY: 'runtime-logic-key',
      OPENAI_API_KEY: 'openai-fallback-key',
    };
    const runtime = resolveBrainProviderConfig('logic', env);
    const probe = resolveProviderProbeConfig('logic', env);

    expect(probe).toEqual({
      apiKey: resolveBrainApiKey('logic', runtime, env),
      endpoint: runtime.endpoint,
      model: runtime.model,
    });
    expect(probe.apiKey).toBe('runtime-logic-key');
  });

  it('does not reuse a different cloud provider credential', () => {
    expect(resolveProviderProbeConfig('primary', { QWEN_API_KEY: 'qwen-only' }).apiKey).toBe('');
    expect(resolveProviderProbeConfig('secondary', { NVIDIA_API_KEY: 'nvidia-only' }).apiKey).toBe('');
  });

  it('maps the selected Grok provider credential and endpoint for Logic probes', () => {
    const config = resolveProviderProbeConfig('logic', {
      LOGIC_REASONING_PROVIDER: 'grok',
      GROK_API_KEY: 'grok-test-key',
      GROK_API_ENDPOINT: 'https://api.x.ai/v1',
      GROK_MODEL: 'grok-test-model',
    });
    expect(config).toEqual({ apiKey: 'grok-test-key', endpoint: 'https://api.x.ai/v1', model: 'grok-test-model' });
  });

  it('does not fall back to OpenAI when Grok is explicitly selected but unconfigured', () => {
    const config = resolveProviderProbeConfig('logic', {
      LOGIC_REASONING_PROVIDER: 'grok', OPENAI_API_KEY: 'openai-only',
    });
    expect(config.apiKey).toBe('');
    expect(config.endpoint).toBe('https://api.x.ai/v1');
    expect(config.model).toBe('');
  });

  it('supports the documented OpenAI key fallback for the Logic brain', () => {
    expect(resolveProviderProbeConfig('logic', { OPENAI_API_KEY: 'openai-test' }).apiKey).toBe('openai-test');
  });
});

describe('canonical API brain roles and explicit Ollama adapter', () => {
  it('maps primary, secondary and logic to canonical reasoning roles', () => {
    expect(resolveBrainProviderConfig('primary', {}).role).toBe('nvidia');
    expect(resolveBrainProviderConfig('secondary', {}).role).toBe('qwen');
    expect(resolveBrainProviderConfig('logic', {}).role).toBe('logic');
  });

  it('selects Ollama only when explicitly requested and never silently falls back to cloud', () => {
    expect(resolveBrainProviderConfig('primary', {
      PRIMARY_REASONING_PROVIDER: 'ollama',
      OLLAMA_MODEL: 'qwen2.5:7b',
    })).toMatchObject({
      role: 'nvidia', adapter: 'ollama', model: 'qwen2.5:7b',
      endpoint: 'http://127.0.0.1:11434/v1', credential: true,
    });
  });

  it('requires a model identifier when Ollama is selected', () => {
    expect(resolveBrainProviderConfig('primary', { NVIDIA_PROVIDER: 'ollama' }).model).toBe('');
  });

  it('rejects unknown provider selectors instead of silently routing elsewhere', () => {
    expect(() => resolveBrainProviderConfig('primary', { PRIMARY_REASONING_PROVIDER: 'deepseek' })).toThrow(/Unsupported provider selection/);
  });

  it('rejects insecure remote endpoints and embedded credentials', () => {
    expect(() => resolveBrainProviderConfig('primary', { NVIDIA_API_ENDPOINT: 'http://models.example.test/v1' })).toThrow(/must use HTTPS/);
    expect(() => resolveBrainProviderConfig('secondary', { QWEN_API_ENDPOINT: 'https://user:pass@models.example.test/v1' })).toThrow(/must use HTTPS/);
  });

  it('allows the Docker host gateway only for explicitly selected Ollama', () => {
    expect(resolveBrainProviderConfig('secondary', {
      SECONDARY_REASONING_PROVIDER: 'ollama',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11434/v1',
      OLLAMA_MODEL: 'qwen2.5:1.5b',
    })).toMatchObject({
      role: 'qwen',
      adapter: 'ollama',
      endpoint: 'http://host.docker.internal:11434/v1',
      model: 'qwen2.5:1.5b',
      credential: true,
    });

    expect(() => resolveBrainProviderConfig('secondary', {
      QWEN_API_ENDPOINT: 'http://host.docker.internal:11434/v1',
    })).toThrow(/must use HTTPS/);

    expect(() => resolveBrainProviderConfig('secondary', {
      SECONDARY_REASONING_PROVIDER: 'ollama',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11435/v1',
      OLLAMA_MODEL: 'qwen2.5:1.5b',
    })).toThrow(/must use HTTPS/);

    expect(() => resolveBrainProviderConfig('secondary', {
      SECONDARY_REASONING_PROVIDER: 'ollama',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11434/admin',
      OLLAMA_MODEL: 'qwen2.5:1.5b',
    })).toThrow(/must use HTTPS/);
  });

  it('keeps Ollama as an adapter, not a replacement reasoning role', () => {
    expect(resolveBrainProviderConfig('secondary', {
      QWEN_PROVIDER: 'ollama', OLLAMA_URL: 'http://127.0.0.1:11434/v1', OLLAMA_MODEL: 'qwen3:8b',
    })).toMatchObject({ role: 'qwen', adapter: 'ollama', model: 'qwen3:8b' });
  });
});


describe('Qwen4 hybrid primary and secondary role selection', () => {
  it('selects Qwen4 independently for primary and secondary Ollama roles', () => {
    const env = {
      PRIMARY_REASONING_PROVIDER: 'ollama',
      SECONDARY_REASONING_PROVIDER: 'ollama',
      PRIMARY_REASONING_MODEL: 'qwen4:35b-a3b',
      SECONDARY_REASONING_MODEL: 'qwen4:35b-a3b',
      OLLAMA_BASE_URL: 'http://ollama:11434/v1',
    };

    expect(resolveBrainProviderConfig('primary', env)).toMatchObject({
      role: 'nvidia',
      adapter: 'ollama',
      model: 'qwen4:35b-a3b',
      endpoint: 'http://ollama:11434/v1',
      credential: true,
    });
    expect(resolveBrainProviderConfig('secondary', env)).toMatchObject({
      role: 'qwen',
      adapter: 'ollama',
      model: 'qwen4:35b-a3b',
      endpoint: 'http://ollama:11434/v1',
      credential: true,
    });
  });

  it('keeps primary and secondary model overrides independent for different variants', () => {
    const env = {
      PRIMARY_REASONING_PROVIDER: 'ollama',
      SECONDARY_REASONING_PROVIDER: 'ollama',
      PRIMARY_REASONING_MODEL: 'qwen4:35b-a3b',
      SECONDARY_REASONING_MODEL: 'qwen4:14b',
      OLLAMA_BASE_URL: 'http://ollama:11434/v1',
    };

    expect(resolveBrainProviderConfig('primary', env).model).toBe('qwen4:35b-a3b');
    expect(resolveBrainProviderConfig('secondary', env).model).toBe('qwen4:14b');
  });

  it('preserves the shared OLLAMA_MODEL compatibility override for both roles', () => {
    const env = {
      PRIMARY_REASONING_PROVIDER: 'ollama',
      SECONDARY_REASONING_PROVIDER: 'ollama',
      PRIMARY_REASONING_MODEL: 'qwen4:35b-a3b',
      SECONDARY_REASONING_MODEL: 'qwen4:14b',
      OLLAMA_MODEL: 'qwen4:35b-a3b',
    };

    expect(resolveBrainProviderConfig('primary', env).model).toBe('qwen4:35b-a3b');
    expect(resolveBrainProviderConfig('secondary', env).model).toBe('qwen4:35b-a3b');
  });

  it('keeps provider probes aligned with each role selected for local inference', () => {
    const env = {
      PRIMARY_REASONING_PROVIDER: 'ollama',
      SECONDARY_REASONING_PROVIDER: 'ollama',
      PRIMARY_REASONING_MODEL: 'qwen4:35b-a3b',
      SECONDARY_REASONING_MODEL: 'qwen4:14b',
      OLLAMA_BASE_URL: 'http://ollama:11434/v1',
    };

    expect(resolveProviderProbeConfig('primary', env)).toMatchObject({
      model: 'qwen4:35b-a3b',
      endpoint: 'http://ollama:11434/v1',
      apiKey: 'ollama',
    });
    expect(resolveProviderProbeConfig('secondary', env)).toMatchObject({
      model: 'qwen4:14b',
      endpoint: 'http://ollama:11434/v1',
      apiKey: 'ollama',
    });
  });
});

describe('canonical three-brain routing contract and explicit no-fallback behavior', () => {
  it('keeps the primary, secondary and logic roles independently selectable', () => {
    const env = {
      PRIMARY_REASONING_PROVIDER: 'nvidia',
      NVIDIA_API_KEY: 'nvidia-test-key',
      NVIDIA_MODEL: 'nvidia-test-model',
      SECONDARY_REASONING_PROVIDER: 'qwen',
      QWEN_API_KEY: 'qwen-test-key',
      QWEN_MODEL: 'qwen-test-model',
      LOGIC_REASONING_PROVIDER: 'openai',
      OPENAI_API_KEY: 'openai-test-key',
      OPENAI_MODEL: 'gpt-4o-mini',
    };

    expect(resolveBrainProviderConfig('primary', env)).toMatchObject({
      role: 'nvidia', adapter: 'openai-compatible', model: 'nvidia-test-model', credential: true,
    });
    expect(resolveBrainProviderConfig('secondary', env)).toMatchObject({
      role: 'qwen', adapter: 'openai-compatible', model: 'qwen-test-model', credential: true,
    });
    expect(resolveBrainProviderConfig('logic', env)).toMatchObject({
      role: 'logic', adapter: 'openai-compatible', model: 'gpt-4o-mini', credential: true,
    });
  });

  it('keeps Logic on explicitly selected Ollama and does not fall back to an available OpenAI key', () => {
    const env = {
      LOGIC_REASONING_PROVIDER: 'ollama',
      LOGIC_REASONING_MODEL: 'logic-local-model',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      OPENAI_API_KEY: 'must-not-be-used',
    };
    const config = resolveBrainProviderConfig('logic', env);

    expect(config).toMatchObject({
      role: 'logic',
      adapter: 'ollama',
      model: 'logic-local-model',
      endpoint: 'http://127.0.0.1:11434/v1',
      credential: true,
    });
    expect(resolveBrainApiKey('logic', config, env)).toBe('ollama');
  });

  it('does not fall back to OpenAI when xAI is explicitly selected but unconfigured', () => {
    const env = {
      LOGIC_REASONING_PROVIDER: 'xai',
      OPENAI_API_KEY: 'openai-only-key',
      LOGIC_API_KEY: 'logic-only-key',
    };
    const config = resolveBrainProviderConfig('logic', env);

    expect(config).toMatchObject({
      role: 'logic',
      endpoint: 'https://api.x.ai/v1',
      credential: false,
    });
    expect(resolveBrainApiKey('logic', config, env)).toBe('');
  });

  it('rejects a provider outside the selected brain role allowlist instead of silently switching providers', () => {
    expect(() => resolveBrainProviderConfig('logic', {
      LOGIC_REASONING_PROVIDER: 'deepseek',
      OPENAI_API_KEY: 'openai-only-key',
    })).toThrow(/Unsupported provider selection/);
  });
});


describe('strict local inference endpoint classification', () => {
  it('accepts loopback HTTP endpoints and the explicitly approved Ollama Docker host', () => {
    expect(isLocalInferenceEndpoint('http://localhost:1234/v1')).toBe(true);
    expect(isLocalInferenceEndpoint('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLocalInferenceEndpoint('http://[::1]:1234/v1')).toBe(true);
    expect(isLocalInferenceEndpoint('http://host.docker.internal:11434/v1')).toBe(true);
    expect(isLocalInferenceEndpoint('http://ollama:11434/v1')).toBe(true);
  });

  it('rejects remote lookalike hostnames, insecure ports and malformed URLs', () => {
    expect(isLocalInferenceEndpoint('https://localhost.example.attacker.test/v1')).toBe(false);
    expect(isLocalInferenceEndpoint('http://notlocalhost.example/v1')).toBe(false);
    expect(isLocalInferenceEndpoint('http://host.docker.internal:11435/v1')).toBe(false);
    expect(isLocalInferenceEndpoint('http://ollama:8080/v1')).toBe(false);
    expect(isLocalInferenceEndpoint('not a URL')).toBe(false);
  });
});


describe('OpenAI GPT-6.3 Astra explicit Logic selection', () => {
  it('selects Astra only when explicitly configured and resolves it through the Responses API registry', () => {
    const env = {
      LOGIC_REASONING_PROVIDER: 'openai',
      LOGIC_REASONING_MODEL: 'gpt-6.3-astra',
      OPENAI_API_KEY: 'openai-test-key',
    };
    const config = resolveBrainProviderConfig('logic', env);
    expect(config).toMatchObject({
      role: 'logic',
      adapter: 'openai-compatible',
      model: 'gpt-6.3-astra',
      endpoint: 'https://api.openai.com/v1',
      credential: true,
    });
    const runtime = resolveProviderRuntime('openai', config.model, env);
    expect(runtime).toMatchObject({
      providerId: 'openai',
      adapter: 'openai-compatible',
      model: 'gpt-6.3-astra',
      endpoint: 'https://api.openai.com/v1',
      credential: 'openai-test-key',
    });
  });

  it('keeps the lower-cost existing Logic default unless Astra is explicitly selected', () => {
    expect(resolveBrainProviderConfig('logic', { OPENAI_API_KEY: 'openai-test-key' }).model).toBe('gpt-4o-mini');
  });
});


describe('Logic model selection stays aligned with its selected endpoint', () => {
  it('does not inherit the LM Studio model when Logic is routed to a cloud endpoint', () => {
    const env = {
      LOGIC_REASONING_PROVIDER: 'openai',
      LOGIC_API_ENDPOINT: 'https://api.openai.com/v1',
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_MODEL: 'local-only-model',
      OPENAI_API_KEY: 'openai-test-key',
    };
    const config = resolveBrainProviderConfig('logic', env);
    expect(config).toMatchObject({
      endpoint: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      credential: true,
    });
    expect(resolveProviderRuntime('openai', config.model, env)).toMatchObject({
      endpoint: config.endpoint,
      model: config.model,
    });
  });

  it('uses the LM Studio model only when Logic actually targets LM Studio', () => {
    const env = {
      LOGIC_REASONING_PROVIDER: 'openai-compatible',
      LM_STUDIO_URL: 'http://localhost:1234/v1',
      LM_STUDIO_MODEL: 'local-logic-model',
      LM_STUDIO_API_KEY: 'local-test-key',
    };
    expect(resolveBrainProviderConfig('logic', env)).toMatchObject({
      endpoint: 'http://localhost:1234/v1',
      model: 'local-logic-model',
    });
  });
});

describe('canonical brain provider selection policy', () => {
  it('exposes only provider selectors accepted by the three-brain runtime', () => {
    expect(isSupportedBrainProviderSelection('primary', 'nvidia')).toBe(true);
    expect(isSupportedBrainProviderSelection('primary', 'ollama')).toBe(true);
    expect(isSupportedBrainProviderSelection('secondary', 'qwen')).toBe(true);
    expect(isSupportedBrainProviderSelection('logic', 'openai-compatible')).toBe(true);
    expect(isSupportedBrainProviderSelection('logic', 'grok')).toBe(true);
    expect(isSupportedBrainProviderSelection('primary', 'deepseek')).toBe(false);
    expect(isSupportedBrainProviderSelection('logic', 'anthropic')).toBe(false);
    expect(isSupportedBrainProviderSelection('logic', 'gigachat')).toBe(false);
    expect(isSupportedBrainProviderSelection('logic', 'OPENAI')).toBe(true);
  });
});
