import { describe, expect, it, vi } from 'vitest';
import { CACHE_PERSISTENCE_ISSUE, persistLiveReading } from './refresh-state';

describe('live-reading persistence', () => {
  it('resolves with a truthful warning when cache storage rejects', async () => {
    const persist = vi.fn().mockRejectedValue(new Error('disk unavailable'));

    await expect(persistLiveReading(persist)).resolves.toBe(CACHE_PERSISTENCE_ISSUE);
    expect(persist).toHaveBeenCalledOnce();
  });

  it('returns no warning after a successful cache write', async () => {
    await expect(persistLiveReading(vi.fn().mockResolvedValue(undefined))).resolves.toBeNull();
  });
});
