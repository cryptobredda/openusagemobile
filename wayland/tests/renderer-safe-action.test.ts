import { describe, expect, it, vi } from 'vitest'
import { runSafeAction } from '../src/renderer/src/safe-action.js'

describe('renderer privileged actions', () => {
  it('returns a successful value after clearing a prior error', async () => {
    const reportError = vi.fn()

    const result = await runSafeAction(async () => 'new-state', 'Public fallback.', reportError)

    expect(result).toEqual({ ok: true, value: 'new-state' })
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(null)
  })

  it('settles rejected IPC promises and reports only the fixed public message', async () => {
    const reportError = vi.fn()
    const leakedValue = 'sk-live-do-not-render'

    const result = await runSafeAction(
      async () => { throw new Error(`filesystem /home/person: ${leakedValue}`) },
      'Could not save the provider secret.',
      reportError
    )

    expect(result).toEqual({ ok: false })
    expect(reportError).toHaveBeenNthCalledWith(1, null)
    expect(reportError).toHaveBeenNthCalledWith(2, 'Could not save the provider secret.')
    expect(JSON.stringify(reportError.mock.calls)).not.toContain(leakedValue)
  })

  it('settles synchronous failures from a privileged bridge operation', async () => {
    const reportError = vi.fn()

    await expect(runSafeAction(
      () => { throw new Error('clipboard implementation detail') },
      'Could not copy the bridge endpoint.',
      reportError
    )).resolves.toEqual({ ok: false })
    expect(reportError).toHaveBeenLastCalledWith('Could not copy the bridge endpoint.')
  })
})
