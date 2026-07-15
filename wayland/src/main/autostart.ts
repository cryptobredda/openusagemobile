import { randomBytes } from 'node:crypto'
import { chmod, mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

const AUTOSTART_FILENAME = 'pulsequota-wayland.desktop'

function execArgument(value: string): string {
  if (!value || /[\0\r\n]/.test(value)) throw new Error('Invalid autostart executable path.')
  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/`/g, '\\`')
    .replace(/\$/g, '\\$')
    .replace(/%/g, '%%')}"`
}

export function autostartPath(
  environment: NodeJS.ProcessEnv = process.env,
  homeDirectory = homedir()
): string {
  const configured = environment.XDG_CONFIG_HOME?.trim()
  const configHome = configured && isAbsolute(configured) ? configured : join(homeDirectory, '.config')
  return join(configHome, 'autostart', AUTOSTART_FILENAME)
}

export function desktopEntry(executablePath: string, appPath?: string): string {
  const command = [execArgument(executablePath), ...(appPath ? [execArgument(appPath)] : []), '--hidden'].join(' ')
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=PulseQuota Wayland',
    'Comment=Monitor AI subscription usage in the Wayland tray',
    `Exec=${command}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n')
}

export async function setLinuxAutostart(options: {
  enabled: boolean
  executablePath: string
  appPath?: string
  environment?: NodeJS.ProcessEnv
  homeDirectory?: string
}): Promise<void> {
  const path = autostartPath(options.environment, options.homeDirectory)
  if (!options.enabled) {
    try { await unlink(path) } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
    return
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(temporary, desktopEntry(options.executablePath, options.appPath), { mode: 0o600, flag: 'wx' })
    await chmod(temporary, 0o600)
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

export const autostartInternals = { execArgument, AUTOSTART_FILENAME }
