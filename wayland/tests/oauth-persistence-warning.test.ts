import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/main/providers/credential-persistence.js', () => {
  class CredentialFileChangedError extends Error {}
  class CredentialPersistenceError extends Error {}
  return {
    CredentialFileChangedError,
    CredentialPersistenceError,
    assertCredentialFileCurrent: vi.fn(async () => undefined),
    persistCredentialRotation: vi.fn(async () => { throw new CredentialPersistenceError() })
  }
})

import { createProviderAdapters } from '../src/main/providers/adapters.js'
import type { CredentialDiscovery } from '../src/main/providers/discovery.js'
import type { FetchLike, ProviderCredential } from '../src/main/providers/types.js'

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
})

describe('OAuth persistence warnings', () => {
  it.each([
    ['claude', 'Claude'],
    ['codex', 'Codex'],
    ['cursor', 'Cursor'],
    ['grok', 'Grok']
  ] as const)('keeps a successful %s snapshot but returns a static re-authentication warning', async (providerId, label) => {
    const fetcher = vi.fn<FetchLike>(async (input) => {
      const url = String(input)
      if (url.includes('/oauth/token') || url.includes('/oauth2/token')) {
        return json({ access_token: 'rotated-access', refresh_token: 'rotated-refresh', expires_in: 3600 })
      }
      if (url.includes('anthropic.com/api/oauth/usage')) {
        return json({ five_hour: { utilization: 25, resets_at: '2026-07-15T05:00:00Z' } })
      }
      if (url.endsWith('/wham/usage')) {
        return json({ rate_limit: { primary_window: { used_percent: 20, limit_window_seconds: 18_000 } } })
      }
      if (url.includes('rate-limit-reset-credits')) return json({}, 404)
      if (url.includes('GetCurrentPeriodUsage')) {
        return json({
          enabled: true,
          billingCycleStart: 1_783_000_000_000,
          billingCycleEnd: 1_785_592_000_000,
          planUsage: { limit: 10_000, remaining: 7_500, totalPercentUsed: 25 }
        })
      }
      if (url.includes('GetPlanInfo')) return json({ planInfo: { planName: 'pro' } })
      if (url.includes('GetCreditGrantsBalance')) return json({ hasCreditGrants: false })
      if (url.includes('/v1/billing')) {
        return json({ config: {
          currentPeriod: {
            type: 'USAGE_PERIOD_TYPE_WEEKLY',
            start: '2026-07-14T00:00:00Z',
            end: '2026-07-21T00:00:00Z'
          },
          creditUsagePercent: 12,
          onDemandCap: { val: 0 }
        } })
      }
      if (url.endsWith('/v1/settings')) return json({})
      throw new Error(`Unexpected URL ${url}`)
    })
    const discovery = { forProvider: async () => null } as unknown as CredentialDiscovery
    const adapter = createProviderAdapters(discovery, fetcher).find((candidate) => candidate.id === providerId)!
    const credential: ProviderCredential = {
      providerId,
      source: '/home/alice/private/auth.json',
      sourceKind: 'local-file',
      filePath: '/home/alice/private/auth.json',
      accessToken: 'old-access-secret',
      refreshToken: 'old-refresh-secret',
      metadata: {
        expiresAt: Date.now() + 60_000,
        ...(providerId === 'claude' ? { scopes: ['user:profile'] } : {}),
        ...(providerId === 'cursor' ? { membershipType: 'pro' } : {}),
        ...(providerId === 'grok' ? { entryKey: 'account::client-id' } : {})
      }
    }

    const result = await adapter.fetch(credential)

    expect(Object.keys(result.resources).length).toBeGreaterThan(0)
    expect(result.warning).toContain(`${label} renewed this login`)
    expect(result.warning).toContain(`Sign in to ${label} again`)
    expect(result.warning).not.toContain('/home/alice')
    expect(result.warning).not.toContain('old-refresh-secret')
    expect(result.warning).not.toContain('rotated-refresh')
  })
})
