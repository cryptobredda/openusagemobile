import type { JsonResponse } from './http.js'
import { requestJson } from './http.js'
import {
  assertCredentialFileCurrent,
  CredentialFileChangedError,
  CredentialPersistenceError,
  persistCredentialRotation,
  type CredentialRotation
} from './credential-persistence.js'
import type { FetchLike, ProviderCredential } from './types.js'
import { ProviderRequestError } from './types.js'

export const OAUTH_REFRESH_WINDOW_MS = 5 * 60 * 1000

export const oauthEndpoints = {
  claude: {
    url: 'https://platform.claude.com/v1/oauth/token',
    clientId: '9d1c250a-e61b-44d9-88ed-5944d1962f5e'
  },
  codex: {
    url: 'https://auth.openai.com/oauth/token',
    clientId: 'app_EMoamEEZ73f0CkXaXp7hrann'
  },
  cursor: {
    url: 'https://api2.cursor.sh/oauth/token',
    clientId: 'KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB'
  },
  grok: {
    url: 'https://auth.x.ai/oauth2/token',
    clientId: 'b1a00492-073a-47ea-816f-4c329264a828'
  }
} as const

const CLAUDE_SCOPES = 'user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload'

export interface OAuthRotationResult {
  credential: ProviderCredential
  /** False means the refreshed access token is usable for this fetch only. */
  persisted: boolean
  /** Present only when persistence failed; a concurrent CLI rotation intentionally has no warning. */
  persistenceWarning?: string
}

export interface OAuthPolicyResult<T> extends OAuthRotationResult {
  response: T
  refreshed: boolean
}

interface RefreshOptions {
  fetcher?: FetchLike
  now?: () => Date
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function finitePositive(value: unknown): number | undefined {
  const candidate = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
    ? candidate
    : undefined
}

function dateValue(value: unknown): Date | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // CLI metadata uses epoch milliseconds (Claude) while JWT claims use epoch seconds.
    const milliseconds = value > 100_000_000_000 ? value : value * 1000
    const date = new Date(milliseconds)
    return Number.isFinite(date.getTime()) ? date : undefined
  }
  if (typeof value === 'string' && value.trim()) {
    const milliseconds = Date.parse(value)
    return Number.isFinite(milliseconds) ? new Date(milliseconds) : undefined
  }
  return undefined
}

export function jwtExpiresAt(token: string): Date | undefined {
  try {
    const payload = token.split('.')[1]
    if (!payload || payload.length > 64 * 1024) return undefined
    const decoded: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return isObject(decoded) ? dateValue(decoded.exp) : undefined
  } catch {
    return undefined
  }
}

function knownExpiries(credential: ProviderCredential): Date[] {
  return [dateValue(credential.metadata?.expiresAt), jwtExpiresAt(credential.accessToken)]
    .filter((value): value is Date => value !== undefined)
}

export function canRefreshOAuthCredential(credential: ProviderCredential): boolean {
  return credential.sourceKind === 'local-file' &&
    Boolean(credential.filePath) &&
    Boolean(credential.refreshToken?.trim()) &&
    (credential.providerId === 'claude' || credential.providerId === 'codex' ||
      credential.providerId === 'cursor' || credential.providerId === 'grok')
}

/** Proactive refresh is allowed only when a real provider/file/JWT expiry is known. */
export function credentialNeedsRefresh(credential: ProviderCredential, now = new Date()): boolean {
  if (!canRefreshOAuthCredential(credential)) return false
  const expiries = knownExpiries(credential)
  return expiries.some((expiry) => expiry.getTime() - now.getTime() <= OAUTH_REFRESH_WINDOW_MS)
}

function grokClientId(credential: ProviderCredential): string {
  const explicit = trimmed(credential.metadata?.clientId)
  if (explicit) return explicit
  const entryKey = trimmed(credential.metadata?.entryKey)
  const derived = entryKey?.split('::').at(-1)?.trim()
  return derived || oauthEndpoints.grok.clientId
}

function refreshRequest(credential: ProviderCredential): { url: string; init: RequestInit } {
  const refreshToken = credential.refreshToken?.trim()
  if (!refreshToken || !canRefreshOAuthCredential(credential)) {
    throw new ProviderRequestError('This credential cannot be renewed safely. Sign in with the provider CLI again.')
  }

  if (credential.providerId === 'claude') {
    return {
      url: oauthEndpoints.claude.url,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: oauthEndpoints.claude.clientId,
          scope: CLAUDE_SCOPES
        })
      }
    }
  }

  if (credential.providerId === 'cursor') {
    return {
      url: oauthEndpoints.cursor.url,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          client_id: oauthEndpoints.cursor.clientId,
          refresh_token: refreshToken
        })
      }
    }
  }

  const endpoint = credential.providerId === 'codex' ? oauthEndpoints.codex : oauthEndpoints.grok
  const clientId = credential.providerId === 'grok' ? grokClientId(credential) : endpoint.clientId
  return {
    url: endpoint.url,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken
      }).toString()
    }
  }
}

function providerLabel(credential: ProviderCredential): string {
  if (credential.providerId === 'claude') return 'Claude'
  if (credential.providerId === 'codex') return 'Codex'
  if (credential.providerId === 'cursor') return 'Cursor'
  return 'Grok'
}

function decodeRotation(
  credential: ProviderCredential,
  response: JsonResponse,
  refreshedAt: Date
): CredentialRotation {
  const label = providerLabel(credential)
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new ProviderRequestError(`${label} could not renew this login. Sign in with its CLI again.`, response.status)
    }
    throw new ProviderRequestError(`${label} token renewal failed (HTTP ${response.status}).`, response.status)
  }
  const body = isObject(response.body) ? response.body : null
  if (credential.providerId === 'cursor' && body?.shouldLogout === true) {
    throw new ProviderRequestError('Cursor could not renew this login. Sign in with Cursor again.', response.status)
  }
  const accessToken = trimmed(body?.access_token)
  if (!accessToken) throw new ProviderRequestError(`${label} returned an invalid token-renewal response.`)

  const expiresIn = finitePositive(body?.expires_in)
  const expiresAt = expiresIn
    ? new Date(refreshedAt.getTime() + expiresIn * 1000)
    : jwtExpiresAt(accessToken)
  const refreshToken = trimmed(body?.refresh_token)
  const idToken = trimmed(body?.id_token)
  return {
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(idToken ? { idToken } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    refreshedAt
  }
}

/** Performs one OAuth rotation and patches only the owning CLI file's token fields. */
export async function refreshOAuthCredential(
  credential: ProviderCredential,
  options: RefreshOptions = {}
): Promise<OAuthRotationResult> {
  if (!canRefreshOAuthCredential(credential)) {
    throw new ProviderRequestError('This credential cannot be renewed safely. Sign in with the provider CLI again.')
  }

  // Refresh tokens are commonly single-use. Refuse to send a stale copy if the CLI already replaced it.
  await assertCredentialFileCurrent(credential)
  const request = refreshRequest(credential)
  const refreshedAt = options.now?.() ?? new Date()
  const response = await requestJson(options.fetcher ?? globalThis.fetch, request.url, request.init, 15_000)
  const rotation = decodeRotation(credential, response, refreshedAt)

  let persisted = true
  let persistenceWarning: string | undefined
  try {
    // This re-reads the file and checks its refresh token again immediately before atomic replacement.
    await persistCredentialRotation(credential, rotation)
  } catch (error) {
    if (error instanceof CredentialFileChangedError) {
      // The new access token remains valid for this in-flight usage request. Never clobber a newer CLI
      // login. The CLI's newer credential is authoritative, so no warning is necessary.
      persisted = false
    } else if (error instanceof CredentialPersistenceError) {
      // A single-use refresh token may already have been redeemed. Preserve the successful in-flight
      // quota request, but warn that the owning login might now need repair. This text is deliberately
      // static: no file path, token, database error, or nested cause crosses the provider boundary.
      persisted = false
      const label = providerLabel(credential)
      persistenceWarning = `${label} renewed this login for the current refresh but could not save it safely. Sign in to ${label} again before the next refresh.`
    } else {
      throw error
    }
  }

  const metadata: Record<string, unknown> = { ...credential.metadata, rotationPersisted: persisted }
  if (rotation.expiresAt) metadata.expiresAt = rotation.expiresAt.toISOString()
  else delete metadata.expiresAt
  const nextCredential: ProviderCredential = {
    ...credential,
    accessToken: rotation.accessToken,
    metadata
  }
  if (rotation.refreshToken) nextCredential.refreshToken = rotation.refreshToken
  return {
    persisted,
    credential: nextCredential,
    ...(persistenceWarning ? { persistenceWarning } : {})
  }
}

/**
 * Runs an authenticated request with exactly one possible rotation:
 * proactively for a known near-expiry, or reactively after the first 401/403.
 * Transport errors, 4xx other than 401/403, 429s, and 5xx responses are never retried.
 */
export async function withOAuthRefresh<T extends { status: number }>(
  credential: ProviderCredential,
  attempt: (current: ProviderCredential) => Promise<T>,
  rotate: (current: ProviderCredential) => Promise<OAuthRotationResult>,
  now = new Date()
): Promise<OAuthPolicyResult<T>> {
  let current = credential
  let refreshed = false
  let persisted = true
  let persistenceWarning: string | undefined

  if (credentialNeedsRefresh(current, now)) {
    const result = await rotate(current)
    current = result.credential
    persisted = result.persisted
    persistenceWarning = result.persistenceWarning
    refreshed = true
  }

  let response = await attempt(current)
  if (!refreshed && (response.status === 401 || response.status === 403) && canRefreshOAuthCredential(current)) {
    const result = await rotate(current)
    current = result.credential
    persisted = result.persisted
    persistenceWarning = result.persistenceWarning
    refreshed = true
    response = await attempt(current)
  }

  return {
    credential: current,
    persisted,
    refreshed,
    response,
    ...(persistenceWarning ? { persistenceWarning } : {})
  }
}
