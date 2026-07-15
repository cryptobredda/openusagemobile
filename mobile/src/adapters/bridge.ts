import { normalizeLimitsEnvelope } from '../model/limits';
import { errorMessage, getJson } from './http';
import type { AdapterOptions, AdapterResult } from './types';

export interface BridgeOptions extends AdapterOptions {
  baseUrl: string;
  accessToken: string;
}

function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (
    host === '::1' ||
    (/^(?:fc|fd)[0-9a-f]{2}:/i.test(host) && host.includes(':')) ||
    (/^fe[89ab][0-9a-f]:/i.test(host) && host.includes(':'))
  ) return true;
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return (
    octets[0] === 10 ||
    octets[0] === 127 ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 172 && (octets[1] ?? 0) >= 16 && (octets[1] ?? 0) <= 31) ||
    (octets[0] === 192 && octets[1] === 168)
  );
}

export function bridgeLimitsUrl(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new Error('Bridge URL must be a valid https:// or local http:// address.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Bridge URL must start with https:// or http://.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Bridge URL cannot contain credentials, query parameters, or a fragment.');
  }
  if (parsed.protocol === 'http:' && !isLocalOrPrivateHost(parsed.hostname)) {
    throw new Error('Public bridge addresses must use HTTPS. HTTP is allowed only for local/private hosts.');
  }
  const trimmed = parsed.toString().replace(/\/+$/, '');
  return parsed.pathname.replace(/\/+$/, '').endsWith('/v1/limits') ? trimmed : `${trimmed}/v1/limits`;
}

/** Reads an authenticated proxy/bridge that exposes the desktop OpenUsage Limits v1 response. */
export async function fetchBridgeUsage(options: BridgeOptions): Promise<AdapterResult> {
  if (!options.accessToken.trim()) {
    return { ok: false, providers: {}, errors: [{ providerId: 'bridge', message: 'Add the bridge access token.' }] };
  }
  let url: string;
  try {
    url = bridgeLimitsUrl(options.baseUrl);
  } catch (error) {
    return { ok: false, providers: {}, errors: [{ providerId: 'bridge', message: errorMessage(error) }] };
  }

  if (typeof globalThis.location !== 'undefined' && globalThis.location.protocol === 'https:' && url.startsWith('http://')) {
    return {
      ok: false,
      providers: {},
      errors: [{ providerId: 'bridge', message: 'This HTTPS page cannot call an HTTP bridge. Use HTTPS for the bridge.' }],
    };
  }

  try {
    const payload = await getJson(
      url,
      { Authorization: `Bearer ${options.accessToken.trim()}` },
      options.fetcher,
      options.timeoutMs,
    );
    const envelope = normalizeLimitsEnvelope(payload, options.now?.() ?? new Date());
    return { ok: true, providers: envelope.providers, errors: envelope.errors };
  } catch (error) {
    return { ok: false, providers: {}, errors: [{ providerId: 'bridge', message: errorMessage(error) }] };
  }
}
