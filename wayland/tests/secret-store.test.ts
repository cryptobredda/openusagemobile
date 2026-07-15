import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const safeStorageState = vi.hoisted(() => ({ available: false, backend: 'unavailable' }))

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => safeStorageState.available,
    getSelectedStorageBackend: () => safeStorageState.backend,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`),
    decryptString: (value: Buffer) => value.toString('utf8').replace(/^encrypted:/, '')
  }
}))

import { SecretStore } from '../src/main/security/secret-store.js'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pulsequota-secret-store-'))
  safeStorageState.available = false
  safeStorageState.backend = 'unavailable'
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('SecretStore session-only replacement', () => {
  it('persists an old-ciphertext tombstone before retaining the replacement in memory', async () => {
    const path = join(directory, 'secrets.enc.json')
    await writeFile(path, JSON.stringify({
      version: 1,
      values: {
        'provider:openrouter': Buffer.from('encrypted:old-secret').toString('base64'),
        'provider:zai': Buffer.from('encrypted:keep-secret').toString('base64')
      }
    }))

    const store = new SecretStore(path)
    await store.set('provider:openrouter', 'session-replacement')
    expect(await store.get('provider:openrouter')).toBe('session-replacement')

    const persisted = JSON.parse(await readFile(path, 'utf8')) as { values: Record<string, string> }
    expect(persisted.values['provider:openrouter']).toBeUndefined()
    expect(persisted.values['provider:zai']).toBeTruthy()

    // A restart clears the volatile replacement. Restoring a secure backend must not resurrect old-secret.
    safeStorageState.available = true
    safeStorageState.backend = 'gnome_libsecret'
    const restarted = new SecretStore(path)
    expect(await restarted.get('provider:openrouter')).toBeNull()
    expect(await restarted.get('provider:zai')).toBe('keep-secret')
  })

  it('shares the first load so a concurrent mutation cannot be overwritten by a late read', async () => {
    const path = join(directory, 'secrets.enc.json')
    const initial = JSON.stringify({
      version: 1,
      values: { 'provider:openrouter': Buffer.from('encrypted:old-secret').toString('base64') }
    })
    await writeFile(path, initial)
    safeStorageState.available = true
    safeStorageState.backend = 'gnome_libsecret'

    let markReadStarted!: () => void
    const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve })
    let releaseRead!: () => void
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve })
    const reader = vi.fn(async () => {
      // Capture the old file before blocking. The historical race allowed set() to persist a new
      // value and then let this stale read replace it in memory.
      markReadStarted()
      await readGate
      return initial
    })
    const store = new SecretStore(path, reader)
    const pendingGet = store.get('provider:openrouter')
    await readStarted
    const pendingSet = store.set('provider:openrouter', 'new-secret')
    releaseRead()

    await Promise.all([pendingGet, pendingSet])
    expect(reader).toHaveBeenCalledTimes(1)
    expect(await store.get('provider:openrouter')).toBe('new-secret')
    const persisted = JSON.parse(await readFile(path, 'utf8')) as { values: Record<string, string> }
    expect(Buffer.from(persisted.values['provider:openrouter']!, 'base64').toString('utf8')).toBe('encrypted:new-secret')
  })
})
