import { describe, expect, it, vi } from 'vitest';
import { consumptionResource, makeProvider, type LimitsEnvelope } from '../model/limits';

const storage = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));

import { clearUsageCache, saveCachedEnvelope } from './cache';

describe('usage cache mutation ordering', () => {
  it('finishes a clear after an already in-flight save so stale data cannot land afterward', async () => {
    let releaseSave: (() => void) | undefined;
    let stored: string | null = null;
    storage.setItem.mockImplementation(async (_key: string, value: string) => {
      await new Promise<void>((resolve) => {
        releaseSave = resolve;
      });
      stored = value;
    });
    storage.removeItem.mockImplementation(async () => {
      stored = null;
    });

    const now = new Date('2026-07-14T12:00:00Z');
    const envelope: LimitsEnvelope = {
      schema: 'openusage.limits.v1',
      generatedAt: now.toISOString(),
      providers: {
        openrouter: makeProvider('OpenRouter', { credits: consumptionResource('usd', 1, 10) }, now),
      },
      errors: [],
    };
    const save = saveCachedEnvelope(envelope, 'old-account');
    await vi.waitFor(() => expect(storage.setItem).toHaveBeenCalledOnce());
    const clear = clearUsageCache();
    expect(storage.removeItem).not.toHaveBeenCalled();

    releaseSave?.();
    await Promise.all([save, clear]);

    expect(storage.removeItem).toHaveBeenCalledOnce();
    expect(stored).toBeNull();
  });
});
