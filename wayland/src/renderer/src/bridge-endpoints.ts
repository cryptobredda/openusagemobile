import type { BridgeRuntimeStatus } from '../../shared/contracts.js'

/** Builds the exact phone-facing limits URLs, retaining the main process's stable address order. */
export function bridgeEndpointURLs(status: Pick<BridgeRuntimeStatus, 'url' | 'urls'>): string[] {
  const origins = status.urls.length > 0 ? status.urls : status.url ? [status.url] : []
  return [...new Set(origins)].map((origin) => `${origin.replace(/\/$/, '')}/v1/limits`)
}
