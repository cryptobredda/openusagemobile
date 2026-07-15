import type { LimitResource } from '../../shared/contracts.js'
import type { ProviderResult } from './types.js'
import { ProviderRequestError } from './types.js'
import { clamp, isObject, numberValue } from './mappers.js'

const FIVE_HOURS_SECONDS = 5 * 60 * 60
const DAY_SECONDS = 24 * 60 * 60
const WEEK_SECONDS = 7 * DAY_SECONDS

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function iso(value: unknown, milliseconds = false): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (!Number.isNaN(numeric)) return iso(numeric, milliseconds)
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
  }
  const numeric = numberValue(value)
  if (numeric === null) return undefined
  const date = new Date(milliseconds ? numeric : numeric * 1000)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

function usage(
  unit: string,
  used: number,
  limit?: number,
  options: { resetsAt?: string; windowSeconds?: number; estimated?: boolean } = {}
): LimitResource {
  const safeUsed = Math.max(0, used)
  const result: LimitResource = { kind: 'consumption', unit, used: safeUsed, ...options }
  if (limit !== undefined) {
    result.limit = Math.max(0, limit)
    result.remaining = Math.max(0, limit - safeUsed)
    if (limit > 0) result.utilization = clamp(safeUsed / limit, 0, 1)
  }
  return result
}

function available(unit: string, amount: number, extra: Record<string, unknown> = {}): LimitResource {
  return { kind: 'balance', unit, available: Math.max(0, amount), ...extra }
}

function titleCase(value: string): string {
  return value.trim().toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function resetOptions(value: unknown, windowSeconds: number, milliseconds = false): { resetsAt?: string; windowSeconds: number } {
  const resetsAt = iso(value, milliseconds)
  return { ...(resetsAt ? { resetsAt } : {}), windowSeconds }
}

export function mapDevin(payload: unknown): ProviderResult {
  if (!isObject(payload) || !isObject(payload.userStatus)) {
    throw new ProviderRequestError('Devin returned an unreadable quota response.')
  }
  const planStatus = isObject(payload.userStatus.planStatus) ? payload.userStatus.planStatus : {}
  const planInfo = isObject(planStatus.planInfo) ? planStatus.planInfo : {}
  const hideDaily = planInfo.hideDailyQuota === true
  const dailyRemaining = numberValue(planStatus.dailyQuotaRemainingPercent)
  const weeklyRemaining = numberValue(planStatus.weeklyQuotaRemainingPercent)
  const resources: Record<string, LimitResource> = {}

  if (!hideDaily && dailyRemaining !== null) {
    resources.daily = usage('percent', clamp(100 - dailyRemaining), 100,
      resetOptions(planStatus.dailyQuotaResetAtUnix, DAY_SECONDS))
  }
  if (weeklyRemaining !== null) {
    resources.weekly = usage('percent', clamp(100 - weeklyRemaining), 100,
      resetOptions(planStatus.weeklyQuotaResetAtUnix, WEEK_SECONDS))
  } else if (hideDaily && dailyRemaining !== null) {
    resources.weekly = usage('percent', clamp(100 - dailyRemaining), 100,
      resetOptions(planStatus.weeklyQuotaResetAtUnix, WEEK_SECONDS))
  }
  const micros = numberValue(planStatus.overageBalanceMicros)
  if (micros !== null) resources.extraUsageBalance = available('usd', micros / 1_000_000)

  if (Object.keys(resources).length === 0) {
    throw new ProviderRequestError('Devin quota data is unavailable. Try again later.')
  }
  const plan = text(planInfo.planName) ?? 'Unknown'
  return { providerId: 'devin', displayName: 'Devin', plan, resources }
}

function cursorCycle(usagePayload: Record<string, unknown>): { resetsAt?: string; windowSeconds: number } {
  const start = numberValue(usagePayload.billingCycleStart)
  const end = numberValue(usagePayload.billingCycleEnd)
  const resetsAt = iso(usagePayload.billingCycleEnd, true)
  const windowSeconds = start !== null && end !== null && end > start
    ? Math.round((end - start) / 1000)
    : 30 * DAY_SECONDS
  return { ...(resetsAt ? { resetsAt } : {}), windowSeconds }
}

function cursorPlan(planPayload: unknown): string | undefined {
  if (!isObject(planPayload)) return undefined
  const info = isObject(planPayload.planInfo) ? planPayload.planInfo : planPayload
  const raw = text(info.planName)
  return raw ? titleCase(raw) : undefined
}

function positiveReportedSpend(value: Record<string, unknown>): number {
  const reported = [value.individualUsed, value.pooledUsed, value.totalSpend]
    .map(numberValue)
    .filter((candidate): candidate is number => candidate !== null)
  return reported.find((candidate) => candidate > 0) ?? reported[0] ?? 0
}

export function mapCursor(
  usagePayload: unknown,
  planPayload?: unknown,
  creditPayload?: unknown,
  stripePayload?: unknown
): ProviderResult {
  if (!isObject(usagePayload) || usagePayload.enabled === false || !isObject(usagePayload.planUsage)) {
    throw new ProviderRequestError('No active Cursor subscription was found.')
  }
  const planUsage = usagePayload.planUsage
  const limitCents = numberValue(planUsage.limit)
  const totalPercent = numberValue(planUsage.totalPercentUsed)
  if (limitCents === null && totalPercent === null) {
    throw new ProviderRequestError('Cursor total usage limit is missing from the response.')
  }
  const resources: Record<string, LimitResource> = {}
  const plan = cursorPlan(planPayload)
  const spendLimit = isObject(usagePayload.spendLimitUsage) ? usagePayload.spendLimitUsage : null
  const pooledLimit = numberValue(spendLimit?.pooledLimit) ?? 0
  const limitType = text(spendLimit?.limitType)?.toLowerCase()
  const isTeam = plan?.toLowerCase() === 'team' || limitType === 'team' || pooledLimit > 0
  const remainingCents = numberValue(planUsage.remaining) ?? 0
  const reportedSpend = numberValue(planUsage.totalSpend)
  const spentCents = reportedSpend ?? Math.max(0, (limitCents ?? 0) - remainingCents)
  const cycle = cursorCycle(usagePayload)

  if (isTeam) {
    if (limitCents === null) throw new ProviderRequestError('Cursor team usage data is unavailable.')
    resources.totalUsage = usage('usd', spentCents / 100, limitCents / 100, cycle)
  } else {
    const computed = limitCents && limitCents > 0 ? spentCents / limitCents * 100 : 0
    resources.totalUsage = usage('percent', clamp(totalPercent ?? computed), 100, cycle)
  }
  for (const [field, key] of [['autoPercentUsed', 'autoUsage'], ['apiPercentUsed', 'apiUsage']] as const) {
    const value = numberValue(planUsage[field])
    if (value !== null) resources[key] = usage('percent', clamp(value), 100, cycle)
  }

  if (spendLimit) {
    const onDemandLimit = numberValue(spendLimit.individualLimit) ?? numberValue(spendLimit.pooledLimit) ?? 0
    const onDemandRemaining = numberValue(spendLimit.individualRemaining) ?? numberValue(spendLimit.pooledRemaining) ?? 0
    const direct = positiveReportedSpend(spendLimit)
    const inferred = Math.max(0, onDemandLimit - onDemandRemaining)
    const onDemandSpent = direct > 0 ? direct : inferred > 0 ? inferred : direct
    if (onDemandLimit > 0) resources.onDemand = usage('usd', onDemandSpent / 100, onDemandLimit / 100)
    else if (onDemandSpent > 0) resources.onDemand = usage('usd', onDemandSpent / 100)
  }

  const credits = isObject(creditPayload) ? creditPayload : null
  const hasGrants = credits?.hasCreditGrants === true
  const grantTotal = hasGrants ? numberValue(credits.totalCents) ?? 0 : 0
  const grantUsed = hasGrants ? numberValue(credits.usedCents) ?? 0 : 0
  const stripeRaw = isObject(stripePayload) ? numberValue(stripePayload.customerBalance) : null
  const stripeCredit = stripeRaw !== null && stripeRaw < 0 ? -stripeRaw : 0
  const validGrantTotal = hasGrants && grantTotal > 0 ? grantTotal : 0
  const combinedCredit = validGrantTotal + stripeCredit
  if (combinedCredit > 0) {
    const creditAvailable = Math.max(0, combinedCredit - (validGrantTotal > 0 ? grantUsed : 0))
    resources.credits = available('usd', creditAvailable / 100)
  }

  return {
    providerId: 'cursor',
    displayName: 'Cursor',
    ...(plan ? { plan } : {}),
    resources
  }
}

export function mapCursorRequestFallback(payload: unknown, planPayload?: unknown): ProviderResult {
  if (!isObject(payload) || !isObject(payload['gpt-4'])) {
    throw new ProviderRequestError('Cursor request-based usage data is unavailable.')
  }
  const used = numberValue(payload['gpt-4'].numRequests)
  const limit = numberValue(payload['gpt-4'].maxRequestUsage)
  if (used === null || limit === null || limit <= 0) {
    throw new ProviderRequestError('Cursor request-based usage data is unavailable.')
  }
  const cycleStart = iso(payload.startOfMonth)
  const resetsAt = cycleStart
    ? new Date(new Date(cycleStart).getTime() + 30 * DAY_SECONDS * 1000).toISOString()
    : undefined
  const plan = cursorPlan(planPayload)
  return {
    providerId: 'cursor', displayName: 'Cursor', ...(plan ? { plan } : {}),
    resources: Object.fromEntries(['totalUsage', 'requests'].map((key) => [key,
      usage('requests', used, limit, {
        ...(resetsAt ? { resetsAt } : {}), windowSeconds: 30 * DAY_SECONDS
      })
    ]))
  }
}

function cursorSummaryCycle(summary: Record<string, unknown> | null, request: Record<string, unknown> | null): {
  resetsAt?: string
  windowSeconds: number
} {
  const startText = text(summary?.billingCycleStart)
  const endText = text(summary?.billingCycleEnd)
  const start = startText ? new Date(startText) : null
  const end = endText ? new Date(endText) : null
  if (start && end && Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start) {
    return { resetsAt: end.toISOString(), windowSeconds: Math.round((end.getTime() - start.getTime()) / 1000) }
  }
  const requestStart = iso(request?.startOfMonth)
  return {
    ...(requestStart ? { resetsAt: new Date(new Date(requestStart).getTime() + 30 * DAY_SECONDS * 1000).toISOString() } : {}),
    windowSeconds: 30 * DAY_SECONDS
  }
}

function cursorDollarMeter(value: unknown): { used: number; limit: number } | null {
  if (!isObject(value) || value.enabled === false) return null
  const limit = numberValue(value.limit)
  if (limit === null || limit <= 0) return null
  const reported = numberValue(value.used)
  const inferred = Math.max(0, limit - (numberValue(value.remaining) ?? limit))
  return { used: Math.max(0, reported !== null && reported > 0 ? reported : inferred), limit }
}

export function mapCursorSummaryFallback(
  summaryPayload: unknown,
  requestPayload: unknown,
  planPayload?: unknown
): ProviderResult {
  const summary = isObject(summaryPayload) ? summaryPayload : null
  const request = isObject(requestPayload) ? requestPayload : null
  const resources: Record<string, LimitResource> = {}
  const cycle = cursorSummaryCycle(summary, request)
  const requests = request && isObject(request['gpt-4']) ? request['gpt-4'] : null
  const requestLimit = numberValue(requests?.maxRequestUsage)
  if (requests && requestLimit !== null && requestLimit > 0) {
    const requestUsed = Math.max(0, numberValue(requests.numRequests) ?? numberValue(requests.numRequestsTotal) ?? 0)
    resources.totalUsage = usage('requests', requestUsed, requestLimit, cycle)
    resources.requests = usage('requests', requestUsed, requestLimit, cycle)
  }

  const individual = summary && isObject(summary.individualUsage) ? summary.individualUsage : null
  const team = summary && isObject(summary.teamUsage) ? summary.teamUsage : null
  const planUsage = isObject(individual?.plan) ? individual.plan : null
  if (!resources.totalUsage) {
    const limitType = text(summary?.limitType)?.toLowerCase()
    const pooled = cursorDollarMeter(team?.pooled)
    const overall = cursorDollarMeter(individual?.overall)
    const percent = numberValue(planUsage?.totalPercentUsed)
    if (limitType === 'team' && pooled) resources.totalUsage = usage('usd', pooled.used / 100, pooled.limit / 100, cycle)
    else if (percent !== null) resources.totalUsage = usage('percent', clamp(percent), 100, cycle)
    else if (overall) resources.totalUsage = usage('usd', overall.used / 100, overall.limit / 100, cycle)
    else if (pooled) resources.totalUsage = usage('usd', pooled.used / 100, pooled.limit / 100, cycle)
  }
  for (const [field, key] of [['autoPercentUsed', 'autoUsage'], ['apiPercentUsed', 'apiUsage']] as const) {
    const value = numberValue(planUsage?.[field])
    if (value !== null) resources[key] = usage('percent', clamp(value), 100, cycle)
  }
  const individualOnDemand = isObject(individual?.onDemand) && individual.onDemand.enabled !== false ? individual.onDemand : null
  const teamOnDemand = isObject(team?.onDemand) && team.onDemand.enabled !== false ? team.onDemand : null
  for (const bucket of [individualOnDemand, teamOnDemand]) {
    if (!bucket) continue
    const meter = cursorDollarMeter(bucket)
    if (meter) {
      resources.onDemand = usage('usd', meter.used / 100, meter.limit / 100, cycle)
      break
    }
    const used = numberValue(bucket.used)
    if (used !== null && used > 0) {
      resources.onDemand = usage('usd', used / 100)
      break
    }
  }
  if (Object.keys(resources).length === 0) {
    throw new ProviderRequestError('Cursor request-based usage data is unavailable.')
  }
  const explicitPlan = cursorPlan(planPayload)
  const membership = text(summary?.membershipType)
  const plan = explicitPlan ?? (membership ? titleCase(membership) : undefined)
  return {
    providerId: 'cursor', displayName: 'Cursor', ...(plan ? { plan } : {}), resources
  }
}

const ANTIGRAVITY_BUCKETS = [
  ['gemini-5h', 'geminiSession', FIVE_HOURS_SECONDS],
  ['gemini-weekly', 'geminiWeekly', WEEK_SECONDS],
  ['3p-5h', 'nonGeminiSession', FIVE_HOURS_SECONDS],
  ['3p-weekly', 'nonGeminiWeekly', WEEK_SECONDS]
] as const

export function antigravityPlan(payload: unknown): string | undefined {
  if (!isObject(payload) || !isObject(payload.userStatus)) return undefined
  const status = payload.userStatus
  const tier = isObject(status.userTier) ? text(status.userTier.name) : null
  const planStatus = isObject(status.planStatus) ? status.planStatus : null
  const info = isObject(planStatus?.planInfo) ? planStatus.planInfo : null
  const raw = tier ?? text(info?.planName)
  if (!raw) return undefined
  if (raw.startsWith('Google AI ')) return titleCase(raw.slice('Google AI '.length))
  for (const candidate of ['Ultra', 'Pro', 'Free']) {
    if (raw.toLowerCase().includes(candidate.toLowerCase())) return candidate
  }
  return titleCase(raw)
}

export function mapAntigravitySummary(payload: unknown, plan?: string): ProviderResult | null {
  if (!isObject(payload)) return null
  const root = isObject(payload.response) ? payload.response : payload
  if (!Array.isArray(root.groups)) return null
  const buckets = root.groups.flatMap((group) => isObject(group) && Array.isArray(group.buckets) ? group.buckets : [])
  const resources: Record<string, LimitResource> = {}
  for (const [bucketId, resourceKey, seconds] of ANTIGRAVITY_BUCKETS) {
    const raw = buckets.find((bucket) => isObject(bucket) && bucket.bucketId === bucketId)
    if (!isObject(raw)) continue
    const fraction = numberValue(raw.remainingFraction)
    if (fraction === null) continue
    const resetsAt = iso(raw.resetTime)
    resources[resourceKey] = usage('percent', Math.round((1 - clamp(fraction, 0, 1)) * 100), 100, {
      ...(resetsAt ? { resetsAt } : {}), windowSeconds: seconds
    })
  }
  if (Object.keys(resources).length === 0) return null
  return {
    providerId: 'antigravity', displayName: 'Antigravity', ...(plan ? { plan } : {}), resources
  }
}

const ANTIGRAVITY_BLACKLIST = new Set([
  'MODEL_CHAT_20706', 'MODEL_CHAT_23310',
  'MODEL_GOOGLE_GEMINI_2_5_FLASH', 'MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING',
  'MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE', 'MODEL_GOOGLE_GEMINI_2_5_PRO',
  'MODEL_PLACEHOLDER_M19', 'MODEL_PLACEHOLDER_M9', 'MODEL_PLACEHOLDER_M12'
])

export function mapAntigravityLegacy(payload: unknown, plan?: string): ProviderResult | null {
  if (!isObject(payload)) return null
  const status = isObject(payload.userStatus) ? payload.userStatus : null
  const cascade = isObject(status?.cascadeModelConfigData) ? status.cascadeModelConfigData : null
  const configs = Array.isArray(cascade?.clientModelConfigs)
    ? cascade.clientModelConfigs
    : Array.isArray(payload.clientModelConfigs)
      ? payload.clientModelConfigs
      : null
  if (!configs) return null
  const pools = new Map<'geminiSession' | 'nonGeminiSession', { fraction: number; resetsAt?: string }>()
  for (const raw of configs) {
    if (!isObject(raw)) continue
    const label = text(raw.label)
    const modelOrAlias = isObject(raw.modelOrAlias) ? raw.modelOrAlias : null
    const modelId = text(modelOrAlias?.model)
    if (!label || (modelId && ANTIGRAVITY_BLACKLIST.has(modelId))) continue
    const quota = isObject(raw.quotaInfo) ? raw.quotaInfo : null
    const fraction = numberValue(quota?.remainingFraction) ?? 0
    const resetsAt = iso(quota?.resetTime)
    const key = label.toLowerCase().includes('gemini') ? 'geminiSession' : 'nonGeminiSession'
    const existing = pools.get(key)
    if (!existing || fraction < existing.fraction) pools.set(key, { fraction, ...(resetsAt ? { resetsAt } : {}) })
  }
  const resources: Record<string, LimitResource> = {}
  for (const [key, value] of pools) {
    resources[key] = usage('percent', Math.round((1 - clamp(value.fraction, 0, 1)) * 100), 100, {
      ...(value.resetsAt ? { resetsAt: value.resetsAt } : {}), windowSeconds: FIVE_HOURS_SECONDS
    })
  }
  return {
    providerId: 'antigravity', displayName: 'Antigravity', ...(plan ? { plan } : {}), resources
  }
}

export interface OpenCodeCostRow {
  timeCreated: number
  cost: number
  tokens: number
  modelId: string
  providerId: 'opencode-go' | 'opencode'
}

export interface OpenCodeWindows {
  sessionSpend: number
  sessionResetsAt: string
  weeklySpend: number
  weeklyResetsAt: string
  monthlySpend: number
  monthlyResetsAt: string
  monthlyWindowSeconds: number
}

function utcMonthStart(year: number, month: number, day: number, source: Date): number {
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(year, month, Math.min(day, days), source.getUTCHours(), source.getUTCMinutes(),
    source.getUTCSeconds(), source.getUTCMilliseconds())
}

export function openCodeWindows(rows: OpenCodeCostRow[], anchorMs: number | null, now = new Date()): OpenCodeWindows {
  const nowMs = now.getTime()
  const sessionStart = nowMs - FIVE_HOURS_SECONDS * 1000
  const sessionRows = rows.filter((row) => row.providerId === 'opencode-go' && row.timeCreated >= sessionStart && row.timeCreated < nowMs)
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const daysSinceMonday = (monday.getUTCDay() + 6) % 7
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday)
  const weekStart = monday.getTime()
  const weekEnd = weekStart + WEEK_SECONDS * 1000

  let monthStart: number
  let monthEnd: number
  if (anchorMs !== null && Number.isFinite(anchorMs)) {
    const anchor = new Date(anchorMs)
    monthStart = utcMonthStart(now.getUTCFullYear(), now.getUTCMonth(), anchor.getUTCDate(), anchor)
    if (monthStart > nowMs) monthStart = utcMonthStart(now.getUTCFullYear(), now.getUTCMonth() - 1, anchor.getUTCDate(), anchor)
    const start = new Date(monthStart)
    monthEnd = utcMonthStart(start.getUTCFullYear(), start.getUTCMonth() + 1, anchor.getUTCDate(), anchor)
  } else {
    monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
    monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  }
  const goRows = rows.filter((row) => row.providerId === 'opencode-go')
  const sum = (items: OpenCodeCostRow[], start: number, end: number): number =>
    Math.round(items.reduce((total, row) => row.timeCreated >= start && row.timeCreated < end ? total + row.cost : total, 0) * 10_000) / 10_000
  const oldest = sessionRows.reduce<number | null>((value, row) => value === null ? row.timeCreated : Math.min(value, row.timeCreated), null)
  return {
    sessionSpend: sum(sessionRows, sessionStart, nowMs),
    sessionResetsAt: new Date((oldest ?? nowMs) + FIVE_HOURS_SECONDS * 1000).toISOString(),
    weeklySpend: sum(goRows, weekStart, weekEnd),
    weeklyResetsAt: new Date(weekEnd).toISOString(),
    monthlySpend: sum(goRows, monthStart, monthEnd),
    monthlyResetsAt: new Date(monthEnd).toISOString(),
    monthlyWindowSeconds: Math.round((monthEnd - monthStart) / 1000)
  }
}

export function mapOpenCode(rows: OpenCodeCostRow[], hasGoKey: boolean, anchorMs: number | null, now = new Date()): ProviderResult {
  const currentGoRows = rows.filter((row) => row.providerId === 'opencode-go')
  const hostedRows = rows.filter((row) => row.providerId === 'opencode-go' || row.providerId === 'opencode')
  const resources: Record<string, LimitResource> = {}
  if (hasGoKey || currentGoRows.length > 0) {
    const windows = openCodeWindows(rows, anchorMs, now)
    resources.session = usage('usd', windows.sessionSpend, 12, {
      resetsAt: windows.sessionResetsAt, windowSeconds: FIVE_HOURS_SECONDS, estimated: true
    })
    resources.weekly = usage('usd', windows.weeklySpend, 30, {
      resetsAt: windows.weeklyResetsAt, windowSeconds: WEEK_SECONDS, estimated: true
    })
    resources.monthly = usage('usd', windows.monthlySpend, 60, {
      resetsAt: windows.monthlyResetsAt, windowSeconds: windows.monthlyWindowSeconds, estimated: true
    })
  }
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const last30 = now.getTime() - 30 * DAY_SECONDS * 1000
  const sum = (after: number): number => Math.round(hostedRows.reduce((total, row) => row.timeCreated >= after && row.timeCreated < now.getTime() ? total + row.cost : total, 0) * 100) / 100
  const periodSpend = { today: sum(today), last30Days: sum(last30) }
  if (Object.keys(resources).length === 0 && hostedRows.length === 0) {
    throw new ProviderRequestError('OpenCode has no readable hosted usage yet.')
  }
  return {
    providerId: 'opencode', displayName: 'OpenCode', ...(hasGoKey || currentGoRows.length > 0 ? { plan: 'Go' } : {}),
    resources,
    extensions: { periodSpend }
  }
}

export const parityMapperInternals = { iso, usage, cursorPlan, titleCase }
