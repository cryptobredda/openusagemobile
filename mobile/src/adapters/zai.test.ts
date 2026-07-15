import { describe, expect, it, vi } from 'vitest';
import { fetchZaiUsage, mapZaiQuota, ZAI_QUOTA_URL } from './zai';

const liveQuota = {
  code: 200,
  success: true,
  data: {
    limits: [
      { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 17, nextResetTime: 1782724971179 },
      { type: 'TOKENS_LIMIT', unit: 6, number: 1, percentage: 3, nextResetTime: 1783305486997 },
      { type: 'TIME_LIMIT', unit: 5, number: 1, usage: 1000, currentValue: 27, nextResetTime: 1785292686976 },
    ],
  },
};

describe('Z.ai adapter', () => {
  it('maps live token windows and monthly searches', () => {
    const resources = mapZaiQuota(liveQuota);
    expect(resources.session).toMatchObject({ used: 17, limit: 100, windowSeconds: 18_000 });
    expect(resources.weekly).toMatchObject({ used: 3, limit: 100, windowSeconds: 604_800 });
    expect(resources.webSearches).toMatchObject({ used: 27, limit: 1000, unit: 'searches' });
  });

  it('drops token windows whose computed duration overflows', () => {
    const resources = mapZaiQuota({
      data: {
        limits: [{ type: 'TOKENS_LIMIT', unit: 6, number: Number.MAX_VALUE, percentage: 12 }],
      },
    });
    expect(resources).toEqual({});
  });

  it('adds the best-effort subscription name', async () => {
    const fetcher = vi.fn(async (url: string) =>
      new Response(
        JSON.stringify(
          url === ZAI_QUOTA_URL
            ? liveQuota
            : { data: [{ productName: 'GLM Coding Pro' }], success: true },
        ),
        { status: 200 },
      ),
    );
    const result = await fetchZaiUsage('zai-key', { fetcher });
    expect(result.providers.zai?.plan).toBe('GLM Coding Pro');
    expect(result.errors).toEqual([]);
  });

  it('surfaces the valid-key/no-plan response', async () => {
    const fetcher = vi.fn(async (url: string) =>
      new Response(
        JSON.stringify(
          url === ZAI_QUOTA_URL
            ? { success: false, code: 500, msg: 'No coding plan available' }
            : { data: [] },
        ),
        { status: 200 },
      ),
    );
    const result = await fetchZaiUsage('zai-key', { fetcher });
    expect(result.providers).toEqual({});
    expect(result.errors[0]?.message).toMatch(/No active GLM Coding Plan/);
  });
});
