import { describe, expect, it, vi } from 'vitest';
import { bridgeLimitsUrl, fetchBridgeUsage } from './bridge';
import { LIMITS_SCHEMA } from '../model/limits';

describe('authenticated desktop bridge adapter', () => {
  it('requests /v1/limits with a bearer token and validates the envelope', async () => {
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          schema: LIMITS_SCHEMA,
          generatedAt: '2026-07-14T12:00:00Z',
          providers: {
            codex: {
              displayName: 'Codex',
              fetchedAt: '2026-07-14T12:00:00Z',
              expiresAt: '2026-07-14T12:05:00Z',
              stale: false,
              resources: { session: { kind: 'consumption', unit: 'percent', used: 5, limit: 100 } },
            },
          },
          errors: [],
        }),
        { status: 200 },
      ),
    );
    const result = await fetchBridgeUsage({
      baseUrl: 'https://desk.example.net/',
      accessToken: 'private-token',
      fetcher,
      now: () => new Date('2026-07-14T12:01:00Z'),
    });

    expect(result.providers.codex?.resources.session?.utilization).toBe(0.05);
    expect(fetcher).toHaveBeenCalledWith(
      'https://desk.example.net/v1/limits',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer private-token' }) }),
    );
  });

  it('never attempts an unauthenticated request', async () => {
    const fetcher = vi.fn();
    const result = await fetchBridgeUsage({ baseUrl: 'https://desk.example.net', accessToken: '', fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.errors[0]?.message).toMatch(/access token/);
  });

  it('requires TLS for public bridges and rejects embedded URL credentials', () => {
    expect(() => bridgeLimitsUrl('http://public.example.com')).toThrow(/must use HTTPS/);
    expect(() => bridgeLimitsUrl('http://fcredit.example.com')).toThrow(/must use HTTPS/);
    expect(() => bridgeLimitsUrl('https://user:pass@bridge.example.com')).toThrow(/cannot contain credentials/);
    expect(bridgeLimitsUrl('http://192.168.1.40:6737')).toBe('http://192.168.1.40:6737/v1/limits');
  });
});
