import type { LimitResource } from '../../shared/contracts.js'
import type { ProviderResult } from './types.js'
import { ProviderRequestError } from './types.js'

const SESSION_SECONDS = 5 * 60 * 60
const WEEK_SECONDS = 7 * 24 * 60 * 60
const MONTH_SECONDS = 30 * 24 * 60 * 60

type JsonObject = Record<string, unknown>

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

export function boolValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === 'true') return true
  if (value === 0 || value === 'false') return false
  return null
}

export function clamp(value: number, minimum = 0, maximum = 100): number {
  return Math.min(maximum, Math.max(minimum, value))
}

function isoDate(value: unknown, epochUnit: 'auto' | 'milliseconds' | 'seconds' = 'auto'): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
  }
  const numeric = numberValue(value)
  if (numeric === null) return undefined
  const milliseconds = epochUnit === 'milliseconds'
    ? numeric
    : epochUnit === 'seconds'
      ? numeric * 1000
      : Math.abs(numeric) < 10_000_000_000
        ? numeric * 1000
        : numeric
  const date = new Date(milliseconds)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

function consumption(
  unit: string,
  used: number,
  limit?: number,
  options: { resetsAt?: string; windowSeconds?: number; estimated?: boolean } = {}
): LimitResource {
  const resource: LimitResource = { kind: 'consumption', unit, used: Math.max(0, used), ...options }
  if (limit !== undefined) {
    resource.limit = Math.max(0, limit)
    resource.remaining = Math.max(0, limit - used)
    if (limit > 0) resource.utilization = clamp(used / limit, 0, 1)
  }
  return resource
}

function balance(unit: string, available: number, extra: Record<string, unknown> = {}): LimitResource {
  return { kind: 'balance', unit, available: Math.max(0, available), ...extra }
}

function unwrapData(value: unknown): JsonObject | null {
  if (!isObject(value)) return null
  return isObject(value.data) ? value.data : value
}

export function mapOpenRouter(creditsPayload: unknown, keyPayload: unknown): ProviderResult {
  const credits = unwrapData(creditsPayload)
  const key = unwrapData(keyPayload)
  const resources: Record<string, LimitResource> = {}
  const periodSpend: Record<string, number> = {}

  if (credits) {
    const totalUsage = numberValue(credits.total_usage)
    if (totalUsage !== null) {
      const used = Math.max(0, totalUsage)
      const totalCredits = Math.max(0, numberValue(credits.total_credits) ?? 0)
      if (totalCredits > 0) resources.credits = consumption('usd', used, totalCredits)
      resources.balance = balance('usd', Math.max(0, totalCredits - used))
    }
  }

  let plan: string | undefined
  if (key) {
    const daily = numberValue(key.usage_daily)
    const weekly = numberValue(key.usage_weekly)
    const monthly = numberValue(key.usage_monthly)
    if (daily !== null) periodSpend.today = Math.max(0, daily)
    if (weekly !== null) periodSpend.thisWeek = Math.max(0, weekly)
    if (monthly !== null) periodSpend.thisMonth = Math.max(0, monthly)
    const limit = numberValue(key.limit)
    if (limit !== null && limit > 0) {
      resources.keyLimit = consumption('usd', Math.max(0, numberValue(key.usage) ?? 0), limit)
    }
    const freeTier = boolValue(key.is_free_tier)
    if (freeTier !== null) plan = freeTier ? 'Free tier' : 'Pay as you go'
  }

  if (Object.keys(resources).length === 0 && Object.keys(periodSpend).length === 0) {
    throw new ProviderRequestError('OpenRouter returned no recognizable usage values.')
  }
  return {
    providerId: 'openrouter',
    displayName: 'OpenRouter',
    ...(plan ? { plan } : {}),
    resources,
    ...(Object.keys(periodSpend).length > 0 ? { extensions: { periodSpend } } : {})
  }
}

export function mapZai(quotaPayload: unknown, subscriptionPayload?: unknown): ProviderResult {
  if (!isObject(quotaPayload)) throw new ProviderRequestError('Z.ai returned an unreadable quota response.')
  if (quotaPayload.success === false && String(quotaPayload.msg ?? '').toLowerCase().includes('coding plan')) {
    throw new ProviderRequestError('No active GLM Coding Plan was found for this key.')
  }
  const container = isObject(quotaPayload.data) ? quotaPayload.data : quotaPayload
  if (!Array.isArray(container.limits)) throw new ProviderRequestError('Z.ai quota response changed.')

  const resources: Record<string, LimitResource> = {}
  for (const raw of container.limits) {
    if (!isObject(raw)) continue
    const type = raw.type ?? raw.name
    if (type === 'TOKENS_LIMIT') {
      const unit = numberValue(raw.unit)
      const count = numberValue(raw.number)
      const used = numberValue(raw.percentage)
      if (unit === null || count === null || count <= 0 || used === null) continue
      const unitSeconds: Record<number, number> = {
        3: 60 * 60,
        4: 24 * 60 * 60,
        5: MONTH_SECONDS,
        6: WEEK_SECONDS
      }
      const seconds = unitSeconds[unit] ? unitSeconds[unit] * count : undefined
      if (!seconds || !Number.isFinite(seconds) || seconds <= 0) continue
      const resetsAt = isoDate(raw.nextResetTime, 'milliseconds')
      if (seconds < 24 * 60 * 60) {
        resources.session = consumption('percent', clamp(used), 100, {
          ...(resetsAt ? { resetsAt } : {}),
          windowSeconds: seconds
        })
      } else {
        resources.weekly = consumption('percent', clamp(used), 100, {
          ...(resetsAt ? { resetsAt } : {}),
          windowSeconds: seconds
        })
      }
    }
    if (type === 'TIME_LIMIT') {
      const used = numberValue(raw.currentValue)
      const limit = numberValue(raw.usage)
      if (used === null || limit === null || used < 0 || limit < 0) continue
      const resetsAt = isoDate(raw.nextResetTime, 'milliseconds')
      resources.webSearches = consumption('searches', used, limit, {
        ...(resetsAt ? { resetsAt } : {}),
        windowSeconds: MONTH_SECONDS
      })
    }
  }

  let plan: string | undefined
  if (isObject(subscriptionPayload) && Array.isArray(subscriptionPayload.data)) {
    const first = subscriptionPayload.data.find(isObject)
    if (first && typeof first.productName === 'string' && first.productName.trim()) plan = first.productName.trim()
  }
  return {
    providerId: 'zai',
    displayName: 'Z.ai',
    ...(plan ? { plan } : {}),
    resources
  }
}

export function mapClaude(payload: unknown, metadata: Record<string, unknown> = {}): ProviderResult {
  if (!isObject(payload)) throw new ProviderRequestError('Claude usage response changed.')
  const resources: Record<string, LimitResource> = {}
  const appendWindow = (key: string, resourceKey: string, seconds: number): void => {
    const value = payload[key]
    if (!isObject(value)) return
    const used = numberValue(value.utilization)
    if (used === null) return
    const resetsAt = isoDate(value.resets_at)
    resources[resourceKey] = consumption('percent', clamp(used), 100, {
      ...(resetsAt ? { resetsAt } : {}),
      windowSeconds: seconds
    })
  }
  appendWindow('five_hour', 'session', SESSION_SECONDS)
  appendWindow('seven_day', 'weekly', WEEK_SECONDS)
  appendWindow('seven_day_sonnet', 'sonnet', WEEK_SECONDS)

  if (Array.isArray(payload.limits)) {
    for (const item of payload.limits) {
      if (!isObject(item) || item.kind !== 'weekly_scoped' || !isObject(item.scope) || !isObject(item.scope.model)) continue
      if (item.scope.model.display_name !== 'Fable') continue
      const percent = numberValue(item.percent)
      if (percent === null) continue
      const resetsAt = isoDate(item.resets_at)
      resources.fable = consumption('percent', clamp(percent), 100, {
        ...(resetsAt ? { resetsAt } : {}),
        windowSeconds: WEEK_SECONDS
      })
    }
  }

  if (isObject(payload.extra_usage) && payload.extra_usage.is_enabled === true) {
    const usedCents = numberValue(payload.extra_usage.used_credits)
    const limitCents = numberValue(payload.extra_usage.monthly_limit)
    if (usedCents !== null) {
      if (limitCents !== null && limitCents > 0) {
        resources.extraUsage = consumption('usd', usedCents / 100, limitCents / 100)
      } else {
        resources.extraUsage = consumption('usd', usedCents / 100)
      }
    }
  }

  const subscription = typeof metadata.subscriptionType === 'string' ? metadata.subscriptionType.trim() : ''
  const tier = typeof metadata.rateLimitTier === 'string' ? metadata.rateLimitTier.match(/\d+x/i)?.[0] : undefined
  const plan = subscription ? `${titleCase(subscription)}${tier ? ` ${tier}` : ''}` : undefined
  return { providerId: 'claude', displayName: 'Claude', ...(plan ? { plan } : {}), resources }
}

export function mapCodex(
  payload: unknown,
  headers: Headers = new Headers(),
  now = new Date(),
  resetCreditsPayload?: unknown
): ProviderResult {
  if (!isObject(payload)) throw new ProviderRequestError('Codex usage response changed.')
  const resources: Record<string, LimitResource> = {}
  const rateLimit = isObject(payload.rate_limit) ? payload.rate_limit : {}
  const candidates: Array<{ slot: 'session' | 'weekly'; value: JsonObject; header: number | null }> = []
  for (const [field, slot, headerName] of [
    ['primary_window', 'session', 'x-codex-primary-used-percent'],
    ['secondary_window', 'weekly', 'x-codex-secondary-used-percent']
  ] as const) {
    const raw = rateLimit[field]
    const header = numberValue(headers.get(headerName))
    if (isObject(raw) || header !== null) candidates.push({ slot, value: isObject(raw) ? raw : {}, header })
  }
  for (const candidate of candidates) {
    const seconds = numberValue(candidate.value.limit_window_seconds)
    const key = seconds === SESSION_SECONDS ? 'session' : seconds === WEEK_SECONDS ? 'weekly' : candidate.slot
    const used = numberValue(candidate.value.used_percent) ?? candidate.header
    if (used === null) continue
    const resetAt = numberValue(candidate.value.reset_at)
    const resetAfter = numberValue(candidate.value.reset_after_seconds)
    const resetsAt = resetAt !== null
      ? isoDate(resetAt, 'seconds')
      : resetAfter !== null
        ? new Date(now.getTime() + resetAfter * 1000).toISOString()
        : undefined
    resources[key] = consumption('percent', Math.max(0, used), 100, {
      ...(resetsAt ? { resetsAt } : {}),
      windowSeconds: seconds ?? (key === 'session' ? SESSION_SECONDS : WEEK_SECONDS)
    })
  }

  if (Array.isArray(payload.additional_rate_limits)) {
    const spark = payload.additional_rate_limits.find((item) => isObject(item) &&
      [item.limit_name, item.metered_feature].some((name) => typeof name === 'string' && name.toLowerCase().includes('spark')))
    if (isObject(spark) && isObject(spark.rate_limit)) {
      for (const [field, fallbackKey, fallbackSeconds] of [
        ['primary_window', 'spark', SESSION_SECONDS],
        ['secondary_window', 'sparkWeekly', WEEK_SECONDS]
      ] as const) {
        const windowData: unknown = spark.rate_limit[field]
        if (!isObject(windowData)) continue
        const used = numberValue(windowData.used_percent)
        if (used === null) continue
        const seconds: number = numberValue(windowData.limit_window_seconds) ?? fallbackSeconds
        const key = seconds === SESSION_SECONDS ? 'spark' : seconds === WEEK_SECONDS ? 'sparkWeekly' : fallbackKey
        const resetsAt = isoDate(windowData.reset_at, 'seconds')
        resources[key] = consumption('percent', Math.max(0, used), 100, {
          ...(resetsAt ? { resetsAt } : {}), windowSeconds: seconds
        })
      }
    }
  }

  const creditsObject = isObject(payload.credits) ? payload.credits : null
  const creditBalance = numberValue(creditsObject?.balance) ?? numberValue(headers.get('x-codex-credits-balance'))
  if (creditBalance !== null) {
    const credits = Math.max(0, Math.floor(creditBalance))
    resources.credits = balance('credits', credits)
    resources.creditValue = balance('usd', credits * 0.04, { estimated: false })
  }
  const embeddedResetCredits = isObject(payload.rate_limit_reset_credits)
    ? payload.rate_limit_reset_credits
    : null
  const dedicatedResetCredits = isObject(resetCreditsPayload) &&
    numberValue(resetCreditsPayload.available_count) !== null
    ? resetCreditsPayload
    : null
  const resetCredits = dedicatedResetCredits ?? embeddedResetCredits
  if (resetCredits) {
    const available = numberValue(resetCredits.available_count)
    if (available !== null) {
      const expiries = Array.isArray(resetCredits.credits)
        ? resetCredits.credits.flatMap((candidate): string[] => {
            if (!isObject(candidate)) return []
            if (typeof candidate.status === 'string' && candidate.status !== 'available') return []
            const expiry = isoDate(candidate.expires_at)
            return expiry ? [expiry] : []
          }).sort()
        : []
      resources.rateLimitResets = balance('resets', Math.max(0, Math.floor(available)), {
        ...(expiries.length > 0 ? { expiresAt: expiries } : {})
      })
    }
  }

  const plan = typeof payload.plan_type === 'string' ? titleCase(payload.plan_type) : undefined
  return { providerId: 'codex', displayName: 'Codex', ...(plan ? { plan } : {}), resources }
}

export function mapCopilot(payload: unknown): ProviderResult {
  if (!isObject(payload)) throw new ProviderRequestError('Copilot usage response changed.')
  const resources: Record<string, LimitResource> = {}
  const resetRaw = typeof payload.quota_reset_date === 'string' ? payload.quota_reset_date : payload.limited_user_reset_date
  const resetsAt = isoDate(resetRaw)
  const snapshots = isObject(payload.quota_snapshots) ? payload.quota_snapshots : null

  const appendSnapshot = (field: string, key: string): boolean => {
    const snapshot = snapshots?.[field]
    if (!isObject(snapshot)) return false
    const entitlement = numberValue(snapshot.entitlement)
    const remaining = numberValue(snapshot.remaining)
    if (snapshot.unlimited === true || entitlement === -1 || remaining === -1 || entitlement === 0) return false
    const percentRemaining = numberValue(snapshot.percent_remaining)
    const usedPercent = percentRemaining !== null
      ? clamp(100 - percentRemaining)
      : entitlement !== null && entitlement > 0 && remaining !== null
        ? clamp(100 - (remaining / entitlement) * 100)
        : null
    if (usedPercent === null) return false
    resources[key] = consumption('percent', usedPercent, 100, {
      ...(resetsAt ? { resetsAt } : {}), windowSeconds: MONTH_SECONDS
    })
    return true
  }

  const hasCredits = appendSnapshot('premium_interactions', 'premiumCredits')
  appendSnapshot('chat', 'chat')
  appendSnapshot('completions', 'completions')
  if (hasCredits && isObject(snapshots?.premium_interactions) && snapshots.premium_interactions.overage_permitted === true) {
    resources.extraUsage = consumption('count', Math.max(0, numberValue(snapshots.premium_interactions.overage_count) ?? 0))
  }

  if (Object.keys(resources).length === 0) {
    const limited = isObject(payload.limited_user_quotas) ? payload.limited_user_quotas : null
    const monthly = isObject(payload.monthly_quotas) ? payload.monthly_quotas : null
    for (const [field, key] of [['chat', 'chat'], ['completions', 'completions']] as const) {
      const limit = numberValue(monthly?.[field])
      const remaining = numberValue(limited?.[field])
      if (limit !== null && limit > 0 && remaining !== null) {
        resources[key] = consumption('percent', clamp(((limit - remaining) / limit) * 100), 100, {
          ...(resetsAt ? { resetsAt } : {}), windowSeconds: MONTH_SECONDS
        })
      }
    }
  }

  const plan = typeof payload.copilot_plan === 'string' ? titleCase(payload.copilot_plan) : undefined
  const extensions = payload.token_based_billing === true && Object.keys(resources).length === 0
    ? { organizationManaged: true }
    : undefined
  return { providerId: 'copilot', displayName: 'Copilot', ...(plan ? { plan } : {}), resources, ...(extensions ? { extensions } : {}) }
}

export function mapGrok(billingPayload: unknown, settingsPayload?: unknown): ProviderResult {
  if (!isObject(billingPayload) || !isObject(billingPayload.config)) {
    throw new ProviderRequestError('Grok billing response changed.')
  }
  const config = billingPayload.config
  if (!isObject(config.currentPeriod)) throw new ProviderRequestError('Grok billing response changed.')
  const period = config.currentPeriod
  const resources: Record<string, LimitResource> = {}
  const start = isoDate(period.start)
  const end = isoDate(period.end)
  if (period.type === 'USAGE_PERIOD_TYPE_WEEKLY' && start && end) {
    const seconds = Math.max(1, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000))
    resources.weekly = consumption('percent', clamp(numberValue(config.creditUsagePercent) ?? 0), 100, {
      resetsAt: end, windowSeconds: seconds
    })
  }
  const onDemandCap = isObject(config.onDemandCap) ? numberValue(config.onDemandCap.val) : 0
  const plan = isObject(settingsPayload) && typeof settingsPayload.subscription_tier_display === 'string'
    ? settingsPayload.subscription_tier_display.trim()
    : undefined
  return {
    providerId: 'grok',
    displayName: 'Grok',
    ...(plan ? { plan } : {}),
    resources,
    extensions: { payAsYouGoCap: Math.max(0, onDemandCap ?? 0) }
  }
}

function titleCase(value: string): string {
  return value
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}
