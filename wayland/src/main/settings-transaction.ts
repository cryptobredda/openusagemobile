import type { AppSettings, SettingsPatch } from '../shared/contracts.js'

export interface TransactionalSettingsStore {
  get(): AppSettings
  update(patch: SettingsPatch): Promise<AppSettings>
  replace(settings: AppSettings): Promise<AppSettings>
}

/**
 * Applies settings with compensation for external side effects such as XDG autostart and the
 * local bridge. The store is restored before the compensating apply, so both calls observe the
 * same value that is (or will be) reported to the renderer.
 */
export async function updateSettingsWithRollback(
  store: TransactionalSettingsStore,
  patch: SettingsPatch,
  apply: (options?: { tolerateAutostartFailure?: boolean }) => Promise<void>
): Promise<AppSettings> {
  const previous = store.get()
  await store.update(patch)
  try {
    await apply()
  } catch (error) {
    try {
      await store.replace(previous)
      await apply({ tolerateAutostartFailure: true })
    } catch {
      // The IPC boundary reports a static failure and broadcasts the store's actual state. Avoid
      // replacing the original failure with a filesystem error that could expose a private path.
    }
    throw error
  }
  return store.get()
}

/** Serializes renderer updates so one failed transaction cannot roll back a newer successful one. */
export class SettingsTransactionManager {
  private tail: Promise<void> = Promise.resolve()

  constructor(
    private readonly store: TransactionalSettingsStore,
    private readonly apply: (options?: { tolerateAutostartFailure?: boolean }) => Promise<void>
  ) {}

  update(patch: SettingsPatch): Promise<AppSettings> {
    const work = this.tail.then(() => updateSettingsWithRollback(this.store, patch, this.apply))
    this.tail = work.then(() => undefined, () => undefined)
    return work
  }
}
