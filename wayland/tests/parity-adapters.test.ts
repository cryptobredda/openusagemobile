import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createProviderAdapters } from '../src/main/providers/adapters.js'
import { CredentialDiscovery } from '../src/main/providers/discovery.js'
import { createParityAdapters } from '../src/main/providers/parity-adapters.js'
import type { FetchLike, ProviderCredential } from '../src/main/providers/types.js'

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

function jwt(subject: string): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'none' })}.${part({ sub: subject })}.signature`
}

const servers: http.Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

describe('parity adapter transport', () => {
  it('registers ten unique real adapters', () => {
    const discovery = new CredentialDiscovery({ get: async () => null }, {})
    const adapters = createProviderAdapters(discovery, async () => json({}))
    expect(adapters.map((adapter) => adapter.id)).toEqual([
      'antigravity', 'cursor', 'devin', 'opencode',
      'claude', 'codex', 'copilot', 'grok', 'openrouter', 'zai'
    ])
    expect(new Set(adapters.map((adapter) => adapter.id)).size).toBe(10)
  })

  it('sends Cursor Connect auth and exact dashboard cookie before request fallback', async () => {
    const accessToken = jwt('google-oauth2|user_abc123')
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetcher: FetchLike = async (input, init) => {
      const url = String(input)
      calls.push({ url, ...(init ? { init } : {}) })
      if (url.endsWith('/GetCurrentPeriodUsage')) return json({ enabled: true, planUsage: {} })
      if (url.endsWith('/GetPlanInfo')) return json({ planInfo: { planName: 'Team' } })
      if (url.endsWith('/GetCreditGrantsBalance')) return json({ hasCreditGrants: false })
      if (url.endsWith('/api/auth/stripe')) return json({ customerBalance: 0 })
      if (url.includes('/api/usage?')) return json({
        'gpt-4': { numRequests: 39, maxRequestUsage: 500 },
        startOfMonth: '2026-02-09T17:36:37.000Z'
      })
      return json({}, 404)
    }
    const adapter = createParityAdapters(fetcher).find((candidate) => candidate.id === 'cursor')!
    const credential: ProviderCredential = {
      providerId: 'cursor', accessToken, source: '/tmp/state.vscdb', sourceKind: 'local-file', filePath: '/tmp/state.vscdb'
    }
    const result = await adapter.fetch(credential)
    expect(result.resources.requests).toMatchObject({ used: 39, limit: 500, unit: 'requests' })
    const connect = calls.find((call) => call.url.endsWith('/GetCurrentPeriodUsage'))!
    expect(connect.init?.method).toBe('POST')
    expect(connect.init?.body).toBe('{}')
    expect(new Headers(connect.init?.headers).get('Authorization')).toBe(`Bearer ${accessToken}`)
    expect(new Headers(connect.init?.headers).get('Connect-Protocol-Version')).toBe('1')
    const cookie = `WorkosCursorSessionToken=user_abc123%3A%3A${accessToken}`
    for (const call of calls.filter((item) => item.url.includes('cursor.com/api/'))) {
      expect(new Headers(call.init?.headers).get('Cookie')).toBe(cookie)
    }
    expect(calls.some((call) => call.url === 'https://cursor.com/api/usage?user=user_abc123')).toBe(true)
  })

  it('sends Devin metadata to the validated HTTPS Connect endpoint', async () => {
    let request: { url: string; init?: RequestInit } | null = null
    const fetcher: FetchLike = async (input, init) => {
      request = { url: String(input), ...(init ? { init } : {}) }
      return json({ userStatus: { planStatus: {
        planInfo: { planName: 'Max' }, weeklyQuotaRemainingPercent: 40
      } } })
    }
    const adapter = createParityAdapters(fetcher).find((candidate) => candidate.id === 'devin')!
    const credential: ProviderCredential = {
      providerId: 'devin', accessToken: 'devin-key', source: 'credentials.toml', sourceKind: 'local-file',
      metadata: { apiServerUrl: 'https://server.codeium.test' }
    }
    const result = await adapter.fetch(credential)
    const captured = request as unknown as { url: string; init?: RequestInit }
    expect(captured.url).toBe('https://server.codeium.test/exa.seat_management_pb.SeatManagementService/GetUserStatus')
    expect(new Headers(captured.init?.headers).get('Connect-Protocol-Version')).toBe('1')
    expect(JSON.parse(String(captured.init?.body))).toEqual({ metadata: {
      apiKey: 'devin-key', ideName: 'devin', ideVersion: '1.108.2',
      extensionName: 'devin', extensionVersion: '1.108.2', locale: 'en'
    } })
    expect(result.resources.weekly?.used).toBe(60)
  })

  it('uses only literal loopback for Antigravity and calls the authoritative RPC path', async () => {
    const requests: Array<{ url: string; host: string | undefined; csrf: string | undefined; body: unknown }> = []
    const server = http.createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        requests.push({
          url: request.url ?? '', host: request.headers.host,
          csrf: typeof request.headers['x-codeium-csrf-token'] === 'string' ? request.headers['x-codeium-csrf-token'] : undefined,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
        })
        response.setHeader('Content-Type', 'application/json')
        if (request.url?.endsWith('/RetrieveUserQuotaSummary')) {
          response.end(JSON.stringify({ groups: [{ buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.75 }] }] }))
        } else {
          response.end(JSON.stringify({ userStatus: { userTier: { name: 'Google AI Pro' } } }))
        }
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const adapter = createParityAdapters().find((candidate) => candidate.id === 'antigravity')!
    const result = await adapter.fetch({
      providerId: 'antigravity', accessToken: 'csrf', source: 'process', sourceKind: 'local-process',
      metadata: { ports: [port], csrfToken: 'csrf' }
    })
    expect(result.plan).toBe('Pro')
    expect(result.resources.geminiSession?.used).toBe(25)
    expect(requests[0]?.url).toBe('/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary')
    expect(requests.every((request) => request.host === `127.0.0.1:${port}`)).toBe(true)
    expect(requests.every((request) => request.csrf === 'csrf')).toBe(true)
    expect(requests[0]?.body).toEqual({ metadata: {
      ideName: 'antigravity', extensionName: 'antigravity', ideVersion: 'unknown', locale: 'en'
    } })
  })
})
