import { describe, expect, it, vi } from 'vitest';
import { refreshAndAcknowledgeResync } from './realtimeResyncRecovery';

describe('refreshAndAcknowledgeResync', () => {
  it('acknowledges only after an authoritative refresh succeeds', async () => {
    const acknowledge = vi.fn();
    const refreshed = await refreshAndAcknowledgeResync(async () => true, acknowledge);
    expect(refreshed).toBe(true);
    expect(acknowledge).toHaveBeenCalledOnce();
  });

  it('keeps resync pending when the refresh reports failure', async () => {
    const acknowledge = vi.fn();
    const refreshed = await refreshAndAcknowledgeResync(async () => false, acknowledge);
    expect(refreshed).toBe(false);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('does not acknowledge after the recovery effect is disposed', async () => {
    const acknowledge = vi.fn();
    let active = true;
    const refresh = vi.fn(async () => {
      active = false;
      return true;
    });
    const refreshed = await refreshAndAcknowledgeResync(refresh, acknowledge, () => active);
    expect(refreshed).toBe(true);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('keeps resync pending when the refresh rejects', async () => {
    const acknowledge = vi.fn();
    const refreshed = await refreshAndAcknowledgeResync(async () => { throw new Error('offline'); }, acknowledge);
    expect(refreshed).toBe(false);
    expect(acknowledge).not.toHaveBeenCalled();
  });
});
