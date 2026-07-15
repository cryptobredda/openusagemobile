import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { BridgeRuntimeStatus, BridgeSettings, LimitsEnvelope } from '../../shared/contracts.js'
import { reachableBridgeOrigins, type NetworkInterfaceMap } from './lan-addresses.js'
import { FixedWindowRateLimiter } from './rate-limiter.js'

export interface BridgeSource {
  envelope(options?: { allProviders?: boolean; onlyProvider?: string }): LimitsEnvelope
  hasProvider(providerId: string): boolean
}

export class BridgeServer {
  private server: Server | null = null
  private settings: BridgeSettings | null = null
  private active = 0
  private readonly limiter = new FixedWindowRateLimiter(30)
  private statusValue: BridgeRuntimeStatus = {
    running: false,
    url: null,
    urls: [],
    requiresAuthentication: false,
    clientsLimitedTo: 30,
    error: null
  }

  constructor(
    private readonly source: BridgeSource,
    private readonly token: () => Promise<string>,
    private readonly interfaces: () => NetworkInterfaceMap = networkInterfaces
  ) {}

  status(): BridgeRuntimeStatus {
    return structuredClone(this.statusValue)
  }

  async start(settings: BridgeSettings): Promise<void> {
    await this.stop()
    this.settings = structuredClone(settings)
    this.limiter.updateLimit(settings.rateLimitPerMinute)
    this.statusValue = {
      running: false,
      url: null,
      urls: [],
      requiresAuthentication: settings.lanEnabled,
      clientsLimitedTo: settings.rateLimitPerMinute,
      error: null
    }
    if (!settings.enabled) return

    const host = settings.lanEnabled ? settings.bindAddress : '127.0.0.1'
    this.server = createServer({ maxHeaderSize: 8 * 1024 }, (request, response) => {
      void this.handle(request, response).catch(() => {
        // Never leak token-store/cache exceptions or leave an HTTP client hanging on an unhandled
        // async rejection. Headers and body stay deliberately generic.
        if (response.writableEnded || response.destroyed) return
        try {
          this.applyHeaders(response, Boolean(this.settings?.lanEnabled))
          this.json(response, 500, { error: 'internal_error' })
        } catch {
          response.destroy()
        }
      })
    })
    this.server.requestTimeout = 5_000
    this.server.headersTimeout = 5_000
    this.server.on('clientError', (_error, socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'))
    try {
      await new Promise<void>((resolve, reject) => {
        this.server?.once('error', reject)
        this.server?.listen(settings.port, host, () => resolve())
      })
      const address = this.server.address() as AddressInfo
      const urls = reachableBridgeOrigins(host, address.port, this.interfaces())
      this.statusValue.running = true
      this.statusValue.urls = urls
      this.statusValue.url = urls[0] ?? null
      if (urls.length === 0) {
        this.statusValue.error = 'The bridge is running, but no copy-ready private LAN address was found on this device.'
      }
    } catch {
      // Interface and listen failures can contain host details. The renderer receives only this
      // fixed public status while the underlying server is closed.
      this.statusValue.error = 'Could not start the local API.'
      await this.stop(false)
    }
  }

  async stop(resetStatus = true): Promise<void> {
    const server = this.server
    this.server = null
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    if (resetStatus) {
      this.statusValue = { ...this.statusValue, running: false, url: null, urls: [], error: null }
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const lanEnabled = Boolean(this.settings?.lanEnabled)
    this.applyHeaders(response, lanEnabled)
    // Loopback is deliberately usable by native clients without a token. Refusing every browser
    // Origin prevents a hostile web page from reading that otherwise unauthenticated local feed.
    // The error is fixed and never reflects attacker-controlled header content.
    if (!lanEnabled && request.headers.origin !== undefined) {
      return this.json(response, 403, { error: 'browser_origin_rejected' })
    }
    const remote = request.socket.remoteAddress ?? 'unknown'
    if (!this.limiter.allow(remote)) {
      response.setHeader('Retry-After', '60')
      return this.json(response, 429, { error: 'rate_limited' })
    }
    if (this.active >= 16) return this.json(response, 503, { error: 'server_busy' })
    this.active += 1
    try {
      // Browser preflights exist only in authenticated LAN mode. They cannot include Authorization
      // and receive no data; every actual route still requires the bearer token below.
      if (lanEnabled && request.method === 'OPTIONS') {
        response.statusCode = 204
        response.end()
        return
      }
      if (lanEnabled && !(await this.authorized(request))) {
        response.setHeader('WWW-Authenticate', 'Bearer realm="PulseQuota LAN bridge"')
        return this.json(response, 401, { error: 'unauthorized' })
      }
      if ((Number(request.headers['content-length'] ?? 0) > 0) || request.headers['transfer-encoding']) {
        request.resume()
        return this.json(response, 413, { error: 'request_body_not_allowed' })
      }
      if (request.method !== 'GET') return this.json(response, 405, { error: 'method_not_allowed' })

      const url = new URL(request.url ?? '/', 'http://localhost')
      if (url.pathname === '/health') {
        return this.json(response, 200, { ok: true, service: 'pulsequota-wayland', authenticated: Boolean(this.settings?.lanEnabled) })
      }
      if (url.pathname === '/v1/limits') {
        return this.json(response, 200, this.source.envelope())
      }
      const match = url.pathname.match(/^\/v1\/limits\/([a-z0-9_-]+)$/)
      if (match) {
        const providerId = match[1] ?? ''
        if (!this.source.hasProvider(providerId)) return this.json(response, 404, { error: 'provider_not_found' })
        const envelope = this.source.envelope({ allProviders: true, onlyProvider: providerId })
        if (!envelope.providers[providerId] && !envelope.errors.some((item) => item.providerId === providerId)) {
          response.statusCode = 204
          response.end()
          return
        }
        return this.json(response, 200, envelope)
      }
      return this.json(response, 404, { error: 'not_found' })
    } finally {
      this.active -= 1
    }
  }

  private async authorized(request: IncomingMessage): Promise<boolean> {
    const expected = await this.token()
    const value = request.headers.authorization
    if (!value?.startsWith('Bearer ')) return false
    const actual = value.slice(7)
    const expectedBuffer = Buffer.from(expected)
    const actualBuffer = Buffer.from(actual)
    return expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer)
  }

  private applyHeaders(response: ServerResponse, corsEnabled: boolean): void {
    if (corsEnabled) {
      response.setHeader('Access-Control-Allow-Origin', '*')
      response.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    }
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Security-Policy', "default-src 'none'")
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
  }

  private json(response: ServerResponse, status: number, body: unknown): void {
    const data = Buffer.from(JSON.stringify(body))
    response.statusCode = status
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader('Content-Length', data.byteLength)
    response.end(data)
  }
}
