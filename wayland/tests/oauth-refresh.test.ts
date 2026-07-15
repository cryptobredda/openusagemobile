import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  credentialNeedsRefresh,
  jwtExpiresAt,
  oauthEndpoints,
  refreshOAuthCredential,
  withOAuthRefresh,
  type OAuthRotationResult
} from '../src/main/providers/oauth-refresh.js'
import type { ProviderCredential } from '../src/main/providers/types.js'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pulsequota-oauth-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

function jwt(exp: number, extra: Record<string, unknown> = {}): string {
  return [
    Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url'),
    Buffer.from(JSON.stringify({ exp, ...extra })).toString('base64url'),
    'signature'
  ].join('.')
}

function credential(overrides: Partial<ProviderCredential> = {}): ProviderCredential {
  return {
    providerId: 'codex',
    source: '/tmp/auth.json',
    sourceKind: 'local-file',
    filePath: '/tmp/auth.json',
    accessToken: jwt(Date.parse('2026-07-14T13:00:00Z') / 1000),
    refreshToken: 'refresh-secret-value',
    ...overrides
  }
}

function rotated(current: ProviderCredential, persisted = true): OAuthRotationResult {
  return {
    persisted,
    credential: { ...current, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }
  }
}

describe('known OAuth expiry', () => {
  it('decodes JWT exp and refreshes only inside the five-minute window', () => {
    const expiresAt = jwtExpiresAt(jwt(Date.parse('2026-07-14T12:04:00Z') / 1000))
    expect(expiresAt?.toISOString()).toBe('2026-07-14T12:04:00.000Z')
    expect(credentialNeedsRefresh(credential({ accessToken: jwt(expiresAt!.getTime() / 1000) }), new Date('2026-07-14T12:00:00Z'))).toBe(true)
    expect(credentialNeedsRefresh(credential(), new Date('2026-07-14T12:00:00Z'))).toBe(false)
  })

  it('uses provider file metadata and never guesses when no expiry is available', () => {
    const claude = credential({
      providerId: 'claude', accessToken: 'opaque-access',
      metadata: { expiresAt: Date.parse('2026-07-14T12:03:00Z') }
    })
    expect(credentialNeedsRefresh(claude, new Date('2026-07-14T12:00:00Z'))).toBe(true)
    expect(credentialNeedsRefresh({ ...claude, metadata: {} }, new Date('2026-07-14T12:00:00Z'))).toBe(false)
    expect(credentialNeedsRefresh({ ...claude, sourceKind: 'environment' }, new Date('2026-07-14T12:00:00Z'))).toBe(false)
  })
})

describe('OAuth retry policy', () => {
  it.each([400, 404, 408, 429, 500])('does not rotate or retry HTTP %s', async (status) => {
    const attempt = vi.fn(async () => ({ status }))
    const rotate = vi.fn(async (current: ProviderCredential) => rotated(current))
    const result = await withOAuthRefresh(credential(), attempt, rotate, new Date('2026-07-14T12:00:00Z'))
    expect(result.response.status).toBe(status)
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(rotate).not.toHaveBeenCalled()
  })

  it.each([401, 403])('rotates once and retries after HTTP %s', async (status) => {
    const seen: string[] = []
    const attempt = vi.fn(async (current: ProviderCredential) => {
      seen.push(current.accessToken)
      return { status: seen.length === 1 ? status : 200 }
    })
    const rotate = vi.fn(async (current: ProviderCredential) => rotated(current, false))
    const result = await withOAuthRefresh(credential(), attempt, rotate, new Date('2026-07-14T12:00:00Z'))
    expect(result.response.status).toBe(200)
    expect(result.persisted).toBe(false)
    expect(seen).toEqual([credential().accessToken, 'rotated-access'])
    expect(rotate).toHaveBeenCalledTimes(1)
  })

  it('rotates before a known expiry and never rotates twice when the retry is still unauthorized', async () => {
    const expiring = credential({ accessToken: jwt(Date.parse('2026-07-14T12:02:00Z') / 1000) })
    const attempt = vi.fn(async (_current: ProviderCredential) => ({ status: 401 }))
    const rotate = vi.fn(async (current: ProviderCredential) => rotated(current))
    const result = await withOAuthRefresh(expiring, attempt, rotate, new Date('2026-07-14T12:00:00Z'))
    expect(result.response.status).toBe(401)
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(attempt.mock.calls[0]?.[0].accessToken).toBe('rotated-access')
    expect(rotate).toHaveBeenCalledTimes(1)
  })

  it('does not retry a transport failure', async () => {
    const attempt = vi.fn(async (_current: ProviderCredential) => { throw new Error('offline') })
    const rotate = vi.fn(async (current: ProviderCredential) => rotated(current))
    await expect(withOAuthRefresh(credential(), attempt, rotate, new Date('2026-07-14T12:00:00Z')))
      .rejects.toThrow('offline')
    expect(rotate).not.toHaveBeenCalled()
  })
})

describe('provider refresh protocols', () => {
  it('sends Claude JSON refresh fields and persists only token fields', async () => {
    const path = join(directory, '.credentials.json')
    await writeFile(path, JSON.stringify({
      otherRoot: true,
      claudeAiOauth: {
        accessToken: 'old-access', refreshToken: 'refresh-secret-value', scopes: ['user:profile'], plan: 'max'
      }
    }))
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => new Response(JSON.stringify({
      access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const result = await refreshOAuthCredential(credential({
      providerId: 'claude', accessToken: 'old-access', source: path, filePath: path,
      metadata: { scopes: ['user:profile'] }
    }), { fetcher, now: () => new Date('2026-07-14T12:00:00Z') })

    expect(fetcher.mock.calls[0]?.[0]).toBe(oauthEndpoints.claude.url)
    const init = fetcher.mock.calls[0]?.[1]
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      grant_type: 'refresh_token', refresh_token: 'refresh-secret-value', client_id: oauthEndpoints.claude.clientId
    })
    expect(result).toMatchObject({ persisted: true, credential: { accessToken: 'new-access', refreshToken: 'new-refresh' } })
    const saved = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    expect(saved.otherRoot).toBe(true)
    expect(saved.claudeAiOauth).toMatchObject({ scopes: ['user:profile'], plan: 'max' })
  })

  it('uses form-encoded Codex and Grok requests without placing tokens in URLs', async () => {
    for (const providerId of ['codex', 'grok'] as const) {
      const path = join(directory, `${providerId}.json`)
      const value = providerId === 'codex'
        ? { tokens: { access_token: 'old-access', refresh_token: 'refresh-secret-value', account_id: 'account' } }
        : { 'account::derived-client': { key: 'old-access', refresh_token: 'refresh-secret-value', custom: true } }
      await writeFile(path, JSON.stringify(value))
      const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ access_token: 'new-access' }), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      }))
      await refreshOAuthCredential(credential({
        providerId, accessToken: 'old-access', source: path, filePath: path,
        ...(providerId === 'grok' ? { metadata: { entryKey: 'account::derived-client' } } : {})
      }), { fetcher, now: () => new Date('2026-07-14T12:00:00Z') })

      const [url, init] = fetcher.mock.calls[0]!
      expect(String(url)).not.toContain('refresh-secret-value')
      const form = new URLSearchParams(String(init?.body))
      expect(form.get('refresh_token')).toBe('refresh-secret-value')
      expect(form.get('client_id')).toBe(providerId === 'codex' ? oauthEndpoints.codex.clientId : 'derived-client')
    }
  })

  it('refreshes Cursor with JSON and atomically updates both state-database token rows', async () => {
    const path = join(directory, 'state.vscdb')
    const database = new DatabaseSync(path)
    database.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const insert = database.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)')
    insert.run('cursorAuth/accessToken', 'old-access')
    insert.run('cursorAuth/refreshToken', 'refresh-secret-value')
    database.close()
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({
      access_token: 'new-access', refresh_token: 'new-refresh'
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    await refreshOAuthCredential(credential({
      providerId: 'cursor', accessToken: 'old-access', source: path, filePath: path
    }), { fetcher, now: () => new Date('2026-07-14T12:00:00Z') })

    const init = fetcher.mock.calls[0]?.[1]
    expect(fetcher.mock.calls[0]?.[0]).toBe(oauthEndpoints.cursor.url)
    expect(JSON.parse(String(init?.body))).toEqual({
      grant_type: 'refresh_token', client_id: oauthEndpoints.cursor.clientId,
      refresh_token: 'refresh-secret-value'
    })
    const updated = new DatabaseSync(path, { readOnly: true })
    try {
      expect(updated.prepare('SELECT value FROM ItemTable WHERE key = ?').get('cursorAuth/accessToken')?.value).toBe('new-access')
      expect(updated.prepare('SELECT value FROM ItemTable WHERE key = ?').get('cursorAuth/refreshToken')?.value).toBe('new-refresh')
    } finally {
      updated.close()
    }
  })

  it('returns token-free static errors for rejected refreshes', async () => {
    const path = join(directory, 'auth.json')
    await writeFile(path, JSON.stringify({
      tokens: { access_token: 'old-access', refresh_token: 'refresh-secret-value' }
    }))
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'refresh_token_reused' }), {
      status: 401, headers: { 'Content-Type': 'application/json' }
    }))
    let message = ''
    try {
      await refreshOAuthCredential(credential({ accessToken: 'old-access', source: path, filePath: path }), { fetcher })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toMatch(/Codex could not renew/)
    expect(message).not.toContain('refresh-secret-value')
    expect(message).not.toContain(path)
  })
})
