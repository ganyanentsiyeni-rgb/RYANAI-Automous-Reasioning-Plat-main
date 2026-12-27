import { describe, expect, it } from 'vitest';
import { getProviderRegistryEntry, isOllamaModelAvailable, listProviderRegistry, resolveProviderRuntime } from './providerRegistry.js';

describe('API-owned provider registry', () => {
  it('matches Ollama untagged model names to the server-reported :latest tag only', () => {
    expect(isOllamaModelAvailable('llama3.2', ['llama3.2:latest'])).toBe(true);
    expect(isOllamaModelAvailable('llama3.2:3b', ['llama3.2:latest'])).toBe(false);
    expect(isOllamaModelAvailable('llama3.2:3b', ['llama3.2:3b'])).toBe(true);
    expect(isOllamaModelAvailable('llama3.2', ['llama3.2:3b'])).toBe(false);
    expect(isOllamaModelAvailable('', ['llama3.2:latest'])).toBe(false);
  });

  it('lists native OpenAI, DeepSeek and Anthropic providers separately from OpenRouter', () => {
    const registry = listProviderRegistry({
      OPENAI_API_KEY: 'openai-secret',
      DEEPSEEK_API_KEY: 'deepseek-secret',
      ANTHROPIC_API_KEY: 'anthropic-secret',
      OPENROUTER_API_KEY: 'openrouter-secret',
    });
    expect(registry.map((entry) => entry.providerId)).toEqual([
      'openai', 'deepseek', 'anthropic', 'openrouter', 'nvidia', 'qwen', 'xai', 'ollama', 'gigachat', 'ezkielyna', 'orca',
    ]);
    expect(registry.find((entry) => entry.providerId === 'anthropic')?.adapter).toBe('anthropic-messages');
    expect(registry.find((entry) => entry.providerId === 'openai')?.endpoint).toBe('https://api.openai.com/v1');
    expect(registry.find((entry) => entry.providerId === 'openrouter')?.endpoint).toBe('https://openrouter.ai/api/v1');
  });

  it('resolves one provider independently of invalid configuration for unrelated providers', () => {
    const env = {
      OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      ANTHROPIC_API_ENDPOINT: 'not-a-valid-url',
    };
    expect(getProviderRegistryEntry('ollama', env)).toMatchObject({
      providerId: 'ollama',
      endpoint: 'http://127.0.0.1:11434/v1',
      configured: true,
      modelAllowlist: ['qwen3:8b'],
    });
    expect(() => listProviderRegistry(env)).toThrow();
  });

  it('requires Ezkielyna credentials and an explicit model allowlist without borrowing another provider key', () => {
    expect(listProviderRegistry({ EZKIELYNA_API_KEY: 'ezk-only' }).find((entry) => entry.providerId === 'ezkielyna')?.configured).toBe(false);
    expect(() => resolveProviderRuntime('ezkielyna', 'glm-5.3', { EZKIELYNA_API_KEY: 'ezk-only' })).toThrow(/not allowlisted/);
    const runtime = resolveProviderRuntime('ezkielyna', 'glm-5.3', {
      EZKIELYNA_API_KEY: 'ezk-only',
      EZKIELYNA_MODEL_ALLOWLIST: 'glm-5.3,deepseek-v4.1-flash',
    });
    expect(runtime).toMatchObject({ providerId: 'ezkielyna', adapter: 'openai-compatible', endpoint: 'https://api.ezkielyna.store/v1', model: 'glm-5.3', credential: 'ezk-only' });
    expect(() => resolveProviderRuntime('ezkielyna', 'glm-5.3', {
      OPENAI_API_KEY: 'wrong-provider-key', EZKIELYNA_MODEL_ALLOWLIST: 'glm-5.3',
    })).toThrow(/unconfigured/);
  });

  it('rejects Ezkielyna endpoint overrides outside its verified API host', () => {
    expect(() => resolveProviderRuntime('ezkielyna', 'glm-5.3', {
      EZKIELYNA_API_ENDPOINT: 'https://attacker.example/v1', EZKIELYNA_API_KEY: 'ezk-only', EZKIELYNA_MODEL_ALLOWLIST: 'glm-5.3',
    })).toThrow(/verified API host and \/v1 path/);
  });

  it('keeps OrcaCyber disabled until its Security Research model is explicitly allowlisted', () => {
    expect(() => resolveProviderRuntime('orca', 'orca/orcacyber-zero-1.5', {
      ORCAROUTER_API_KEY: 'orca-only-secret',
    })).toThrow(/not allowlisted/);
    const runtime = resolveProviderRuntime('orca', 'orca/orcacyber-zero-1.5', {
      ORCAROUTER_API_KEY: 'orca-only-secret',
      ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
    });
    expect(runtime).toMatchObject({
      providerId: 'orca',
      adapter: 'openai-compatible',
      endpoint: 'https://api.orcarouter.ai/v1',
      model: 'orca/orcacyber-zero-1.5',
      credential: 'orca-only-secret',
    });
    expect(() => resolveProviderRuntime('orca', 'orca/orcacyber-zero-1.5', {
      RYANAI_MODEL_PROVIDER: 'orca', RYANAI_DEV_MODEL_KEY: 'generic-key',
      ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
    })).toThrow(/unconfigured/);
  });

  it('does not report OrcaCyber configured with a key but no model allowlist', () => {
    expect(listProviderRegistry({
      ORCAROUTER_API_KEY: 'orca-only-secret',
    }).find((entry) => entry.providerId === 'orca')?.configured).toBe(false);
  });

  it('allowlists only the verified OrcaCyber Zero 1.5 model ID', () => {
    expect(() => resolveProviderRuntime('orca', 'another-model', {
      ORCAROUTER_API_KEY: 'orca-only-secret',
      ORCA_MODEL_ALLOWLIST: 'another-model',
    })).toThrow(/not allowlisted/);
  });

  it('rejects custom Orca endpoints to prevent credential exfiltration', () => {
    expect(() => resolveProviderRuntime('orca', 'orca/orcacyber-zero-1.5', {
      ORCAROUTER_API_ENDPOINT: 'https://attacker.example/v1',
      ORCAROUTER_API_KEY: 'orca-only-secret',
      ORCA_MODEL_ALLOWLIST: 'orca/orcacyber-zero-1.5',
    })).toThrow(/verified OrcaRouter API host and \/v1 path/);
  });

  it('registers GigaChat with scoped OAuth credentials and an explicit model allowlist', () => {
    const runtime = resolveProviderRuntime('gigachat', 'GigaChat-2-Max', {
      GIGACHAT_AUTH_KEY: 'giga-auth-secret',
      GIGACHAT_MODEL_ALLOWLIST: 'GigaChat-2-Max',
    });
    expect(runtime).toMatchObject({ providerId: 'gigachat', adapter: 'gigachat-oauth', endpoint: 'https://api.giga.chat/v1', model: 'GigaChat-2-Max', credential: 'giga-auth-secret' });
  });

  it('never returns provider credential values in registry metadata', () => {
    const registry = listProviderRegistry({
      OPENAI_API_KEY: 'do-not-leak-openai',
      DEEPSEEK_API_KEY: 'do-not-leak-deepseek',
      GIGACHAT_AUTH_KEY: 'do-not-leak-gigachat',
    });
    expect(JSON.stringify(registry)).not.toContain('do-not-leak');
    expect(registry.find((entry) => entry.providerId === 'openai')).toMatchObject({
      configured: true,
      credentialRef: 'OPENAI_API_KEY',
    });
  });

  it('resolves credentials only for the selected provider', () => {
    const runtime = resolveProviderRuntime('deepseek', 'DeepSeek-V4.1-Flash-1017', {
      DEEPSEEK_API_KEY: 'deepseek-only',
      OPENAI_API_KEY: 'openai-only',
    });
    expect(runtime.credential).toBe('deepseek-only');
    expect(runtime.endpoint).toBe('https://api.deepseek.com/v1');
  });

  it('fails closed when a provider credential is missing', () => {
    expect(() => resolveProviderRuntime('anthropic', 'claude-sonnet-4-5', {
      ANTHROPIC_MODEL_ALLOWLIST: 'claude-sonnet-4-5',
    })).toThrow(/unconfigured/);
  });

  it('fails closed for models outside the provider allowlist', () => {
    expect(() => resolveProviderRuntime('openai', 'gpt-unknown', {
      OPENAI_API_KEY: 'openai-only',
    })).toThrow(/not allowlisted/);
  });

  it('preserves unauthenticated local DeepSeek while requiring credentials remotely', () => {
    const local = resolveProviderRuntime('deepseek', 'DeepSeek-V4.1-Flash-1017', {
      DEEPSEEK_API_ENDPOINT: 'http://127.0.0.1:8888/v1',
      DEEPSEEK_MODEL: 'DeepSeek-V4.1-Flash-1017',
    });
    expect(local.credential).toBeNull();
    expect(() => resolveProviderRuntime('deepseek', 'DeepSeek-V4.1-Flash-1017', {
      DEEPSEEK_API_ENDPOINT: 'https://api.deepseek.com/v1',
      DEEPSEEK_MODEL: 'DeepSeek-V4.1-Flash-1017',
    })).toThrow(/unconfigured/);
  });

  it('honours the Logic-specific endpoint ahead of shared OpenAI endpoint aliases', () => {
    const runtime = resolveProviderRuntime('openai', 'gpt-4o-mini', {
      LOGIC_API_ENDPOINT: 'https://logic.example.test/v1',
      OPENAI_BASE_URL: 'https://shared-openai.example.test/v1',
      OPENAI_API_KEY: 'logic-endpoint-key',
    });
    expect(runtime.endpoint).toBe('https://logic.example.test/v1');
  });

  it('preserves existing OpenAI base URL and model environment names', () => {
    const runtime = resolveProviderRuntime('openai', 'gpt-4o', {
      OPENAI_API_KEY: 'openai-only',
      OPENAI_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_MODEL: 'gpt-4o',
    });
    expect(runtime.model).toBe('gpt-4o');
  });

  it('supports the configured Anthropic endpoint and default-model aliases', () => {
    const runtime = resolveProviderRuntime('anthropic', 'claude-sonnet-4-5', {
      ANTHROPIC_API_KEY: 'anthropic-only',
      ANTHROPIC_BASE_URL: 'https://api.anthropic.com/v1',
      ANTHROPIC_DEFAULT_MODEL: 'claude-sonnet-4-5',
    });
    expect(runtime.endpoint).toBe('https://api.anthropic.com/v1');
    expect(runtime.model).toBe('claude-sonnet-4-5');
  });

  it('supports the OpenRouter legacy base URL with an explicit model', () => {
    const runtime = resolveProviderRuntime('openrouter', 'openai/gpt-4o', {
      OPENROUTER_API_KEY: 'openrouter-only',
      OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1',
      OPENROUTER_MODEL: 'openai/gpt-4o',
    });
    expect(runtime.endpoint).toBe('https://openrouter.ai/api/v1');
    expect(runtime.model).toBe('openai/gpt-4o');
  });

  it('supports xAI secret, endpoint and model aliases', () => {
    const runtime = resolveProviderRuntime('xai', 'grok-4', {
      XAI_API_KEY: 'xai-only',
      XAI_BASE_URL: 'https://api.x.ai/v1',
      XAI_DEFAULT_MODEL: 'grok-4',
    });
    expect(runtime.credential).toBe('xai-only');
    expect(runtime.endpoint).toBe('https://api.x.ai/v1');
    expect(runtime.model).toBe('grok-4');
  });

  it('uses generic development/production model keys only with an explicit matching provider', () => {
    expect(resolveProviderRuntime('openai', 'gpt-4o-mini', {
      NODE_ENV: 'development',
      RYANAI_MODEL_PROVIDER: 'openai',
      RYANAI_DEV_MODEL_KEY: 'dev-generic-key',
    }).credential).toBe('dev-generic-key');
    expect(resolveProviderRuntime('openai', 'gpt-4o-mini', {
      NODE_ENV: 'production',
      RYANAI_MODEL_PROVIDER: 'openai',
      RYANAI_PROD_MODEL_KEY: 'prod-generic-key',
    }).credential).toBe('prod-generic-key');
    expect(() => resolveProviderRuntime('openai', 'gpt-4o-mini', {
      NODE_ENV: 'production',
      RYANAI_MODEL_PROVIDER: 'anthropic',
      RYANAI_PROD_MODEL_KEY: 'must-not-be-routed',
    })).toThrow(/unconfigured/);
  });

  it('requires an explicit allowlist for native Anthropic models', () => {
    expect(() => resolveProviderRuntime('anthropic', 'claude-sonnet-4-5', {
      ANTHROPIC_API_KEY: 'anthropic-only',
    })).toThrow(/not allowlisted/);
    expect(resolveProviderRuntime('anthropic', 'claude-sonnet-4-5', {
      ANTHROPIC_API_KEY: 'anthropic-only',
      ANTHROPIC_MODEL_ALLOWLIST: 'claude-sonnet-4-5',
    }).adapter).toBe('anthropic-messages');
  });

  it('allowlists each explicitly configured canonical role model for the shared Ollama adapter', () => {
    const env = {
      SECONDARY_REASONING_MODEL: 'qwen-local-secondary',
      LOGIC_REASONING_MODEL: 'logic-local',
    };
    expect(resolveProviderRuntime('ollama', 'qwen-local-secondary', env).model).toBe('qwen-local-secondary');
    expect(resolveProviderRuntime('ollama', 'logic-local', env).model).toBe('logic-local');
  });

  it('requires OLLAMA_AUTH_TOKEN for remote Ollama and permits local loopback without it', () => {
    expect(() => resolveProviderRuntime('ollama', 'remote-model', {
      OLLAMA_BASE_URL: 'https://ollama.example/v1', OLLAMA_MODEL_ALLOWLIST: 'remote-model',
    })).toThrow(/unconfigured/);
    expect(resolveProviderRuntime('ollama', 'remote-model', {
      OLLAMA_BASE_URL: 'https://ollama.example/v1', OLLAMA_MODEL_ALLOWLIST: 'remote-model',
      OLLAMA_AUTH_TOKEN: 'ollama-private-token',
    }).credential).toBe('ollama-private-token');
  });

  it('accepts the existing OLLAMA_API_KEY as a compatibility fallback for remote Ollama', () => {
    expect(resolveProviderRuntime('ollama', 'remote-model', {
      OLLAMA_BASE_URL: 'https://ollama.example/v1', OLLAMA_MODEL_ALLOWLIST: 'remote-model',
      OLLAMA_API_KEY: 'legacy-ollama-token',
    }).credential).toBe('legacy-ollama-token');
  });

  it('allows HTTP only for supported loopback providers', () => {
    expect(resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
    }).endpoint).toBe('http://127.0.0.1:11434/v1');
    expect(() => resolveProviderRuntime('openai', 'gpt-4o-mini', {
      OPENAI_API_KEY: 'openai-only',
      OPENAI_API_ENDPOINT: 'http://remote.example/v1',
    })).toThrow(/HTTPS/);
  });

  it('allows the Docker host gateway over HTTP only for Ollama', () => {
    expect(resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11434/v1',
    }).endpoint).toBe('http://host.docker.internal:11434/v1');

    expect(() => resolveProviderRuntime('openai', 'gpt-4o-mini', {
      OPENAI_API_KEY: 'openai-only',
      OPENAI_API_ENDPOINT: 'http://host.docker.internal:11434/v1',
    })).toThrow(/HTTPS/);

    expect(() => resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11435/v1',
    })).toThrow(/HTTPS/);

    expect(() => resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11434/admin',
    })).toThrow(/HTTPS/);
  });

  it('allows the Docker Compose Ollama service alias only on its validated HTTP endpoint', () => {
    const runtime = resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://ollama:11434/v1',
    });
    expect(runtime.endpoint).toBe('http://ollama:11434/v1');
    expect(runtime.credential).toBeNull();

    expect(() => resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://ollama:11435/v1',
    })).toThrow(/HTTPS/);

    expect(() => resolveProviderRuntime('ollama', 'qwen-local', {
      OLLAMA_MODEL_ALLOWLIST: 'qwen-local',
      OLLAMA_BASE_URL: 'http://ollama:11434/admin',
    })).toThrow(/HTTPS/);
  });

  it('keeps the shared LM Studio endpoint, model and credential aligned with canonical brain configuration', () => {
    const cases = [
      ['nvidia', 'PRIMARY_REASONING_MODEL', 'primary-local-model'],
      ['qwen', 'SECONDARY_REASONING_MODEL', 'secondary-local-model'],
      ['openai', 'LOGIC_REASONING_MODEL', 'logic-local-model'],
    ] as const;
    for (const [providerId, modelEnv, model] of cases) {
      const env = {
        LM_STUDIO_URL: 'http://localhost:1234/v1',
        LM_STUDIO_API_KEY: 'lm-studio-local-key',
        [modelEnv]: model,
      };
      const runtime = resolveProviderRuntime(providerId, model, env);
      expect(runtime).toMatchObject({
        endpoint: 'http://localhost:1234/v1',
        model,
        credential: 'lm-studio-local-key',
      });
    }
  });

  it('accepts LOGIC_API_KEY as the canonical Logic credential without borrowing it for other providers', () => {
    const runtime = resolveProviderRuntime('openai', 'gpt-4o-mini', {
      LOGIC_API_KEY: 'logic-only-key',
    });
    expect(runtime.credential).toBe('logic-only-key');
    expect(() => resolveProviderRuntime('nvidia', 'nvidia/nemotron-3-ultra-550b-a55b', {
      LOGIC_API_KEY: 'logic-only-key',
    })).toThrow(/unconfigured/);
  });

  it('prefers the dedicated Logic credential across the shared provider gateway', () => {
    const runtime = resolveProviderRuntime('openai', 'gpt-4o-mini', {
      LOGIC_API_KEY: 'logic-preferred-key',
      OPENAI_API_KEY: 'openai-compatibility-key',
    });
    expect(runtime.credential).toBe('logic-preferred-key');
  });

  it('uses OPENAI_API_KEY only as the Logic credential compatibility fallback', () => {
    const runtime = resolveProviderRuntime('openai', 'gpt-4o-mini', {
      OPENAI_API_KEY: 'openai-compatibility-key',
    });
    expect(runtime.credential).toBe('openai-compatibility-key');
  });

  it('rejects embedded credentials, query strings and fragments', () => {
    expect(() => listProviderRegistry({
      OPENAI_API_ENDPOINT: 'https://user:pass@example.com/v1',
    })).toThrow(/HTTPS/);
    expect(() => listProviderRegistry({
      DEEPSEEK_API_ENDPOINT: 'https://api.deepseek.com/v1?token=bad',
    })).toThrow(/HTTPS/);
  });

  it('resolves Qwen provider-specific credentials exactly like the canonical brain resolver', () => {
    const cases = [
      ['https://api.together.xyz/v1', 'TOGETHER_API_KEY', 'together-key'],
      ['https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY', 'openrouter-key'],
      ['https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'DASHSCOPE_API_KEY', 'dashscope-key'],
      ['https://api.siliconflow.com/v1', 'SILICONFLOW_API_KEY', 'siliconflow-key'],
    ] as const;
    for (const [endpoint, keyName, keyValue] of cases) {
      const env = {
        QWEN_API_ENDPOINT: endpoint,
        QWEN_MODEL_ALLOWLIST: 'qwen-test-model',
        [keyName]: keyValue,
      };
      const entry = listProviderRegistry(env).find((item) => item.providerId === 'qwen');
      const runtime = resolveProviderRuntime('qwen', 'qwen-test-model', env);
      expect(entry).toMatchObject({ configured: true, credentialRef: keyName, endpoint });
      expect(runtime.credential).toBe(keyValue);
    }
  });

  it('resolves regional DashScope MaaS host credentials consistently', () => {
    const endpoint = 'https://abc123.maas.aliyuncs.com/compatible-mode/v1';
    const env = {
      QWEN_API_ENDPOINT: endpoint,
      QWEN_MODEL_ALLOWLIST: 'qwen-test-model',
      DASHSCOPE_API_KEY: 'regional-dashscope-key',
    };
    const entry = listProviderRegistry(env).find((item) => item.providerId === 'qwen');
    const runtime = resolveProviderRuntime('qwen', 'qwen-test-model', env);
    expect(entry).toMatchObject({
      configured: true,
      credentialRef: 'DASHSCOPE_API_KEY',
      endpoint,
    });
    expect(runtime.credential).toBe('regional-dashscope-key');
  });

  it('matches Qwen model defaults to the selected provider endpoint', () => {
    const cases = [
      ['https://openrouter.ai/api/v1', 'qwen/qwen3-235b-a22b-2507'],
      ['https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'qwen3-235b-a22b-instruct-2507'],
      ['https://api.siliconflow.com/v1', 'Qwen/Qwen3-235B-A22B-Instruct-2507'],
      ['https://api.together.xyz/v1', 'Qwen/Qwen3-235B-A22B-Instruct-2507-tput'],
    ] as const;
    for (const [endpoint, model] of cases) {
      expect(resolveProviderRuntime('qwen', model, { QWEN_API_ENDPOINT: endpoint, QWEN_API_KEY: 'qwen-test-key' }).model).toBe(model);
    }
  });

  it('uses the Together endpoint compatibility alias and QWEN key fallback for custom endpoints', () => {
    const together = resolveProviderRuntime('qwen', 'qwen-test-model', {
      TOGETHER_API_ENDPOINT: 'https://api.together.xyz/v1',
      TOGETHER_API_KEY: 'together-alias-key',
      QWEN_MODEL_ALLOWLIST: 'qwen-test-model',
    });
    expect(together.endpoint).toBe('https://api.together.xyz/v1');
    expect(together.credential).toBe('together-alias-key');

    const custom = resolveProviderRuntime('qwen', 'qwen-test-model', {
      QWEN_API_ENDPOINT: 'https://inference.example.test/v1',
      QWEN_API_KEY: 'custom-qwen-key',
      QWEN_MODEL_ALLOWLIST: 'qwen-test-model',
    });
    expect(custom.credential).toBe('custom-qwen-key');
  });

  it('does not treat another provider key as a Qwen credential', () => {
    const env = {
      QWEN_API_ENDPOINT: 'https://api.together.xyz/v1',
      OPENAI_API_KEY: 'openai-only-key',
      NVIDIA_API_KEY: 'nvidia-only-key',
      QWEN_MODEL_ALLOWLIST: 'qwen-test-model',
    };
    expect(listProviderRegistry(env).find((item) => item.providerId === 'qwen')?.configured).toBe(false);
    expect(() => resolveProviderRuntime('qwen', 'qwen-test-model', env)).toThrow(/unconfigured/);
  });
});
