import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readBoundedTextFile } from '../src/main/security/bounded-file.js'

describe('bounded local file reads', () => {
  it('accepts a small regular file and rejects an oversized one before returning content', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pulsequota-bounded-file-'))
    const small = join(directory, 'small.json')
    const oversized = join(directory, 'oversized.json')
    await writeFile(small, '{"ok":true}')
    await writeFile(oversized, Buffer.alloc(65, 0x61))

    expect(await readBoundedTextFile(small, 64)).toBe('{"ok":true}')
    expect(await readBoundedTextFile(oversized, 64)).toBeNull()
    await rm(directory, { recursive: true, force: true })
  })

  it('preserves supported symlinked CLI credential files while enforcing the target size', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pulsequota-bounded-symlink-'))
    const target = join(directory, 'target.json')
    const link = join(directory, 'auth.json')
    await writeFile(target, '{"token":"opaque"}')
    await symlink(target, link)

    expect(await readBoundedTextFile(link, 64)).toBe('{"token":"opaque"}')
    expect(await readBoundedTextFile(link, 8)).toBeNull()
    await rm(directory, { recursive: true, force: true })
  })
})
