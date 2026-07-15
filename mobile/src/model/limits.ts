export const LIMITS_SCHEMA = 'openusage.limits.v1' as const;
export const FRESHNESS_MS = 5 * 60 * 1000;

export type ResourceKind = 'consumption' | 'balance';
export type ResourceUnit = 'percent' | 'usd' | 'credits' | 'requests' | 'tokens' | 'searches' | 'count' | string;

export interface LimitResource {
  [key: string]: unknown;
  kind: ResourceKind;
  unit: ResourceUnit;
  used?: number;
  limit?: number;
  remaining?: number;
  utilization?: number;
  available?: number;
  resetsAt?: string;
  windowSeconds?: number;
  estimated?: boolean;
  /** Optional expiry-list timestamps supplied by credit/balance resources. */
  expiresAt?: string[];
}

export interface LimitsProvider {
  [key: string]: unknown;
  displayName: string;
  plan?: string;
  fetchedAt: string;
  expiresAt: string;
  stale: boolean;
  resources: Record<string, LimitResource>;
}

export interface LimitsError {
  providerId: string;
  message: string;
}

export interface LimitsEnvelope {
  schema: typeof LIMITS_SCHEMA;
  generatedAt: string;
  providers: Record<string, LimitsProvider>;
  errors: LimitsError[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

const validISODate = (value: unknown): string | undefined => {
  const stringValue = nonEmptyString(value);
  return stringValue && Number.isFinite(Date.parse(stringValue)) ? new Date(stringValue).toISOString() : undefined;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Strictly projects unknown JSON into the public OpenUsage Limits v1 contract.
 * Invalid providers/resources are dropped instead of becoming invented zeroes.
 */
export function normalizeLimitsEnvelope(input: unknown, now = new Date()): LimitsEnvelope {
  if (!isRecord(input) || input.schema !== LIMITS_SCHEMA) {
    throw new Error('The bridge did not return an OpenUsage Limits v1 envelope.');
  }

  const generatedAt = validISODate(input.generatedAt) ?? now.toISOString();
  const providers: Record<string, LimitsProvider> = {};
  if (isRecord(input.providers)) {
    for (const [providerId, candidate] of Object.entries(input.providers)) {
      const normalized = normalizeProvider(candidate, now);
      if (normalized && providerId.trim()) providers[providerId] = normalized;
    }
  }

  const errors = Array.isArray(input.errors)
    ? input.errors.flatMap((candidate): LimitsError[] => {
        if (!isRecord(candidate)) return [];
        const providerId = nonEmptyString(candidate.providerId);
        const message = nonEmptyString(candidate.message);
        return providerId && message ? [{ providerId, message }] : [];
      })
    : [];

  return { schema: LIMITS_SCHEMA, generatedAt, providers, errors };
}

export function normalizeProvider(input: unknown, now = new Date()): LimitsProvider | undefined {
  if (!isRecord(input)) return undefined;
  const displayName = nonEmptyString(input.displayName);
  const fetchedAt = validISODate(input.fetchedAt);
  if (!displayName || !fetchedAt || !isRecord(input.resources)) return undefined;

  const expiresAt = validISODate(input.expiresAt) ?? new Date(Date.parse(fetchedAt) + FRESHNESS_MS).toISOString();
  const resources: Record<string, LimitResource> = {};
  for (const [resourceId, candidate] of Object.entries(input.resources)) {
    const resource = normalizeResource(candidate);
    if (resource && resourceId.trim()) resources[resourceId] = resource;
  }
  const extensions = { ...input };
  for (const knownKey of ['displayName', 'plan', 'fetchedAt', 'expiresAt', 'stale', 'resources']) {
    delete extensions[knownKey];
  }
  return {
    ...extensions,
    displayName,
    ...(nonEmptyString(input.plan) ? { plan: nonEmptyString(input.plan) } : {}),
    fetchedAt,
    expiresAt,
    stale: now.getTime() > Date.parse(expiresAt),
    resources,
  };
}

export function normalizeResource(input: unknown): LimitResource | undefined {
  if (!isRecord(input)) return undefined;
  const kind = input.kind === 'consumption' || input.kind === 'balance' ? input.kind : undefined;
  const unit = nonEmptyString(input.unit);
  if (!kind || !unit) return undefined;

  const used = finiteNumber(input.used);
  const limit = finiteNumber(input.limit);
  const available = finiteNumber(input.available);
  if (kind === 'consumption' && used === undefined) return undefined;
  if (kind === 'balance' && available === undefined) return undefined;

  // Preserve provider-specific v1 extensions while canonicalizing every known contract field.
  const resource = { ...input } as LimitResource;
  for (const knownKey of [
    'kind',
    'unit',
    'used',
    'limit',
    'remaining',
    'utilization',
    'available',
    'resetsAt',
    'windowSeconds',
    'estimated',
    'expiresAt',
  ]) {
    delete resource[knownKey];
  }
  resource.kind = kind;
  resource.unit = unit;
  if (used !== undefined) resource.used = Math.max(0, used);
  if (limit !== undefined && limit >= 0) resource.limit = limit;
  if (available !== undefined) resource.available = Math.max(0, available);

  const remaining = finiteNumber(input.remaining);
  if (remaining !== undefined) resource.remaining = Math.max(0, remaining);
  else if (resource.used !== undefined && resource.limit !== undefined) {
    resource.remaining = Math.max(0, resource.limit - resource.used);
  }

  const utilization = finiteNumber(input.utilization);
  if (utilization !== undefined) resource.utilization = clamp(utilization, 0, 1);
  else if (resource.used !== undefined && resource.limit !== undefined && resource.limit > 0) {
    resource.utilization = clamp(resource.used / resource.limit, 0, 1);
  }

  const resetsAt = validISODate(input.resetsAt);
  if (resetsAt) resource.resetsAt = resetsAt;
  const expiryCandidates = Array.isArray(input.expiresAt)
    ? input.expiresAt
    : input.expiresAt === undefined
      ? []
      : [input.expiresAt];
  const expiries = expiryCandidates.flatMap((candidate) => {
    const date = validISODate(candidate);
    return date ? [date] : [];
  });
  if (expiries.length) resource.expiresAt = expiries.sort();
  else delete resource.expiresAt;
  const windowSeconds = finiteNumber(input.windowSeconds);
  if (windowSeconds !== undefined && windowSeconds > 0) resource.windowSeconds = windowSeconds;
  if (typeof input.estimated === 'boolean') resource.estimated = input.estimated;
  return resource;
}

export function makeProvider(
  displayName: string,
  resources: Record<string, LimitResource>,
  fetchedAt: Date,
  plan?: string,
): LimitsProvider {
  return {
    displayName,
    ...(plan ? { plan } : {}),
    fetchedAt: fetchedAt.toISOString(),
    expiresAt: new Date(fetchedAt.getTime() + FRESHNESS_MS).toISOString(),
    stale: false,
    resources,
  };
}

export function consumptionResource(
  unit: ResourceUnit,
  used: number,
  limit?: number,
  extras: Pick<LimitResource, 'resetsAt' | 'windowSeconds' | 'estimated'> = {},
): LimitResource {
  const safeUsed = Math.max(0, used);
  const safeLimit = limit === undefined ? undefined : Math.max(0, limit);
  return {
    kind: 'consumption',
    unit,
    used: safeUsed,
    ...(safeLimit !== undefined
      ? {
          limit: safeLimit,
          remaining: Math.max(0, safeLimit - safeUsed),
          utilization: safeLimit > 0 ? clamp(safeUsed / safeLimit, 0, 1) : 0,
        }
      : {}),
    ...extras,
  };
}

export function balanceResource(unit: ResourceUnit, available: number): LimitResource {
  return { kind: 'balance', unit, available: Math.max(0, available) };
}

export function resourceUtilization(resource: LimitResource): number | undefined {
  if (resource.kind !== 'consumption') return undefined;
  if (resource.utilization !== undefined) return clamp(resource.utilization, 0, 1);
  if (resource.used !== undefined && resource.limit !== undefined && resource.limit > 0) {
    return clamp(resource.used / resource.limit, 0, 1);
  }
  return undefined;
}

export function emptyEnvelope(now = new Date()): LimitsEnvelope {
  return { schema: LIMITS_SCHEMA, generatedAt: now.toISOString(), providers: {}, errors: [] };
}

export function labelForResource(resourceId: string): string {
  const known: Record<string, string> = {
    session: 'Session',
    weekly: 'Weekly',
    monthly: 'Monthly',
    credits: 'Credits',
    creditValue: 'Credit value',
    balance: 'Balance',
    keyLimit: 'Key limit',
    webSearches: 'Web searches',
    extraUsage: 'Extra usage',
    rateLimitResets: 'Rate-limit resets',
    spark: 'Spark session',
    sparkWeekly: 'Spark weekly',
    totalUsage: 'Total usage',
    autoUsage: 'Auto usage',
    apiUsage: 'API usage',
    onDemand: 'On demand',
    premiumCredits: 'Premium credits',
  };
  if (known[resourceId]) return known[resourceId];
  return resourceId.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
}
