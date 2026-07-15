import type { AdapterResult } from '../adapters/types';
import { LIMITS_SCHEMA, type LimitsEnvelope, type LimitsProvider } from '../model/limits';
import type { Preferences } from '../storage/preferences';

export interface SourceResults {
  bridge?: AdapterResult;
  openrouter?: AdapterResult;
  zai?: AdapterResult;
}

function withCurrentStaleness(provider: LimitsProvider, now: Date): LimitsProvider {
  return { ...provider, stale: now.getTime() > Date.parse(provider.expiresAt) };
}

function currentProviders(
  providers: Record<string, LimitsProvider>,
  now: Date,
): Record<string, LimitsProvider> {
  return Object.fromEntries(
    Object.entries(providers).map(([providerId, provider]) => [providerId, withCurrentStaleness(provider, now)]),
  );
}

/**
 * Reconciles per-source results with strict provenance:
 * - a successful bridge response replaces the entire prior bridge-owned set (including empty),
 * - a failed source retains only its prior last-good data,
 * - enabled direct adapters override a same-ID bridge provider when they succeed.
 */
export function reconcileUsageResults(
  preferences: Preferences,
  previous: LimitsEnvelope | undefined,
  results: SourceResults,
  now = new Date(),
): LimitsEnvelope {
  let providers: Record<string, LimitsProvider> = {};
  const errors: LimitsEnvelope['errors'] = [];

  if (preferences.enabled.bridge && results.bridge) {
    if (results.bridge.ok) providers = currentProviders(results.bridge.providers, now);
    else providers = currentProviders(previous?.providers ?? {}, now);
    errors.push(...results.bridge.errors);
  }

  const applyDirect = (providerId: 'openrouter' | 'zai', result?: AdapterResult) => {
    if (!preferences.enabled[providerId] || !result) return;
    if (result.ok) {
      const next = result.providers[providerId];
      if (next) providers[providerId] = withCurrentStaleness(next, now);
      else delete providers[providerId];
    } else if (!providers[providerId]) {
      const prior = previous?.providers[providerId];
      if (prior) providers[providerId] = withCurrentStaleness(prior, now);
    }
    errors.push(...result.errors);
  };

  applyDirect('openrouter', results.openrouter);
  applyDirect('zai', results.zai);

  return {
    schema: LIMITS_SCHEMA,
    generatedAt: now.toISOString(),
    providers,
    errors,
  };
}
