import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { safeStorage } from 'electron'
import type { SecretCapability } from '../../shared/contracts.js'
import type { SecretReader } from '../providers/discovery.js'

interface EncryptedSecretsFile {
  version: 1
  values: Record<string, string>
}

export class SecretStore implements SecretReader {
  private encrypted: EncryptedSecretsFile = { version: 1, values: {} }
  private readonly volatile = new Map<string, string>()
  private loaded = false
  private loadPromise: Promise<void> | null = null
  private mutationQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly path: string,
    private readonly readText: (path: string) => Promise<string> = async (path) => readFile(path, 'utf8')
  ) {}

  capability(): SecretCapability {
    let available = false
    let backend = 'unavailable'
    try {
      available = safeStorage.isEncryptionAvailable()
      backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'platform-keystore'
    } catch {
      // Electron can report unavailable before app readiness; volatile storage remains safe.
    }
    const secure = available && backend !== 'basic_text'
    return {
      available,
      backend,
      secure,
      message: secure
        ? `Secrets are encrypted by ${backend}.`
        : 'No secure Secret Service backend is available. New secrets stay in memory for this session and are never written as plaintext.'
    }
  }

  async get(key: string): Promise<string | null> {
    await this.ensureLoaded()
    // A read that starts after a mutation must not observe its half-persisted in-memory state.
    await this.mutationQueue
    const volatile = this.volatile.get(key)
    if (volatile !== undefined) return volatile
    if (!this.capability().secure) return null
    const encoded = this.encrypted.values[key]
    if (!encoded) return null
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
    } catch {
      return null
    }
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== null
  }

  async set(key: string, value: string): Promise<void> {
    const normalized = value.trim()
    if (!normalized) throw new Error('Secret cannot be empty.')
    await this.enqueueMutation(async () => {
      if (!this.capability().secure) {
        if (key in this.encrypted.values) {
          // A session-only replacement must retire any older persistent value first. Otherwise the old
          // ciphertext would silently reappear after restart when Secret Service becomes available.
          const next = this.withoutEncryptedKey(key)
          await this.persist(next)
          this.encrypted = next
        }
        this.volatile.set(key, normalized)
        return
      }
      const next = this.cloneEncrypted()
      next.values[key] = safeStorage.encryptString(normalized).toString('base64')
      await this.persist(next)
      this.encrypted = next
      this.volatile.delete(key)
    })
  }

  async delete(key: string): Promise<void> {
    await this.enqueueMutation(async () => {
      if (key in this.encrypted.values) {
        const next = this.withoutEncryptedKey(key)
        // Removing ciphertext is safe even while Secret Service is temporarily unavailable.
        // Persist the tombstone so a deleted secret cannot reappear when the backend returns.
        await this.persist(next)
        this.encrypted = next
      }
      this.volatile.delete(key)
    })
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    if (!this.loadPromise) {
      this.loadPromise = this.load().finally(() => {
        // Publish `loaded` only after the file read and parse are complete. Concurrent callers share
        // this exact promise, so a set/delete cannot be overwritten by a late first read.
        this.loaded = true
        this.loadPromise = null
      })
    }
    await this.loadPromise
  }

  private async load(): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await this.readText(this.path))
      const values = typeof parsed === 'object' && parsed !== null
        ? (parsed as { values?: unknown }).values
        : null
      if ((parsed as { version?: unknown } | null)?.version === 1 &&
          typeof values === 'object' && values !== null && !Array.isArray(values) &&
          Object.values(values).every((value) => typeof value === 'string')) {
        this.encrypted = { version: 1, values: values as Record<string, string> }
      }
    } catch {
      this.encrypted = { version: 1, values: {} }
    }
  }

  private async enqueueMutation(operation: () => Promise<void>): Promise<void> {
    const work = this.mutationQueue.then(async () => {
      await this.ensureLoaded()
      await operation()
    })
    this.mutationQueue = work.catch(() => undefined)
    await work
  }

  private cloneEncrypted(): EncryptedSecretsFile {
    return { version: 1, values: { ...this.encrypted.values } }
  }

  private withoutEncryptedKey(key: string): EncryptedSecretsFile {
    const next = this.cloneEncrypted()
    delete next.values[key]
    return next
  }

  private async persist(encrypted: EncryptedSecretsFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    const temporary = `${this.path}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(encrypted, null, 2)}\n`, { mode: 0o600 })
    await chmod(temporary, 0o600)
    await rename(temporary, this.path)
  }
}
