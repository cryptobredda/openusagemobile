import { describe, expect, it } from 'vitest'
import {
  mapAntigravitySummary,
  mapCursor,
  mapCursorSummaryFallback,
  mapDevin,
  mapOpenCode,
  openCodeWindows,
  type OpenCodeCostRow
} from '../src/main/providers/parity-mappers.js'

describe('parity provider mappers', () => {
  it('maps captured Cursor cents, percent pools, on-demand spend and credits', () => {
    const result = mapCursor({
      enabled: true,
      billingCycleStart: 1_770_000_000_000,
      billingCycleEnd: 1_772_592_000_000,
      planUsage: {
        limit: 40_000, remaining: 32_000, totalPercentUsed: 20,
        autoPercentUsed: 12.5, apiPercentUsed: 7.5
      },
      spendLimitUsage: { individualLimit: 5_000, individualRemaining: 1_000 }
    }, { planInfo: { planName: 'pro plan' } }, {
      hasCreditGrants: true, totalCents: '1000000', usedCents: '264729'
    }, { customerBalance: '-991544' })

    expect(result.plan).toBe('Pro Plan')
    expect(result.resources.totalUsage?.used).toBe(20)
    expect(result.resources.autoUsage?.used).toBe(12.5)
    expect(result.resources.apiUsage?.used).toBe(7.5)
    expect(result.resources.onDemand?.used).toBe(40)
    expect(result.resources.credits?.available).toBeCloseTo(17_268.15)
  })

  it('maps Devin remaining percentages and preserves a measured zero balance', () => {
    const result = mapDevin({ userStatus: { planStatus: {
      planInfo: { planName: 'Max' },
      dailyQuotaRemainingPercent: 100,
      weeklyQuotaRemainingPercent: 40,
      overageBalanceMicros: '0',
      dailyQuotaResetAtUnix: '1774080000',
      weeklyQuotaResetAtUnix: '1774166400'
    } } })
    expect(result.plan).toBe('Max')
    expect(result.resources.daily?.used).toBe(0)
    expect(result.resources.weekly?.used).toBe(60)
    expect(result.resources.extraUsageBalance?.available).toBe(0)
  })

  it('combines Cursor Enterprise request allowance with structured summary fields', () => {
    const result = mapCursorSummaryFallback({
      billingCycleStart: '2026-07-01T00:00:00.000Z',
      billingCycleEnd: '2026-08-01T00:00:00.000Z',
      membershipType: 'enterprise', limitType: 'team',
      individualUsage: {
        plan: { autoPercentUsed: 0, apiPercentUsed: 6.25, totalPercentUsed: 6.25 },
        onDemand: { enabled: true, used: 0, limit: 25_000, remaining: 25_000 }
      },
      teamUsage: { onDemand: { enabled: true, used: 75_000, limit: 600_000 } }
    }, {
      'gpt-4': { numRequests: 37, maxRequestUsage: 750 },
      startOfMonth: '2026-07-01T00:00:00.000Z'
    }, { planInfo: { planName: 'Enterprise' } })
    expect(result.resources.totalUsage).toMatchObject({ unit: 'requests', used: 37, limit: 750 })
    expect(result.resources.requests).toMatchObject({ used: 37, limit: 750 })
    expect(result.resources.apiUsage?.used).toBe(6.25)
    expect(result.resources.onDemand).toMatchObject({ unit: 'usd', used: 0, limit: 250 })
    expect(result.resources.totalUsage?.windowSeconds).toBe(31 * 24 * 60 * 60)
  })

  it('accepts wrapped Antigravity summaries, exact-matches buckets and drops missing fractions', () => {
    const result = mapAntigravitySummary({ response: { groups: [{ buckets: [
      { bucketId: '3p-weekly', remainingFraction: 1 },
      { bucketId: 'gemini-image-5h', remainingFraction: 0.1 },
      { bucketId: 'gemini-5h', remainingFraction: 0.75, resetTime: '2026-07-02T16:00:00Z' },
      { bucketId: 'gemini-weekly' },
      { bucketId: '3p-5h', remainingFraction: 0.4 }
    ] }] } })
    expect(Object.keys(result?.resources ?? {})).toEqual(['geminiSession', 'nonGeminiSession', 'nonGeminiWeekly'])
    expect(result?.resources.geminiSession?.used).toBe(25)
    expect(result?.resources.nonGeminiSession?.used).toBe(60)
    expect(result?.resources.nonGeminiWeekly?.used).toBe(0)
    expect(mapAntigravitySummary({ groups: [{ buckets: [
      { bucketId: 'unknown-window', remainingFraction: 0.5 },
      { bucketId: 'gemini-weekly' }
    ] }] })).toBeNull()
  })

  it('computes OpenCode Go rolling, UTC-week and anchored-month windows', () => {
    const now = new Date('2026-07-14T12:00:00.000Z')
    const rows: OpenCodeCostRow[] = [
      { timeCreated: new Date('2026-07-14T10:00:00Z').getTime(), cost: 2.5, tokens: 10, modelId: 'x', providerId: 'opencode-go' },
      { timeCreated: new Date('2026-07-13T10:00:00Z').getTime(), cost: 3, tokens: 20, modelId: 'x', providerId: 'opencode-go' },
      { timeCreated: new Date('2026-07-14T11:00:00Z').getTime(), cost: 1.25, tokens: 20, modelId: 'x', providerId: 'opencode' }
    ]
    const anchor = new Date('2026-01-20T08:30:00Z').getTime()
    const windows = openCodeWindows(rows, anchor, now)
    expect(windows.sessionSpend).toBe(2.5)
    expect(windows.weeklySpend).toBe(5.5)
    expect(windows.monthlySpend).toBe(5.5)
    expect(windows.monthlyResetsAt).toBe('2026-07-20T08:30:00.000Z')
    const result = mapOpenCode(rows, true, anchor, now)
    expect(result.plan).toBe('Go')
    expect(result.resources.session?.estimated).toBe(true)
    expect(result.extensions?.periodSpend).toEqual({ today: 3.75, last30Days: 6.75 })
  })
})
