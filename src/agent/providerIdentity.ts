import type { BrainId } from './operationsCore.js';

export function providerIdentityForAttempt(
  _brain: BrainId,
  endpoint: string,
  adapter: string,
  overrideProvider?: string,
): string {
  const explicitProvider = overrideProvider?.trim().toLowerCase();
  if (explicitProvider) return explicitProvider;
  if (adapter.trim().toLowerCase() === 'ollama') return 'ollama';

  let hostname = '';
  try {
    hostname = new URL(endpoint).hostname.toLowerCase();
  } catch {
    return 'custom';
  }

  const isHostOrSubdomain = (domain: string) =>
    hostname === domain || hostname.endsWith('.' + domain);

  const providers: Array<[string, string[]]> = [
    ['nvidia', ['integrate.api.nvidia.com']],
    ['qwen', ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com']],
    ['gigachat', [
      'api.giga.chat',
      'giga.chat',
      'gigachat.devices.sberbank.ru',
      'gigachat.sber.ru',
    ]],
    ['together', ['together.xyz', 'together.ai']],
    ['openrouter', ['openrouter.ai']],
    ['xai', ['x.ai']],
    ['deepseek', ['deepseek.com']],
    ['anthropic', ['anthropic.com']],
    ['openai', ['openai.com']],
  ];

  for (const [provider, domains] of providers) {
    if (domains.some(isHostOrSubdomain)) return provider;
  }

  return 'custom';
}
