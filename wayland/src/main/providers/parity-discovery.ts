import { readdir, readlink, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ProviderCredential } from './types.js'
import { isObject, numberValue } from './mappers.js'
import type { OpenCodeCostRow } from './parity-mappers.js'
import { ProviderRequestError } from './types.js'
import { readBoundedTextFile } from '../security/bounded-file.js'

const MAX_LOCAL_FILE_BYTES = 1024 * 1024

function trimmed(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

async function boundedText(path: string, maximum = MAX_LOCAL_FILE_BYTES): Promise<string | null> {
  return readBoundedTextFile(path, maximum)
}

function xdgConfigHome(environment: NodeJS.ProcessEnv): string {
  return trimmed(environment.XDG_CONFIG_HOME) ?? join(homedir(), '.config')
}

export function openCodeDataDirectory(environment: NodeJS.ProcessEnv = process.env): string {
  return trimmed(environment.OPENCODE_DATA_DIR) ?? join(trimmed(environment.XDG_DATA_HOME) ?? join(homedir(), '.local', 'share'), 'opencode')
}

function readDatabaseValues(path: string, keys: string[]): Map<string, string> {
  const database = new DatabaseSync(path, { readOnly: true, timeout: 1_000 })
  try {
    const placeholders = keys.map(() => '?').join(',')
    const rows = database.prepare(`SELECT key, value FROM ItemTable WHERE key IN (${placeholders})`).all(...keys)
    const values = new Map<string, string>()
    for (const row of rows) {
      const key = typeof row.key === 'string' ? row.key : null
      const value = typeof row.value === 'string' ? row.value : null
      if (key && value) values.set(key, value)
    }
    return values
  } finally {
    database.close()
  }
}

export async function discoverCursor(environment: NodeJS.ProcessEnv = process.env): Promise<ProviderCredential | null> {
  const root = xdgConfigHome(environment)
  const override = trimmed(environment.CURSOR_CONFIG_DIR)
  const candidates = override
    ? [join(override, 'User', 'globalStorage', 'state.vscdb')]
    : ['Cursor', 'Cursor - Insiders', 'Cursor Beta', 'Cursor Nightly', 'Cursor Canary', 'cursor']
        .map((directory) => join(root, directory, 'User', 'globalStorage', 'state.vscdb'))
  for (const path of candidates) {
    try {
      const values = readDatabaseValues(path, [
        'cursorAuth/accessToken', 'cursorAuth/refreshToken', 'cursorAuth/stripeMembershipType'
      ])
      const accessToken = trimmed(values.get('cursorAuth/accessToken'))
      if (!accessToken) continue
      const refreshToken = trimmed(values.get('cursorAuth/refreshToken'))
      const membershipType = trimmed(values.get('cursorAuth/stripeMembershipType'))
      return {
        providerId: 'cursor', accessToken, source: path, sourceKind: 'local-file', filePath: path,
        ...(refreshToken ? { refreshToken } : {}),
        metadata: { ...(membershipType ? { membershipType } : {}) }
      }
    } catch {
      // Other release channels are still checked; databases are never modified or recovered here.
    }
  }
  return null
}

function tomlString(text: string, key: string): string | null {
  const match = text.match(new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\s*=\\s*(.+?)\\s*$`, 'm'))
  if (!match?.[1]) return null
  const raw = match[1].replace(/\s+#.*$/, '').trim()
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      const value: unknown = JSON.parse(raw)
      return trimmed(value)
    } catch {
      return null
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'")) return trimmed(raw.slice(1, -1))
  return trimmed(raw)
}

function secureDevinBase(value: string | null): string {
  if (!value) return 'https://server.codeium.com'
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return 'https://server.codeium.com'
    }
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return 'https://server.codeium.com'
  }
}

export async function discoverDevin(environment: NodeJS.ProcessEnv = process.env): Promise<ProviderCredential | null> {
  const xdgData = trimmed(environment.XDG_DATA_HOME) ?? join(homedir(), '.local', 'share')
  const override = trimmed(environment.DEVIN_DATA_DIR)
  const paths = override
    ? [join(override, 'credentials.toml')]
    : [join(xdgData, 'devin', 'credentials.toml'), join(homedir(), '.local', 'share', 'devin', 'credentials.toml')]
  for (const path of [...new Set(paths)]) {
    const contents = await boundedText(path)
    if (!contents) continue
    const apiKey = tomlString(contents, 'windsurf_api_key')
    if (!apiKey) continue
    const apiServerUrl = secureDevinBase(tomlString(contents, 'api_server_url'))
    return {
      providerId: 'devin', accessToken: apiKey, source: path, sourceKind: 'local-file', filePath: path,
      metadata: { apiServerUrl }
    }
  }
  return null
}

export async function openCodeDatabasePaths(dataDirectory: string): Promise<string[]> {
  const entries = await readdir(dataDirectory, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name.startsWith('opencode') && entry.name.endsWith('.db'))
    .map((entry) => join(dataDirectory, entry.name))
    .sort()
}

export async function discoverOpenCode(environment: NodeJS.ProcessEnv = process.env): Promise<ProviderCredential | null> {
  const dataDirectory = openCodeDataDirectory(environment)
  const authPath = join(dataDirectory, 'auth.json')
  let goKey: string | null = null
  const authText = await boundedText(authPath)
  if (authText) {
    try {
      const parsed: unknown = JSON.parse(authText)
      const go = isObject(parsed) && isObject(parsed['opencode-go']) ? parsed['opencode-go'] : null
      goKey = trimmed(go?.key)
    } catch {
      // A malformed auth file is a footprint, but its content is never guessed or repaired.
    }
  }
  try {
    const paths = await openCodeDatabasePaths(dataDirectory)
    if (!goKey && paths.length === 0 && !authText) return null
    const source = goKey ? authPath : paths[0] ?? dataDirectory
    return {
      providerId: 'opencode', accessToken: goKey ?? 'local-observed-usage', source,
      sourceKind: 'local-file', filePath: source,
      metadata: { dataDirectory, hasGoKey: goKey !== null }
    }
  } catch (error) {
    try {
      await stat(dataDirectory)
      return {
        providerId: 'opencode', accessToken: goKey ?? 'local-observed-usage', source: dataDirectory,
        sourceKind: 'local-file', filePath: dataDirectory,
        metadata: { dataDirectory, hasGoKey: goKey !== null, directoryUnreadable: true }
      }
    } catch {
      return goKey
        ? {
            providerId: 'opencode', accessToken: goKey, source: authPath, sourceKind: 'local-file', filePath: authPath,
            metadata: { dataDirectory, hasGoKey: true }
          }
        : null
    }
  }
}

export interface OpenCodeScan {
  rows: OpenCodeCostRow[]
  anchorMs: number | null
  databaseCount: number
}

export async function scanOpenCodeUsage(dataDirectory: string, now = new Date()): Promise<OpenCodeScan> {
  let paths: string[]
  try {
    paths = await openCodeDatabasePaths(dataDirectory)
  } catch {
    throw new ProviderRequestError('OpenCode data directory is unreadable.')
  }
  if (paths.length === 0) return { rows: [], anchorMs: null, databaseCount: 0 }
  const cutoff = now.getTime() - 33 * 24 * 60 * 60 * 1000
  const rows: OpenCodeCostRow[] = []
  let anchorMs: number | null = null
  let readable = 0
  for (const path of paths) {
    let database: DatabaseSync | null = null
    try {
      database = new DatabaseSync(path, { readOnly: true, timeout: 1_000 })
      const records = database.prepare('SELECT time_created, data FROM message WHERE time_created >= ?').all(cutoff)
      for (const record of records) {
        const timeCreated = numberValue(record.time_created)
        if (timeCreated === null || typeof record.data !== 'string') continue
        let data: unknown
        try { data = JSON.parse(record.data) } catch { continue }
        if (!isObject(data) || data.role !== 'assistant') continue
        const providerId = data.providerID
        if (providerId !== 'opencode-go' && providerId !== 'opencode') continue
        const cost = numberValue(data.cost)
        if (cost === null || cost < 0) continue
        const tokensObject = isObject(data.tokens) ? data.tokens : null
        const tokens = Math.min(1e15, Math.max(0, numberValue(tokensObject?.total) ?? 0))
        rows.push({
          timeCreated, cost, tokens: Math.floor(tokens),
          modelId: trimmed(data.modelID) ?? '', providerId
        })
      }
      const anchor = database.prepare(`SELECT MIN(time_created) AS earliest FROM message
        WHERE json_valid(data) AND json_extract(data, '$.role') = 'assistant'
          AND json_extract(data, '$.providerID') = 'opencode-go'
          AND json_type(data, '$.cost') IN ('integer', 'real')`).get()
      const candidate = numberValue(anchor?.earliest)
      if (candidate !== null) anchorMs = anchorMs === null ? candidate : Math.min(anchorMs, candidate)
      readable += 1
    } catch {
      // One healthy release-channel database is enough; an all-failed scan is rejected below.
    } finally {
      database?.close()
    }
  }
  if (readable === 0) throw new ProviderRequestError('OpenCode databases are present but unreadable.')
  return { rows, anchorMs, databaseCount: paths.length }
}

function flagValue(args: string[], name: string): string | null {
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index]
    if (item === name) return trimmed(args[index + 1])
    if (item?.startsWith(`${name}=`)) return trimmed(item.slice(name.length + 1))
  }
  return null
}

function antigravityMarker(args: string[]): boolean {
  for (const flag of ['--ide_name', '--override_ide_name', '--app_data_dir']) {
    const marker = flagValue(args, flag)?.toLowerCase()
    if (marker === 'antigravity' || marker === 'antigravity-ide') return true
  }
  return args.some((arg) => arg.toLowerCase().split('/').includes('antigravity'))
}

function listeningPorts(table: string, socketInodes: Set<string>): number[] {
  const ports: number[] = []
  for (const line of table.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 10 || fields[3] !== '0A' || !socketInodes.has(fields[9]!)) continue
    const address = fields[1]
    const portHex = address?.slice(address.lastIndexOf(':') + 1)
    const port = portHex ? Number.parseInt(portHex, 16) : Number.NaN
    if (Number.isInteger(port) && port > 0 && port <= 65535) ports.push(port)
  }
  return ports
}

async function processPorts(procRoot: string, pid: string, extensionPort: number | null): Promise<number[]> {
  const inodes = new Set<string>()
  try {
    const entries = await readdir(join(procRoot, pid, 'fd'))
    await Promise.all(entries.slice(0, 4096).map(async (entry) => {
      try {
        const target = await readlink(join(procRoot, pid, 'fd', entry))
        const match = target.match(/^socket:\[(\d+)\]$/)
        if (match?.[1]) inodes.add(match[1])
      } catch { /* descriptor closed during the scan */ }
    }))
  } catch { /* process exited */ }
  const ports = extensionPort ? [extensionPort] : []
  for (const table of ['tcp', 'tcp6']) {
    const text = await boundedText(join(procRoot, pid, 'net', table), 4 * MAX_LOCAL_FILE_BYTES)
    if (text) ports.push(...listeningPorts(text, inodes))
  }
  return [...new Set(ports)].sort((left, right) => left - right)
}

export async function discoverAntigravity(
  _environment: NodeJS.ProcessEnv = process.env,
  procRoot = '/proc'
): Promise<ProviderCredential | null> {
  let pids: string[]
  try {
    pids = (await readdir(procRoot)).filter((entry) => /^\d+$/.test(entry)).sort((a, b) => Number(a) - Number(b))
  } catch {
    return null
  }
  const matches: Array<{ pid: string; args: string[]; kind: 'language_server' | 'agy' }> = []
  for (const pid of pids) {
    try {
      const value = await boundedText(join(procRoot, pid, 'cmdline'), 256 * 1024)
      if (!value) continue
      const args = value.split('\0').filter(Boolean)
      const executable = basename(args[0] ?? '')
      if (executable === 'language_server' && antigravityMarker(args)) matches.push({ pid, args, kind: 'language_server' })
      else if (executable === 'agy') matches.push({ pid, args, kind: 'agy' })
    } catch { /* process disappeared */ }
  }
  matches.sort((left, right) => left.kind === right.kind ? Number(left.pid) - Number(right.pid) : left.kind === 'language_server' ? -1 : 1)
  for (const match of matches) {
    const csrfToken = flagValue(match.args, '--csrf_token')
    const extensionValue = numberValue(flagValue(match.args, '--extension_server_port'))
    const extensionPort = extensionValue !== null && Number.isInteger(extensionValue) && extensionValue > 0 && extensionValue <= 65535
      ? extensionValue : null
    const ports = await processPorts(procRoot, match.pid, extensionPort)
    if (ports.length === 0) continue
    return {
      providerId: 'antigravity', accessToken: csrfToken ?? 'local-process',
      source: `${match.kind} process ${match.pid}`, sourceKind: 'local-process',
      metadata: { pid: Number(match.pid), processKind: match.kind, ports, ...(csrfToken ? { csrfToken } : {}) }
    }
  }
  return null
}

export const parityDiscoveryInternals = {
  boundedText, readDatabaseValues, tomlString, secureDevinBase, flagValue, antigravityMarker, listeningPorts
}
