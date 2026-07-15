import { describe, expect, it } from 'vitest';
import { LIMITS_SCHEMA, normalizeLimitsEnvelope, normalizeResource } from './limits';

describe('OpenUsage Limits v1 normalization', () => {
  it('normalizes bounded consumption and recomputes staleness', () => {
    const envelope = normalizeLimitsEnvelope(
      {
        schema: LIMITS_SCHEMA,
        generatedAt: '2026-07-14T10:00:00Z',
        providers: {
          codex: {
            displayName: 'Codex',
            plan: 'Pro',
            fetchedAt: '2026-07-14T09:55:00Z',
            expiresAt: '2026-07-14T10:00:00Z',
            stale: false,
            resources: {
              session: { kind: 'consumption', unit: 'percent', used: 42, limit: 100 },
            },
            periodSpend: { today: 4.2 },
          },
        },
        errors: [],
      },
      new Date('2026-07-14T10:01:00Z'),
    );

    expect(envelope.providers.codex?.stale).toBe(true);
    expect(envelope.providers.codex?.resources.session).toMatchObject({
      used: 42,
      limit: 100,
      remaining: 58,
      utilization: 0.42,
    });
    expect(envelope.providers.codex?.periodSpend).toEqual({ today: 4.2 });
  });

  it('drops malformed resources instead of inventing zero values', () => {
    expect(normalizeResource({ kind: 'consumption', unit: 'percent' })).toBeUndefined();
    expect(normalizeResource({ kind: 'balance', unit: 'usd' })).toBeUndefined();
  });

  it('retains expiry lists and future provider extensions', () => {
    expect(
      normalizeResource({
        kind: 'balance',
        unit: 'credits',
        available: 8,
        expiresAt: ['2026-09-01T00:00:00Z', 'invalid'],
        providerNote: 'rollover',
      }),
    ).toMatchObject({
      available: 8,
      expiresAt: ['2026-09-01T00:00:00.000Z'],
      providerNote: 'rollover',
    });
  });

  it('removes malformed known fields while retaining unknown extensions', () => {
    expect(
      normalizeResource({
        kind: 'consumption',
        unit: 'widgets',
        used: 4,
        limit: 'oops',
        remaining: -20,
        utilization: 'oops',
        resetsAt: 'not-a-date',
        windowSeconds: -1,
        estimated: 'yes',
        expiresAt: ['bad'],
        futureMetric: 9,
      }),
    ).toEqual({
      kind: 'consumption',
      unit: 'widgets',
      used: 4,
      remaining: 0,
      futureMetric: 9,
    });
  });

  it('rejects a non-v1 bridge response', () => {
    expect(() => normalizeLimitsEnvelope({ schema: 'something-else' })).toThrow(/Limits v1/);
  });

  it('retains a valid provider snapshot with no current resources', () => {
    const envelope = normalizeLimitsEnvelope({
      schema: LIMITS_SCHEMA,
      generatedAt: '2026-07-14T10:00:00Z',
      providers: {
        zai: {
          displayName: 'Z.ai',
          fetchedAt: '2026-07-14T10:00:00Z',
          expiresAt: '2026-07-14T10:05:00Z',
          resources: {},
        },
      },
      errors: [],
    });
    expect(envelope.providers.zai?.resources).toEqual({});
  });
});
