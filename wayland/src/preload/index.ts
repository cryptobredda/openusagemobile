import { contextBridge, ipcRenderer } from 'electron'
import type { DashboardState, ProviderId, PulseQuotaAPI, SettingsPatch } from '../shared/contracts.js'

const api: PulseQuotaAPI = {
  getState: () => ipcRenderer.invoke('pulsequota:get-state') as Promise<DashboardState>,
  refresh: (providerId?: ProviderId) => ipcRenderer.invoke('pulsequota:refresh', providerId) as Promise<DashboardState>,
  updateSettings: (patch: SettingsPatch) => ipcRenderer.invoke('pulsequota:update-settings', patch) as Promise<DashboardState>,
  setProviderSecret: (providerId, value) => ipcRenderer.invoke('pulsequota:set-secret', providerId, value) as Promise<DashboardState>,
  deleteProviderSecret: (providerId) => ipcRenderer.invoke('pulsequota:delete-secret', providerId) as Promise<DashboardState>,
  rotateBridgeToken: () => ipcRenderer.invoke('pulsequota:rotate-bridge-token') as Promise<string>,
  revealBridgeToken: () => ipcRenderer.invoke('pulsequota:reveal-bridge-token') as Promise<string>,
  copyText: (value) => ipcRenderer.invoke('pulsequota:copy-text', value) as Promise<void>,
  openExternal: (url) => ipcRenderer.invoke('pulsequota:open-external', url) as Promise<void>,
  onStateChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: DashboardState): void => callback(state)
    ipcRenderer.on('pulsequota:state-changed', listener)
    return () => ipcRenderer.removeListener('pulsequota:state-changed', listener)
  }
}

contextBridge.exposeInMainWorld('pulsequota', Object.freeze(api))
