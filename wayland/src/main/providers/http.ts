import type { FetchLike } from './types.js'
import { ProviderRequestError } from './types.js'

export interface JsonResponse {
  status: number
  headers: Headers
  body: unknown
}

export const MAX_PROVIDER_RESPONSE_BYTES = 4 * 1024 * 1024

async function boundedResponseText(response: Response): Promise<string> {
  const contentLength = response.headers.get('content-length')
  if (contentLength) {
    const declared = Number(contentLength)
    if (Number.isFinite(declared) && declared > MAX_PROVIDER_RESPONSE_BYTES) {
      throw new ProviderRequestError('Provider response exceeded the safe size limit.', response.status)
    }
  }
  if (!response.body) return ''

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > MAX_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined)
        throw new ProviderRequestError('Provider response exceeded the safe size limit.', response.status)
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
    text += decoder.decode()
    return text
  } finally {
    reader.releaseLock()
  }
}

export async function requestJson(
  fetcher: FetchLike,
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000
): Promise<JsonResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(url, {
      ...init,
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PulseQuota-Wayland/0.1',
        ...init.headers
      }
    })
    // Enforce the limit on the decoded stream, not only Content-Length, because chunked and
    // compressed responses can otherwise make the privileged Electron process allocate without bound.
    const text = await boundedResponseText(response)
    let body: unknown = null
    if (text.length > 0) {
      try {
        body = JSON.parse(text)
      } catch {
        throw new ProviderRequestError('Provider returned an unreadable response.', response.status)
      }
    }
    return { status: response.status, headers: response.headers, body }
  } catch (error) {
    if (error instanceof ProviderRequestError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ProviderRequestError('Provider request timed out.')
    }
    throw new ProviderRequestError('Could not reach the provider. Check your connection.')
  } finally {
    clearTimeout(timer)
  }
}

export function requireSuccess(response: JsonResponse, providerName: string): void {
  if (response.status >= 200 && response.status < 300) return
  if (response.status === 401 || response.status === 403) {
    throw new ProviderRequestError(`${providerName} credentials were rejected. Sign in again.`, response.status)
  }
  if (response.status === 429) {
    throw new ProviderRequestError(`${providerName} is rate limiting refreshes. Cached data is still available.`, 429)
  }
  throw new ProviderRequestError(`${providerName} request failed (HTTP ${response.status}).`, response.status)
}
