import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UsageCache } from '../src/main/cache.js'

describe('UsageCache', () => {
  it('preserves unknown resource fields while dropping malformed providers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pulsequota-cache-'))
    const path = join(directory, 'cache.json')
    await writeFile(path, JSON.stringify({
      version: 1,
      providers: {
        future: {
          displayName: 'Future', fetchedAt: '2026-07-14T12:00:00Z', expiresAt: '2026-07-14T12:05:00Z', stale: false,
          resources: { newThing: { kind: 'consumption', unit: 'orbs', used: 2, nested: { stays: true } } }
        },
        broken: null
      },
      errors: [{ providerId: 'future', message: 'cached failure' }, null]
    }))
    const loaded = await new UsageCache(path).load()
    expect(loaded.providers.future?.resources.newThing?.nested).toEqual({ stays: true })
    expect(loaded.providers.broken).toBeUndefined()
    expect(loaded.errors).toEqual([{ providerId: 'future', message: 'cached failure' }])

    await new UsageCache(path).save(loaded)
    expect(await readFile(path, 'utf8')).toContain('newThing')
  })
})
