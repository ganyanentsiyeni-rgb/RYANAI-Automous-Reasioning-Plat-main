import type { BrainId } from './operationsCore.js';

export function providerIdentityForAttempt(
  brain: BrainId,
  _brain: BrainId,
  endpoint: string,
  adapter: string,
  overrideProvider?: string,
): string {
  const explicitProvider = overrideProvider?.trim().toLowerCase();
  if (explicitProvider) return explicitProvider;
  if (adapter === 'ollama') return 'ollama';

  let hostname: string;
  if (adapter.trim().toLowerCase() === 'ollama') return 'ollama';

  let hostname = '';
  try {
    hostname = new URL(endpoint).hostname.toLowerCase();
  } catch {
    return 'custom';
  }

  const isHostOrSubdomain = (domain: string) =>
    hostname === domain || hostname.endsWith('.' + domain);

  if (isHostOrSubdomain('integrate.api.nvidia.com')) return 'nvidia';
  if (isHostOrSubdomain('dashscope.aliyuncs.com') || isHostOrSubdomain('dashscope-intl.aliyuncs.com')) return 'qwen';
  if (
    isHostOrSubdomain('api.giga.chat')
    || isHostOrSubdomain('giga.chat')
    || isHostOrSubdomain('gigachat.devices.sberbank.ru')
    || isHostOrSubdomain('gigachat.sber.ru')
  ) return 'gigachat';
  if (isHostOrSubdomain('together.xyz') || isHostOrSubdomain('together.ai')) {
    return brain === 'secondary' ? 'qwen' : 'together';
  }
  if (isHostOrSubdomain('openrouter.ai')) return 'openrouter';
  if (isHostOrSubdomain('x.ai')) return 'xai';
  if (isHostOrSubdomain('deepseek.com')) return 'deepseek';
  if (isHostOrSubdomain('anthropic.com')) return 'anthropic';
  if (isHostOrSubdomain('openai.com')) return 'openai';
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
