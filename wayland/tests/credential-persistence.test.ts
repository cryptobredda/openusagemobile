import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CredentialFileChangedError,
  CredentialPersistenceError,
  persistCredentialRotation,
  type CredentialRotation
} from '../src/main/providers/credential-persistence.js'
import type { ProviderCredential } from '../src/main/providers/types.js'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pulsequota-credentials-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

const rotation = (overrides: Partial<CredentialRotation> = {}): CredentialRotation => ({
  accessToken: 'new-access',
  refreshToken: 'new-refresh',
  idToken: 'new-id',
  expiresAt: new Date('2026-07-14T13:00:00.000Z'),
  refreshedAt: new Date('2026-07-14T12:00:00.000Z'),
  ...overrides
})

function credential(
  providerId: ProviderCredential['providerId'],
  path: string,
  metadata?: Record<string, unknown>
): ProviderCredential {
  return {
    providerId,
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    source: path,
    sourceKind: 'local-file',
    filePath: path,
    ...(metadata ? { metadata } : {})
  }
}

async function json(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
}

describe('atomic CLI credential persistence', () => {
  it('patches Claude OAuth fields, preserves unknown data, and enforces 0600', async () => {
    const path = join(directory, '.credentials.json')
    await writeFile(path, JSON.stringify({
      futureRoot: { retained: true },
      claudeAiOauth: {
        accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 1,
        subscriptionType: 'max', scopes: ['user:profile'], futureOAuthField: 42
      }
    }), { mode: 0o644 })

    await persistCredentialRotation(credential('claude', path), rotation())

    const value = await json(path)
    const oauth = value.claudeAiOauth as Record<string, unknown>
    expect(oauth).toMatchObject({
      accessToken: 'new-access', refreshToken: 'new-refresh', expiresAt: 1784034000000,
      subscriptionType: 'max', scopes: ['user:profile'], futureOAuthField: 42
    })
    expect(value.futureRoot).toEqual({ retained: true })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('patches Codex tokens without removing account, API-key, or extension fields', async () => {
    const target = join(directory, 'auth-target.json')
    const path = join(directory, 'auth.json')
    await writeFile(target, JSON.stringify({
      OPENAI_API_KEY: 'untouched-api-key',
      last_refresh: '2020-01-01T00:00:00.000Z',
      rootExtension: 'keep',
      tokens: {
        access_token: 'old-access', refresh_token: 'old-refresh', id_token: 'old-id',
        account_id: 'account-1', tokenExtension: { retained: true }
      }
    }), { mode: 0o640 })
    await symlink(target, path)

    await persistCredentialRotation(credential('codex', path), rotation())

    const value = await json(target)
    expect(value).toMatchObject({
      OPENAI_API_KEY: 'untouched-api-key', rootExtension: 'keep',
      last_refresh: '2026-07-14T12:00:00.000Z'
    })
    expect(value.tokens).toMatchObject({
      access_token: 'new-access', refresh_token: 'new-refresh', id_token: 'new-id',
      account_id: 'account-1', tokenExtension: { retained: true }
    })
    expect((await stat(target)).mode & 0o777).toBe(0o600)
    expect((await stat(path)).isFile()).toBe(true)
  })

  it('patches only the selected Grok account entry', async () => {
    const path = join(directory, 'grok-auth.json')
    await writeFile(path, JSON.stringify({
      'account::client-a': {
        key: 'old-access', refresh: 'old-refresh', expires: '2020-01-01T00:00:00Z',
        custom: 'keep-selected'
      },
      'account::client-b': { key: 'other-access', refresh_token: 'other-refresh', custom: 'keep-other' }
    }))

    await persistCredentialRotation(
      credential('grok', path, { entryKey: 'account::client-a' }),
      rotation()
    )

    const value = await json(path)
    expect(value['account::client-a']).toMatchObject({
      key: 'new-access', refresh: 'old-refresh', refresh_token: 'new-refresh', id_token: 'new-id',
      expires_at: '2026-07-14T13:00:00.000Z', custom: 'keep-selected'
    })
    expect(value['account::client-b']).toEqual({
      key: 'other-access', refresh_token: 'other-refresh', custom: 'keep-other'
    })
  })

  it('refuses to overwrite a CLI file whose refresh token changed', async () => {
    const path = join(directory, 'auth.json')
    const contents = JSON.stringify({
      tokens: { access_token: 'old-access', refresh_token: 'newer-cli-refresh', account_id: 'account-1' },
      untouched: true
    })
    await writeFile(path, contents)

    await expect(persistCredentialRotation(credential('codex', path), rotation()))
      .rejects.toBeInstanceOf(CredentialFileChangedError)
    expect(await readFile(path, 'utf8')).toBe(contents)
  })

  it('fails closed on malformed JSON without exposing or replacing it', async () => {
    const path = join(directory, 'auth.json')
    await writeFile(path, '{not-json')
    await expect(persistCredentialRotation(credential('codex', path), rotation()))
      .rejects.toBeInstanceOf(CredentialPersistenceError)
    expect(await readFile(path, 'utf8')).toBe('{not-json')
  })
})

describe('Cursor state database persistence', () => {
  function createCursorDatabase(path: string, refreshToken = 'old-refresh'): void {
    const database = new DatabaseSync(path)
    database.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const insert = database.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)')
    insert.run('cursorAuth/accessToken', 'old-access')
    insert.run('cursorAuth/refreshToken', refreshToken)
    insert.run('cursorAuth/stripeMembershipType', 'pro')
    database.close()
  }

  function cursorRows(path: string): Record<string, string> {
    const database = new DatabaseSync(path, { readOnly: true })
    try {
      return Object.fromEntries(database.prepare('SELECT key, value FROM ItemTable').all()
        .map((row) => [String(row.key), String(row.value)]))
    } finally {
      database.close()
    }
  }

  it('updates access and rotated refresh tokens in one transaction while preserving other rows', async () => {
    const path = join(directory, 'state.vscdb')
    createCursorDatabase(path)
    await chmod(path, 0o644)

    await persistCredentialRotation(credential('cursor', path), rotation())

    expect(cursorRows(path)).toEqual({
      'cursorAuth/accessToken': 'new-access',
      'cursorAuth/refreshToken': 'new-refresh',
      'cursorAuth/stripeMembershipType': 'pro'
    })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })

  it('rolls back rather than clobbering a concurrently rotated Cursor refresh token', async () => {
    const path = join(directory, 'state.vscdb')
    createCursorDatabase(path, 'newer-cli-refresh')

    await expect(persistCredentialRotation(credential('cursor', path), rotation()))
      .rejects.toBeInstanceOf(CredentialFileChangedError)
    expect(cursorRows(path)).toMatchObject({
      'cursorAuth/accessToken': 'old-access',
      'cursorAuth/refreshToken': 'newer-cli-refresh'
    })
  })
})
