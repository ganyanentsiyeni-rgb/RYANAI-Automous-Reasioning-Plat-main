import type { BrainId } from './operationsCore.js';

export function providerIdentityForAttempt(_brain: BrainId, endpoint: string, adapter: string, overrideProvider?: string): string {
  if (overrideProvider) return overrideProvider.trim().toLowerCase();
  if (adapter === 'ollama') return 'ollama';
  let hostname: string;
export function providerIdentityForAttempt(brain: BrainId, endpoint: string, adapter: string, overrideProvider?: string): string {
  if (overrideProvider) return overrideProvider;
  if (adapter === 'ollama') return 'ollama';
  let hostname = '';
  try { hostname = new URL(endpoint).hostname.toLowerCase(); }
  catch { return 'custom'; }

  const isHostOrSubdomain = (domain: string) => hostname === domain || hostname.endsWith('.' + domain);
  if (isHostOrSubdomain('integrate.api.nvidia.com')) return 'nvidia';
  if (isHostOrSubdomain('dashscope.aliyuncs.com') || isHostOrSubdomain('dashscope-intl.aliyuncs.com')) return 'qwen';
  if (isHostOrSubdomain('api.giga.chat') || isHostOrSubdomain('giga.chat') || isHostOrSubdomain('gigachat.devices.sberbank.ru') || isHostOrSubdomain('gigachat.sber.ru')) return 'gigachat';
  if (isHostOrSubdomain('together.xyz') || isHostOrSubdomain('together.ai')) return 'together';
  if (isHostOrSubdomain('openrouter.ai')) return 'openrouter';
  if (isHostOrSubdomain('x.ai')) return 'xai';
  if (isHostOrSubdomain('deepseek.com')) return 'deepseek';
  if (isHostOrSubdomain('anthropic.com')) return 'anthropic';
  if (isHostOrSubdomain('openai.com')) return 'openai';
  if (isHostOrSubdomain('api.together.xyz') || isHostOrSubdomain('together.xyz') || isHostOrSubdomain('together.ai')) {
    return brain === 'secondary' ? 'qwen' : 'together';
  }
  if (isHostOrSubdomain('openrouter.ai')) return 'openrouter';
  if (isHostOrSubdomain('api.x.ai') || isHostOrSubdomain('x.ai')) return 'xai';
  if (isHostOrSubdomain('api.deepseek.com') || isHostOrSubdomain('deepseek.com')) return 'deepseek';
  if (isHostOrSubdomain('api.anthropic.com') || isHostOrSubdomain('anthropic.com')) return 'anthropic';
  if (isHostOrSubdomain('api.openai.com') || isHostOrSubdomain('openai.com')) return 'openai';
  return 'custom';
}
