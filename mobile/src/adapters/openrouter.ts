import {
  balanceResource,
  consumptionResource,
  makeProvider,
  type LimitResource,
} from '../model/limits';
import { asRecord, errorMessage, getJson, numberValue } from './http';
import type { AdapterOptions, AdapterResult } from './types';

export const OPENROUTER_CREDITS_URL = 'https://openrouter.ai/api/v1/credits';
export const OPENROUTER_KEY_URL = 'https://openrouter.ai/api/v1/key';

const dataObject = (payload: unknown) => asRecord(asRecord(payload)?.data);

/** Direct OpenRouter adapter matching the desktop fork's `/credits` and `/key` mapping. */
export async function fetchOpenRouterUsage(
  apiKey: string,
  options: AdapterOptions = {},
): Promise<AdapterResult> {
  if (!apiKey.trim()) {
    return { ok: false, providers: {}, errors: [{ providerId: 'openrouter', message: 'Add an OpenRouter API key.' }] };
  }

  const fetcher = options.fetcher;
  const timeout = options.timeoutMs;
  const headers = { Authorization: `Bearer ${apiKey.trim()}` };
  const [creditsResult, keyResult] = await Promise.allSettled([
    getJson(OPENROUTER_CREDITS_URL, headers, fetcher, timeout),
    getJson(OPENROUTER_KEY_URL, headers, fetcher, timeout),
  ]);

  const resources: Record<string, LimitResource> = {};
  let plan: string | undefined;
  const errors: AdapterResult['errors'] = [];

  if (creditsResult.status === 'fulfilled') {
    const data = dataObject(creditsResult.value);
    const totalUsage = numberValue(data?.total_usage);
    const totalCredits = numberValue(data?.total_credits);
    if (totalUsage !== undefined) {
      const used = Math.max(0, totalUsage);
      const lifetimeCredits = Math.max(0, totalCredits ?? 0);
      if (lifetimeCredits > 0) resources.credits = consumptionResource('usd', used, lifetimeCredits);
      resources.balance = balanceResource('usd', Math.max(0, lifetimeCredits - used));
    } else {
      errors.push({ providerId: 'openrouter', message: 'OpenRouter credits data was incomplete.' });
    }
  } else {
    errors.push({ providerId: 'openrouter', message: errorMessage(creditsResult.reason) });
  }

  if (keyResult.status === 'fulfilled') {
    const data = dataObject(keyResult.value);
    const limit = numberValue(data?.limit);
    if (limit !== undefined && limit > 0) {
      resources.keyLimit = consumptionResource('usd', Math.max(0, numberValue(data?.usage) ?? 0), limit);
    }
    if (typeof data?.is_free_tier === 'boolean') {
      plan = data.is_free_tier ? 'Free tier' : 'Pay as you go';
    }
  } else if (Object.keys(resources).length === 0) {
    errors.push({ providerId: 'openrouter', message: errorMessage(keyResult.reason) });
  }

  if (Object.keys(resources).length === 0) return { ok: false, providers: {}, errors };
  const now = options.now?.() ?? new Date();
  return {
    ok: true,
    providers: { openrouter: makeProvider('OpenRouter', resources, now, plan) },
    errors,
  };
}
