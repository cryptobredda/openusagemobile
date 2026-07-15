import { isIP } from 'node:net'
import type { NetworkInterfaceInfo } from 'node:os'

export type NetworkInterfaceMap = NodeJS.Dict<NetworkInterfaceInfo[]>

interface Candidate {
  address: string
  interfaceName: string
  interfaceRank: number
  scopeRank: number
}

const CONTAINER_INTERFACE = /^(?:br-[0-9a-f]+|cni|docker|flannel|kube|podman|veth|virbr)/i
const PHYSICAL_INTERFACE = /^(?:en|eth|wl|wlan|wwan)/i
const TUNNEL_INTERFACE = /^(?:tailscale|tap|tun|wg|zt)/i

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function interfaceRank(name: string): number {
  if (PHYSICAL_INTERFACE.test(name)) return 0
  if (TUNNEL_INTERFACE.test(name)) return 2
  return 1
}

function ipv4ScopeRank(address: string): number | null {
  const octets = address.split('.').map(Number)
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null
  const [first, second] = octets
  if (first === 10) return 0
  if (first === 172 && second !== undefined && second >= 16 && second <= 31) return 0
  if (first === 192 && second === 168) return 0
  // IPv4 link-local addresses are usable without embedding an interface zone in the URL.
  if (first === 169 && second === 254) return 1
  return null
}

function isUniqueLocalIpv6(address: string): boolean {
  if (isIP(address) !== 6) return false
  const firstHextet = Number.parseInt(address.split(':', 1)[0] ?? '', 16)
  return Number.isInteger(firstHextet) && (firstHextet & 0xfe00) === 0xfc00
}

function formatOrigin(address: string, port: number): string {
  return isIP(address) === 6 ? `http://[${address}]:${port}` : `http://${address}:${port}`
}

/**
 * Turns a listening address into origins that a phone can actually use.
 *
 * Wildcard listeners are expanded only to non-internal, non-container private addresses. Globally
 * routable addresses are deliberately omitted. IPv6 link-local addresses are also omitted because
 * they require a zone identifier which Chromium/WHATWG URLs do not accept consistently; a ULA is a
 * genuinely copy-ready IPv6 origin. Results are stable and prefer physical interfaces over tunnels.
 */
export function reachableBridgeOrigins(
  host: string,
  port: number,
  interfaces: NetworkInterfaceMap
): string[] {
  if (host !== '0.0.0.0' && host !== '::') return [formatOrigin(host, port)]

  const family = host === '0.0.0.0' ? 'IPv4' : 'IPv6'
  const candidates: Candidate[] = []
  for (const interfaceName of Object.keys(interfaces).sort(compareText)) {
    if (CONTAINER_INTERFACE.test(interfaceName)) continue
    for (const info of interfaces[interfaceName] ?? []) {
      if (info.internal || info.family !== family) continue
      const scopeRank = family === 'IPv4' ? ipv4ScopeRank(info.address) : isUniqueLocalIpv6(info.address) ? 0 : null
      if (scopeRank === null) continue
      candidates.push({
        address: info.address,
        interfaceName,
        interfaceRank: interfaceRank(interfaceName),
        scopeRank
      })
    }
  }

  candidates.sort((left, right) =>
    left.interfaceRank - right.interfaceRank
    || left.scopeRank - right.scopeRank
    || compareText(left.interfaceName, right.interfaceName)
    || compareText(left.address, right.address)
  )

  const seen = new Set<string>()
  return candidates.flatMap(({ address }) => {
    const origin = formatOrigin(address, port)
    if (seen.has(origin)) return []
    seen.add(origin)
    return [origin]
  })
}

export const lanAddressInternals = { formatOrigin, ipv4ScopeRank, isUniqueLocalIpv6 }
