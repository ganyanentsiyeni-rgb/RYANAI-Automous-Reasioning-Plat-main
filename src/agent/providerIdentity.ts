import type { BrainId } from './operationsCore.js';

export function providerIdentityForAttempt(
  brain: BrainId,
  endpoint: string,
  adapter: string,
  overrideProvider?: string,
): string {
  const explicitProvider = overrideProvider?.trim().toLowerCase();
  if (explicitProvider) return explicitProvider;

  const normalizedAdapter = adapter.trim().toLowerCase();
  if (normalizedAdapter === 'ollama') return 'ollama';

  let hostname: string;
  try {
    hostname = new URL(endpoint).hostname.toLowerCase();
  } catch {
    return 'custom';
  }

  const isHostOrSubdomain = (domain: string) =>
    hostname === domain || hostname.endsWith('.' + domain);

  if (isHostOrSubdomain('api.orcarouter.ai')) return 'orca';
  if (isHostOrSubdomain('api.ezkielyna.store')) return 'ezkielyna';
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
  if (isHostOrSubdomain('siliconflow.com') || isHostOrSubdomain('siliconflow.cn')) return brain === 'secondary' ? 'qwen' : 'siliconflow';
  if (isHostOrSubdomain('openrouter.ai')) return brain === 'secondary' ? 'qwen' : 'openrouter';
  if (isHostOrSubdomain('x.ai')) return 'xai';
  if (isHostOrSubdomain('deepseek.com')) return 'deepseek';
  if (isHostOrSubdomain('anthropic.com')) return 'anthropic';
  if (isHostOrSubdomain('openai.com')) return 'openai';

  return 'custom';
}
