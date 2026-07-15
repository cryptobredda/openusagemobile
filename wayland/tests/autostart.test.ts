import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { autostartPath, desktopEntry, setLinuxAutostart } from '../src/main/autostart.js'

describe('XDG autostart', () => {
  it('writes an escaped user-only desktop entry atomically and removes it when disabled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pulsequota-autostart-'))
    const environment = { XDG_CONFIG_HOME: root }
    await setLinuxAutostart({
      enabled: true,
      executablePath: '/opt/Pulse Quota/electron',
      appPath: '/home/me/app$dev',
      environment,
      homeDirectory: root
    })
    const path = autostartPath(environment, root)
    expect(await readFile(path, 'utf8')).toBe(desktopEntry('/opt/Pulse Quota/electron', '/home/me/app$dev'))
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await readFile(path, 'utf8')).toContain('Exec="/opt/Pulse Quota/electron" "/home/me/app\\$dev" --hidden')

    await setLinuxAutostart({ enabled: false, executablePath: '/unused', environment, homeDirectory: root })
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
