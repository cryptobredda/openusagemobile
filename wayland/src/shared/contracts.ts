export const LIMITS_SCHEMA = 'openusage.limits.v1' as const

export type ProviderId =
  | 'antigravity'
  | 'claude'
  | 'codex'
  | 'copilot'
  | 'cursor'
  | 'devin'
  | 'grok'
  | 'opencode'
  | 'openrouter'
  | 'zai'

export type ResourceKind = 'consumption' | 'balance'

/**
 * Intentionally open-ended. New upstream resource fields and units must survive
 * cache and bridge round-trips even before this client knows how to render them.
 */
export interface LimitResource {
  kind: ResourceKind | string
  unit: string
  used?: number
  limit?: number
  remaining?: number
  utilization?: number
  available?: number
  resetsAt?: string
  windowSeconds?: number
  expiresAt?: string[]
  estimated?: boolean
  [key: string]: unknown
}

export interface ProviderLimits {
  displayName: string
  plan?: string
  fetchedAt: string
  expiresAt: string
  stale: boolean
  resources: Record<string, LimitResource>
  [key: string]: unknown
}

export interface LimitsError {
  providerId: string
  message: string
}

export interface LimitsEnvelope {
  schema: typeof LIMITS_SCHEMA
  generatedAt: string
  providers: Record<string, ProviderLimits>
  errors: LimitsError[]
}

export interface ProviderDescriptor {
  id: ProviderId
  displayName: string
  accent: string
  credentialMode: 'secret' | 'local-cli'
  credentialHint: string
  docsUrl: string
}

export const PROVIDERS: readonly ProviderDescriptor[] = [
  {
    id: 'antigravity',
    displayName: 'Antigravity',
    accent: '#78b7ff',
    credentialMode: 'local-cli',
    credentialHint: 'Running Antigravity or agy language server',
    docsUrl: 'https://antigravity.google'
  },
  {
    id: 'claude',
    displayName: 'Claude',
    accent: '#d99c72',
    credentialMode: 'local-cli',
    credentialHint: '~/.claude/.credentials.json',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code'
  },
  {
    id: 'codex',
    displayName: 'Codex',
    accent: '#65e4c2',
    credentialMode: 'local-cli',
    credentialHint: '$CODEX_HOME/auth.json',
    docsUrl: 'https://developers.openai.com/codex/cli'
  },
  {
    id: 'copilot',
    displayName: 'Copilot',
    accent: '#a5e65a',
    credentialMode: 'local-cli',
    credentialHint: 'Copilot editor or gh CLI files',
    docsUrl: 'https://docs.github.com/en/copilot'
  },
  {
    id: 'cursor',
    displayName: 'Cursor',
    accent: '#f1f0e8',
    credentialMode: 'local-cli',
    credentialHint: '$XDG_CONFIG_HOME/Cursor state database',
    docsUrl: 'https://cursor.com/dashboard'
  },
  {
    id: 'devin',
    displayName: 'Devin',
    accent: '#a893ff',
    credentialMode: 'local-cli',
    credentialHint: '~/.local/share/devin/credentials.toml',
    docsUrl: 'https://app.devin.ai/settings/plans'
  },
  {
    id: 'grok',
    displayName: 'Grok',
    accent: '#f0cc68',
    credentialMode: 'local-cli',
    credentialHint: '~/.grok/auth.json',
    docsUrl: 'https://grok.com'
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    accent: '#ff9d5c',
    credentialMode: 'local-cli',
    credentialHint: '$XDG_DATA_HOME/opencode local database',
    docsUrl: 'https://opencode.ai/auth'
  },
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    accent: '#8ca2ff',
    credentialMode: 'secret',
    credentialHint: 'API key',
    docsUrl: 'https://openrouter.ai/keys'
  },
  {
    id: 'zai',
    displayName: 'Z.ai',
    accent: '#ef7cad',
    credentialMode: 'secret',
    credentialHint: 'API key',
    docsUrl: 'https://z.ai/manage-apikey/apikey-list'
  }
] as const

export type ThemeSetting = 'system' | 'dark' | 'light'

export interface BridgeSettings {
  enabled: boolean
  lanEnabled: boolean
  bindAddress: string
  port: number
  rateLimitPerMinute: number
}

export interface AppSettings {
  theme: ThemeSetting
  launchAtLogin: boolean
  startMinimized: boolean
  refreshSeconds: number
  providers: Record<ProviderId, boolean>
  bridge: BridgeSettings
}

export interface SecretCapability {
  available: boolean
  backend: string
  secure: boolean
  message: string
}

export interface ProviderAuthStatus {
  providerId: ProviderId
  configured: boolean
  source: string | null
  sourceKind: 'encrypted-store' | 'environment' | 'local-file' | 'local-process' | 'none'
  detail: string
}

export interface BridgeRuntimeStatus {
  running: boolean
  url: string | null
  urls: string[]
  requiresAuthentication: boolean
  clientsLimitedTo: number
  error: string | null
}

export interface DashboardState {
  settings: AppSettings
  limits: LimitsEnvelope
  auth: ProviderAuthStatus[]
  secretCapability: SecretCapability
  bridge: BridgeRuntimeStatus
  refreshing: boolean
  version: string
}

export interface SettingsPatch {
  theme?: ThemeSetting
  launchAtLogin?: boolean
  startMinimized?: boolean
  refreshSeconds?: number
  providers?: Partial<Record<ProviderId, boolean>>
  bridge?: Partial<BridgeSettings>
}

export type RefreshReason = 'manual' | 'scheduled' | 'startup'

export interface PulseQuotaAPI {
  getState(): Promise<DashboardState>
  refresh(providerId?: ProviderId): Promise<DashboardState>
  updateSettings(patch: SettingsPatch): Promise<DashboardState>
  setProviderSecret(providerId: 'openrouter' | 'zai', value: string): Promise<DashboardState>
  deleteProviderSecret(providerId: 'openrouter' | 'zai'): Promise<DashboardState>
  rotateBridgeToken(): Promise<string>
  revealBridgeToken(): Promise<string>
  copyText(value: string): Promise<void>
  openExternal(url: string): Promise<void>
  onStateChanged(callback: (state: DashboardState) => void): () => void
}

declare global {
  interface Window {
    pulsequota: PulseQuotaAPI
  }
}
