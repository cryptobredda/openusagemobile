import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isIP } from 'node:net'
import { z } from 'zod'
import type { AppSettings, SettingsPatch } from '../shared/contracts.js'
import { PROVIDERS } from '../shared/contracts.js'

const providerDefaults = Object.fromEntries(PROVIDERS.map((provider) => [provider.id, true])) as AppSettings['providers']

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  launchAtLogin: false,
  startMinimized: false,
  refreshSeconds: 300,
  providers: providerDefaults,
  bridge: {
    enabled: true,
    lanEnabled: false,
    bindAddress: '127.0.0.1',
    port: 6736,
    rateLimitPerMinute: 30
  }
}

const bindAddress = z.string().trim().max(64).refine((value) => value === 'localhost' || isIP(value) !== 0, {
  message: 'Bind address must be an IP address.'
})

const settingsSchema = z.object({
  theme: z.enum(['system', 'dark', 'light']),
  launchAtLogin: z.boolean(),
  startMinimized: z.boolean(),
  refreshSeconds: z.number().int().min(60).max(3600),
  providers: z.object({
    antigravity: z.boolean(),
    claude: z.boolean(),
    codex: z.boolean(),
    copilot: z.boolean(),
    cursor: z.boolean(),
    devin: z.boolean(),
    grok: z.boolean(),
    opencode: z.boolean(),
    openrouter: z.boolean(),
    zai: z.boolean()
  }),
  bridge: z.object({
    enabled: z.boolean(),
    lanEnabled: z.boolean(),
    bindAddress,
    port: z.number().int().min(1024).max(65535),
    rateLimitPerMinute: z.number().int().min(5).max(600)
  })
})

function mergeSettings(current: AppSettings, patch: SettingsPatch): AppSettings {
  const merged: AppSettings = {
    ...current,
    ...patch,
    providers: { ...current.providers, ...patch.providers },
    bridge: { ...current.bridge, ...patch.bridge }
  }
  if (!merged.bridge.lanEnabled) merged.bridge.bindAddress = '127.0.0.1'
  return settingsSchema.parse(merged)
}

export class SettingsStore {
  private settings: AppSettings = structuredClone(DEFAULT_SETTINGS)

  constructor(private readonly path: string) {}

  async load(): Promise<AppSettings> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.path, 'utf8'))
      if (typeof parsed === 'object' && parsed !== null) {
        this.settings = mergeSettings(structuredClone(DEFAULT_SETTINGS), parsed as SettingsPatch)
      }
    } catch {
      this.settings = structuredClone(DEFAULT_SETTINGS)
    }
    return this.get()
  }

  get(): AppSettings {
    return structuredClone(this.settings)
  }

  async update(patch: SettingsPatch): Promise<AppSettings> {
    const next = mergeSettings(this.settings, patch)
    await this.persist(next)
    this.settings = next
    return this.get()
  }

  async replace(settings: AppSettings): Promise<AppSettings> {
    const next = mergeSettings(structuredClone(DEFAULT_SETTINGS), settings)
    await this.persist(next)
    this.settings = next
    return this.get()
  }

  private async persist(settings: AppSettings): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    const temporary = `${this.path}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
    await chmod(temporary, 0o600)
    await rename(temporary, this.path)
  }
}

export const configInternals = { mergeSettings, settingsSchema }
