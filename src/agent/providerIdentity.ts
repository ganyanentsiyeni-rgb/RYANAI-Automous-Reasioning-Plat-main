import type { BrainId } from './operationsCore.js';

export function providerIdentityForAttempt(brain: BrainId, endpoint: string, adapter: string, overrideProvider?: string): string {
  if (overrideProvider) return overrideProvider;
  if (adapter === 'ollama') return 'ollama';
  let hostname: string;
  try { hostname = new URL(endpoint).hostname.toLowerCase(); }
  catch { return 'custom'; }

  const isHostOrSubdomain = (domain: string) => hostname === domain || hostname.endsWith('.' + domain);
  if (isHostOrSubdomain('integrate.api.nvidia.com')) return 'nvidia';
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
