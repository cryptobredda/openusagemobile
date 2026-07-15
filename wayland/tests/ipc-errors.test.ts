import { describe, expect, it } from 'vitest'
import { safeIPC } from '../src/main/ipc-errors.js'

describe('IPC error boundary', () => {
  it('does not expose a private path, token, or original cause', async () => {
    let received: Error | null = null
    try {
      await safeIPC('Could not save the provider secret.', async () => {
        throw new Error('EACCES /home/alice/.config/secrets.enc.json token=refresh-secret-value')
      })
    } catch (error) {
      received = error instanceof Error ? error : null
    }
    expect(received?.message).toBe('Could not save the provider secret.')
    expect(received?.message).not.toContain('/home/alice')
    expect(received?.message).not.toContain('refresh-secret-value')
    expect(received?.cause).toBeUndefined()
  })
})
