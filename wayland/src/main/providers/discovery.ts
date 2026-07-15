import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { ProviderId } from '../../shared/contracts.js'
import type { ProviderCredential } from './types.js'
import { isObject } from './mappers.js'
import { readBoundedTextFile } from '../security/bounded-file.js'

export interface SecretReader {
  get(key: string): Promise<string | null>
}

const MAX_CREDENTIAL_BYTES = 1024 * 1024

function absolutePath(value: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return join(homedir(), value.slice(2))
  return isAbsolute(value) ? value : resolve(value)
}

async function readText(path: string): Promise<string | null> {
  return readBoundedTextFile(absolutePath(path), MAX_CREDENTIAL_BYTES)
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  const text = await readText(path)
  if (!text) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function trimmed(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function credential(
  providerId: ProviderId,
  accessToken: string,
  source: string,
  sourceKind: ProviderCredential['sourceKind'],
  extra: Partial<ProviderCredential> = {}
): ProviderCredential {
  return { providerId, accessToken, source, sourceKind, ...extra }
}

export class CredentialDiscovery {
  constructor(
    private readonly secrets: SecretReader,
    private readonly environment: NodeJS.ProcessEnv = process.env
  ) {}

  async forProvider(providerId: ProviderId): Promise<ProviderCredential | null> {
    switch (providerId) {
      case 'openrouter': return this.openRouter()
      case 'zai': return this.zai()
      case 'claude': return this.claude()
      case 'codex': return this.codex()
      case 'copilot': return this.copilot()
      case 'grok': return this.grok()
      case 'antigravity':
      case 'cursor':
      case 'devin':
      case 'opencode':
        // Linux-native parity adapters own process/SQLite discovery for these providers.
        return null
    }
  }

  private async storedOrEnvironment(
    providerId: 'openrouter' | 'zai',
    environmentNames: string[],
    compatibilityFiles: string[]
  ): Promise<ProviderCredential | null> {
    const stored = trimmed(await this.secrets.get(`provider:${providerId}`))
    if (stored) return credential(providerId, stored, 'Linux Secret Service / Electron safeStorage', 'encrypted-store')
    for (const path of compatibilityFiles) {
      const parsed = await readJson(path)
      const key = trimmed(parsed?.apiKey) ?? trimmed(await readText(path))
      if (key && !key.startsWith('{')) {
        return credential(providerId, key, absolutePath(path), 'local-file', { filePath: absolutePath(path) })
      }
    }
    for (const name of environmentNames) {
      const value = trimmed(this.environment[name])
      if (value) return credential(providerId, value, name, 'environment')
    }
    return null
  }

  private openRouter(): Promise<ProviderCredential | null> {
    return this.storedOrEnvironment('openrouter', ['OPENROUTER_API_KEY'], [
      '~/.config/openusage/openrouter.json',
      '~/.config/openrouter/key.json'
    ])
  }

  private zai(): Promise<ProviderCredential | null> {
    return this.storedOrEnvironment('zai', ['ZAI_API_KEY', 'GLM_API_KEY'], [
      '~/.config/openusage/zai.json',
      '~/.config/zai/key.json'
    ])
  }

  private async claude(): Promise<ProviderCredential | null> {
    const base = trimmed(this.environment.CLAUDE_CONFIG_DIR) ?? join(homedir(), '.claude')
    const path = join(absolutePath(base), '.credentials.json')
    const parsed = await readJson(path)
    const oauth = isObject(parsed?.claudeAiOauth) ? parsed.claudeAiOauth : null
    const token = trimmed(oauth?.accessToken)
    if (token) {
      const scopes = Array.isArray(oauth?.scopes) ? oauth.scopes.filter((item): item is string => typeof item === 'string') : []
      const refreshToken = trimmed(oauth?.refreshToken)
      const expiresAt = typeof oauth?.expiresAt === 'number' && Number.isFinite(oauth.expiresAt)
        ? oauth.expiresAt
        : null
      return credential('claude', token, path, 'local-file', {
        filePath: path,
        ...(refreshToken ? { refreshToken } : {}),
        metadata: {
          subscriptionType: trimmed(oauth?.subscriptionType),
          rateLimitTier: trimmed(oauth?.rateLimitTier),
          scopes,
          inferenceOnly: scopes.length > 0 && !scopes.includes('user:profile'),
          ...(expiresAt !== null ? { expiresAt } : {})
        }
      })
    }
    const environmentToken = trimmed(this.environment.CLAUDE_CODE_OAUTH_TOKEN)
    return environmentToken
      ? credential('claude', environmentToken, 'CLAUDE_CODE_OAUTH_TOKEN', 'environment', {
          metadata: { inferenceOnly: true }
        })
      : null
  }

  private async codex(): Promise<ProviderCredential | null> {
    const homeOverride = trimmed(this.environment.CODEX_HOME)
    const paths = homeOverride
      ? [join(absolutePath(homeOverride), 'auth.json')]
      : [join(homedir(), '.config/codex/auth.json'), join(homedir(), '.codex/auth.json')]
    for (const path of paths) {
      const parsed = await readJson(path)
      const tokens = isObject(parsed?.tokens) ? parsed.tokens : null
      const token = trimmed(tokens?.access_token)
      if (!token) continue
      const refreshToken = trimmed(tokens?.refresh_token)
      const accountId = trimmed(tokens?.account_id)
      return credential('codex', token, path, 'local-file', {
        filePath: path,
        ...(refreshToken ? { refreshToken } : {}),
        ...(accountId ? { accountId } : {})
      })
    }
    return null
  }

  private async copilot(): Promise<ProviderCredential | null> {
    for (const path of [
      join(homedir(), '.config/github-copilot/apps.json'),
      join(homedir(), '.config/github-copilot/hosts.json')
    ]) {
      const parsed = await readJson(path)
      if (!parsed) continue
      for (const [host, raw] of Object.entries(parsed)) {
        if (host !== 'github.com' && !host.startsWith('github.com:')) continue
        const token = isObject(raw) ? trimmed(raw.oauth_token) : null
        if (token) return credential('copilot', token, path, 'local-file', { filePath: path })
      }
    }
    const ghPath = join(homedir(), '.config/gh/hosts.yml')
    const ghText = await readText(ghPath)
    if (ghText) {
      try {
        const yaml: unknown = parseYaml(ghText)
        const github = isObject(yaml) && isObject(yaml['github.com']) ? yaml['github.com'] : null
        const token = trimmed(github?.oauth_token)
        if (token) return credential('copilot', token, ghPath, 'local-file', { filePath: ghPath })
      } catch {
        // A malformed gh file is skipped; it is never changed by this app.
      }
    }
    return null
  }

  private async grok(): Promise<ProviderCredential | null> {
    const grokHome = trimmed(this.environment.GROK_HOME) ?? join(homedir(), '.grok')
    const path = join(absolutePath(grokHome), 'auth.json')
    const parsed = await readJson(path)
    if (!parsed) return null
    for (const [entryKey, raw] of Object.entries(parsed)) {
      if (!isObject(raw)) continue
      const token = trimmed(raw.key)
      if (!token) continue
      const refreshToken = trimmed(raw.refresh_token) ?? trimmed(raw.refresh)
      const clientId = trimmed(raw.oidc_client_id)
      const expiresAt = trimmed(raw.expires_at) ?? trimmed(raw.expires)
      return credential('grok', token, path, 'local-file', {
        filePath: path,
        ...(refreshToken ? { refreshToken } : {}),
        metadata: {
          entryKey,
          ...(clientId ? { clientId } : {}),
          ...(expiresAt ? { expiresAt } : {})
        }
      })
    }
    return null
  }
}

export const discoveryInternals = { absolutePath, readJson, readText }
