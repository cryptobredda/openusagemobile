import { describe, expect, it } from 'vitest'
import { FixedWindowRateLimiter } from '../src/main/bridge/rate-limiter.js'

describe('FixedWindowRateLimiter', () => {
  it('limits each client independently and reopens after a minute', () => {
    let now = 0
    const limiter = new FixedWindowRateLimiter(2, () => now)
    expect(limiter.allow('phone-a')).toBe(true)
    expect(limiter.allow('phone-a')).toBe(true)
    expect(limiter.allow('phone-a')).toBe(false)
    expect(limiter.allow('phone-b')).toBe(true)
    now = 60_000
    expect(limiter.allow('phone-a')).toBe(true)
  })

  it('caps current-window client buckets and deterministically evicts the oldest', () => {
    let now = 0
    const limiter = new FixedWindowRateLimiter(1, () => now, 3)
    expect(limiter.allow('a')).toBe(true)
    now += 1
    expect(limiter.allow('b')).toBe(true)
    now += 1
    expect(limiter.allow('c')).toBe(true)
    expect(limiter.allow('b')).toBe(false)

    now += 1
    expect(limiter.allow('d')).toBe(true)
    // `a` was the oldest bucket and is the only client whose rate window was evicted.
    expect(limiter.allow('b')).toBe(false)
    expect(limiter.allow('c')).toBe(false)
    expect(limiter.allow('d')).toBe(false)
    expect(limiter.allow('a')).toBe(true)
  })
})
