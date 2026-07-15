import { describe, expect, it, vi } from 'vitest';
import { fetchOpenRouterUsage, OPENROUTER_CREDITS_URL } from './openrouter';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

describe('OpenRouter adapter', () => {
  it('maps account credits, balance, key cap, and tier', async () => {
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url === OPENROUTER_CREDITS_URL
        ? json({ data: { total_usage: 37.5, total_credits: 100 } })
        : json({ data: { usage: 12, limit: 20, is_free_tier: false, usage_daily: 2 } }),
    );
    const result = await fetchOpenRouterUsage('sk-or-test', {
      fetcher,
      now: () => new Date('2026-07-14T12:00:00Z'),
    });

    const provider = result.providers.openrouter;
    expect(provider?.plan).toBe('Pay as you go');
    expect(provider?.resources.credits).toMatchObject({ used: 37.5, limit: 100, remaining: 62.5 });
    expect(provider?.resources.balance).toMatchObject({ available: 62.5 });
    expect(provider?.resources.keyLimit).toMatchObject({ used: 12, limit: 20 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer sk-or-test' });
  });

  it('preserves a usable /key result when /credits fails', async () => {
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url === OPENROUTER_CREDITS_URL
        ? json({ error: 'down' }, 503)
        : json({ data: { usage: 4, limit: 10, is_free_tier: true } }),
    );
    const result = await fetchOpenRouterUsage('key', { fetcher });
    expect(result.providers.openrouter?.resources.keyLimit?.used).toBe(4);
    expect(result.errors[0]?.message).toContain('503');
  });
});
