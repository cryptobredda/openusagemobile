import { describe, expect, it } from 'vitest';
import { makeProvider, consumptionResource, type LimitsEnvelope } from '../model/limits';
import { DEFAULT_PREFERENCES } from '../storage/preferences';
import { reconcileUsageResults } from './reconcile';

const old = new Date('2026-07-14T10:00:00Z');
const afterExpiry = new Date('2026-07-14T10:06:00Z');
const provider = (name: string) => makeProvider(name, { session: consumptionResource('percent', 10, 100) }, old);

function previous(providers: LimitsEnvelope['providers']): LimitsEnvelope {
  return { schema: 'openusage.limits.v1', generatedAt: old.toISOString(), providers, errors: [] };
}

describe('source reconciliation', () => {
  it('marks retained last-good data stale after a failed refresh', () => {
    const preferences = { ...DEFAULT_PREFERENCES, demoMode: false, enabled: { ...DEFAULT_PREFERENCES.enabled, openrouter: true } };
    const result = reconcileUsageResults(
      preferences,
      previous({ openrouter: provider('OpenRouter') }),
      { openrouter: { ok: false, providers: {}, errors: [{ providerId: 'openrouter', message: 'offline' }] } },
      afterExpiry,
    );
    expect(result.providers.openrouter?.stale).toBe(true);
    expect(result.providers.openrouter?.fetchedAt).toBe(old.toISOString());
  });

  it('uses a successful bridge provider set as authoritative, including deletions', () => {
    const preferences = { ...DEFAULT_PREFERENCES, demoMode: false, enabled: { ...DEFAULT_PREFERENCES.enabled, bridge: true } };
    const result = reconcileUsageResults(
      preferences,
      previous({ claude: provider('Claude'), codex: provider('Codex') }),
      { bridge: { ok: true, providers: { codex: provider('Codex') }, errors: [] } },
      old,
    );
    expect(Object.keys(result.providers)).toEqual(['codex']);
  });

  it('accepts a successful empty bridge response instead of reviving old providers', () => {
    const preferences = { ...DEFAULT_PREFERENCES, demoMode: false, enabled: { ...DEFAULT_PREFERENCES.enabled, bridge: true } };
    const result = reconcileUsageResults(
      preferences,
      previous({ claude: provider('Claude') }),
      { bridge: { ok: true, providers: {}, errors: [] } },
      old,
    );
    expect(result.providers).toEqual({});
  });
});
