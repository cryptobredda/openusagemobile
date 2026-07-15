import { randomBytes } from 'node:crypto'
import { chmod, open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ProviderCredential } from './types.js'

const MAX_CREDENTIAL_BYTES = 1024 * 1024

export interface CredentialRotation {
  accessToken: string
  refreshToken?: string
  idToken?: string
  /** The provider-confirmed expiry (from expires_in or the new access-token JWT). */
  expiresAt?: Date
  refreshedAt: Date
}

export class CredentialFileChangedError extends Error {
  constructor() {
    super('The CLI credentials changed during refresh. Refresh again to use the newer login.')
    this.name = 'CredentialFileChangedError'
  }
}

export class CredentialPersistenceError extends Error {
  constructor() {
    super('Refreshed credentials could not be saved safely. Sign in with the provider CLI and try again.')
    this.name = 'CredentialPersistenceError'
  }
}

interface LoadedDocument {
  path: string
  identity: FileIdentity
  value: Record<string, unknown>
}

interface FileIdentity {
  dev: bigint
  ino: bigint
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function trimmed(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function metadataString(credential: ProviderCredential, key: string): string | null {
  return trimmed(credential.metadata?.[key])
}

function grokEntry(document: Record<string, unknown>, credential: ProviderCredential): Record<string, unknown> {
  const entryKey = metadataString(credential, 'entryKey')
  const entry = entryKey ? document[entryKey] : null
  if (!entryKey || !isObject(entry)) throw new CredentialFileChangedError()
  return entry
}

function currentTokens(document: Record<string, unknown>, credential: ProviderCredential): {
  accessToken: string | null
  refreshToken: string | null
} {
  if (credential.providerId === 'claude') {
    const oauth = isObject(document.claudeAiOauth) ? document.claudeAiOauth : null
    return {
      accessToken: trimmed(oauth?.accessToken),
      refreshToken: trimmed(oauth?.refreshToken)
    }
  }
  if (credential.providerId === 'codex') {
    const tokens = isObject(document.tokens) ? document.tokens : null
    return {
      accessToken: trimmed(tokens?.access_token),
      refreshToken: trimmed(tokens?.refresh_token)
    }
  }
  if (credential.providerId === 'grok') {
    const entry = grokEntry(document, credential)
    return {
      accessToken: trimmed(entry.key),
      refreshToken: trimmed(entry.refresh_token) ?? trimmed(entry.refresh)
    }
  }
  throw new CredentialPersistenceError()
}

function assertExpectedTokens(document: Record<string, unknown>, credential: ProviderCredential): void {
  const current = currentTokens(document, credential)
  if (current.accessToken !== credential.accessToken.trim()) throw new CredentialFileChangedError()
  if (credential.refreshToken && current.refreshToken !== credential.refreshToken.trim()) {
    throw new CredentialFileChangedError()
  }
}

function patchDocument(
  document: Record<string, unknown>,
  credential: ProviderCredential,
  rotation: CredentialRotation
): void {
  assertExpectedTokens(document, credential)

  if (credential.providerId === 'claude') {
    const oauth = isObject(document.claudeAiOauth) ? document.claudeAiOauth : null
    if (!oauth) throw new CredentialFileChangedError()
    oauth.accessToken = rotation.accessToken
    if (rotation.refreshToken) oauth.refreshToken = rotation.refreshToken
    if (rotation.expiresAt) oauth.expiresAt = rotation.expiresAt.getTime()
    else delete oauth.expiresAt
    return
  }

  if (credential.providerId === 'codex') {
    const tokens = isObject(document.tokens) ? document.tokens : null
    if (!tokens) throw new CredentialFileChangedError()
    tokens.access_token = rotation.accessToken
    if (rotation.refreshToken) tokens.refresh_token = rotation.refreshToken
    if (rotation.idToken) tokens.id_token = rotation.idToken
    document.last_refresh = rotation.refreshedAt.toISOString()
    return
  }

  if (credential.providerId === 'grok') {
    const entry = grokEntry(document, credential)
    entry.key = rotation.accessToken
    if (rotation.refreshToken) entry.refresh_token = rotation.refreshToken
    if (rotation.idToken) entry.id_token = rotation.idToken
    if (rotation.expiresAt) entry.expires_at = rotation.expiresAt.toISOString()
    else {
      delete entry.expires_at
      delete entry.expires
    }
    return
  }

  throw new CredentialPersistenceError()
}

function identityOf(value: Awaited<ReturnType<typeof stat>>): FileIdentity {
  // This overload is used only with `{ bigint: true }`; the cast keeps TypeScript's
  // platform-dependent Stats overload out of the security-sensitive comparison below.
  return value as unknown as FileIdentity
}

function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
}

async function loadDocument(path: string): Promise<LoadedDocument> {
  try {
    // Resolve symlinks once so the atomic rename updates the credential file rather than replacing
    // a user-created symlink at the configured CLI path.
    const resolved = await realpath(path)
    const identity = identityOf(await stat(resolved, { bigint: true }) as never)
    if (identity.size > BigInt(MAX_CREDENTIAL_BYTES)) throw new CredentialPersistenceError()
    const text = await readFile(resolved, 'utf8')
    if (Buffer.byteLength(text) > MAX_CREDENTIAL_BYTES) throw new CredentialPersistenceError()
    const value: unknown = JSON.parse(text)
    if (!isObject(value)) throw new CredentialPersistenceError()
    return { path: resolved, identity, value }
  } catch (error) {
    if (error instanceof CredentialPersistenceError || error instanceof CredentialFileChangedError) throw error
    throw new CredentialPersistenceError()
  }
}

async function writeAtomically(document: LoadedDocument): Promise<void> {
  const directory = dirname(document.path)
  const temporary = join(
    directory,
    `.${basename(document.path)}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`
  )
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(temporary, 'wx', 0o600)
    await handle.writeFile(`${JSON.stringify(document.value, null, 2)}\n`, 'utf8')
    await handle.sync()
    await handle.close()
    handle = null

    const current = identityOf(await stat(document.path, { bigint: true }) as never)
    if (!sameIdentity(document.identity, current)) throw new CredentialFileChangedError()

    await rename(temporary, document.path)
    // The temporary file is already 0600, but enforce the invariant explicitly for unusual umasks
    // and filesystems before returning success.
    await chmod(document.path, 0o600)
  } catch (error) {
    try { await handle?.close() } catch { /* best-effort cleanup */ }
    try { await unlink(temporary) } catch { /* already renamed or never created */ }
    if (error instanceof CredentialFileChangedError || error instanceof CredentialPersistenceError) throw error
    throw new CredentialPersistenceError()
  }
}

function requireRefreshableFile(credential: ProviderCredential): string {
  if (credential.sourceKind !== 'local-file' || !credential.filePath ||
      !['claude', 'codex', 'cursor', 'grok'].includes(credential.providerId)) {
    throw new CredentialPersistenceError()
  }
  return credential.filePath
}

/** Re-checks the exact source before a single-use refresh token is sent over the network. */
export async function assertCredentialFileCurrent(credential: ProviderCredential): Promise<void> {
  if (credential.providerId === 'cursor') {
    await assertCursorDatabaseCurrent(credential)
    return
  }
  const document = await loadDocument(requireRefreshableFile(credential))
  assertExpectedTokens(document.value, credential)
}

/**
 * Patches only the selected provider's token fields and atomically replaces the CLI JSON file.
 * A second identity check prevents overwriting an out-of-band CLI login that lands during refresh.
 */
export async function persistCredentialRotation(
  credential: ProviderCredential,
  rotation: CredentialRotation
): Promise<void> {
  if (credential.providerId === 'cursor') {
    await persistCursorDatabaseRotation(credential, rotation)
    return
  }
  const document = await loadDocument(requireRefreshableFile(credential))
  patchDocument(document.value, credential, rotation)
  await writeAtomically(document)
}

const CURSOR_ACCESS_KEY = 'cursorAuth/accessToken'
const CURSOR_REFRESH_KEY = 'cursorAuth/refreshToken'

function cursorTokens(database: DatabaseSync): { accessToken: string | null; refreshToken: string | null } {
  const rows = database.prepare('SELECT key, value FROM ItemTable WHERE key IN (?, ?)')
    .all(CURSOR_ACCESS_KEY, CURSOR_REFRESH_KEY)
  let accessToken: string | null = null
  let refreshToken: string | null = null
  for (const row of rows) {
    if (row.key === CURSOR_ACCESS_KEY) accessToken = trimmed(row.value)
    if (row.key === CURSOR_REFRESH_KEY) refreshToken = trimmed(row.value)
  }
  return { accessToken, refreshToken }
}

function assertCursorTokens(database: DatabaseSync, credential: ProviderCredential): void {
  const current = cursorTokens(database)
  if (current.accessToken !== credential.accessToken.trim() ||
      (credential.refreshToken && current.refreshToken !== credential.refreshToken.trim())) {
    throw new CredentialFileChangedError()
  }
}

async function cursorDatabasePath(credential: ProviderCredential): Promise<string> {
  try {
    return await realpath(requireRefreshableFile(credential))
  } catch (error) {
    if (error instanceof CredentialPersistenceError) throw error
    throw new CredentialPersistenceError()
  }
}

async function assertCursorDatabaseCurrent(credential: ProviderCredential): Promise<void> {
  let database: DatabaseSync | null = null
  try {
    database = new DatabaseSync(await cursorDatabasePath(credential), { readOnly: true, timeout: 1_000 })
    assertCursorTokens(database, credential)
  } catch (error) {
    if (error instanceof CredentialFileChangedError) throw error
    throw new CredentialPersistenceError()
  } finally {
    database?.close()
  }
}

async function persistCursorDatabaseRotation(
  credential: ProviderCredential,
  rotation: CredentialRotation
): Promise<void> {
  const path = await cursorDatabasePath(credential)
  let database: DatabaseSync | null = null
  let transaction = false
  try {
    database = new DatabaseSync(path, { timeout: 2_000 })
    database.exec('BEGIN IMMEDIATE')
    transaction = true
    // The write transaction is the race boundary: Cursor cannot rotate either row between this
    // comparison and our prepared updates.
    assertCursorTokens(database, credential)
    const accessResult = database.prepare('UPDATE ItemTable SET value = ? WHERE key = ? AND value = ?')
      .run(rotation.accessToken, CURSOR_ACCESS_KEY, credential.accessToken)
    if (Number(accessResult.changes) !== 1) throw new CredentialFileChangedError()
    if (rotation.refreshToken && credential.refreshToken) {
      const refreshResult = database.prepare('UPDATE ItemTable SET value = ? WHERE key = ? AND value = ?')
        .run(rotation.refreshToken, CURSOR_REFRESH_KEY, credential.refreshToken)
      if (Number(refreshResult.changes) !== 1) throw new CredentialFileChangedError()
    }
    database.exec('COMMIT')
    transaction = false
    await chmod(path, 0o600)
  } catch (error) {
    if (transaction) {
      try { database?.exec('ROLLBACK') } catch { /* transaction already closed */ }
    }
    if (error instanceof CredentialFileChangedError) throw error
    throw new CredentialPersistenceError()
  } finally {
    database?.close()
  }
}
