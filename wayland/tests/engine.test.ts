import { describe, expect, it } from 'vitest'
import type { AppSettings } from '../src/shared/contracts.js'
import { DEFAULT_SETTINGS } from '../src/main/config.js'
import { ProviderEngine } from '../src/main/engine.js'
import type { CacheData, UsageCache } from '../src/main/cache.js'
import { ProviderRequestError, type ProviderAdapter } from '../src/main/providers/types.js'

class MemoryCache {
  data: CacheData = { version: 1, providers: {}, errors: [] }
  async load(): Promise<CacheData> { return structuredClone(this.data) }
  async save(value: CacheData): Promise<void> { this.data = structuredClone(value) }
}

describe('ProviderEngine', () => {
  it('coalesces and briefly caches expensive credential discovery', async () => {
    let discoveries = 0
    const adapter: ProviderAdapter = {
      id: 'antigravity', displayName: 'Antigravity',
      discover: async () => {
        discoveries += 1
        await Promise.resolve()
        return { providerId: 'antigravity', source: 'process', sourceKind: 'local-process', accessToken: 'local' }
      },
      fetch: async () => ({ providerId: 'antigravity', displayName: 'Antigravity', resources: {} })
    }
    const cache = new MemoryCache()
    const engine = new ProviderEngine([adapter], cache as unknown as UsageCache, () => structuredClone(DEFAULT_SETTINGS))
    await Promise.all([engine.authStatuses(), engine.authStatuses(), engine.authStatuses()])
    await engine.authStatuses()
    expect(discoveries).toBe(1)
    engine.invalidateAuthStatuses()
    await engine.authStatuses()
    expect(discoveries).toBe(2)
  })

  it('uses fixed five-minute contract freshness and retains last-good data on failure', async () => {
    let now = new Date('2026-07-14T12:00:00.000Z')
    let fail = false
    const adapter: ProviderAdapter = {
      id: 'openrouter', displayName: 'OpenRouter',
      discover: async () => ({ providerId: 'openrouter', source: 'test', sourceKind: 'environment', accessToken: 'hidden' }),
      fetch: async () => {
        if (fail) throw new ProviderRequestError('temporary outage')
        return { providerId: 'openrouter', displayName: 'OpenRouter', resources: { balance: { kind: 'balance', unit: 'usd', available: 5 } } }
      }
    }
    const cache = new MemoryCache()
    const settings: AppSettings = { ...structuredClone(DEFAULT_SETTINGS), refreshSeconds: 60 }
    const engine = new ProviderEngine([adapter], cache as unknown as UsageCache, () => settings, () => undefined, () => now)
    await engine.initialize()
    await engine.refresh()
    expect(engine.envelope().providers.openrouter?.expiresAt).toBe('2026-07-14T12:05:00.000Z')

    fail = true
    now = new Date('2026-07-14T12:06:00.000Z')
    await engine.refresh()
    const afterFailure = engine.envelope()
    expect(afterFailure.providers.openrouter?.resources.balance?.available).toBe(5)
    expect(afterFailure.providers.openrouter?.stale).toBe(true)
    expect(afterFailure.errors).toEqual([{ providerId: 'openrouter', message: 'temporary outage' }])
  })

  it('collapses unexpected failures and scrubs legacy cached errors before public output', async () => {
    const cache = new MemoryCache()
    cache.data.errors = [{
      providerId: 'openrouter',
      message: 'EACCES /home/alice/.config/provider.json refresh_token=refresh-secret-value'
    }]
    const adapter: ProviderAdapter = {
      id: 'openrouter', displayName: 'OpenRouter',
      discover: async () => ({ providerId: 'openrouter', source: 'test', sourceKind: 'environment', accessToken: 'hidden' }),
      fetch: async () => { throw new Error('EACCES /home/alice/private token=runtime-secret-value') }
    }
    const engine = new ProviderEngine([adapter], cache as unknown as UsageCache, () => structuredClone(DEFAULT_SETTINGS))
    await engine.initialize()
    const cachedMessage = engine.envelope().errors[0]?.message ?? ''
    expect(cachedMessage).not.toContain('/home/alice')
    expect(cachedMessage).not.toContain('refresh-secret-value')

    await engine.refresh()
    expect(engine.envelope().errors).toEqual([{ providerId: 'openrouter', message: 'OpenRouter refresh failed.' }])
  })

  it('keeps a successful snapshot while surfacing its provider warning', async () => {
    const cache = new MemoryCache()
    const adapter: ProviderAdapter = {
      id: 'codex', displayName: 'Codex',
      discover: async () => ({ providerId: 'codex', source: 'test', sourceKind: 'local-file', accessToken: 'hidden' }),
      fetch: async () => ({
        providerId: 'codex', displayName: 'Codex',
        resources: { session: { kind: 'consumption', unit: 'percent', used: 20, limit: 100 } },
        warning: 'Codex renewed this login but could not save it safely. Sign in to Codex again.'
      })
    }
    const engine = new ProviderEngine([adapter], cache as unknown as UsageCache, () => structuredClone(DEFAULT_SETTINGS))
    await engine.initialize()
    await engine.refresh()

    expect(engine.envelope().providers.codex?.resources.session?.used).toBe(20)
    expect(engine.envelope().errors).toEqual([{
      providerId: 'codex',
      message: 'Codex renewed this login but could not save it safely. Sign in to Codex again.'
    }])
  })
})
