import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '../src/shared/contracts.js'
import { DEFAULT_SETTINGS, SettingsStore } from '../src/main/config.js'
import { SettingsTransactionManager, updateSettingsWithRollback } from '../src/main/settings-transaction.js'

describe('settings transaction', () => {
  it('restores persisted settings and reapplies their side effects when apply fails', async () => {
    const directory = join(tmpdir(), `pulsequota-settings-${process.pid}-${Date.now()}`)
    const path = join(directory, 'settings.json')
    await mkdir(directory, { recursive: true })
    const store = new SettingsStore(path)
    await store.load()
    const observed: AppSettings[] = []
    const apply = vi.fn(async () => {
      observed.push(store.get())
      if (observed.length === 1) throw new Error('/home/private/autostart failure token=secret')
    })

    await expect(updateSettingsWithRollback(store, { launchAtLogin: true }, apply))
      .rejects.toThrow('autostart failure')

    expect(apply).toHaveBeenCalledTimes(2)
    expect(observed.map((settings) => settings.launchAtLogin)).toEqual([true, false])
    expect(store.get().launchAtLogin).toBe(false)
    const persisted = JSON.parse(await readFile(path, 'utf8')) as AppSettings
    expect(persisted.launchAtLogin).toBe(false)
    await rm(directory, { recursive: true, force: true })
  })

  it('does not change in-memory settings when persistence fails', async () => {
    const directory = join(tmpdir(), `pulsequota-settings-blocked-${process.pid}-${Date.now()}`)
    await mkdir(directory, { recursive: true })
    const blockingFile = join(directory, 'not-a-directory')
    await writeFile(blockingFile, 'blocked')
    const store = new SettingsStore(join(blockingFile, 'settings.json'))

    await expect(store.update({ theme: 'dark' })).rejects.toBeDefined()
    expect(store.get()).toEqual(DEFAULT_SETTINGS)
    await rm(directory, { recursive: true, force: true })
  })

  it('serializes updates so a rollback cannot clobber a newer setting', async () => {
    const directory = join(tmpdir(), `pulsequota-settings-queue-${process.pid}-${Date.now()}`)
    const store = new SettingsStore(join(directory, 'settings.json'))
    await store.load()
    const observed: AppSettings[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    let markFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve })
    const apply = vi.fn(async () => {
      observed.push(store.get())
      if (observed.length === 1) {
        markFirstStarted()
        await firstGate
      }
    })
    const manager = new SettingsTransactionManager(store, apply)

    const first = manager.update({ launchAtLogin: true })
    await firstStarted
    const second = manager.update({ startMinimized: true })
    expect(apply).toHaveBeenCalledTimes(1)
    releaseFirst()
    await Promise.all([first, second])

    expect(observed.map((settings) => [settings.launchAtLogin, settings.startMinimized]))
      .toEqual([[true, false], [true, true]])
    await rm(directory, { recursive: true, force: true })
  })
})
