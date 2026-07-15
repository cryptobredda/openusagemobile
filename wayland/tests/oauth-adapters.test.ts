import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProviderAdapters } from '../src/main/providers/adapters.js'
import { createParityAdapters } from '../src/main/providers/parity-adapters.js'
import type { CredentialDiscovery } from '../src/main/providers/discovery.js'
import type { FetchLike, ProviderCredential } from '../src/main/providers/types.js'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pulsequota-oauth-adapter-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

const jsonResponse = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
})

function authorization(init?: RequestInit): string | null {
  return new Headers(init?.headers).get('Authorization')
}

describe('OAuth-enabled provider adapters', () => {
  it('refreshes and persists Codex after one 401, then retries usage with the rotated token', async () => {
    const path = join(directory, 'auth.json')
    await writeFile(path, JSON.stringify({
      rootExtension: true,
      tokens: {
        access_token: 'old-access', refresh_token: 'old-refresh',
        account_id: 'account-1', tokenExtension: 'keep'
      }
    }))
    const usageTokens: Array<string | null> = []
    const resetTokens: Array<string | null> = []
    const fetcher = vi.fn<FetchLike>(async (input, init) => {
      const url = String(input)
      if (url.includes('/oauth/token')) {
        return jsonResponse({ access_token: 'new-access', refresh_token: 'new-refresh' })
      }
      if (url.includes('/wham/usage')) {
        usageTokens.push(authorization(init))
        if (usageTokens.length === 1) return jsonResponse({ error: 'expired' }, 401)
        return jsonResponse({
          rate_limit: { primary_window: { used_percent: 42, limit_window_seconds: 18_000 } }
        })
      }
      if (url.endsWith('/wham/rate-limit-reset-credits')) {
        resetTokens.push(authorization(init))
        expect(new Headers(init?.headers).get('ChatGPT-Account-Id')).toBe('account-1')
        expect(new Headers(init?.headers).get('OpenAI-Beta')).toBe('codex-1')
        return jsonResponse({
          available_count: 1,
          credits: [{ status: 'available', expires_at: '2026-08-01T00:00:00Z' }]
        })
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    const discovery = { forProvider: async () => null } as unknown as CredentialDiscovery
    const adapter = createProviderAdapters(discovery, fetcher).find((candidate) => candidate.id === 'codex')!
    const credential: ProviderCredential = {
      providerId: 'codex', source: path, sourceKind: 'local-file', filePath: path,
      accessToken: 'old-access', refreshToken: 'old-refresh', accountId: 'account-1'
    }

    const result = await adapter.fetch(credential)

    expect(result.resources.session).toMatchObject({ used: 42, limit: 100 })
    expect(result.resources.rateLimitResets).toMatchObject({
      available: 1,
      unit: 'resets',
      expiresAt: ['2026-08-01T00:00:00.000Z']
    })
    expect(usageTokens).toEqual(['Bearer old-access', 'Bearer new-access'])
    expect(resetTokens).toEqual(['Bearer new-access'])
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes('/oauth/token'))).toHaveLength(1)
    const saved = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    expect(saved).toMatchObject({
      rootExtension: true,
      tokens: {
        access_token: 'new-access', refresh_token: 'new-refresh',
        account_id: 'account-1', tokenExtension: 'keep'
      }
    })
  })

  it('refreshes Cursor after one 403 and uses the rotated token for primary and optional calls', async () => {
    const path = join(directory, 'state.vscdb')
    const database = new DatabaseSync(path)
    database.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const insert = database.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)')
    insert.run('cursorAuth/accessToken', 'old-access')
    insert.run('cursorAuth/refreshToken', 'old-refresh')
    insert.run('cursorAuth/stripeMembershipType', 'pro')
    database.close()

    const providerTokens: Array<string | null> = []
    const fetcher = vi.fn<FetchLike>(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) {
        return jsonResponse({ access_token: 'new-access', refresh_token: 'new-refresh' })
      }
      if (url.includes('GetCurrentPeriodUsage')) {
        providerTokens.push(authorization(init))
        if (providerTokens.length === 1) return jsonResponse({ error: 'expired' }, 403)
        return jsonResponse({
          enabled: true,
          billingCycleStart: 1_783_000_000_000,
          billingCycleEnd: 1_785_592_000_000,
          planUsage: { limit: 10_000, remaining: 5_000, totalPercentUsed: 50 }
        })
      }
      if (url.includes('GetPlanInfo')) {
        providerTokens.push(authorization(init))
        return jsonResponse({ planInfo: { planName: 'pro' } })
      }
      if (url.includes('GetCreditGrantsBalance')) {
        providerTokens.push(authorization(init))
        return jsonResponse({ hasCreditGrants: false })
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    const adapter = createParityAdapters(fetcher).find((candidate) => candidate.id === 'cursor')!
    const credential: ProviderCredential = {
      providerId: 'cursor', source: path, sourceKind: 'local-file', filePath: path,
      accessToken: 'old-access', refreshToken: 'old-refresh'
    }

    const result = await adapter.fetch(credential)

    expect(result.plan).toBe('Pro')
    expect(result.resources.totalUsage).toMatchObject({ used: 50, limit: 100 })
    expect(providerTokens).toEqual([
      'Bearer old-access', 'Bearer new-access', 'Bearer new-access', 'Bearer new-access'
    ])
    const updated = new DatabaseSync(path, { readOnly: true })
    try {
      expect(updated.prepare('SELECT value FROM ItemTable WHERE key = ?').get('cursorAuth/accessToken')?.value).toBe('new-access')
      expect(updated.prepare('SELECT value FROM ItemTable WHERE key = ?').get('cursorAuth/refreshToken')?.value).toBe('new-refresh')
    } finally {
      updated.close()
    }
  })
})
