import type { BrowserWindow, IpcMain } from 'electron'
import type { AppUpdateStatus } from '../types/appUpdate'

export function registerAppUpdateNotifications(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null
): (status: AppUpdateStatus) => void {
  let latest: AppUpdateStatus | undefined

  const send = (): void => {
    const window = getWindow()
    if (!latest || !window || window.isDestroyed() || window.webContents.isDestroyed()) {
      return
    }

    window.webContents.send('app-update-status', latest)
  }

  ipc.on('app-update-subscribe', (event) => {
    if (event.sender === getWindow()?.webContents) {
      send()
    }
  })

  return (status) => {
    latest = status
    send()
  }
}
