import { afterEach, describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
import type { LimitsEnvelope } from '../src/shared/contracts.js'
import { reachableBridgeOrigins, type NetworkInterfaceMap } from '../src/main/bridge/lan-addresses.js'
import { BridgeServer } from '../src/main/bridge/server.js'

const envelope: LimitsEnvelope = {
  schema: 'openusage.limits.v1',
  generatedAt: '2026-07-14T12:00:00.000Z',
  providers: {
    openrouter: {
      displayName: 'OpenRouter',
      fetchedAt: '2026-07-14T12:00:00.000Z',
      expiresAt: '2026-07-14T12:05:00.000Z',
      stale: false,
      resources: {
        futureMetric: { kind: 'balance', unit: 'widgets', available: 9, futureField: { preserved: true } }
      }
    }
  },
  errors: []
}

const servers: BridgeServer[] = []
afterEach(async () => Promise.all(servers.map((server) => server.stop())))

function interfaceAddress(address: string, family: 'IPv4' | 'IPv6', internal = false): NetworkInterfaceInfo {
  return {
    address,
    family,
    internal,
    cidr: null,
    mac: '00:00:00:00:00:00',
    netmask: family === 'IPv4' ? '255.255.255.0' : 'ffff:ffff:ffff:ffff::',
    ...(family === 'IPv6' ? { scopeid: 0 } : {})
  } as NetworkInterfaceInfo
}

describe('LAN address presentation', () => {
  it('selects deterministic private IPv4 origins and filters unusable interfaces', () => {
    const interfaces: NetworkInterfaceMap = {
      wlan0: [
        interfaceAddress('192.168.50.24', 'IPv4'),
        interfaceAddress('203.0.113.7', 'IPv4')
      ],
      docker0: [interfaceAddress('172.17.0.1', 'IPv4')],
      eth0: [interfaceAddress('10.0.0.8', 'IPv4')],
      usb0: [interfaceAddress('169.254.8.9', 'IPv4')],
      lo: [interfaceAddress('127.0.0.1', 'IPv4', true)]
    }

    expect(reachableBridgeOrigins('0.0.0.0', 6736, interfaces)).toEqual([
      'http://10.0.0.8:6736',
      'http://192.168.50.24:6736',
      'http://169.254.8.9:6736'
    ])
  })

  it('brackets IPv6 ULAs and omits global and non-portable link-local addresses', () => {
    const interfaces: NetworkInterfaceMap = {
      wg0: [interfaceAddress('fd7a:115c:a1e0::8', 'IPv6')],
      wlan0: [
        interfaceAddress('fd12:3456:789a::24', 'IPv6'),
        interfaceAddress('2001:db8::24', 'IPv6'),
        interfaceAddress('fe80::24', 'IPv6')
      ]
    }

    expect(reachableBridgeOrigins('::', 6736, interfaces)).toEqual([
      'http://[fd12:3456:789a::24]:6736',
      'http://[fd7a:115c:a1e0::8]:6736'
    ])
    expect(reachableBridgeOrigins('fd00::5', 8080, interfaces)).toEqual(['http://[fd00::5]:8080'])
  })

  it('publishes the preferred concrete origin in wildcard bridge runtime status', async () => {
    const interfaces: NetworkInterfaceMap = {
      wlan0: [interfaceAddress('192.168.50.24', 'IPv4')],
      eth0: [interfaceAddress('10.0.0.8', 'IPv4')]
    }
    const server = new BridgeServer(
      { envelope: () => envelope, hasProvider: () => true },
      async () => 'random-token',
      () => interfaces
    )
    servers.push(server)

    await server.start({ enabled: true, lanEnabled: true, bindAddress: '0.0.0.0', port: 0, rateLimitPerMinute: 30 })

    expect(server.status().url).toMatch(/^http:\/\/10\.0\.0\.8:\d+$/)
    expect(server.status().urls).toHaveLength(2)
    expect(server.status().urls[1]).toMatch(/^http:\/\/192\.168\.50\.24:\d+$/)
    expect(server.status().error).toBeNull()
  })

  it('reports a running wildcard bridge honestly when there is no eligible LAN address', async () => {
    const interfaces: NetworkInterfaceMap = {
      wlan0: [interfaceAddress('203.0.113.7', 'IPv4')],
      lo: [interfaceAddress('127.0.0.1', 'IPv4', true)]
    }
    const server = new BridgeServer(
      { envelope: () => envelope, hasProvider: () => true },
      async () => 'random-token',
      () => interfaces
    )
    servers.push(server)

    await server.start({ enabled: true, lanEnabled: true, bindAddress: '0.0.0.0', port: 0, rateLimitPerMinute: 30 })

    expect(server.status()).toMatchObject({
      running: true,
      url: null,
      urls: [],
      requiresAuthentication: true
    })
    expect(server.status().error).toMatch(/no copy-ready private LAN address/i)
  })

  it('uses a static startup error when network inspection fails', async () => {
    const privateDetail = '/home/private/network-state: adapter-secret'
    const server = new BridgeServer(
      { envelope: () => envelope, hasProvider: () => true },
      async () => 'random-token',
      () => { throw new Error(privateDetail) }
    )
    servers.push(server)

    await server.start({ enabled: true, lanEnabled: true, bindAddress: '0.0.0.0', port: 0, rateLimitPerMinute: 30 })

    expect(server.status()).toMatchObject({ running: false, error: 'Could not start the local API.' })
    expect(JSON.stringify(server.status())).not.toContain(privateDetail)
  })
})

describe('LAN bridge', () => {
  it('is loopback and unauthenticated by default', async () => {
    const server = new BridgeServer({ envelope: () => envelope, hasProvider: (id) => id === 'openrouter' }, async () => 'secret')
    servers.push(server)
    await server.start({ enabled: true, lanEnabled: false, bindAddress: '0.0.0.0', port: 0, rateLimitPerMinute: 30 })
    const response = await fetch(`${server.status().url}/v1/limits`)
    const body = await response.json() as LimitsEnvelope
    expect(response.status).toBe(200)
    expect(server.status().url).toMatch(/^http:\/\/127\.0\.0\.1:/)
    expect(body.providers.openrouter?.resources.futureMetric?.futureField).toEqual({ preserved: true })
    expect(JSON.stringify(body)).not.toContain('secret')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('access-control-allow-methods')).toBeNull()
    expect(response.headers.get('access-control-allow-headers')).toBeNull()
  })

  it('rejects hostile browser origins on loopback without granting CORS or preflight', async () => {
    const server = new BridgeServer({ envelope: () => envelope, hasProvider: () => true }, async () => 'unused-token')
    servers.push(server)
    await server.start({ enabled: true, lanEnabled: false, bindAddress: '0.0.0.0', port: 0, rateLimitPerMinute: 30 })
    const url = `${server.status().url}/v1/limits`
    const origin = 'https://hostile.example'

    const hostileGet = await fetch(url, { headers: { Origin: origin } })
    expect(hostileGet.status).toBe(403)
    expect(await hostileGet.json()).toEqual({ error: 'browser_origin_rejected' })
    expect(hostileGet.headers.get('access-control-allow-origin')).toBeNull()
    expect(JSON.stringify(await fetch(`${server.status().url}/health`, { headers: { Origin: origin } }).then((response) => response.json()))).not.toContain(origin)

    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization'
      }
    })
    expect(preflight.status).toBe(403)
    expect(await preflight.json()).toEqual({ error: 'browser_origin_rejected' })
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
    expect(preflight.headers.get('access-control-allow-methods')).toBeNull()

    const originlessOptions = await fetch(url, { method: 'OPTIONS' })
    expect(originlessOptions.status).toBe(405)
    expect(await originlessOptions.json()).toEqual({ error: 'method_not_allowed' })
    expect(originlessOptions.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('requires a bearer token for LAN data routes and grants explicit browser CORS behavior', async () => {
    const server = new BridgeServer({ envelope: () => envelope, hasProvider: () => true }, async () => 'random-token')
    servers.push(server)
    await server.start({ enabled: true, lanEnabled: true, bindAddress: '127.0.0.1', port: 0, rateLimitPerMinute: 30 })
    const url = `${server.status().url}/v1/limits`
    const origin = 'https://phone-client.example'
    const unauthorized = await fetch(url, { headers: { Origin: origin } })
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.headers.get('access-control-allow-origin')).toBe('*')

    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization'
      }
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS')
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Authorization')

    const authorized = await fetch(url, { headers: { Origin: origin, Authorization: 'Bearer random-token' } })
    expect(authorized.status).toBe(200)
    expect(authorized.headers.get('access-control-allow-origin')).toBe('*')
    expect(authorized.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('returns a generic 500 instead of leaking or hanging when token storage fails', async () => {
    const server = new BridgeServer(
      { envelope: () => envelope, hasProvider: () => true },
      async () => { throw new Error('/home/private/secrets.enc.json: secret-token') }
    )
    servers.push(server)
    await server.start({ enabled: true, lanEnabled: true, bindAddress: '127.0.0.1', port: 0, rateLimitPerMinute: 30 })
    const response = await fetch(`${server.status().url}/v1/limits`, {
      headers: { Authorization: 'Bearer guessed-token' }
    })
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'internal_error' })
  })
})
