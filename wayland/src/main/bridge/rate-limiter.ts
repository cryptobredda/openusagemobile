interface Bucket {
  startedAt: number
  count: number
}

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>()

  constructor(
    private limitPerMinute: number,
    private readonly now: () => number = Date.now,
    private readonly maxBuckets = 2_048
  ) {}

  updateLimit(value: number): void {
    this.limitPerMinute = value
    this.buckets.clear()
  }

  allow(key: string): boolean {
    const now = this.now()
    const current = this.buckets.get(key)
    if (!current || now - current.startedAt >= 60_000) {
      // Reinsert expired clients so Map insertion order always matches window age.
      if (current) this.buckets.delete(key)
      this.makeRoom(now)
      this.buckets.set(key, { startedAt: now, count: 1 })
      return true
    }
    if (current.count >= this.limitPerMinute) return false
    current.count += 1
    return true
  }

  private makeRoom(now: number): void {
    if (this.buckets.size < this.maxBuckets) return
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.startedAt >= 60_000) this.buckets.delete(key)
      else break
    }
    while (this.buckets.size >= Math.max(1, this.maxBuckets)) {
      const oldestKey = this.buckets.keys().next().value as string | undefined
      if (oldestKey === undefined) break
      this.buckets.delete(oldestKey)
    }
  }
}
