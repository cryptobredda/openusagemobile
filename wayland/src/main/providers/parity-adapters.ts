import http from 'node:http'
import https from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import { requestJson, requireSuccess, type JsonResponse } from './http.js'
import {
  discoverAntigravity,
  discoverCursor,
  discoverDevin,
  discoverOpenCode,
  scanOpenCodeUsage
} from './parity-discovery.js'
import {
  antigravityPlan,
  mapAntigravityLegacy,
  mapAntigravitySummary,
  mapCursor,
  mapCursorRequestFallback,
  mapCursorSummaryFallback,
  mapDevin,
  mapOpenCode
} from './parity-mappers.js'
import type { FetchLike, ProviderAdapter, ProviderCredential, ProviderResult } from './types.js'
import { ProviderRequestError } from './types.js'
import { isObject } from './mappers.js'
import { refreshOAuthCredential, withOAuthRefresh } from './oauth-refresh.js'

function withPersistenceWarning(result: ProviderResult, warning?: string): ProviderResult {
  return warning ? { ...result, warning } : result
}

const CONNECT_HEADERS = {
  'Content-Type': 'application/json',
  'Connect-Protocol-Version': '1'
}

function cursorCookie(accessToken: string): string | null {
  const pieces = accessToken.split('.')
  if (!pieces[1] || pieces[1].length > 16 * 1024) return null
  try {
    const payload: unknown = JSON.parse(Buffer.from(pieces[1], 'base64url').toString('utf8'))
    if (!isObject(payload) || typeof payload.sub !== 'string') return null
    const subject = payload.sub.split('|')
    const userId = (subject.length > 1 ? subject[1] : subject[0])?.trim()
    if (!userId) return null
    return `WorkosCursorSessionToken=${userId}%3A%3A${accessToken}`
  } catch {
    return null
  }
}

async function optionalRequest(promise: Promise<JsonResponse>): Promise<unknown> {
  try {
    const response = await promise
    return response.status >= 200 && response.status < 300 ? response.body : undefined
  } catch {
    return undefined
  }
}

class CursorAdapter implements ProviderAdapter {
  readonly id = 'cursor' as const
  readonly displayName = 'Cursor'

  constructor(private readonly fetcher: FetchLike) {}

  discover(): Promise<ProviderCredential | null> {
    return discoverCursor()
  }

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const usageResult = await withOAuthRefresh(
      credential,
      (current) => requestJson(this.fetcher, 'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage', {
        method: 'POST',
        headers: { ...CONNECT_HEADERS, Authorization: `Bearer ${current.accessToken}` },
        body: '{}'
      }, 10_000),
      (current) => refreshOAuthCredential(current, { fetcher: this.fetcher })
    )
    const current = usageResult.credential
    const init: RequestInit = {
      method: 'POST',
      headers: { ...CONNECT_HEADERS, Authorization: `Bearer ${current.accessToken}` },
      body: '{}'
    }
    const [plan, credits] = await Promise.all([
      optionalRequest(requestJson(this.fetcher, 'https://api2.cursor.sh/aiserver.v1.DashboardService/GetPlanInfo', init, 10_000)),
      optionalRequest(requestJson(this.fetcher, 'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCreditGrantsBalance', init, 10_000))
    ])
    const effectivePlan = plan ?? (typeof current.metadata?.membershipType === 'string'
      ? { planInfo: { planName: current.metadata.membershipType } }
      : undefined)
    const usage = usageResult.response
    const finish = (result: ProviderResult): ProviderResult =>
      withPersistenceWarning(result, usageResult.persistenceWarning)
    const cookie = cursorCookie(current.accessToken)
    const stripe = cookie
      ? await optionalRequest(requestJson(this.fetcher, 'https://cursor.com/api/auth/stripe', { headers: { Cookie: cookie } }, 10_000))
      : undefined

    if (usage.status >= 200 && usage.status < 300) {
      try {
        return finish(mapCursor(usage.body, effectivePlan, credits, stripe))
      } catch (error) {
        if (!(error instanceof ProviderRequestError) || !cookie) throw error
      }
    } else if (usage.status === 401 || usage.status === 403) {
      requireSuccess(usage, this.displayName)
    }

    if (cookie) {
      const subject = cookie.slice('WorkosCursorSessionToken='.length).split('%3A%3A')[0]!
      const [fallback, summary] = await Promise.all([
        optionalRequest(requestJson(this.fetcher, `https://cursor.com/api/usage?user=${encodeURIComponent(subject)}`, {
          headers: { Cookie: cookie }
        }, 10_000)),
        optionalRequest(requestJson(this.fetcher, 'https://cursor.com/api/usage-summary', {
          headers: { Cookie: cookie }
        }, 10_000))
      ])
      if (summary !== undefined) return finish(mapCursorSummaryFallback(summary, fallback, effectivePlan))
      return finish(mapCursorRequestFallback(fallback, effectivePlan))
    }
    requireSuccess(usage, this.displayName)
    throw new ProviderRequestError('Cursor usage data is unavailable.')
  }
}

class DevinAdapter implements ProviderAdapter {
  readonly id = 'devin' as const
  readonly displayName = 'Devin'

  constructor(private readonly fetcher: FetchLike) {}

  discover(): Promise<ProviderCredential | null> {
    return discoverDevin()
  }

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const apiServerUrl = typeof credential.metadata?.apiServerUrl === 'string'
      ? credential.metadata.apiServerUrl : 'https://server.codeium.com'
    const response = await requestJson(
      this.fetcher,
      `${apiServerUrl}/exa.seat_management_pb.SeatManagementService/GetUserStatus`,
      {
        method: 'POST', headers: CONNECT_HEADERS,
        body: JSON.stringify({
          metadata: {
            apiKey: credential.accessToken,
            ideName: 'devin', ideVersion: '1.108.2',
            extensionName: 'devin', extensionVersion: '1.108.2', locale: 'en'
          }
        })
      },
      15_000
    )
    requireSuccess(response, this.displayName)
    return mapDevin(response.body)
  }
}

class OpenCodeAdapter implements ProviderAdapter {
  readonly id = 'opencode' as const
  readonly displayName = 'OpenCode'

  discover(): Promise<ProviderCredential | null> {
    return discoverOpenCode()
  }

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const dataDirectory = typeof credential.metadata?.dataDirectory === 'string'
      ? credential.metadata.dataDirectory : null
    if (!dataDirectory) throw new ProviderRequestError('OpenCode data directory could not be resolved.')
    if (credential.metadata?.directoryUnreadable === true) {
      throw new ProviderRequestError('OpenCode data directory is unreadable.')
    }
    const scan = await scanOpenCodeUsage(dataDirectory)
    return mapOpenCode(scan.rows, credential.metadata?.hasGoKey === true, scan.anchorMs)
  }
}

interface LoopbackResponse {
  status: number
  headers: IncomingHttpHeaders
  body: unknown
}

function loopbackRequest(
  protocol: 'http:' | 'https:',
  port: number,
  path: string,
  csrfToken?: string
): Promise<LoopbackResponse> {
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || !path.startsWith('/')) {
    return Promise.reject(new ProviderRequestError('Antigravity process advertised an invalid endpoint.'))
  }
  const body = JSON.stringify({
    metadata: { ideName: 'antigravity', extensionName: 'antigravity', ideVersion: 'unknown', locale: 'en' }
  })
  return new Promise((resolve, reject) => {
    const request = (protocol === 'https:' ? https : http).request({
      protocol,
      hostname: '127.0.0.1',
      port,
      path,
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'Content-Length': Buffer.byteLength(body),
        ...(csrfToken ? { 'x-codeium-csrf-token': csrfToken } : {})
      },
      timeout: 4_000,
      ...(protocol === 'https:' ? { rejectUnauthorized: false } : {})
    }, (response) => {
      const chunks: Buffer[] = []
      let bytes = 0
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.byteLength
        if (bytes > 4 * 1024 * 1024) {
          request.destroy(new ProviderRequestError('Antigravity response was too large.'))
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let parsed: unknown = null
        try { parsed = raw ? JSON.parse(raw) : null } catch {
          return reject(new ProviderRequestError('Antigravity returned an unreadable response.'))
        }
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: parsed })
      })
    })
    request.on('timeout', () => request.destroy(new ProviderRequestError('Antigravity local service timed out.')))
    request.on('error', reject)
    request.end(body)
  })
}

const ANTIGRAVITY_SERVICE = '/exa.language_server_pb.LanguageServerService/'

class AntigravityAdapter implements ProviderAdapter {
  readonly id = 'antigravity' as const
  readonly displayName = 'Antigravity'

  discover(): Promise<ProviderCredential | null> {
    return discoverAntigravity()
  }

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const rawPorts = Array.isArray(credential.metadata?.ports) ? credential.metadata.ports : []
    const ports = rawPorts.filter((value): value is number =>
      typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65535)
    const csrfToken = typeof credential.metadata?.csrfToken === 'string' ? credential.metadata.csrfToken : undefined
    let lastError: unknown = null
    for (const port of ports) {
      for (const protocol of ['https:', 'http:'] as const) {
        try {
          const summaryResponse = await loopbackRequest(protocol, port, `${ANTIGRAVITY_SERVICE}RetrieveUserQuotaSummary`, csrfToken)
          if (summaryResponse.status >= 200 && summaryResponse.status < 300) {
            const statusResponse = await loopbackRequest(protocol, port, `${ANTIGRAVITY_SERVICE}GetUserStatus`, csrfToken).catch(() => null)
            const plan = statusResponse && statusResponse.status >= 200 && statusResponse.status < 300
              ? antigravityPlan(statusResponse.body) : undefined
            const summary = mapAntigravitySummary(summaryResponse.body, plan)
            if (summary) return summary
          }

          const statusResponse = await loopbackRequest(protocol, port, `${ANTIGRAVITY_SERVICE}GetUserStatus`, csrfToken)
          if (statusResponse.status >= 200 && statusResponse.status < 300) {
            const plan = antigravityPlan(statusResponse.body)
            const legacy = mapAntigravityLegacy(statusResponse.body, plan)
            if (legacy && Object.keys(legacy.resources).length > 0) return legacy
          }
          const configResponse = await loopbackRequest(protocol, port, `${ANTIGRAVITY_SERVICE}GetCommandModelConfigs`, csrfToken)
          if (configResponse.status >= 200 && configResponse.status < 300) {
            const legacy = mapAntigravityLegacy(configResponse.body)
            if (legacy && Object.keys(legacy.resources).length > 0) return legacy
          }
        } catch (error) {
          lastError = error
        }
      }
    }
    if (lastError instanceof ProviderRequestError) throw lastError
    throw new ProviderRequestError('Running Antigravity service did not expose readable quota data.')
  }
}

export function createParityAdapters(fetcher: FetchLike = globalThis.fetch): ProviderAdapter[] {
  return [
    new AntigravityAdapter(),
    new CursorAdapter(fetcher),
    new DevinAdapter(fetcher),
    new OpenCodeAdapter()
  ]
}

export const parityAdapterInternals = { cursorCookie, loopbackRequest }
