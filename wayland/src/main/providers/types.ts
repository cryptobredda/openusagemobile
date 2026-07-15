import type { LimitResource, ProviderId } from '../../shared/contracts.js'

export interface ProviderResult {
  providerId: ProviderId
  displayName: string
  plan?: string
  resources: Record<string, LimitResource>
  extensions?: Record<string, unknown>
  /** Internal warning surfaced through LimitsEnvelope.errors while retaining this successful snapshot. */
  warning?: string
}

export interface ProviderCredential {
  providerId: ProviderId
  source: string
  sourceKind: 'encrypted-store' | 'environment' | 'local-file' | 'local-process'
  accessToken: string
  refreshToken?: string
  accountId?: string
  metadata?: Record<string, unknown>
  filePath?: string
}

export interface ProviderAdapter {
  id: ProviderId
  displayName: string
  discover(): Promise<ProviderCredential | null>
  fetch(credential: ProviderCredential): Promise<ProviderResult>
}

export type FetchLike = (
  input: string | URL | globalThis.Request,
  init?: globalThis.RequestInit
) => Promise<globalThis.Response>

export class ProviderRequestError extends Error {
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'ProviderRequestError'
    this.status = status
  }
}
