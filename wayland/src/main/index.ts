import { randomBytes } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  session,
  shell,
  Tray,
  type IpcMainInvokeEvent
} from 'electron'
import type { DashboardState, ProviderId, SettingsPatch } from '../shared/contracts.js'
import { PROVIDERS } from '../shared/contracts.js'
import { BridgeServer } from './bridge/server.js'
import { setLinuxAutostart } from './autostart.js'
import { UsageCache } from './cache.js'
import { SettingsStore } from './config.js'
import { ProviderEngine } from './engine.js'
import { isTrustedMainFrameEvent, isTrustedRendererURL, UNTRUSTED_IPC_ERROR } from './ipc-trust.js'
import { safeIPC } from './ipc-errors.js'
import { createProviderAdapters } from './providers/adapters.js'
import { CredentialDiscovery } from './providers/discovery.js'
import { SecretStore } from './security/secret-store.js'
import { SettingsTransactionManager } from './settings-transaction.js'

// Electron 38.2+ defaults Ozone to auto and selects native Wayland from XDG_SESSION_TYPE. Do not
// override a user's current --ozone-platform=wayland or --ozone-platform=x11 command-line choice.
app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations')
// Chromium's Vulkan path is still incompatible with native Wayland on several Mesa stacks;
// disabling only Vulkan avoids noisy startup failures while retaining GPU compositing via EGL.
app.commandLine.appendSwitch('disable-features', 'Vulkan')
app.setName('PulseQuota Wayland')

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let refreshTimer: NodeJS.Timeout | null = null
let settingsStore: SettingsStore
let secretStore: SecretStore
let engine: ProviderEngine
let bridge: BridgeServer
let settingsTransactions: SettingsTransactionManager

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

app.on('second-instance', () => showWindow())

void app.whenReady().then(async () => {
  app.setAppUserModelId('dev.pulsequota.wayland')
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  installContentSecurityPolicy()

  const userData = app.getPath('userData')
  settingsStore = new SettingsStore(join(userData, 'settings.json'))
  await settingsStore.load()
  secretStore = new SecretStore(join(userData, 'secrets.enc.json'))
  const discovery = new CredentialDiscovery(secretStore)
  const cache = new UsageCache(join(userData, 'usage-cache.json'))
  engine = new ProviderEngine(createProviderAdapters(discovery), cache, () => settingsStore.get(), () => {
    void broadcastState().catch(() => undefined)
  })
  await engine.initialize()
  bridge = new BridgeServer(engine, getBridgeToken)
  settingsTransactions = new SettingsTransactionManager(settingsStore, applySettings)

  createWindow()
  createTray()
  registerIPC()
  await applySettings({ tolerateAutostartFailure: true })
  scheduleRefresh()
  await broadcastState()
  void engine.refresh().catch(() => undefined)
})

app.on('activate', () => showWindow())
app.on('before-quit', () => {
  isQuitting = true
  if (refreshTimer) clearInterval(refreshTimer)
})
app.on('window-all-closed', () => {
  // Tray applications remain alive until explicitly quit.
})

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 860,
    minHeight: 620,
    show: false,
    backgroundColor: '#0b1111',
    title: 'PulseQuota Wayland',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon: resourcePath('icon.png') } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  })
  mainWindow.setMenuBarVisibility(false)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererURLForApp(url)) event.preventDefault()
  })
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault())
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })
  mainWindow.once('ready-to-show', () => {
    if (!settingsStore.get().startMinimized && !process.argv.includes('--hidden')) mainWindow?.show()
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(rendererURL())
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createTray(): void {
  let icon = nativeImage.createFromPath(resourcePath('tray.png'))
  if (icon.isEmpty()) icon = nativeImage.createFromPath(resourcePath('icon.png')).resize({ width: 22, height: 22 })
  tray = new Tray(icon)
  tray.setToolTip('PulseQuota Wayland')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open PulseQuota', click: () => showWindow() },
    { label: 'Refresh now', click: () => void engine.refresh().catch(() => undefined) },
    { type: 'separator' },
    { label: 'Quit', click: () => { isQuitting = true; app.quit() } }
  ]))
  tray.on('click', () => mainWindow?.isVisible() ? mainWindow.hide() : showWindow())
}

function registerIPC(): void {
  ipcMain.handle('pulsequota:get-state', async (event) => {
    assertTrustedSender(event)
    return safeIPC('Could not read application state.', getState)
  })
  ipcMain.handle('pulsequota:refresh', async (event, providerId?: ProviderId) => {
    assertTrustedSender(event)
    if (providerId && !PROVIDERS.some((provider) => provider.id === providerId)) throw new Error('Unknown provider.')
    return safeIPC('Could not refresh usage.', async () => {
      await engine.refresh(providerId)
      return getState()
    })
  })
  ipcMain.handle('pulsequota:update-settings', async (event, patch: SettingsPatch) => {
    assertTrustedSender(event)
    return safeIPC('Could not update settings. Previous settings were restored when possible.', async () => {
      try {
        await settingsTransactions.update(patch)
      } finally {
        engine.invalidateAuthStatuses()
        scheduleRefresh()
        await broadcastState().catch(() => undefined)
      }
      return getState()
    })
  })
  ipcMain.handle('pulsequota:set-secret', async (event, providerId: string, value: string) => {
    assertTrustedSender(event)
    if (providerId !== 'openrouter' && providerId !== 'zai') throw new Error('Provider does not accept an API key here.')
    if (typeof value !== 'string' || value.length > 4096) throw new Error('Invalid secret.')
    return safeIPC('Could not save the provider secret.', async () => {
      await secretStore.set(`provider:${providerId}`, value)
      await engine.refresh(providerId)
      return getState()
    })
  })
  ipcMain.handle('pulsequota:delete-secret', async (event, providerId: string) => {
    assertTrustedSender(event)
    if (providerId !== 'openrouter' && providerId !== 'zai') throw new Error('Provider does not accept an API key here.')
    return safeIPC('Could not remove the provider secret.', async () => {
      await secretStore.delete(`provider:${providerId}`)
      engine.invalidateAuthStatuses()
      await broadcastState()
      return getState()
    })
  })
  ipcMain.handle('pulsequota:rotate-bridge-token', async (event) => {
    assertTrustedSender(event)
    return safeIPC('Could not rotate the bridge token.', async () => {
      const token = randomBytes(32).toString('base64url')
      await secretStore.set('bridge:token', token)
      return token
    })
  })
  ipcMain.handle('pulsequota:reveal-bridge-token', async (event) => {
    assertTrustedSender(event)
    return safeIPC('Could not read the bridge token.', getBridgeToken)
  })
  ipcMain.handle('pulsequota:copy-text', async (event, value: string) => {
    assertTrustedSender(event)
    if (typeof value !== 'string' || value.length > 8192) throw new Error('Invalid clipboard value.')
    return safeIPC('Could not copy the value.', async () => clipboard.writeText(value))
  })
  ipcMain.handle('pulsequota:open-external', async (event, raw: string) => {
    assertTrustedSender(event)
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new Error('Invalid external link.')
    }
    if (url.protocol !== 'https:') throw new Error('Only HTTPS links can be opened.')
    await safeIPC('Could not open the external link.', async () => shell.openExternal(url.toString()))
  })
}

async function getState(): Promise<DashboardState> {
  return {
    settings: settingsStore.get(),
    limits: engine.envelope(),
    auth: await engine.authStatuses(),
    secretCapability: secretStore.capability(),
    bridge: bridge.status(),
    refreshing: engine.isRefreshing(),
    version: app.getVersion()
  }
}

async function broadcastState(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return
  const state = await getState()
  mainWindow.webContents.send('pulsequota:state-changed', state)
}

async function getBridgeToken(): Promise<string> {
  const current = await secretStore.get('bridge:token')
  if (current) return current
  const created = randomBytes(32).toString('base64url')
  await secretStore.set('bridge:token', created)
  return created
}

async function applySettings(options: { tolerateAutostartFailure?: boolean } = {}): Promise<void> {
  const settings = settingsStore.get()
  let autostartFailure: unknown = null
  if (process.platform === 'linux') {
    try {
      await setLinuxAutostart({
        enabled: settings.launchAtLogin,
        // AppImage exposes the durable outer image path in APPIMAGE; process.execPath points into a
        // temporary mount that disappears after exit. Deb/rpm installs use the stable executable.
        executablePath: app.isPackaged && process.env.APPIMAGE && isAbsolute(process.env.APPIMAGE)
          ? process.env.APPIMAGE
          : process.execPath,
        ...(!app.isPackaged ? { appPath: app.getAppPath() } : {})
      })
    } catch (error) {
      autostartFailure = error
    }
  } else {
    app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, args: ['--hidden'] })
  }
  await bridge.start(settings.bridge)
  if (autostartFailure && !options.tolerateAutostartFailure) {
    throw new Error('Could not update the XDG launch-at-login entry.', { cause: autostartFailure })
  }
}

function scheduleRefresh(): void {
  if (refreshTimer) clearInterval(refreshTimer)
  refreshTimer = setInterval(() => void engine.refresh().catch(() => undefined), settingsStore.get().refreshSeconds * 1000)
  refreshTimer.unref()
}

function showWindow(): void {
  if (!mainWindow) return
  mainWindow.show()
  mainWindow.focus()
}

function resourcePath(filename: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'resources', filename)
    : join(app.getAppPath(), 'resources', filename)
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const contents = mainWindow?.webContents
  if (!contents || !isTrustedMainFrameEvent(event, contents, rendererURL())) {
    throw new Error(UNTRUSTED_IPC_ERROR)
  }
}

function isTrustedRendererURLForApp(url: string): boolean {
  return isTrustedRendererURL(url, rendererURL())
}

function rendererURL(): string {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) return process.env.ELECTRON_RENDERER_URL
  return pathToFileURL(join(__dirname, '../renderer/index.html')).toString()
}

function installContentSecurityPolicy(): void {
  const devTarget = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    ? new URL(process.env.ELECTRON_RENDERER_URL)
    : null
  const devConnect = devTarget
    ? `${devTarget.origin} ${devTarget.protocol === 'https:' ? `wss://${devTarget.host}` : `ws://${devTarget.host}`}`
    : "'none'"
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src ${devConnect}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'"
  ].join('; ')
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!isTrustedRendererURLForApp(details.url)) return callback({})
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [policy]
      }
    })
  })
}
