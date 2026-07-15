import { consumptionResource, makeProvider, type LimitResource } from '../model/limits';
import { asRecord, errorMessage, getJson, numberValue } from './http';
import type { AdapterOptions, AdapterResult } from './types';

export const ZAI_SUBSCRIPTION_URL = 'https://api.z.ai/api/biz/subscription/list';
export const ZAI_QUOTA_URL = 'https://api.z.ai/api/monitor/usage/quota/limit';

const MONTH_SECONDS = 30 * 24 * 60 * 60;

function resetDate(value: unknown): string | undefined {
  const epochMs = numberValue(value);
  return epochMs !== undefined && Number.isFinite(new Date(epochMs).getTime())
    ? new Date(epochMs).toISOString()
    : undefined;
}

function classifyWindow(entry: Record<string, unknown>): { id: 'session' | 'weekly'; seconds: number } | undefined {
  const unit = numberValue(entry.unit);
  const count = numberValue(entry.number);
  if (!unit || !count || count <= 0) return undefined;
  const unitSeconds: Record<number, number> = {
    3: 60 * 60,
    4: 24 * 60 * 60,
    5: MONTH_SECONDS,
    6: 7 * 24 * 60 * 60,
  };
  const seconds = unitSeconds[unit] ? unitSeconds[unit] * count : undefined;
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return { id: seconds < 24 * 60 * 60 ? 'session' : 'weekly', seconds };
}

export function mapZaiQuota(payload: unknown): Record<string, LimitResource> {
  const root = asRecord(payload);
  const container = asRecord(root?.data) ?? root;
  const candidates = Array.isArray(container?.limits) ? container.limits : undefined;
  if (!candidates) throw new Error('Z.ai quota data was incomplete.');

  const resources: Record<string, LimitResource> = {};
  for (const candidate of candidates) {
    const entry = asRecord(candidate);
    if (!entry) continue;
    const type = entry.type ?? entry.name;
    if (type === 'TOKENS_LIMIT') {
      const window = classifyWindow(entry);
      const percentage = numberValue(entry.percentage);
      if (!window || percentage === undefined) continue;
      resources[window.id] = consumptionResource('percent', Math.min(100, Math.max(0, percentage)), 100, {
        ...(resetDate(entry.nextResetTime) ? { resetsAt: resetDate(entry.nextResetTime) } : {}),
        windowSeconds: window.seconds,
      });
    }
    if (type === 'TIME_LIMIT') {
      const used = numberValue(entry.currentValue);
      const limit = numberValue(entry.usage);
      if (used === undefined || limit === undefined || used < 0 || limit < 0) continue;
      resources.webSearches = consumptionResource('searches', used, limit, {
        ...(resetDate(entry.nextResetTime) ? { resetsAt: resetDate(entry.nextResetTime) } : {}),
        windowSeconds: MONTH_SECONDS,
      });
    }
  }
  return resources;
}

function planName(payload: unknown): string | undefined {
  const list = asRecord(payload)?.data;
  if (!Array.isArray(list)) return undefined;
  const first = asRecord(list[0]);
  return typeof first?.productName === 'string' && first.productName.trim() ? first.productName.trim() : undefined;
}

function isNoCodingPlan(payload: unknown): boolean {
  const root = asRecord(payload);
  return root?.success === false && typeof root.msg === 'string' && root.msg.toLowerCase().includes('coding plan');
}

/** Direct Z.ai adapter for the same subscription/quota endpoints used by OpenUsage. */
export async function fetchZaiUsage(apiKey: string, options: AdapterOptions = {}): Promise<AdapterResult> {
  if (!apiKey.trim()) {
    return { ok: false, providers: {}, errors: [{ providerId: 'zai', message: 'Add a Z.ai API key.' }] };
  }
  const headers = { Authorization: `Bearer ${apiKey.trim()}` };
  const [quotaResult, subscriptionResult] = await Promise.allSettled([
    getJson(ZAI_QUOTA_URL, headers, options.fetcher, options.timeoutMs),
    getJson(ZAI_SUBSCRIPTION_URL, headers, options.fetcher, options.timeoutMs),
  ]);

  if (quotaResult.status === 'rejected') {
    return { ok: false, providers: {}, errors: [{ providerId: 'zai', message: errorMessage(quotaResult.reason) }] };
  }
  if (isNoCodingPlan(quotaResult.value)) {
    return {
      ok: false,
      providers: {},
      errors: [{ providerId: 'zai', message: 'No active GLM Coding Plan was found for this key.' }],
    };
  }

  let resources: Record<string, LimitResource>;
  try {
    resources = mapZaiQuota(quotaResult.value);
  } catch (error) {
    return { ok: false, providers: {}, errors: [{ providerId: 'zai', message: errorMessage(error) }] };
  }
  if (Object.keys(resources).length === 0) {
    return { ok: false, providers: {}, errors: [{ providerId: 'zai', message: 'Z.ai returned no usable quota meters.' }] };
  }

  const plan = subscriptionResult.status === 'fulfilled' ? planName(subscriptionResult.value) : undefined;
  const now = options.now?.() ?? new Date();
  return { ok: true, providers: { zai: makeProvider('Z.ai', resources, now, plan) }, errors: [] };
}
