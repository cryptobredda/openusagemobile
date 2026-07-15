import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { LimitsError, ProviderLimits } from '../shared/contracts.js'
import { isObject } from './providers/mappers.js'

export interface CacheData {
  version: 1
  providers: Record<string, ProviderLimits>
  errors: LimitsError[]
}

const EMPTY_CACHE: CacheData = { version: 1, providers: {}, errors: [] }

export class UsageCache {
  constructor(private readonly path: string) {}

  async load(): Promise<CacheData> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.path, 'utf8'))
      if (!isObject(parsed) || parsed.version !== 1 || !isObject(parsed.providers) || !Array.isArray(parsed.errors)) {
        return structuredClone(EMPTY_CACHE)
      }
      const providers: Record<string, ProviderLimits> = {}
      for (const [providerId, raw] of Object.entries(parsed.providers)) {
        if (!isObject(raw) || typeof raw.displayName !== 'string' ||
            typeof raw.fetchedAt !== 'string' || Number.isNaN(Date.parse(raw.fetchedAt)) ||
            typeof raw.expiresAt !== 'string' || Number.isNaN(Date.parse(raw.expiresAt)) ||
            !isObject(raw.resources)) continue
        const resourcesValid = Object.values(raw.resources).every((resource) =>
          isObject(resource) && typeof resource.kind === 'string' && typeof resource.unit === 'string')
        if (!resourcesValid) continue
        // Keep the original object intact so unknown provider/resource fields round-trip.
        providers[providerId] = raw as unknown as ProviderLimits
      }
      const errors = parsed.errors.flatMap((raw): LimitsError[] =>
        isObject(raw) && typeof raw.providerId === 'string' && typeof raw.message === 'string'
          ? [{ providerId: raw.providerId, message: raw.message.slice(0, 240) }]
          : [])
      return { version: 1, providers, errors }
    } catch {
      return structuredClone(EMPTY_CACHE)
    }
  }

  async save(data: CacheData): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    const temporary = `${this.path}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    await chmod(temporary, 0o600)
    await rename(temporary, this.path)
  }
}
