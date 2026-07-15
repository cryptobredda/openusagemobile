import { fetchBridgeUsage } from '../adapters/bridge';
import { fetchOpenRouterUsage } from '../adapters/openrouter';
import type { AdapterResult } from '../adapters/types';
import { fetchZaiUsage } from '../adapters/zai';
import {
  LIMITS_SCHEMA,
  consumptionResource,
  balanceResource,
  makeProvider,
  type LimitsEnvelope,
} from '../model/limits';
import type { Preferences } from '../storage/preferences';
import { getSecret, SecretStorageError } from '../storage/secrets';
import { reconcileUsageResults, type SourceResults } from './reconcile';

export function createDemoEnvelope(now = new Date()): LimitsEnvelope {
  const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
  const providers: LimitsEnvelope['providers'] = {
    codex: makeProvider(
      'Codex',
      {
        session: consumptionResource('percent', 68, 100, { resetsAt: inMinutes(96), windowSeconds: 18_000 }),
        weekly: consumptionResource('percent', 43, 100, { resetsAt: inMinutes(4_410), windowSeconds: 604_800 }),
        credits: balanceResource('credits', 821),
      },
      now,
      'Pro',
    ),
    claude: makeProvider(
      'Claude',
      {
        session: consumptionResource('percent', 31, 100, { resetsAt: inMinutes(214), windowSeconds: 18_000 }),
        weekly: consumptionResource('percent', 79, 100, { resetsAt: inMinutes(2_760), windowSeconds: 604_800 }),
        extraUsage: consumptionResource('usd', 14.82, 50),
      },
      now,
      'Max 5x',
    ),
    openrouter: makeProvider(
      'OpenRouter',
      {
        credits: consumptionResource('usd', 36.42, 100),
        balance: balanceResource('usd', 63.58),
      },
      now,
      'Pay as you go',
    ),
  };
  return { schema: LIMITS_SCHEMA, generatedAt: now.toISOString(), providers, errors: [] };
}

/** Refreshes enabled sources while retaining last-good snapshots when a source fails. */
export async function refreshUsage(preferences: Preferences, previous?: LimitsEnvelope): Promise<LimitsEnvelope> {
  const now = new Date();
  if (preferences.demoMode) return createDemoEnvelope(now);

  const pending: [keyof SourceResults, Promise<AdapterResult>][] = [];
  if (preferences.enabled.bridge) {
    pending.push([
      'bridge',
      getSecret('bridge.accessToken').then((accessToken) =>
        fetchBridgeUsage({ baseUrl: preferences.bridgeBaseUrl, accessToken: accessToken ?? '' }),
      ),
    ]);
  }
  if (preferences.enabled.openrouter) {
    pending.push([
      'openrouter',
      getSecret('openrouter.apiKey').then((key) => fetchOpenRouterUsage(key ?? '')),
    ]);
  }
  if (preferences.enabled.zai) {
    pending.push(['zai', getSecret('zai.apiKey').then((key) => fetchZaiUsage(key ?? ''))]);
  }

  const results: SourceResults = {};
  await Promise.all(pending.map(async ([source, request]) => {
    try {
      results[source] = await request;
    } catch (error) {
      results[source] = {
        ok: false,
        providers: {},
        errors: [{
          providerId: source,
          message: error instanceof SecretStorageError
            ? error.message
            : 'The source refresh could not complete. Last-good data is still shown when available.',
        }],
      };
    }
  }));
  return reconcileUsageResults(preferences, previous, results, now);
}
