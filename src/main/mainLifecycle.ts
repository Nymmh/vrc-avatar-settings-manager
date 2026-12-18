import { handleIpc } from '../ipc/handleIpc'
import path from 'path'
import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { electronApp, is } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import { avatarDatabase } from './avatarDatabase'
import icon from '../../resources/icon.png?asset'
import { syncAllAvatarNames } from '../database/syncAllAvatarNames'
import { checkDataFolder } from '../file/checkDataFolder'
import { startOSC } from '../osc/startOSC'
import type { AppUpdateController } from '../types/appUpdate'
import type { OSCConnection } from '../types/osc'
import { registerAppUpdateNotifications } from './appUpdateNotifications'
import { registerOSCStartupNotifications } from './oscStartupNotifications'
import { OSCHandler } from '../osc/oscHandler'
import { ASMStorage } from './ASMStorage'
import { ipcHandlers } from '../ipc/handlers/ipcHandler'
import { deleteOldLog } from '../file/deleteOldLog'
import { update } from './update'
import { VRChatMonitor } from './VRChatMonitor'
import { isVRChatRunning } from '../helpers/isVRChatRunning'
import { VRChatLogMonitor } from '../file/getVRChatLog'

let mainWindow: BrowserWindow | null = null
let oscConnection: OSCConnection | null = null
let avatarDB: ReturnType<typeof avatarDatabase> | null = null
let asmStorage: ASMStorage | null = null
let vrchatMonitor: VRChatMonitor | null = null
let appUpdater: AppUpdateController | null = null

export async function openWindow(signal: AbortSignal): Promise<void> {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }

  const outDir = path.join(app.getAppPath(), 'out')
  const window = new BrowserWindow({
    width: 1300,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    icon: icon,
    webPreferences: {
      preload: path.join(outDir, 'preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      spellcheck: false
    }
  })

  const cancelled = Promise.withResolvers<void>()
  const cancelNavigation = (): void => cancelled.resolve()
  mainWindow = window
  window.once('ready-to-show', () => window.show())
  window.once('closed', () => {
    if (mainWindow === window) mainWindow = null
    cancelNavigation()
  })

  window.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  let closeReq: Electron.Event | undefined
  const rememberClose = (event: Electron.Event): void => {
    closeReq = event
  }

  window.on('close', rememberClose)
  signal.addEventListener('abort', cancelNavigation, { once: true })

  try {
    if (signal.aborted || window.isDestroyed()) return

    const navigation =
      is.dev && process.env['ELECTRON_RENDERER_URL']
        ? window.loadURL(process.env['ELECTRON_RENDERER_URL'])
        : window.loadFile(path.join(outDir, 'renderer/index.html'))
    await Promise.race([navigation, cancelled.promise])
  } catch (e) {
    if ((!closeReq || closeReq.defaultPrevented) && !signal.aborted && !window.isDestroyed()) {
      throw e
    }
  } finally {
    if (closeReq && !closeReq.defaultPrevented) await cancelled.promise
    window.off('close', rememberClose)
    signal.removeEventListener('abort', cancelNavigation)
  }
}

async function setupOSC(signal: AbortSignal, db: ReturnType<typeof avatarDatabase>): Promise<void> {
  const reportOSCStartup = registerOSCStartupNotifications(ipcMain, () => mainWindow)
  const connection = await startOSC(log, reportOSCStartup, signal, (client) => {
    if (!mainWindow || !asmStorage) throw new Error('App closed during OSC setup')
    const handler = new OSCHandler(log, mainWindow, db, client, asmStorage)
    const logMonitor = new VRChatLogMonitor(log, () => monitor.onNewLogFileFound())
    const monitor = new VRChatMonitor(
      log,
      mainWindow,
      asmStorage,
      logMonitor,
      handler,
      reportOSCStartup
    )
    vrchatMonitor = monitor

    return {
      start: () => monitor.start(signal),
      handleMessage: (data) => {
        void monitor.handleOSCMessage(data).catch((error) => {
          log.error('Error handling OSC message:', error)
        })
      },
      stop() {
        monitor.stop()
        handler.cleanup()
      }
    }
  })

  if (!connection) return
  if (signal.aborted || !mainWindow || !asmStorage) {
    await connection.stop()
    return
  }

  oscConnection = connection
  asmStorage.setPendingState(false)
}

export async function startLifecycle(
  signal: AbortSignal,
  beginStage: (stage: 'storage' | 'database' | 'window' | 'OSC') => void
): Promise<void> {
  beginStage('storage')
  const dataFolder = checkDataFolder()
  log.initialize()
  log.transports.file.resolvePathFn = () => path.join(dataFolder.folderPath, 'meow.log')
  log.transports.file.fileName = 'meow.log'
  log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}'
  log.transports.file.maxSize = 5 * 1024 * 1024
  log.transports.file.level = 'info'
  log.info(`Meow Meow starting...`)
  log.info(`Version: ${app.getVersion()}`)
  process.on('uncaughtException', (e) => log.error('Uncaught Exception:', e))
  process.on('unhandledRejection', (e) => log.error('Unhandled Promise Rejection:', e))
  deleteOldLog(log, dataFolder.folderPath)

  beginStage('database')
  avatarDB = avatarDatabase(log)

  beginStage('window')
  electronApp.setAppUserModelId('com.nymh.avatarsettingsmanager')
  asmStorage = new ASMStorage()

  ipcHandlers({
    log,
    avatarDB,
    storage: asmStorage,
    getMainWindow: () => mainWindow,
    getOSCClient: () => oscConnection?.client ?? null,
    dataFolder
  })

  handleIpc(
    'isVRChatRunning',
    async () => (await isVRChatRunning(signal, log)) ?? vrchatMonitor?.getStatus() ?? false
  )

  handleIpc('skipVRChatCheck', (event) => {
    if (event.sender !== mainWindow?.webContents) return false
    return vrchatMonitor?.skipVRChatCheck() ?? false
  })

  const reportAppUpdate = registerAppUpdateNotifications(ipcMain, () => mainWindow)

  handleIpc('checkForAppUpdates', async (event) => {
    if (event.sender !== mainWindow?.webContents) {
      return { state: 'error', manual: true, message: 'Unauthorized update request.' }
    }

    if (!appUpdater) {
      return { state: 'idle', manual: true, message: 'Updater is still initializing.' }
    }

    return appUpdater.checkForUpdates(true)
  })

  handleIpc('installAppUpdate', async (event) => {
    if (event.sender !== mainWindow?.webContents) {
      return { success: false, message: 'Unauthorized update install request.' }
    }

    if (!appUpdater) {
      return { success: false, message: 'Updater is still initializing.' }
    }

    return appUpdater.installUpdate()
  })

  await openWindow(signal)
  if (signal.aborted) return
  if (!mainWindow) {
    app.quit()
    return
  }
  syncAllAvatarNames(log, avatarDB)

  void Promise.resolve(update(log, avatarDB, signal, reportAppUpdate))
    .then((controller) => {
      if (!controller) {
        return
      }

      if (signal.aborted) {
        controller.stop()
        return
      }

      appUpdater = controller
    })
    .catch((error) => {
      if (!signal.aborted) {
        log.error('Update initialization failed:', error)
      }
    })

  beginStage('OSC')
  await setupOSC(signal, avatarDB)
  if (!oscConnection || signal.aborted) return

  log.info('App is ready')
}

export async function stopLifecycle(): Promise<void> {
  try {
    log.info('Meow Meow is shutting down...')
    appUpdater?.stop()
    appUpdater = null
    await oscConnection?.stop()
  } catch (e) {
    log.error('Error stopping OSC during shutdown: ', e)
  } finally {
    try {
      asmStorage?.cleanState()
    } finally {
      avatarDB?.close()
      log.info('Everything cleaned up!')
      log.info('---------------------------------------')
    }
  }
}
