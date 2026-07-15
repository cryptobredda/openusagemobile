import type {
  AppSettings,
  LimitsEnvelope,
  LimitsError,
  ProviderAuthStatus,
  ProviderId,
  ProviderLimits
} from '../shared/contracts.js'
import { LIMITS_SCHEMA, PROVIDERS } from '../shared/contracts.js'
import type { UsageCache } from './cache.js'
import { ProviderRequestError, type ProviderAdapter } from './providers/types.js'

export class ProviderEngine {
  private providers: Record<string, ProviderLimits> = {}
  private errors = new Map<string, string>()
  private refreshQueue: Promise<void> = Promise.resolve()
  private refreshCount = 0
  private authCache: { expiresAt: number; values: ProviderAuthStatus[] } | null = null
  private authInFlight: Promise<ProviderAuthStatus[]> | null = null
  private authGeneration = 0

  constructor(
    private readonly adapters: ProviderAdapter[],
    private readonly cache: UsageCache,
    private readonly settings: () => AppSettings,
    private readonly onChange: () => void = () => undefined,
    private readonly now: () => Date = () => new Date()
  ) {}

  async initialize(): Promise<void> {
    const cached = await this.cache.load()
    this.providers = cached.providers
    this.errors = new Map(cached.errors.map((error) => [error.providerId, sanitizeError(error.message)]))
  }

  isRefreshing(): boolean {
    return this.refreshCount > 0
  }

  async refresh(providerId?: ProviderId): Promise<void> {
    this.invalidateAuthStatuses()
    this.refreshCount += 1
    const work = this.refreshQueue.then(() => this.performRefresh(providerId))
    this.refreshQueue = work.catch(() => undefined)
    this.onChange()
    try {
      await work
    } finally {
      this.refreshCount -= 1
      this.onChange()
    }
  }

  envelope(options: { allProviders?: boolean; onlyProvider?: string } = {}): LimitsEnvelope {
    const settings = this.settings()
    const now = this.now()
    const selected: Record<string, ProviderLimits> = {}
    const allowed = options.onlyProvider
      ? new Set([options.onlyProvider])
      : new Set(this.adapters
          .filter((adapter) => options.allProviders || settings.providers[adapter.id])
          .map((adapter) => adapter.id))
    for (const [providerId, provider] of Object.entries(this.providers)) {
      if (!allowed.has(providerId)) continue
      selected[providerId] = {
        ...structuredClone(provider),
        stale: new Date(provider.expiresAt).getTime() <= now.getTime()
      }
    }
    const errors = [...this.errors.entries()]
      .filter(([providerId]) => allowed.has(providerId))
      .map(([providerId, message]) => ({ providerId, message }))
    return {
      schema: LIMITS_SCHEMA,
      generatedAt: now.toISOString(),
      providers: selected,
      errors
    }
  }

  async authStatuses(): Promise<ProviderAuthStatus[]> {
    const now = Date.now()
    if (this.authCache && this.authCache.expiresAt > now) return structuredClone(this.authCache.values)
    if (this.authInFlight) return structuredClone(await this.authInFlight)
    const generation = this.authGeneration
    const work: Promise<ProviderAuthStatus[]> = Promise.all(this.adapters.map(async (adapter): Promise<ProviderAuthStatus> => {
      const credential = await adapter.discover()
      const oauthRotatable = adapter.id === 'claude' || adapter.id === 'codex' || adapter.id === 'cursor' || adapter.id === 'grok'
      return {
        providerId: adapter.id,
        configured: credential !== null,
        source: credential
          ? credential.sourceKind === 'local-file'
            ? adapter.id === 'opencode'
              ? 'Local XDG usage database'
              : adapter.id === 'cursor'
                ? 'Local Cursor state database'
                : 'Local CLI credential file'
            : credential.source
          : null,
        sourceKind: credential?.sourceKind ?? 'none',
        detail: credential
          ? credential.sourceKind === 'local-file'
            ? oauthRotatable
              ? 'Read in place; supported OAuth token fields may be safely renewed.'
              : adapter.id === 'opencode'
                ? 'Discovered read-only local hosted usage.'
                : 'Discovered local provider credentials.'
            : credential.sourceKind === 'environment'
              ? 'Available for this process from the environment.'
              : credential.sourceKind === 'local-process'
                ? 'Discovered a running local provider service.'
                : 'Encrypted credential is available.'
          : PROVIDERS.find((provider) => provider.id === adapter.id)?.credentialHint ?? 'Not configured.'
      }
    }))
    this.authInFlight = work
    try {
      const values = await work
      if (generation === this.authGeneration) {
        this.authCache = { expiresAt: Date.now() + 15_000, values: structuredClone(values) }
      }
      return structuredClone(values)
    } finally {
      if (this.authInFlight === work) this.authInFlight = null
    }
  }

  invalidateAuthStatuses(): void {
    this.authGeneration += 1
    this.authCache = null
    this.authInFlight = null
  }

  hasProvider(id: string): boolean {
    return this.adapters.some((adapter) => adapter.id === id)
  }

  private async performRefresh(providerId?: ProviderId): Promise<void> {
    const settings = this.settings()
    const targets = this.adapters.filter((adapter) =>
      providerId ? adapter.id === providerId : settings.providers[adapter.id])
    await Promise.all(targets.map(async (adapter) => {
      try {
        const credential = await adapter.discover()
        if (!credential) throw new Error(`No ${adapter.displayName} credentials found.`)
        const result = await adapter.fetch(credential)
        const fetchedAt = this.now()
        // The public OpenUsage-compatible contract defines a fixed five-minute freshness window,
        // independent of how often this desktop chooses to schedule refreshes.
        const expiresAt = new Date(fetchedAt.getTime() + 300_000)
        this.providers[adapter.id] = {
          displayName: result.displayName,
          ...(result.plan ? { plan: result.plan } : {}),
          fetchedAt: fetchedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
          stale: false,
          resources: result.resources,
          ...result.extensions
        }
        if (result.warning) this.errors.set(adapter.id, sanitizeError(result.warning))
        else this.errors.delete(adapter.id)
      } catch (error) {
        // Only provider-domain errors contain messages deliberately written for the public UI/API.
        // Unexpected filesystem, SQLite, parser, and programming errors may include private paths or
        // data fragments, so collapse them to a provider-scoped static message.
        const message = error instanceof ProviderRequestError
          ? error.message
          : `${adapter.displayName} refresh failed.`
        this.errors.set(adapter.id, sanitizeError(message))
      }
    }))
    await this.persist()
  }

  private async persist(): Promise<void> {
    const errors: LimitsError[] = [...this.errors].map(([providerId, message]) => ({ providerId, message }))
    await this.cache.save({ version: 1, providers: this.providers, errors })
  }
}

function sanitizeError(message: string): string {
  return message
    .replace(/sk-[a-z0-9_-]{8,}/gi, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b((?:(?:refresh|access|id)[_-]?)?token|api[_-]?key|secret)(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[redacted]')
    .replace(/(^|[\s("'`])\/(?!\/)[^\s"'`]+/g, '$1[private path]')
    .replace(/(^|[\s("'`])[a-z]:\\[^\s"'`]+/gi, '$1[private path]')
    .replace(/\b[a-z0-9_-]{32,}\b/gi, '[redacted]')
    .slice(0, 240)
}
