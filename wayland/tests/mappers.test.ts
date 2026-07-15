import { describe, expect, it } from 'vitest'
import { mapCodex, mapOpenRouter, mapZai } from '../src/main/providers/mappers.js'

describe('OpenRouter mapping', () => {
  it('maps credits, balance and key data without inventing a ceiling', () => {
    const result = mapOpenRouter(
      { data: { total_usage: 20.25, total_credits: 100 } },
      { data: { is_free_tier: false, usage_daily: 1, usage_weekly: 3, usage_monthly: 7, usage: 4, limit: 10 } }
    )

    expect(result.plan).toBe('Pay as you go')
    expect(result.resources.credits).toMatchObject({ kind: 'consumption', unit: 'usd', used: 20.25, limit: 100, remaining: 79.75 })
    expect(result.resources.balance).toMatchObject({ kind: 'balance', unit: 'usd', available: 79.75 })
    expect(result.resources.keyLimit).toMatchObject({ used: 4, limit: 10 })
    expect(result.extensions).toEqual({ periodSpend: { today: 1, thisWeek: 3, thisMonth: 7 } })
  })

  it('keeps useful key endpoint data when credits is unavailable', () => {
    const result = mapOpenRouter(null, { data: { is_free_tier: true, usage_daily: 0 } })
    expect(result.plan).toBe('Free tier')
    expect(result.resources).toEqual({})
    expect(result.extensions).toEqual({ periodSpend: { today: 0 } })
  })
})

describe('Z.ai mapping', () => {
  it('classifies token windows and monthly searches using the upstream fields', () => {
    const result = mapZai({
      data: {
        limits: [
          { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 42, nextResetTime: 1_800_000_000_000 },
          { name: 'TOKENS_LIMIT', unit: 3, number: 24, percentage: 17, nextResetTime: 1_800_100_000_000 },
          { type: 'TIME_LIMIT', currentValue: 12, usage: 100, nextResetTime: 1_801_000_000_000 }
        ]
      }
    }, { data: [{ productName: 'GLM Coding Max' }] })

    expect(result.plan).toBe('GLM Coding Max')
    expect(result.resources.session).toMatchObject({ unit: 'percent', used: 42, limit: 100, windowSeconds: 18_000 })
    expect(result.resources.weekly).toMatchObject({ used: 17, windowSeconds: 86_400 })
    expect(result.resources.webSearches).toMatchObject({ unit: 'searches', used: 12, limit: 100 })
  })
})

describe('Codex mapping', () => {
  it('duration-classifies core and Spark windows and prefers dedicated reset-credit expiries', () => {
    const result = mapCodex({
      plan_type: 'chatgpt_plus',
      rate_limit: {
        primary_window: { used_percent: 55, limit_window_seconds: 604_800, reset_at: 1_800_000_000 }
      },
      additional_rate_limits: [{
        limit_name: 'GPT-5.3-Codex-Spark',
        rate_limit: {
          primary_window: { used_percent: 8, limit_window_seconds: 604_800, reset_at: 1_800_000_000 }
        }
      }],
      credits: { balance: 10.9 },
      rate_limit_reset_credits: { available_count: 1 }
    }, new Headers(), new Date('2026-07-14T12:00:00Z'), {
      available_count: 2,
      credits: [
        { status: 'available', expires_at: '2026-07-20T12:00:00Z' },
        { expires_at: 1_768_435_200 },
        { status: 'consumed', expires_at: '2026-07-15T12:00:00Z' }
      ]
    })

    expect(result.resources.session).toBeUndefined()
    expect(result.resources.weekly).toMatchObject({ used: 55, windowSeconds: 604_800 })
    expect(result.resources.spark).toBeUndefined()
    expect(result.resources.sparkWeekly).toMatchObject({ used: 8 })
    expect(result.resources.credits).toMatchObject({ available: 10, unit: 'credits' })
    expect(result.resources.creditValue).toMatchObject({ available: 0.4, unit: 'usd' })
    expect(result.resources.rateLimitResets).toMatchObject({
      available: 2,
      unit: 'resets',
      expiresAt: ['2026-01-15T00:00:00.000Z', '2026-07-20T12:00:00.000Z']
    })
  })
})
